// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS REMOTAS VERIFICADAS DEL PORTAL DOCENTE EN SUPABASE_AUTH
// (FASE P1.3B — INC-P1.3B-003)
// ============================================================================
// Principios de diseño:
// - Opera EXCLUSIVAMENTE cuando `session.isAuthenticated && session.authMode === 'SUPABASE_AUTH'`
//   y el rol verificado por `get_my_authenticated_context()` es `DOCENTE` con
//   perfil docente vinculado (`teacherId`).
// - Jamás consume `teacherPortalService`, `dbRepository`, `authService` ni
//   fixtures locales de `DEMO_ISOLATED`.
// - Muestra información real verificada por servidor en `Inicio` y `Mi perfil`
//   (enriquecida mediante lectura RLS de columnas autorizadas de
//   `public.profesores_celex` cuando el cliente de época está operativo).
// - Presenta estados vacíos honestos / integración pendiente en los módulos
//   académicos sin persistencia remota, sin simular grupos ni alumnos.
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  Clock,
  Database,
  Mail,
  Phone,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import type { AuthSession } from '../../../types';
import {
  remoteAcademicService,
  type RemoteTeacherPortalSnapshot,
} from '../../../layer2_business/remoteAcademicService';
import { remotePreregistrationService } from '../../../layer2_business/remotePreregistrationService';
import type { RemoteTeacherCourseStudent } from '../../../layer3_data/remotePreregistrationRepository';
import { authClientFactory } from '../../../layer3_data/auth/authClientFactory';
import { resolveLanguageVisual } from '../../../utils/languageVisuals';
import {
  formatAspiranteTypeLabel,
  formatEnrollmentStatusLabel,
} from '../../../utils/preregistrationLabels';
import { VALID_WEEKDAYS } from '../../../layer2_business/coordinationRules';
import { EmptyState, SectionHeader, StatusBadge, type TeacherPortalTab } from './teacherUi';
import { RemoteTeacherAttendanceView } from './RemoteTeacherAttendanceView';
import { RemoteTeacherEvaluationsView } from './RemoteTeacherEvaluationsView';
import { RemoteInternalAnnouncementsBanner } from '../RemoteInternalAnnouncementsBanner';

interface RemoteTeacherProfileRecord {
  readonly id: string;
  readonly nombre_completo: string;
  readonly especialidad: string | null;
  readonly idiomas_json: unknown;
  readonly certificaciones: string | null;
  readonly semblanza: string | null;
  readonly activo: boolean;
}

interface RemoteTeacherModuleMeta {
  readonly title: string;
  readonly subtitle: string;
  readonly targetPhase: string;
  readonly remoteTargets: string;
  readonly emptySummary: string;
}

const REMOTE_TEACHER_MODULE_METADATA: Record<
  Exclude<TeacherPortalTab, 'inicio' | 'perfil'>,
  RemoteTeacherModuleMeta
> = {
  grupos: {
    title: 'Mis grupos asignados',
    subtitle: 'Consulta de grupos CELEX vigentes asignados a tu expediente docente',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.cursos_idiomas_celex (RLS por profesor_id = current_authenticated_teacher_id())',
    emptySummary:
      'Aún no hay grupos remotos vinculados a tu cuenta docente o el repositorio remoto de cursos/grupos se encuentra pendiente de integración. No se muestran grupos demostrativos locales en modo SUPABASE_AUTH.',
  },
  alumnos: {
    title: 'Alumnos inscritos por grupo',
    subtitle: 'Listas nominales de estudiantes acreditados en tus grupos',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.inscripciones_acreditadas y public.alumnos_celex (RLS restringido al titular del grupo)',
    emptySummary:
      'Las listas nominales remotas dependen de la conexión con los repositorios remotos de grupos e inscripciones. Actualmente no hay listas cargadas desde la base de datos remota.',
  },
  asistencias: {
    title: 'Control de asistencia',
    subtitle: 'Registro y seguimiento de pase de lista por sesión de clase',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.asistencias_celex (RLS activo desde Migración 05 para el docente titular)',
    emptySummary:
      'La tabla remota public.asistencias_celex y sus políticas RLS ya están desplegadas en Supabase; la captura remota se habilitará al conectar los grupos e inscripciones remotos.',
  },
  evaluaciones: {
    title: 'Evaluaciones MT / FN',
    subtitle: 'Captura y publicación independiente de bloques de Medio Término (MT) y Final (FN)',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.inscripciones_acreditadas con publicación independiente MT y FN',
    emptySummary:
      'La captura y publicación remota de evaluaciones MT/FN permanece pendiente de integración con la base de datos remota. No se simulan calificaciones locales en este modo.',
  },
  horarios: {
    title: 'Mis horarios',
    subtitle: 'Distribución semanal de clases, aulas y turnos asignados',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.cursos_idiomas_celex (días, horario y salón del docente titular)',
    emptySummary:
      'No hay sesiones programadas cargadas desde el servidor remoto todavía. Tu horario oficial aparecerá aquí en cuanto se integre la consulta remota de grupos asignados.',
  },
  historial: {
    title: 'Historial de grupos',
    subtitle: 'Consulta de periodos concluidos y resultados históricos de tus grupos',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.cursos_idiomas_celex y public.inscripciones_acreditadas (histórico)',
    emptySummary:
      'El historial académico remoto aún no cuenta con repositorio de consulta en modo SUPABASE_AUTH.',
  },
  notificaciones: {
    title: 'Notificaciones docentes',
    subtitle: 'Avisos de coordinación, cambios de aula y recordatorios académicos',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.notificaciones_celex (RLS por destinatario autenticado)',
    emptySummary:
      'No hay notificaciones remotas disponibles en este momento; el adaptador remoto de public.notificaciones_celex está programado para una subfase posterior.',
  },
  ayuda: {
    title: 'Ayuda y soporte docente',
    subtitle: 'Orientación institucional y canal de incidencias técnicas CELEX / UDI',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.support_tickets (RLS por usuario autenticado)',
    emptySummary:
      'Para incidencias sobre tu vinculación docente, grupos o acceso institucional, comunícate con Coordinación CELEX UPIICSA o la Unidad de Informática (UDI).',
  },
};

function parseRemoteLanguages(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

interface RemoteTeacherPendingViewsProps {
  session: AuthSession;
  activeTab: TeacherPortalTab;
  onNavigate: (tab: TeacherPortalTab) => void;
}

export const RemoteTeacherPendingViews: React.FC<RemoteTeacherPendingViewsProps> = ({
  session,
  activeTab,
  onNavigate,
}) => {
  const teacherId = session.user?.teacherId || session.user?.id || '';
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'DOCENTE' &&
    Boolean(teacherId);

  const [remoteProfile, setRemoteProfile] = useState<RemoteTeacherProfileRecord | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [teacherAcademic, setTeacherAcademic] = useState<RemoteTeacherPortalSnapshot | null>(null);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [selectedRosterGroupId, setSelectedRosterGroupId] = useState<string>('');
  const [rosterStudents, setRosterStudents] = useState<RemoteTeacherCourseStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);

  const loadAssignedGroups = React.useCallback(async () => {
    if (!isAuthorized || !teacherId) return;
    setGroupsLoading(true);
    setGroupsError(null);
    const res = await remoteAcademicService.loadTeacherPortalGroups(session);
    if (!res.ok) {
      setGroupsError(res.error);
      setGroupsLoading(false);
      return;
    }
    setTeacherAcademic(res.data);
    setSelectedRosterGroupId((prev) =>
      prev && res.data.groups.some((g) => g.id === prev) ? prev : res.data.groups[0]?.id || ''
    );
    setGroupsLoading(false);
  }, [isAuthorized, teacherId, session]);

  const loadRosterForGroup = React.useCallback(
    async (cursoId: string) => {
      if (!isAuthorized || !cursoId) {
        setRosterStudents([]);
        return;
      }
      setRosterLoading(true);
      setRosterError(null);
      const res = await remotePreregistrationService.loadTeacherCourseRoster(session, cursoId);
      if (!res.ok) {
        setRosterError(res.error);
        setRosterStudents([]);
        setRosterLoading(false);
        return;
      }
      setRosterStudents(res.data);
      setRosterLoading(false);
    },
    [isAuthorized, session]
  );

  useEffect(() => {
    if (!isAuthorized || !teacherId) {
      setTeacherAcademic(null);
      return;
    }
    void loadAssignedGroups();
    const unsubAcad = remoteAcademicService.subscribeAcademicChanges(() => {
      void loadAssignedGroups();
    });
    const unsubPrereg = remotePreregistrationService.subscribeChanges(() => {
      void loadAssignedGroups();
    });
    return () => {
      unsubAcad();
      unsubPrereg();
    };
  }, [isAuthorized, teacherId, loadAssignedGroups]);

  useEffect(() => {
    if (!isAuthorized || activeTab !== 'alumnos' || !selectedRosterGroupId) return;
    void loadRosterForGroup(selectedRosterGroupId);
  }, [isAuthorized, activeTab, selectedRosterGroupId, loadRosterForGroup]);

  useEffect(() => {
    if (!isAuthorized || !teacherId) {
      setRemoteProfile(null);
      return;
    }

    const handle = authClientFactory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return;
    }

    let cancelled = false;
    setProfileLoading(true);

    void Promise.resolve(
      handle.client
        .from('profesores_celex')
        .select('id, nombre_completo, especialidad, idiomas_json, certificaciones, semblanza, activo')
        .eq('id', teacherId)
        .maybeSingle()
    )
      .then(({ data, error }) => {
        if (cancelled) return;
        if (!error && data && typeof data === 'object') {
          setRemoteProfile(data as RemoteTeacherProfileRecord);
        }
      })
      .catch(() => {
        // Conserva la información ya verificada por get_my_authenticated_context() sin fallback local
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthorized, teacherId]);

  if (!isAuthorized || !session.user) {
    return (
      <div
        role="alert"
        data-testid="remote-teacher-unauthorized"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.65rem',
        }}
      >
        <ShieldAlert size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Sesión docente remota no autorizada
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          Se requiere una cuenta docente activa y vinculada en Supabase Auth para acceder al Portal docente.
        </p>
      </div>
    );
  }

  const user = session.user;
  const displayName = remoteProfile?.nombre_completo?.trim() || user.nombre;
  const especialidad = remoteProfile?.especialidad?.trim() || null;
  const idiomas = parseRemoteLanguages(remoteProfile?.idiomas_json);
  const certificaciones = remoteProfile?.certificaciones?.trim() || null;
  const semblanza = remoteProfile?.semblanza?.trim() || null;
  const isProfileActive = remoteProfile ? remoteProfile.activo !== false : true;

  if (activeTab === 'inicio') {
    return (
      <div
        data-testid="remote-teacher-home"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        <SectionHeader
          title={`Bienvenido(a), ${displayName}`}
          subtitle={
            especialidad
              ? `${especialidad} · Portal docente con identidad verificada mediante Supabase Auth`
              : 'Portal docente CELEX UPIICSA · Identidad y perfil vinculados mediante Supabase Auth'
          }
          action={<StatusBadge label={`ID docente: ${teacherId}`} tone="info" />}
        />

        <RemoteInternalAnnouncementsBanner session={session} />

        <div
          role="status"
          style={{
            backgroundColor: 'var(--color-info-bg)',
            border: '1px solid var(--color-info)',
            borderRadius: '8px',
            padding: '0.95rem 1.15rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem',
            fontSize: '0.86rem',
            color: 'var(--text-main)',
            lineHeight: 1.55,
          }}
        >
          <ShieldCheck size={20} color="var(--portal-icon-color)" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div style={{ minWidth: 0 }}>
            <strong>Autenticación centralizada activa (SUPABASE_AUTH):</strong> Tu identidad (
            <strong>{user.correo || user.correoAuth}</strong>) y rol <strong>DOCENTE</strong> fueron
            verificados por el servidor mediante <code>get_my_authenticated_context()</code>. Los
            módulos académicos sin repositorio remoto aún muestran su estado real sin datos demostrativos
            simulados.
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
            gap: '0.9rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Estado de cuenta remota
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--color-success)', marginTop: '0.35rem' }}>
              {isProfileActive ? 'Activa y vinculada' : 'Perfil en revisión'}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Perfil vinculado en <code>profesores_celex</code>
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Grupos asignados (remoto)
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              {groupsLoading
                ? 'Cargando...'
                : groupsError
                ? 'Error de carga'
                : `${teacherAcademic?.activeGroups.length ?? 0} activo(s) · ${teacherAcademic?.weeklyHours ?? 0} h/sem`}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Consulta verificada en <code>cursos_idiomas_celex</code> (RLS docente)
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1rem 1.1rem',
            }}
          >
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Asistencias y evaluaciones MT/FN
            </div>
            <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              Fase P1.4
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Tablas y RLS preparados en Supabase
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
            Accesos disponibles
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate('perfil')}
            >
              <User size={14} /> Consultar Mi perfil docente
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('grupos')}
            >
              <Users size={14} /> Mis grupos
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('alumnos')}
            >
              <Users size={14} /> Alumnos inscritos
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('asistencias')}
            >
              <Calendar size={14} /> Control de asistencia
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('evaluaciones')}
            >
              <Award size={14} /> Evaluaciones MT / FN
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate('horarios')}
            >
              <Clock size={14} /> Mis horarios
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'perfil') {
    return (
      <div
        data-testid="remote-teacher-profile"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Mi perfil docente"
          subtitle="Información del expediente docente vinculada y verificada por el servidor (Supabase Auth + profesores_celex)."
          action={
            <StatusBadge
              label={profileLoading ? 'Sincronizando…' : 'Perfil remoto verificado'}
              tone="success"
            />
          }
        />

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '1.25rem 1.4rem',
            display: 'flex',
            alignItems: 'center',
            gap: '1.1rem',
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              width: '54px',
              height: '54px',
              borderRadius: '50%',
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '1.2rem',
              flexShrink: 0,
            }}
          >
            {displayName.charAt(0).toUpperCase()}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 style={{ margin: 0, fontSize: '1.18rem', fontWeight: 800, color: 'var(--text-main)' }}>
              {displayName}
            </h3>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '0.2rem', wordBreak: 'break-word' }}>
              {especialidad || 'Personal docente CELEX UPIICSA'} · ID docente: <strong>{teacherId}</strong>
            </div>
          </div>
          <StatusBadge label="DOCENTE · ACTIVO" tone="success" />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))',
            gap: '1rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.7rem',
            }}
          >
            <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
              Identidad y contacto verificado
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
              <Mail size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              <strong>Correo institucional:</strong> {user.correo || user.correoAuth || 'No registrado'}
            </div>
            {user.correoAuth && user.correoAuth !== user.correo && (
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                <strong>Correo de autenticación:</strong> {user.correoAuth}
              </div>
            )}
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              <Phone size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              <strong>Teléfono:</strong> {user.telefono || 'Sin registrar'}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
              <strong>UID de cuenta:</strong> <code>{user.authUserId || 'Verificado en servidor'}</code>
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '1.15rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.7rem',
            }}
          >
            <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
              Datos académicos del expediente remoto
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              <BookOpen size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              <strong>Especialidad:</strong> {especialidad || 'Sin registrar'}
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              <strong>Idiomas asignados:</strong>{' '}
              {idiomas.length > 0 ? idiomas.join(', ') : 'Sin idiomas registrados aún'}
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              <Award size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
              <strong>Certificaciones:</strong> {certificaciones || 'Sin registrar'}
            </div>
            {semblanza && (
              <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                <strong>Semblanza:</strong> {semblanza}
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            fontSize: '0.82rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.5,
          }}
        >
          <strong>Nota de seguridad:</strong> Tu perfil docente se consulta en modo de solo lectura desde
          la vinculación verificada en el servidor. Para actualizar datos institucionales o credenciales,
          solicita apoyo a la Administración del Sistema CELEX.
        </div>
      </div>
    );
  }

  if (activeTab === 'grupos') {
    const assigned = teacherAcademic?.groups ?? [];
    const langs = teacherAcademic?.languages ?? [];
    return (
      <div data-testid="remote-teacher-groups" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Mis grupos asignados"
          subtitle="Grupos CELEX vinculados a tu expediente docente en Supabase (public.cursos_idiomas_celex)"
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAssignedGroups()} disabled={groupsLoading}>
              Actualizar
            </button>
          }
        />

        {groupsError && (
          <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--color-danger)', borderRadius: '8px', padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.86rem' }}>{groupsError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAssignedGroups()}>Reintentar</button>
          </div>
        )}

        {groupsLoading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando tus grupos asignados desde Supabase...
          </div>
        ) : !groupsError && assigned.length === 0 ? (
          <EmptyState
            title="Sin grupos asignados actualmente"
            description="No existen grupos vinculados a tu expediente docente en public.cursos_idiomas_celex."
          />
        ) : !groupsError ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: '0.9rem' }}>
            {assigned.map((g) => {
              const langMeta = langs.find((l) => l.id === g.idiomaId || l.nombre === g.idioma);
              const visual = resolveLanguageVisual({
                nombre: g.idioma,
                codigo: langMeta?.codigo,
                flagAssetId: langMeta?.flagAssetId,
              });
              return (
                <div key={g.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
                      <img src={visual.imageUri} alt={g.idioma} style={{ width: '24px', height: '16px', objectFit: 'cover', borderRadius: '3px', border: '1px solid var(--border-color)' }} />
                      <span>{g.nombre}</span>
                    </div>
                    <StatusBadge label={g.activa ? 'Activo' : 'Inactivo'} tone={g.activa ? 'success' : 'neutral'} />
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    <code>{g.subnivel}</code> · {g.idioma} · {g.nivel} · {g.modalidad} · Periodo {g.semestrePeriodo}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-main)' }}>
                    <strong>Horario:</strong> {g.dias.join(', ')} · {g.horaInicio}–{g.horaFin} ({g.turno})
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    <strong>Aula:</strong> {g.salonOEspacio || 'Por asignar'} · <strong>Ocupación:</strong> {g.cupoOcupado}/{g.cupoMaximo}
                  </div>
                  {(g.fechaInicio || g.fechaFin) && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      Fechas: {g.fechaInicio || '—'} a {g.fechaFin || '—'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  }

  if (activeTab === 'horarios') {
    const activeAssigned = teacherAcademic?.activeGroups ?? [];
    return (
      <div data-testid="remote-teacher-schedule" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Mis horarios"
          subtitle={`Distribución semanal verificada en Supabase (${teacherAcademic?.weeklyHours ?? 0} horas semanales en ${activeAssigned.length} grupo(s) activo(s))`}
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAssignedGroups()} disabled={groupsLoading}>
              Actualizar
            </button>
          }
        />

        {groupsError && (
          <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--color-danger)', borderRadius: '8px', padding: '1rem' }}>
            {groupsError}
          </div>
        )}

        {groupsLoading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando tu horario semanal desde Supabase...
          </div>
        ) : !groupsError && activeAssigned.length === 0 ? (
          <EmptyState title="Sin clases activas programadas" description="Aún no tienes grupos activos asignados en Supabase." />
        ) : !groupsError ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: '0.8rem' }}>
            {VALID_WEEKDAYS.map((day) => {
              const items = activeAssigned
                .filter((g) => g.dias.includes(day))
                .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));
              return (
                <div key={day} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ fontWeight: 700, borderBottom: '1px solid var(--border-color)', paddingBottom: '0.35rem', color: 'var(--header-title-color)' }}>
                    {day}
                  </div>
                  {items.length === 0 ? (
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Sin sesiones</span>
                  ) : (
                    items.map((g) => (
                      <div key={`${day}-${g.id}`} style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.55rem', fontSize: '0.78rem' }}>
                        <div style={{ fontWeight: 700 }}>{g.subnivel} · {g.idioma}</div>
                        <div style={{ color: 'var(--text-secondary)' }}>{g.horaInicio}–{g.horaFin} · {g.salonOEspacio}</div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  }

  if (activeTab === 'alumnos') {
    const assigned = teacherAcademic?.groups ?? [];
    const currentGroup = assigned.find((g) => g.id === selectedRosterGroupId) || assigned[0] || null;

    return (
      <div
        data-testid="remote-teacher-students"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Alumnos inscritos por grupo"
          subtitle="Lista nominal verificada vía RPC get_teacher_course_students (sin RFC, CURP ni comprobantes bancarios)."
          action={
            currentGroup ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void loadRosterForGroup(currentGroup.id)}
                disabled={rosterLoading}
              >
                Actualizar lista
              </button>
            ) : undefined
          }
        />

        {assigned.length === 0 ? (
          <EmptyState
            title="Sin grupos asignados para consultar lista nominal"
            description="Cuando Coordinación te asigne grupos vigentes en Supabase, podrás consultar aquí a tus estudiantes inscritos."
          />
        ) : (
          <>
            <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem 1rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
              <label htmlFor="teacher-roster-group" style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                Grupo asignado:
              </label>
              <select
                id="teacher-roster-group"
                className="input-field"
                value={currentGroup?.id || ''}
                onChange={(e) => setSelectedRosterGroupId(e.target.value)}
                style={{ minWidth: '240px', flex: '1 1 260px' }}
              >
                {assigned.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.subnivel} · {g.idioma} — {g.nombre} ({g.cupoOcupado}/{g.cupoMaximo})
                  </option>
                ))}
              </select>
            </div>

            {rosterError && (
              <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--color-danger)', borderRadius: '8px', padding: '0.9rem', fontSize: '0.84rem', color: 'var(--color-danger)' }}>
                {rosterError}
              </div>
            )}

            {rosterLoading ? (
              <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                Cargando lista nominal desde Supabase…
              </div>
            ) : rosterStudents.length === 0 ? (
              <EmptyState
                title="Sin alumnos inscritos en este grupo todavía"
                description="Cuando Ventanilla confirme inscripciones en este grupo, los estudiantes aparecerán automáticamente en tu lista nominal."
              />
            ) : (
              <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Nombre completo</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Boleta / ID</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Tipo</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Carrera</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Estado</th>
                      <th style={{ padding: '0.65rem 0.8rem' }}>Fecha inscripción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rosterStudents.map((st) => (
                      <tr key={st.enrollmentId} data-enrollment-id={st.enrollmentId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ padding: '0.65rem 0.8rem' }}>
                          <div style={{ fontWeight: 700 }}>{st.alumnoNombre || '—'}</div>
                          {st.folio && (
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                              Folio: <code>{st.folio}</code>
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '0.65rem 0.8rem' }}><code>{st.alumnoBoleta || '—'}</code></td>
                        <td style={{ padding: '0.65rem 0.8rem' }}>{formatAspiranteTypeLabel(st.alumnoTipo)}</td>
                        <td style={{ padding: '0.65rem 0.8rem' }}>{st.alumnoCarrera || '—'}</td>
                        <td style={{ padding: '0.65rem 0.8rem' }}>
                          <StatusBadge label={formatEnrollmentStatusLabel(st.estado)} tone={st.estado === 'CANCELADO' ? 'danger' : 'success'} />
                        </td>
                        <td style={{ padding: '0.65rem 0.8rem', color: 'var(--text-secondary)' }}>{st.fechaInscripcion || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  if (activeTab === 'asistencias') {
    const assigned = teacherAcademic?.groups ?? [];
    return (
      <RemoteTeacherAttendanceView
        session={session}
        groups={assigned}
        selectedGroupId={selectedRosterGroupId}
        onSelectGroup={setSelectedRosterGroupId}
      />
    );
  }

  if (activeTab === 'evaluaciones') {
    const assigned = teacherAcademic?.groups ?? [];
    return (
      <RemoteTeacherEvaluationsView
        session={session}
        groups={assigned}
        selectedGroupId={selectedRosterGroupId}
        onSelectGroup={setSelectedRosterGroupId}
      />
    );
  }

  const meta = REMOTE_TEACHER_MODULE_METADATA[activeTab];
  return (
    <div
      data-testid={`remote-teacher-pending-${activeTab}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title={meta.title}
        subtitle={meta.subtitle}
        action={<StatusBadge label={meta.targetPhase} tone="warning" />}
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '1.5rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', color: 'var(--header-title-color)', fontWeight: 700 }}>
          <Database size={18} />
          <span>Módulo académico pendiente de integración remota</span>
        </div>

        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {meta.emptySummary}
        </p>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '6px',
            padding: '0.75rem 0.95rem',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
            wordBreak: 'break-word',
          }}
        >
          <strong>Origen remoto previsto:</strong> <code>{meta.remoteTargets}</code>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('inicio')}
          >
            Volver al inicio docente <ArrowRight size={14} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('perfil')}
          >
            Ver Mi perfil
          </button>
        </div>
      </div>
    </div>
  );
};
