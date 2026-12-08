// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS HONESTAS DEL PANEL ADMINISTRATIVO / COORDINACIÓN EN SUPABASE_AUTH
// (FASE P1.3 — INC-003)
// ============================================================================
// Principios de diseño:
// - Opera EXCLUSIVAMENTE cuando `session.isAuthenticated && session.authMode === 'SUPABASE_AUTH'`
//   y el rol verificado por `get_my_authenticated_context()` es `ADMIN` o `COORDINADOR`.
// - Nunca lee `dbRepository`, `coordinationService`, `userManagementService`,
//   `careerCatalogService` ni repositorios locales de demostración.
// - Nunca simula cifras, listados ni operaciones exitosas.
// - Mantiene separación estricta de privilegios: `usuarios` y `catalogos` son
//   EXCLUSIVOS del rol `ADMIN` (denegación fail-closed para `COORDINADOR`).
// ============================================================================

import React from 'react';
import {
  ArrowRight,
  Building2,
  Clock,
  Database,
  Lock,
  Megaphone,
  ShieldAlert,
  ShieldCheck,
  User,
  UserCog,
} from 'lucide-react';
import type { AuthSession } from '../../../types';
import { SectionHeader, StatusBadge } from '../teacher/teacherUi';
import { RemoteInternalAnnouncementsBanner } from '../RemoteInternalAnnouncementsBanner';
import type { CoordinationPortalTab } from './coordinationTabs';

interface RemoteModuleMeta {
  readonly title: string;
  readonly subtitle: string;
  readonly adminOnly?: boolean;
  readonly targetPhase: string;
  readonly remoteTargets: string;
  readonly legacyLocalDependency: string;
  readonly preparationSummary: string;
}

const REMOTE_MODULE_METADATA: Record<
  Exclude<CoordinationPortalTab, 'inicio' | 'perfil'>,
  RemoteModuleMeta
> = {
  usuarios: {
    title: 'Gestión de usuarios y roles',
    subtitle: 'Alta, consulta, activación/desactivación y vinculación de cuentas institucionales',
    adminOnly: true,
    targetPhase: 'Fase P1.3B (Siguiente subfase prioritaria)',
    remoteTargets:
      'Supabase Auth Admin (vía Edge Function / límite de servidor, nunca con service_role en frontend), public.celex_user_roles, public.celex_staff_profiles y trigger trg_guard_last_active_admin',
    legacyLocalDependency: 'userManagementService.ts, localManagedAccountsStore.ts, dbRepository.ts',
    preparationSummary:
      'La estructura de base de datos, el rol ADMIN activo, las políticas RLS y la protección contra desactivación del último administrador ya están desplegados en Supabase. El aprovisionamiento y cambio de contraseñas requiere un endpoint/Edge Function de servidor autenticado para invocar Auth Admin sin exponer llaves privilegiadas en el navegador.',
  },
  catalogos: {
    title: 'Catálogos institucionales (Carreras y programas)',
    subtitle: 'Administración de carreras UPIICSA y programas académicos elegibles',
    adminOnly: true,
    targetPhase: 'Fase P1.3C',
    remoteTargets: 'public.carreras_celex (RLS activo desde Migración 05)',
    legacyLocalDependency: 'careerCatalogService.ts, careerCatalogRepository.ts',
    preparationSummary:
      'Las políticas RLS de lectura pública (solo activos) y escritura exclusiva para ADMIN sobre public.carreras_celex ya están activas en Supabase; falta integrar el repositorio remoto de Capa 3 para sustituir el almacenamiento local.',
  },
  idiomas: {
    title: 'Catálogo de idiomas CELEX',
    subtitle: 'Alta, edición, renombrado atómico y control de vigencia de idiomas',
    targetPhase: 'Fase P1.3C',
    remoteTargets:
      'public.idiomas_celex y RPC atómica public.rename_language_atomic() (validada contra interbloqueos 40P01 en Migración 05)',
    legacyLocalDependency: 'languageCatalogRepository.ts, coordinationService.ts',
    preparationSummary:
      'La tabla public.idiomas_celex y la RPC transaccional rename_language_atomic() ya operan en Supabase con RLS; resta conectar el adaptador remoto de lectura y escritura.',
  },
  docentes: {
    title: 'Planta docente',
    subtitle: 'Directorio de docentes, especialidades, idiomas impartidos y vigencia',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.docentes_celex y vinculación en public.celex_user_roles',
    legacyLocalDependency: 'coordinationService.ts, dbRepository.ts',
    preparationSummary:
      'El directorio docente remoto y su vinculación segura con cuentas DOCENTE dependen de la integración de Gestión de usuarios (P1.3B) y el repositorio remoto de docentes.',
  },
  grupos: {
    title: 'Grupos y cursos CELEX',
    subtitle: 'Programación de grupos, cupos, aulas, modalidades y vigencia operativa',
    targetPhase: 'Fase P1.4',
    remoteTargets:
      'public.cursos_idiomas_celex (protección de cupo_ocupado mediante permisos de columna y trigger SECURITY INVOKER)',
    legacyLocalDependency: 'coordinationService.ts, activityService.ts, dbRepository.ts',
    preparationSummary:
      'Las tablas y reglas de integridad de cursos ya están vigentes en Supabase. La interfaz no carga ni edita cursos locales de demostración mientras se conecta el repositorio remoto.',
  },
  asignaciones: {
    title: 'Asignación docente a grupos',
    subtitle: 'Asignación y reasignación controlada de titulares por grupo',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.cursos_idiomas_celex, public.docentes_celex y public.bitacora_auditoria_udi',
    legacyLocalDependency: 'coordinationService.ts, coordinationRepository.ts, dbRepository.ts',
    preparationSummary:
      'Pendiente de conexión con repositorios remotos de docentes, grupos y bitácora de auditoría.',
  },
  horarios: {
    title: 'Planeación de horarios',
    subtitle: 'Distribución por turnos, salones, bloques horarios y disponibilidad',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.cursos_idiomas_celex y public.docentes_celex',
    legacyLocalDependency: 'coordinationService.ts, scheduleService.ts, dbRepository.ts',
    preparationSummary:
      'Pendiente de lectura remota de la programación de grupos en public.cursos_idiomas_celex.',
  },
  empalmes: {
    title: 'Detección de empalmes',
    subtitle: 'Validación de traslapes de docente y salón en grupos vigentes',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.cursos_idiomas_celex y public.docentes_celex',
    legacyLocalDependency: 'coordinationService.ts, coordinationRules.ts, dbRepository.ts',
    preparationSummary:
      'El motor puro de detección de empalmes (coordinationRules.ts) ya existe y se alimentará exclusivamente de los registros reales de Supabase cuando se integre el repositorio de grupos.',
  },
  alumnos: {
    title: 'Supervisión de alumnos inscritos',
    subtitle: 'Consulta de expedientes académicos e inscripciones activas por grupo',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.alumnos_celex y public.inscripciones_celex (RLS por rol)',
    legacyLocalDependency: 'coordinationService.ts, dbRepository.ts',
    preparationSummary:
      'Las políticas RLS de alumnos e inscripciones están activas en Supabase; falta integrar las consultas paginadas y sanitizadas en el cliente remoto.',
  },
  asistencias: {
    title: 'Supervisión de asistencias',
    subtitle: 'Seguimiento de captura de pase de lista por grupo y docente',
    targetPhase: 'Fase P1.4',
    remoteTargets: 'public.asistencias_celex (RLS activo en Migración 05)',
    legacyLocalDependency: 'coordinationService.ts, teacherPortalRepository.ts',
    preparationSummary:
      'La tabla public.asistencias_celex ya cuenta con RLS por docente/coordinación/admin; pendiente de adaptador remoto de lectura.',
  },
  evaluaciones: {
    title: 'Supervisión de evaluaciones MT / FN',
    subtitle: 'Control de captura y publicación independiente de bloques MT y FN',
    targetPhase: 'Fase P1.4',
    remoteTargets:
      'public.inscripciones_celex / vista filtrada de calificaciones con publicación independiente MT y FN',
    legacyLocalDependency: 'coordinationService.ts, gradesService.ts, dbRepository.ts',
    preparationSummary:
      'Pendiente de conexión con el repositorio remoto de evaluaciones respetando la regla de visibilidad independiente MT y FN.',
  },
  anuncios: {
    title: 'Anuncios y comunicados institucionales',
    subtitle: 'Publicación, programación de vigencia, segmentación por audiencia y bitácora',
    targetPhase: 'Fase P1.5A',
    remoteTargets: 'public.anuncios_celex (RLS segmentada + RPCs atómicas)',
    legacyLocalDependency: 'announcementService.ts, dbSeed.ts',
    preparationSummary:
      'Módulo integrado con persistencia remota en Supabase para COORDINADOR y ADMIN.',
  },
  reportes: {
    title: 'Reportes institucionales y auditoría',
    subtitle: 'Indicadores consolidados, exportaciones y consulta de trazabilidad',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.bitacora_auditoria_udi y agregaciones remotas de tablas operativas',
    legacyLocalDependency: 'coordinationService.ts, dbRepository.ts',
    preparationSummary:
      'Pendiente de consultas agregadas y lectura controlada de bitácora remota. No se generan reportes ni exportaciones con datos de demostración en modo SUPABASE_AUTH.',
  },
  notificaciones: {
    title: 'Notificaciones institucionales',
    subtitle: 'Avisos operativos y alertas de coordinación y administración',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.notificaciones_celex (RLS por destinatario y rol)',
    legacyLocalDependency: 'notificationService.ts, notificationRepository.ts, coordinationRepository.ts',
    preparationSummary:
      'Pendiente de adaptador remoto sobre public.notificaciones_celex.',
  },
  ayuda: {
    title: 'Ayuda y soporte técnico',
    subtitle: 'Guías operativas y seguimiento de incidencias institucionales',
    targetPhase: 'Fase P1.5',
    remoteTargets: 'public.soporte_tickets_celex (con soporte remoto preparado en supportRemoteRepository.ts)',
    legacyLocalDependency: 'supportService.ts',
    preparationSummary:
      'Consulta la guía institucional o coordina con la Unidad de Informática (UDI) para soporte técnico de cuentas y módulos en despliegue.',
  },
};

interface RemoteAdminPendingViewsProps {
  session: AuthSession;
  activeTab: CoordinationPortalTab;
  onNavigate: (tab: CoordinationPortalTab) => void;
}

export const RemoteAdminPendingViews: React.FC<RemoteAdminPendingViewsProps> = ({
  session,
  activeTab,
  onNavigate,
}) => {
  if (
    !session.isAuthenticated ||
    session.authMode !== 'SUPABASE_AUTH' ||
    !session.user ||
    (session.user.rol !== 'ADMIN' && session.user.rol !== 'COORDINADOR')
  ) {
    return (
      <div
        role="alert"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
        }}
      >
        <ShieldAlert size={32} color="var(--portal-icon-color)" />
        <h3 style={{ margin: '0.6rem 0 0.4rem', color: 'var(--header-title-color)' }}>
          Sesión remota no autorizada
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
          Se requiere una sesión remota verificada mediante Supabase Auth con rol autorizado.
        </p>
      </div>
    );
  }

  const user = session.user;
  const isAdmin = user.rol === 'ADMIN';

  // Separación estricta de privilegios (fail-closed): `usuarios` y `catalogos` son EXCLUSIVOS de ADMIN
  if ((activeTab === 'usuarios' || activeTab === 'catalogos') && !isAdmin) {
    return (
      <div
        role="alert"
        data-testid="remote-admin-only-denied"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '0.75rem',
        }}
      >
        <ShieldAlert size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso exclusivo del Administrador del sistema
        </h3>
        <p
          style={{
            margin: 0,
            color: 'var(--text-secondary)',
            fontSize: '0.88rem',
            maxWidth: '540px',
          }}
        >
          Tu rol verificado por servidor es <strong>{user.rol}</strong>. La sección solicitada
          está reservada exclusivamente al rol <strong>ADMIN</strong>.
        </p>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onNavigate('inicio')}
        >
          Volver al resumen de coordinación
        </button>
      </div>
    );
  }

  if (activeTab === 'inicio') {
    const quickModules: Array<{
      tab: CoordinationPortalTab;
      label: string;
      status: string;
      icon: React.ComponentType<{ size?: number }>;
    }> = [
      {
        tab: 'perfil',
        label: 'Mi perfil institucional (verificado)',
        status: 'Activo (lectura remota)',
        icon: User,
      },
      ...(isAdmin
        ? [
            {
              tab: 'usuarios' as CoordinationPortalTab,
              label: 'Gestión de usuarios y roles',
              status: 'Integrado en P1.3B (Edge Function)',
              icon: UserCog,
            },
            {
              tab: 'catalogos' as CoordinationPortalTab,
              label: 'Catálogos institucionales',
              status: 'Integrado en P1.3C (Supabase RLS)',
              icon: Building2,
            },
          ]
        : []),
      {
        tab: 'idiomas',
        label: 'Catálogo de idiomas',
        status: 'Integrado en P1.3C (Supabase RLS)',
        icon: Database,
      },
      {
        tab: 'grupos',
        label: 'Grupos, docentes y horarios',
        status: 'Integrado en P1.4A (Supabase RLS)',
        icon: Clock,
      },
      {
        tab: 'alumnos',
        label: 'Alumnos inscritos y ocupación',
        status: 'Integrado en P1.4B (Solo lectura)',
        icon: Database,
      },
      {
        tab: 'anuncios',
        label: 'Anuncios y comunicados',
        status: 'Integrado en P1.5A (Supabase RLS + RPC)',
        icon: Megaphone,
      },
      {
        tab: 'reportes',
        label: isAdmin ? 'Supervisión y bitácora general' : 'Reportes institucionales',
        status: isAdmin ? 'Integrado en P1.4B (Solo lectura ADMIN)' : 'Pendiente integración remota',
        icon: ShieldCheck,
      },
    ];

    return (
      <div
        data-testid="remote-admin-home"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
      >
        <SectionHeader
          title={isAdmin ? 'Panel de Administración SISAE CELEX' : 'Panel de Coordinación CELEX'}
          subtitle={
            isAdmin
              ? 'Sesión centralizada verificada mediante Supabase Auth (Fase P1.3)'
              : 'Sesión centralizada de Coordinación CELEX verificada mediante Supabase Auth (Fase P1.3)'
          }
          action={<StatusBadge label={`SUPABASE_AUTH · ${user.rol}`} tone="success" />}
        />

        <RemoteInternalAnnouncementsBanner session={session} />

        {/* Tarjeta de identidad y controles remotos verificados */}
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
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
              <ShieldCheck size={20} color="#18794E" />
              <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
                Identidad y seguridad remota activas
              </h3>
            </div>
            <StatusBadge label="Sesión remota verificada" tone="success" />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.75rem',
              }}
            >
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Titular autenticado
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.2rem', wordBreak: 'break-word' }}>
                {user.nombre}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                {user.correo}
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.75rem',
              }}
            >
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Rol autoritativo (servidor)
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.2rem' }}>
                {user.rol}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                Resuelto por get_my_authenticated_context()
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.75rem',
              }}
            >
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                Adscripción institucional
              </div>
              <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.2rem' }}>
                {user.cargo ?? (isAdmin ? 'Administrador del sistema' : 'Coordinación CELEX')}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {user.area ?? 'CELEX UPIICSA · IPN'}
              </div>
            </div>
          </div>
        </div>

        {/* Estado explícito de transición a persistencia remota */}
        <div
          role="status"
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderLeft: '4px solid var(--ipn-oro)',
            borderRadius: '8px',
            padding: '1.1rem 1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, color: 'var(--header-title-color)', fontSize: '0.93rem' }}>
            <Lock size={17} color="var(--ipn-guinda)" />
            <span>Módulos operativos pendientes de integración remota (sin datos simulados)</span>
          </div>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            La autenticación centralizada, la resolución de perfil/rol desde PostgreSQL y la
            protección de rutas están activas en <strong>SUPABASE_AUTH</strong>. Los módulos que
            dependían de almacenamiento demostrativo local (<code>dbRepository</code>,{' '}
            <code>coordinationRepository</code>, <code>userManagementService</code>) permanecen
            aislados de forma intencional: no se muestran cifras locales ni se simulan operaciones
            hasta conectar cada repositorio remoto con sus políticas RLS.
          </p>
        </div>

        {/* Accesos rápidos a secciones */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
            Estado por apartado del panel
          </h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: '0.75rem',
            }}
          >
            {quickModules.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => onNavigate(item.tab)}
                  style={{
                    textAlign: 'left',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '0.85rem',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.4rem',
                      color: 'var(--header-title-color)',
                      fontWeight: 700,
                      fontSize: '0.86rem',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                      <Icon size={15} />
                      <span>{item.label}</span>
                    </span>
                    <ArrowRight size={14} />
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                    {item.status}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (activeTab === 'perfil') {
    const profileRows: Array<{ label: string; value: string }> = [
      { label: 'Nombre completo', value: user.nombre },
      { label: 'Rol verificado por servidor', value: user.rol },
      { label: 'Correo de autenticación', value: user.correoAuth ?? user.correo },
      { label: 'Correo institucional / contacto', value: user.correo },
      { label: 'Cargo', value: user.cargo ?? 'No registrado en celex_staff_profiles' },
      { label: 'Área', value: user.area ?? 'No registrada en celex_staff_profiles' },
      { label: 'Teléfono', value: user.telefono ?? 'No registrado' },
      { label: 'Extensión', value: user.extension ?? 'No registrada' },
      { label: 'Horario de atención', value: user.horarioAtencion ?? 'No registrado' },
      { label: 'Identificador Supabase Auth (UID)', value: user.authUserId ?? user.id },
    ];

    return (
      <div
        data-testid="remote-admin-profile"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Mi perfil institucional"
          subtitle="Datos recuperados directamente de public.get_my_authenticated_context() en Supabase"
          action={<StatusBadge label="Lectura remota verificada" tone="success" />}
        />

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '0.85rem',
          }}
        >
          {profileRows.map((row) => (
            <div
              key={row.label}
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.75rem',
              }}
            >
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                {row.label}
              </div>
              <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.2rem', wordBreak: 'break-word' }}>
                {row.value}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1rem 1.15rem',
            fontSize: '0.84rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.55,
          }}
        >
          <strong>Edición de datos de contacto pendiente de integración remota:</strong> la actualización
          de teléfono, extensión y horario mediante la RPC{' '}
          <code>public.update_own_staff_contact()</code> se conectará en la siguiente iteración. En
          modo <strong>SUPABASE_AUTH</strong> no se guardan sobrescrituras locales de perfil.
        </div>
      </div>
    );
  }

  const meta = REMOTE_MODULE_METADATA[activeTab];

  return (
    <div
      data-testid={`remote-pending-module-${activeTab}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title={meta.title}
        subtitle={meta.subtitle}
        action={<StatusBadge label="Pendiente de integración remota" tone="warning" />}
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderLeft: '4px solid var(--ipn-guinda)',
          borderRadius: '8px',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', color: 'var(--header-title-color)', fontWeight: 700, fontSize: '0.95rem' }}>
          <Database size={18} color="var(--ipn-guinda)" />
          <span>Módulo pendiente de integración remota ({meta.targetPhase})</span>
        </div>

        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          {meta.preparationSummary}
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '0.75rem',
            }}
          >
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Destino remoto en Supabase
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-main)', marginTop: '0.25rem', lineHeight: 1.5 }}>
              {meta.remoteTargets}
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '0.75rem',
            }}
          >
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              Dependencia local aislada (DEMO_ISOLATED)
            </div>
            <div style={{ fontSize: '0.82rem', color: 'var(--text-main)', marginTop: '0.25rem', lineHeight: 1.5 }}>
              {meta.legacyLocalDependency}
            </div>
          </div>
        </div>

        <div
          style={{
            fontSize: '0.8rem',
            color: 'var(--text-muted)',
            borderTop: '1px solid var(--border-color)',
            paddingTop: '0.75rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.6rem',
          }}
        >
          <span>
            Garantía de integridad: no se muestran registros demostrativos locales ni se simulan
            escrituras en modo <strong>SUPABASE_AUTH</strong>.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('inicio')}
          >
            Volver al inicio del panel
          </button>
        </div>
      </div>
    </div>
  );
};
