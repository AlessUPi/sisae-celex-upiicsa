// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS REMOTAS VERIFICADAS DEL PORTAL DEL ALUMNO EN SUPABASE_AUTH
// (FASES P1.3B + P1.4A + P1.4B)
// ============================================================================
// - Opera EXCLUSIVAMENTE cuando `session.isAuthenticated && session.authMode === 'SUPABASE_AUTH'`
//   y el rol verificado por `get_my_authenticated_context()` es `ALUMNO`.
// - Nunca importa `dbRepository`, `authService`, `adminPortalService` ni
//   `teacherPortalService` (exclusivos de `DEMO_ISOLATED`).
// - Activa en P1.4B: Inicio (KPIs reales), Mi perfil, Oferta académica,
//   Prerregistro en línea, Mis solicitudes (con reenvío de correcciones y
//   cancelación), Comprobantes, Mis cursos y Mis horarios.
// - Mantiene honestamente pendientes para subfases posteriores: Calificaciones,
//   Historial académico, Constancias, Notificaciones y Ayuda.
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  FileCheck2,
  GraduationCap,
  Mail,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  User,
  XCircle,
} from 'lucide-react';
import type { AcademicLanguage, AuthSession, CelexCourse, StudentPortalFunctionalTab } from '../../types';
import { authClientFactory } from '../../layer3_data/auth/authClientFactory';
import { remoteAcademicService } from '../../layer2_business/remoteAcademicService';
import {
  computeAvailableSlotsWithReservations,
  REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER,
  remotePreregistrationService,
  type RemoteStudentPortalData,
} from '../../layer2_business/remotePreregistrationService';
import type { RemotePreregistrationRecord } from '../../layer3_data/remotePreregistrationRepository';
import {
  formatStudentSemesterDisplay,
  formatStudentTurnoDisplay,
} from '../../layer2_business/studentAcademicProfileRules';
import {
  formatDocumentReviewStatusLabel,
  formatEnrollmentStatusLabel,
  formatPaymentReviewStatusLabel,
  formatPreregistrationStatusLabel,
} from '../../utils/preregistrationLabels';
import { ActivityCard } from './ActivityCard';
import { ActivityDetailModal } from './ActivityDetailModal';
import { RemotePreRegistrationModal } from './RemotePreRegistrationModal';
import {
  RemoteStudentAcademicViews,
  RemoteStudentAttendanceSummaryCard,
} from './RemoteStudentAcademicViews';
import {
  remoteAcademicTrackingService,
  type StudentCourseAttendanceSummary,
} from '../../layer2_business/remoteAcademicTrackingService';
import { EmptyState, InlineNotice, SectionHeader, StatusBadge } from './teacher/teacherUi';

interface RemoteStudentProfileRow {
  readonly id: string;
  readonly boleta: string | null;
  readonly rfc: string | null;
  readonly tipo_aspirante: 'INTERNO_IPN' | 'EXTERNO' | null;
  readonly nombre_completo: string;
  readonly correo: string;
  readonly telefono: string | null;
  readonly carrera: string | null;
  readonly semestre: number | null;
  readonly turno: string | null;
  readonly creditos_acumulados: number | null;
  readonly fecha_registro: string | null;
  readonly estado_administrativo: string | null;
}

const REMOTE_STUDENT_PENDING_METADATA: Record<
  'calificaciones' | 'historial' | 'constancias' | 'notificaciones' | 'ayuda',
  { readonly title: string; readonly subtitle: string; readonly remoteTarget: string }
> = {
  calificaciones: {
    title: 'Calificaciones',
    subtitle: 'Resultados publicados de evaluaciones MT y FN',
    remoteTarget: 'public.inscripciones_acreditadas (visibilidad independiente MT/FN — Fase P1.4C)',
  },
  historial: {
    title: 'Historial académico',
    subtitle: 'Avance por idioma y créditos acumulados en CELEX',
    remoteTarget: 'public.inscripciones_acreditadas (histórico verificado — Fase P1.4C)',
  },
  constancias: {
    title: 'Constancias y certificados',
    subtitle: 'Emisión de constancias oficiales verificables',
    remoteTarget: 'public.inscripciones_acreditadas (solo cursos acreditados en BD remota — Fase P1.5)',
  },
  notificaciones: {
    title: 'Notificaciones',
    subtitle: 'Avisos académicos y actualizaciones de trámites',
    remoteTarget: 'public.notificaciones_celex (RLS por destinatario — Fase P1.5)',
  },
  ayuda: {
    title: 'Ayuda y soporte',
    subtitle: 'Atención a estudiantes y seguimiento de tickets institucionales',
    remoteTarget: 'public.support_tickets (RLS por usuario autenticado — Fase P1.5)',
  },
};

function requestStatusTone(estado: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (estado) {
    case 'INSCRITA':
    case 'APROBADA':
      return 'success';
    case 'REQUIERE_CORRECCION':
      return 'warning';
    case 'RECHAZADA':
    case 'CANCELADA':
      return 'danger';
    default:
      return 'info';
  }
}

function reviewStateTone(estado: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (estado) {
    case 'VALIDADO':
    case 'ACREDITADO':
      return 'success';
    case 'OBSERVADO':
      return 'warning';
    case 'RECHAZADO':
      return 'danger';
    case 'RECIBIDO':
      return 'info';
    default:
      return 'neutral';
  }
}

interface RemoteStudentPendingViewsProps {
  session: AuthSession;
  activeTab: StudentPortalFunctionalTab;
  onNavigate: (tab: StudentPortalFunctionalTab) => void;
}

export const RemoteStudentPendingViews: React.FC<RemoteStudentPendingViewsProps> = ({
  session,
  activeTab,
  onNavigate,
}) => {
  const studentId = session.user?.id || '';
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'ALUMNO' &&
    Boolean(studentId);

  const [remoteStudent, setRemoteStudent] = useState<RemoteStudentProfileRow | null>(null);
  const [loading, setLoading] = useState(false);

  // Oferta académica remota (P1.4A + reservas reales P1.4B)
  const [offerCourses, setOfferCourses] = useState<CelexCourse[]>([]);
  const [offerLanguages, setOfferLanguages] = useState<AcademicLanguage[]>([]);
  const [offerLoading, setOfferLoading] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [offerSearch, setOfferSearch] = useState('');
  const [offerLangFilter, setOfferLangFilter] = useState('TODAS');
  const [offerPeriodFilter, setOfferPeriodFilter] = useState('TODOS');
  const [offerLevelFilter, setOfferLevelFilter] = useState('TODOS');
  const [offerOnlySlots, setOfferOnlySlots] = useState(false);
  const [selectedOfferCourse, setSelectedOfferCourse] = useState<CelexCourse | null>(null);

  // Prerregistros, comprobantes e inscripciones remotas (P1.4B)
  const [studentPortalData, setStudentPortalData] = useState<RemoteStudentPortalData | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal de prerregistro remoto
  const [preregModalOpen, setPreregModalOpen] = useState(false);
  const [preregModalCourse, setPreregModalCourse] = useState<CelexCourse | null>(null);

  // Reenvío de correcciones (`REQUIERE_CORRECCION`)
  const [resubmitTarget, setResubmitTarget] = useState<RemotePreregistrationRecord | null>(null);
  const [resubmitRef, setResubmitRef] = useState('');
  const [resubmitPayFile, setResubmitPayFile] = useState<File | null>(null);
  const [resubmitIdFile, setResubmitIdFile] = useState<File | null>(null);
  const [resubmitBusy, setResubmitBusy] = useState(false);

  // Cancelación propia de solicitud
  const [cancelTarget, setCancelTarget] = useState<RemotePreregistrationRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  // Enlace firmado en curso
  const [openingDocKey, setOpeningDocKey] = useState<string | null>(null);

  // Asistencias remotas propias del alumno (P1.4C — para mostrar en Mis cursos)
  const [studentAttendanceByEnr, setStudentAttendanceByEnr] = useState<
    Record<string, StudentCourseAttendanceSummary>
  >({});

  const loadRemoteOffer = React.useCallback(async () => {
    if (!isAuthorized) return;
    setOfferLoading(true);
    setOfferError(null);
    const res = await remoteAcademicService.listPublicOffer();
    if (!res.ok) {
      setOfferError(res.error);
      setOfferLoading(false);
      return;
    }
    setOfferCourses(res.data.courses);
    setOfferLanguages(res.data.activeLanguages);
    setOfferLoading(false);
  }, [isAuthorized]);

  const loadStudentData = React.useCallback(async () => {
    if (!isAuthorized) return;
    setPortalLoading(true);
    setPortalError(null);
    const res = await remotePreregistrationService.loadStudentPortalData(session);
    if (!res.ok) {
      setPortalError(res.error);
      setPortalLoading(false);
      return;
    }
    setStudentPortalData(res.data);
    setPortalLoading(false);
  }, [isAuthorized, session]);

  useEffect(() => {
    if (!isAuthorized) return;
    void loadRemoteOffer();
    void loadStudentData();
    const unsubAcad = remoteAcademicService.subscribeAcademicChanges(() => {
      void loadRemoteOffer();
    });
    const unsubPrereg = remotePreregistrationService.subscribeChanges(() => {
      void loadStudentData();
      void loadRemoteOffer();
    });
    const loadAttendance = async () => {
      const attRes = await remoteAcademicTrackingService.loadStudentAcademicSummary(session);
      if (attRes.ok) {
        const map: Record<string, StudentCourseAttendanceSummary> = {};
        for (const item of attRes.data.attendanceByEnrollment) {
          map[item.inscripcionId] = item;
        }
        setStudentAttendanceByEnr(map);
      }
    };
    void loadAttendance();
    const unsubTracking = remoteAcademicTrackingService.subscribeTrackingChanges(() => {
      void loadAttendance();
    });
    return () => {
      unsubAcad();
      unsubPrereg();
      unsubTracking();
    };
  }, [isAuthorized, loadRemoteOffer, loadStudentData, session]);

  useEffect(() => {
    if (!isAuthorized || !studentId) {
      setRemoteStudent(null);
      return;
    }

    const handle = authClientFactory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return;
    }

    let cancelled = false;
    setLoading(true);

    // Consulta explícita de columnas NO sensibles bajo RLS p_alumnos_select_own (nunca password_hash)
    void Promise.resolve(
      handle.client
        .from('alumnos_celex')
        .select(
          'id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono, carrera, semestre, turno, creditos_acumulados, fecha_registro, estado_administrativo'
        )
        .eq('id', studentId)
        .maybeSingle()
    )
      .then(({ data, error }) => {
        if (cancelled) return;
        if (!error && data && typeof data === 'object') {
          setRemoteStudent(data as RemoteStudentProfileRow);
        }
      })
      .catch(() => {
        // Conserva datos verificados de get_my_authenticated_context() sin fallback local
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthorized, studentId]);

  if (!isAuthorized || !session.user) {
    return (
      <div
        role="alert"
        data-testid="remote-student-unauthorized"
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
          Sesión de alumno remota no autorizada
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          Inicia sesión con una cuenta de alumno activa y vinculada en Supabase Auth.
        </p>
      </div>
    );
  }

  const user = session.user;
  const displayName = remoteStudent?.nombre_completo?.trim() || user.nombre;
  const tipoAspirante = remoteStudent?.tipo_aspirante || user.tipoAspirante || 'INTERNO_IPN';
  const isExterno = tipoAspirante === 'EXTERNO';
  const boletaOIdentificador = isExterno
    ? remoteStudent?.rfc || user.rfc || user.identificador
    : remoteStudent?.boleta || user.boleta || user.identificador;
  const carrera = remoteStudent?.carrera || user.carrera || 'No registrada';
  const correo = remoteStudent?.correo || user.correo || user.correoAuth || 'No registrado';
  const telefono = remoteStudent?.telefono || user.telefono || 'Sin registrar';
  const estadoAdmin = remoteStudent?.estado_administrativo || 'ACTIVO';

  const requests = studentPortalData?.requests ?? [];
  const enrollments = studentPortalData?.enrollments ?? [];
  const enrolledCourseIds = enrollments.filter((e) => e.estado !== 'CANCELADO').map((e) => e.actividadId);
  const activeReqCourseIds = requests
    .filter((r) => ['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA'].includes(r.estado))
    .map((r) => r.cursoId);

  const openPreregModal = (course?: CelexCourse | null) => {
    // INC-P1.4B-004: Prevención anticipada antes de abrir el formulario o adjuntar documentos
    if (course) {
      if (enrolledCourseIds.includes(course.id)) {
        setActionNotice({
          type: 'error',
          text: `Ya cuentas con una inscripción activa en ${course.nombre} (${course.codigoGrupo || course.subnivel}). Consulta tu expediente en Mis cursos.`,
        });
        return;
      }
      if (activeReqCourseIds.includes(course.id)) {
        setActionNotice({
          type: 'error',
          text: `Ya tienes una solicitud activa para ${course.nombre} (${course.codigoGrupo || course.subnivel}). Da seguimiento desde Mis solicitudes.`,
        });
        onNavigate('solicitudes');
        return;
      }
    } else {
      const activeLangSet = new Set(
        offerLanguages.filter((l) => l.activo).map((l) => l.nombre.trim().toLowerCase())
      );
      const remaining = offerCourses.filter((c) => {
        if (!c.activa) return false;
        if (activeLangSet.size > 0 && !activeLangSet.has(c.idioma.trim().toLowerCase())) return false;
        if (enrolledCourseIds.includes(c.id) || activeReqCourseIds.includes(c.id)) return false;
        return computeAvailableSlotsWithReservations(c) > 0;
      });
      if (offerCourses.length > 0 && remaining.length === 0) {
        setActionNotice({
          type: 'error',
          text: 'No hay grupos adicionales disponibles: los grupos abiertos ya tienen una solicitud activa o inscripción en tu cuenta.',
        });
        return;
      }
    }
    setPreregModalCourse(course ?? null);
    setPreregModalOpen(true);
  };

  const handleOpenSignedDoc = async (key: string, storagePath: string) => {
    setOpeningDocKey(key);
    setActionNotice(null);
    const res = await remotePreregistrationService.getSignedDocumentPreviewUrl(session, storagePath);
    setOpeningDocKey(null);
    if (!res.ok) {
      setActionNotice({ type: 'error', text: res.error });
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(res.data.signedUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleConfirmResubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resubmitTarget || resubmitBusy) return;
    setResubmitBusy(true);
    setActionNotice(null);
    const res = await remotePreregistrationService.resubmitStudentCorrection(session, {
      request: resubmitTarget,
      numeroReferenciaPago: resubmitRef.trim() || null,
      nuevoComprobanteFile: resubmitPayFile,
      nuevaIdentificacionFile: resubmitIdFile,
    });
    setResubmitBusy(false);
    if (!res.ok) {
      setActionNotice({ type: 'error', text: res.error });
      return;
    }
    setActionNotice({ type: 'success', text: res.message || 'Correcciones reenviadas a Ventanilla.' });
    setResubmitTarget(null);
    setResubmitRef('');
    setResubmitPayFile(null);
    setResubmitIdFile(null);
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || cancelBusy) return;
    setCancelBusy(true);
    setActionNotice(null);
    const res = await remotePreregistrationService.cancelStudentOwnRequest(
      session,
      cancelTarget.id,
      cancelReason
    );
    setCancelBusy(false);
    if (!res.ok) {
      setActionNotice({ type: 'error', text: res.error });
      return;
    }
    setActionNotice({ type: 'success', text: res.message || 'Solicitud cancelada correctamente.' });
    setCancelTarget(null);
    setCancelReason('');
  };

  const preregModalElement = (
    <RemotePreRegistrationModal
      isOpen={preregModalOpen}
      onClose={() => {
        setPreregModalOpen(false);
        setPreregModalCourse(null);
      }}
      session={session}
      courses={offerCourses}
      activeLanguages={offerLanguages}
      preSelectedCourse={preregModalCourse}
      enrolledCourseIds={enrolledCourseIds}
      activeRequestCourseIds={activeReqCourseIds}
      onSuccess={(r) => {
        setActionNotice({
          type: 'success',
          text: `Prerregistro registrado correctamente con folio ${r.folio} (${r.cursoNombre}). Estado inicial: ${formatPreregistrationStatusLabel('EN_REVISION')}.`,
        });
        void loadStudentData();
        void loadRemoteOffer();
      }}
      onGoToRequests={() => onNavigate('solicitudes')}
    />
  );

  // -------------------------------------------------------------------------
  // TAB: INICIO
  // -------------------------------------------------------------------------
  if (activeTab === 'inicio') {
    return (
      <div
        data-testid="remote-student-home"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        {preregModalElement}
        <SectionHeader
          title={`Bienvenido(a), ${displayName}`}
          subtitle="Portal del alumno CELEX UPIICSA · Sesión autenticada mediante Supabase Auth."
          action={<StatusBadge label={`${isExterno ? 'RFC' : 'Boleta'}: ${boletaOIdentificador}`} tone="info" />}
        />

        {actionNotice && (
          <InlineNotice
            type={actionNotice.type}
            text={actionNotice.text}
            onDismiss={() => setActionNotice(null)}
          />
        )}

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
            <strong>Portal estudiantil conectado a Supabase (P1.4B):</strong> Tu cuenta de{' '}
            <strong>ALUMNO</strong> y expediente (<code>{studentId}</code>) están verificados. Ya puedes
            realizar prerregistros con carga documental privada, atender observaciones y consultar tus
            inscripciones y horarios confirmados en tiempo real.
          </div>
        </div>

        {(studentPortalData?.actionRequiredCount ?? 0) > 0 && (
          <div
            role="alert"
            style={{
              backgroundColor: 'var(--color-warning-bg)',
              border: '1px solid var(--color-warning)',
              borderRadius: '8px',
              padding: '0.9rem 1.1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.75rem',
              fontSize: '0.85rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700 }}>
              <AlertCircle size={18} color="var(--color-warning)" />
              <span>
                Tienes {studentPortalData?.actionRequiredCount} solicitud(es) en estado {formatPreregistrationStatusLabel('REQUIERE_CORRECCION')}.
              </span>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('solicitudes')}>
              Atender correcciones
            </button>
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
            gap: '0.9rem',
          }}
        >
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem 1.1rem' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Situación del expediente</div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--color-success)', marginTop: '0.35rem' }}>{estadoAdmin}</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>{isExterno ? 'Público Externo' : 'Comunidad IPN'}</div>
          </div>

          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem 1.1rem' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Cursos inscritos activos</div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              {portalLoading ? 'Sincronizando…' : `${studentPortalData?.activeEnrollmentsCount ?? 0} curso(s)`}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              Persistido en <code>inscripciones_acreditadas</code>
            </div>
          </div>

          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem 1.1rem' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>Solicitudes en trámite</div>
            <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--header-title-color)', marginTop: '0.35rem' }}>
              {portalLoading ? 'Sincronizando…' : `${studentPortalData?.activeRequestsCount ?? 0} activa(s)`}
            </div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              {requests.length} solicitud(es) totales registradas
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
            flexWrap: 'wrap',
            gap: '0.6rem',
          }}
        >
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openPreregModal(null)}>
            <FileCheck2 size={14} /> Nuevo prerregistro
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('solicitudes')}>
            Mis solicitudes ({requests.length})
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('comprobantes')}>
            Comprobantes
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('cursos')}>
            Mis cursos ({studentPortalData?.activeEnrollmentsCount ?? 0})
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('horarios')}>
            Mis horarios
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('perfil')}>
            <User size={14} /> Mi perfil
          </button>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: PERFIL
  // -------------------------------------------------------------------------
  if (activeTab === 'perfil') {
    return (
      <div
        data-testid="remote-student-profile"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Mi perfil"
          subtitle="Expediente académico vinculado y verificado en el servidor (Supabase Auth + alumnos_celex)."
          action={<StatusBadge label={loading ? 'Sincronizando…' : 'Perfil remoto verificado'} tone="success" />}
        />

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.25rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
            gap: '0.85rem 1.25rem',
            fontSize: '0.86rem',
            color: 'var(--text-secondary)',
          }}
        >
          <div>
            <strong>Nombre completo:</strong>
            <div style={{ color: 'var(--text-main)', fontWeight: 700, marginTop: '2px' }}>{displayName}</div>
          </div>
          <div>
            <strong>{isExterno ? 'RFC:' : 'Boleta IPN:'}</strong>
            <div style={{ color: 'var(--text-main)', fontWeight: 700, marginTop: '2px' }}>{boletaOIdentificador}</div>
          </div>
          <div>
            <Building2 size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Tipo de estudiante:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{isExterno ? 'Público Externo' : 'Comunidad IPN'}</div>
          </div>
          <div>
            <GraduationCap size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Programa académico:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{carrera}</div>
          </div>
          <div style={{ wordBreak: 'break-word' }}>
            <Mail size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Correo electrónico:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{correo}</div>
          </div>
          <div>
            <Phone size={14} style={{ verticalAlign: 'middle', marginRight: '0.3rem' }} />
            <strong>Teléfono:</strong>
            <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{telefono}</div>
          </div>
          <div>
            <strong>Semestre / Situación:</strong>
            <div data-testid="remote-student-profile-semester" style={{ color: 'var(--text-main)', marginTop: '2px' }}>
              {formatStudentSemesterDisplay({
                tipoAspirante,
                semestre: remoteStudent?.semestre ?? null,
                estadoAdministrativo: estadoAdmin,
              })}
            </div>
          </div>
          <div>
            <strong>Turno:</strong>
            <div data-testid="remote-student-profile-turno" style={{ color: 'var(--text-main)', marginTop: '2px' }}>
              {formatStudentTurnoDisplay({
                tipoAspirante,
                turno: remoteStudent?.turno ?? null,
              })}
            </div>
          </div>
          <div>
            <strong>Estado del expediente:</strong>
            <div style={{ color: 'var(--color-success)', fontWeight: 700, marginTop: '2px' }}>{estadoAdmin}</div>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: OFERTA ACADÉMICA
  // -------------------------------------------------------------------------
  if (activeTab === 'oferta') {
    const availablePeriods = Array.from(
      new Set(offerCourses.map((c) => (c.semestrePeriodo || '').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const filtered = offerCourses.filter((c) => {
      if (offerLangFilter !== 'TODAS' && c.idioma !== offerLangFilter) return false;
      if (offerPeriodFilter !== 'TODOS' && (c.semestrePeriodo || '').trim() !== offerPeriodFilter) return false;
      if (offerLevelFilter !== 'TODOS' && c.nivel !== offerLevelFilter) return false;
      if (offerOnlySlots && computeAvailableSlotsWithReservations(c) <= 0) return false;
      if (offerSearch.trim()) {
        const q = offerSearch.trim().toLowerCase();
        const hay = `${c.nombre} ${c.idioma} ${c.subnivel} ${c.profesorNombre} ${c.salonOEspacio}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return (
      <div data-testid="remote-student-offer" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        {preregModalElement}
        <SectionHeader
          title="Oferta académica CELEX"
          subtitle="Cursos, horarios, reservas e inscripciones consultados en tiempo real desde Supabase"
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadRemoteOffer()} disabled={offerLoading}>
              <RefreshCw size={14} /> Actualizar oferta
            </button>
          }
        />

        {actionNotice && (
          <InlineNotice type={actionNotice.type} text={actionNotice.text} onDismiss={() => setActionNotice(null)} />
        )}

        <div role="status" style={{ backgroundColor: 'var(--color-info-bg)', border: '1px solid var(--color-info)', borderRadius: '8px', padding: '0.8rem 1rem', fontSize: '0.83rem', color: 'var(--text-main)' }}>
          <strong>Prerregistro remoto activo (P1.4B):</strong> los cursos, reservas vigentes y cuotas ({isExterno ? 'tarifa Público Externo' : 'tarifa Comunidad IPN'}) provienen de Supabase. Haz clic en <strong>Prerregistro</strong> en cualquier grupo disponible para iniciar tu solicitud.
        </div>

        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem 1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', gap: '0.6rem', alignItems: 'center' }}>
          <input type="text" className="input-field" placeholder="Buscar curso, grupo, idioma..." value={offerSearch} onChange={(e) => setOfferSearch(e.target.value)} />
          <select className="input-field" value={offerLangFilter} onChange={(e) => setOfferLangFilter(e.target.value)} aria-label="Filtrar oferta por idioma">
            <option value="TODAS">Todos los idiomas activos</option>
            {offerLanguages.map((l) => (
              <option key={l.id} value={l.nombre}>{l.nombre}</option>
            ))}
          </select>
          {availablePeriods.length > 1 && (
            <select
              className="input-field"
              value={offerPeriodFilter}
              onChange={(e) => setOfferPeriodFilter(e.target.value)}
              aria-label="Filtrar oferta por periodo académico"
              data-testid="student-offer-period-filter"
            >
              <option value="TODOS">Todos los periodos ({availablePeriods.join(', ')})</option>
              {availablePeriods.map((p) => (
                <option key={p} value={p}>Periodo {p}</option>
              ))}
            </select>
          )}
          <select className="input-field" value={offerLevelFilter} onChange={(e) => setOfferLevelFilter(e.target.value)} aria-label="Filtrar oferta por nivel">
            <option value="TODOS">Todos los niveles</option>
            <option value="Básico">Básico</option>
            <option value="Intermedio">Intermedio</option>
            <option value="Avanzado">Avanzado</option>
            <option value="Certificación">Certificación</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={offerOnlySlots} onChange={(e) => setOfferOnlySlots(e.target.checked)} />
            <span>Solo con cupo disponible</span>
          </label>
        </div>

        {offerError && (
          <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--color-danger)', borderRadius: '8px', padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span>{offerError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadRemoteOffer()}>Reintentar</button>
          </div>
        )}

        {offerLoading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando oferta académica desde Supabase...
          </div>
        ) : !offerError && filtered.length === 0 ? (
          <EmptyState
            title="Sin grupos disponibles con estos filtros"
            description="No se encontraron cursos activos con idioma vigente en Supabase para los criterios seleccionados."
          />
        ) : !offerError ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', gap: '1.1rem' }}>
            {filtered.map((course) => (
              <ActivityCard
                key={course.id}
                activity={course}
                onViewDetails={(c) => setSelectedOfferCourse(c)}
                onEnrollDirectly={(c) => openPreregModal(c)}
                isEnrolled={enrolledCourseIds.includes(course.id)}
                hasActiveRequest={activeReqCourseIds.includes(course.id)}
                onViewActiveRequest={() => onNavigate('solicitudes')}
                languagesCatalog={offerLanguages}
                isRemoteMode={true}
              />
            ))}
          </div>
        ) : null}

        <ActivityDetailModal
          activity={selectedOfferCourse}
          session={session}
          isEnrolled={selectedOfferCourse ? enrolledCourseIds.includes(selectedOfferCourse.id) : false}
          hasActiveRequest={selectedOfferCourse ? activeReqCourseIds.includes(selectedOfferCourse.id) : false}
          onViewActiveRequest={() => {
            setSelectedOfferCourse(null);
            onNavigate('solicitudes');
          }}
          onClose={() => setSelectedOfferCourse(null)}
          onStartPreRegister={(c) => openPreregModal(c)}
          languagesCatalog={offerLanguages}
          isRemoteMode={true}
        />
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: PRERREGISTRO EN LÍNEA
  // -------------------------------------------------------------------------
  if (activeTab === 'prerregistro') {
    const openCourses = offerCourses.filter((c) => computeAvailableSlotsWithReservations(c) > 0);
    return (
      <div data-testid="remote-student-prerregistro" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        {preregModalElement}
        <SectionHeader
          title="Prerregistro en línea"
          subtitle="Registra tu solicitud y carga tu identificación y comprobante en almacenamiento privado (celex-prereg-docs)."
          action={
            <button type="button" className="btn btn-primary btn-sm" onClick={() => openPreregModal(null)}>
              <FileCheck2 size={14} /> Iniciar solicitud
            </button>
          }
        />

        {actionNotice && (
          <InlineNotice type={actionNotice.type} text={actionNotice.text} onDismiss={() => setActionNotice(null)} />
        )}

        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem 1.15rem', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--header-title-color)' }}>Requisitos para tu solicitud remota:</strong>
          <ul style={{ margin: '0.45rem 0 0 1.2rem', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <li>Identificación oficial vigente (Credencial IPN o INE/Pasaporte) en PDF, JPG o PNG (máx. 5 MB).</li>
            <li>Comprobante de pago legible en PDF, JPG o PNG (máx. 5 MB) y número de referencia bancaria.</li>
            <li>{REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER}</li>
          </ul>
        </div>

        {openCourses.length === 0 ? (
          <EmptyState
            title="Sin grupos abiertos disponibles"
            description="Actualmente no hay grupos activos con lugares libres en Supabase."
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '0.9rem' }}>
            {openCourses.map((c) => {
              const free = computeAvailableSlotsWithReservations(c);
              const isEnr = enrolledCourseIds.includes(c.id);
              const hasActiveReq = activeReqCourseIds.includes(c.id);
              const cuota = isExterno ? c.costoExterno : c.costoInterno;
              return (
                <div key={c.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <strong style={{ color: 'var(--header-title-color)' }}>{c.idioma} · {c.codigoGrupo || c.subnivel}</strong>
                    <StatusBadge label={`${free} libre(s)`} tone={free <= 5 ? 'warning' : 'success'} />
                  </div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>{c.nombre}</div>
                  <div style={{ fontSize: '0.79rem', color: 'var(--text-secondary)' }}>
                    {c.dias.join(', ')} · {c.horaInicio}–{c.horaFin} ({c.turno}) · Periodo {c.semestrePeriodo}
                  </div>
                  <div style={{ fontSize: '0.79rem', color: 'var(--text-secondary)' }}>
                    Cuota {isExterno ? 'Externo' : 'IPN'}: <strong>${cuota.toFixed(2)} MXN</strong>
                  </div>
                  <div style={{ marginTop: '0.45rem' }}>
                    {isEnr ? (
                      <StatusBadge label="Ya estás inscrito" tone="success" />
                    ) : hasActiveReq ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('solicitudes')}>
                        Solicitud activa · Ver seguimiento
                      </button>
                    ) : (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => openPreregModal(c)}>
                        <FileCheck2 size={14} /> Seleccionar grupo
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: MIS SOLICITUDES (CON SEGUIMIENTO, REENVÍO Y CANCELACIÓN)
  // -------------------------------------------------------------------------
  if (activeTab === 'solicitudes') {
    return (
      <div data-testid="remote-student-solicitudes" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        {preregModalElement}
        <SectionHeader
          title="Mis solicitudes de prerregistro"
          subtitle="Seguimiento en vivo de tu expediente documental, acreditación administrativa de pago e inscripción."
          action={
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadStudentData()} disabled={portalLoading}>
                <RefreshCw size={14} /> Actualizar
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openPreregModal(null)}>
                <FileCheck2 size={14} /> Nueva solicitud
              </button>
            </div>
          }
        />

        {actionNotice && (
          <InlineNotice type={actionNotice.type} text={actionNotice.text} onDismiss={() => setActionNotice(null)} />
        )}
        {portalError && (
          <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--color-danger)', borderRadius: '8px', padding: '0.9rem' }}>
            {portalError}
          </div>
        )}

        {/* Formulario inline de reenvío cuando el alumno elige atender una solicitud REQUIERE_CORRECCION */}
        {resubmitTarget && (
          <form
            onSubmit={handleConfirmResubmit}
            data-testid="remote-student-resubmit-form"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '2px solid var(--color-warning)',
              borderRadius: '10px',
              padding: '1.1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.8rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <strong style={{ color: 'var(--header-title-color)' }}>
                Atender corrección — Folio {resubmitTarget.folio}
              </strong>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setResubmitTarget(null)}>
                Cerrar
              </button>
            </div>
            {resubmitTarget.observacionesAdmin && (
              <div style={{ fontSize: '0.82rem', backgroundColor: 'var(--color-warning-bg)', padding: '0.65rem 0.85rem', borderRadius: '6px' }}>
                <strong>Observación de Ventanilla:</strong> {resubmitTarget.observacionesAdmin}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Nueva referencia de pago (opcional)
                </label>
                <input
                  type="text"
                  className="input-field"
                  style={{ width: '100%' }}
                  placeholder={resubmitTarget.numeroReferenciaPago}
                  value={resubmitRef}
                  onChange={(e) => setResubmitRef(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Nuevo comprobante de pago (PDF/JPG/PNG, máx. 5 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setResubmitPayFile(e.target.files?.[0] ?? null)}
                  style={{ fontSize: '0.78rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Nueva identificación oficial (PDF/JPG/PNG, máx. 5 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => setResubmitIdFile(e.target.files?.[0] ?? null)}
                  style={{ fontSize: '0.78rem' }}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setResubmitTarget(null)} disabled={resubmitBusy}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={resubmitBusy}>
                <Send size={14} /> {resubmitBusy ? 'Subiendo nueva versión…' : 'Enviar corrección a Ventanilla'}
              </button>
            </div>
          </form>
        )}

        {/* Formulario inline de cancelación de solicitud propia */}
        {cancelTarget && (
          <form
            onSubmit={handleConfirmCancel}
            data-testid="remote-student-cancel-form"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '2px solid var(--color-danger)',
              borderRadius: '10px',
              padding: '1.1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <strong style={{ color: 'var(--color-danger)' }}>
              Cancelar solicitud — Folio {cancelTarget.folio}
            </strong>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              La solicitud se marcará como <strong>{formatPreregistrationStatusLabel('CANCELADA')}</strong> conservando su historial. Si tenías una reserva aprobada, el lugar se liberará automáticamente.
            </p>
            <textarea
              className="input-field"
              rows={2}
              placeholder="Indica el motivo de cancelación (mínimo 5 caracteres)..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              minLength={5}
              maxLength={500}
              required
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelTarget(null)} disabled={cancelBusy}>
                Volver
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={cancelBusy}>
                <XCircle size={14} /> {cancelBusy ? 'Cancelando…' : 'Confirmar cancelación'}
              </button>
            </div>
          </form>
        )}

        {portalLoading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando tus solicitudes desde Supabase…
          </div>
        ) : requests.length === 0 ? (
          <EmptyState
            title="Aún no tienes solicitudes registradas"
            description="Cuando envíes un prerregistro en línea aparecerá aquí con su folio oficial y estado de validación."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            {requests.map((req) => {
              const canCancel =
                !req.isLegacyNonOperable &&
                ['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA'].includes(req.estado);
              const canResubmit = !req.isLegacyNonOperable && req.estado === 'REQUIERE_CORRECCION';
              return (
                <div
                  key={req.id}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    padding: '1.1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.7rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <div style={{ fontWeight: 800, color: 'var(--header-title-color)' }}>{req.folio}</div>
                      <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                        {req.idioma} · {req.cursoNombre} ({req.modalidad}) · Registro: {req.fechaRegistro}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <StatusBadge label={`Solicitud: ${formatPreregistrationStatusLabel(req.estado)}`} tone={requestStatusTone(req.estado)} />
                      <StatusBadge label={`Identificación: ${formatDocumentReviewStatusLabel(req.documentoEstado)}`} tone={reviewStateTone(req.documentoEstado)} />
                      <StatusBadge label={`Pago: ${formatPaymentReviewStatusLabel(req.pagoEstado)}`} tone={reviewStateTone(req.pagoEstado)} />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.45rem 0.9rem', fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
                    <div><strong>Referencia:</strong> {req.numeroReferenciaPago}</div>
                    <div><strong>Cuota:</strong> ${req.montoPago.toFixed(2)} MXN</div>
                    <div><strong>Horario:</strong> {req.horarioAsignado || req.horarioDeseado}</div>
                    {req.grupoAsignado && <div><strong>Grupo asignado:</strong> {req.grupoAsignado}</div>}
                    {req.salonAsignado && <div><strong>Salón:</strong> {req.salonAsignado}</div>}
                    {req.inscripcionId && <div><strong>Inscripción:</strong> <code>{req.inscripcionId}</code></div>}
                  </div>

                  {(req.observacionesAdmin || req.documentoObservacion || req.pagoObservacion) && (
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.65rem 0.85rem', fontSize: '0.8rem', color: 'var(--text-main)' }}>
                      {req.observacionesAdmin && <div><strong>Observación general:</strong> {req.observacionesAdmin}</div>}
                      {req.documentoObservacion && <div><strong>Identificación:</strong> {req.documentoObservacion}</div>}
                      {req.pagoObservacion && <div><strong>Comprobante:</strong> {req.pagoObservacion}</div>}
                    </div>
                  )}

                  {req.eventosHistorial.length > 0 && (
                    <details style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                        Ver línea de tiempo ({req.eventosHistorial.length} evento(s))
                      </summary>
                      <ul style={{ margin: '0.45rem 0 0 1.1rem', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                        {req.eventosHistorial.map((ev) => (
                          <li key={ev.id}>
                            <strong>{ev.accion}</strong> ({ev.actorRol}) — {ev.detalle}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    {!req.isLegacyNonOperable && req.identificacionPath && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={openingDocKey === `${req.id}-id`}
                        onClick={() => void handleOpenSignedDoc(`${req.id}-id`, req.identificacionPath)}
                      >
                        <ExternalLink size={13} /> {openingDocKey === `${req.id}-id` ? 'Abriendo…' : 'Ver identificación'}
                      </button>
                    )}
                    {!req.isLegacyNonOperable && req.comprobantePagoPath && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={openingDocKey === `${req.id}-pay`}
                        onClick={() => void handleOpenSignedDoc(`${req.id}-pay`, req.comprobantePagoPath)}
                      >
                        <ExternalLink size={13} /> {openingDocKey === `${req.id}-pay` ? 'Abriendo…' : 'Ver comprobante'}
                      </button>
                    )}
                    {canResubmit && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setResubmitTarget(req);
                          setResubmitRef(req.numeroReferenciaPago);
                          setResubmitPayFile(null);
                          setResubmitIdFile(null);
                        }}
                      >
                        <Send size={13} /> Corregir y reenviar
                      </button>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setCancelTarget(req);
                          setCancelReason('');
                        }}
                      >
                        <XCircle size={13} /> Cancelar solicitud
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: COMPROBANTES
  // -------------------------------------------------------------------------
  if (activeTab === 'comprobantes') {
    return (
      <div data-testid="remote-student-comprobantes" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Seguimiento de comprobantes y documentos"
          subtitle="Estado independiente de validación documental y acreditación administrativa de comprobantes de pago."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadStudentData()} disabled={portalLoading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {actionNotice && (
          <InlineNotice type={actionNotice.type} text={actionNotice.text} onDismiss={() => setActionNotice(null)} />
        )}

        <div role="status" style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem 1rem', fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
          {REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER}
        </div>

        {requests.length === 0 ? (
          <EmptyState title="Sin comprobantes registrados" description="Aún no has cargado comprobantes en solicitudes de prerregistro." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {requests.map((req) => (
              <div key={req.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <strong>{req.folio} · {req.cursoNombre}</strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <StatusBadge label={`Identificación: ${formatDocumentReviewStatusLabel(req.documentoEstado)}`} tone={reviewStateTone(req.documentoEstado)} />
                    <StatusBadge label={`Pago: ${formatPaymentReviewStatusLabel(req.pagoEstado)}`} tone={reviewStateTone(req.pagoEstado)} />
                  </div>
                </div>
                <div style={{ fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
                  Referencia: <strong>{req.numeroReferenciaPago}</strong> · Monto: <strong>${req.montoPago.toFixed(2)} MXN</strong> · Versión doc: <code>{req.documentoVersion || 'n/a'}</code> · Versión pago: <code>{req.pagoVersion || 'n/a'}</code>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  {!req.isLegacyNonOperable && req.comprobantePagoPath && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleOpenSignedDoc(`${req.id}-cp`, req.comprobantePagoPath)}>
                      <ExternalLink size={13} /> Abrir comprobante (enlace temporal)
                    </button>
                  )}
                  {req.estado === 'REQUIERE_CORRECCION' && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('solicitudes')}>
                      Subir corrección en Mis solicitudes
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: MIS CURSOS
  // -------------------------------------------------------------------------
  if (activeTab === 'cursos') {
    return (
      <div data-testid="remote-student-cursos" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Mis cursos inscritos"
          subtitle="Inscripciones acreditadas en Supabase (conserva historial incluso si un grupo o idioma finaliza o se inactiva)."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadStudentData()} disabled={portalLoading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {portalLoading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando tus cursos inscritos desde Supabase…
          </div>
        ) : enrollments.length === 0 ? (
          <EmptyState
            title="Aún no tienes inscripciones confirmadas"
            description="Una vez que Ventanilla Administrativa confirme tu solicitud aprobada, tu grupo oficial aparecerá aquí."
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(290px, 100%), 1fr))', gap: '0.9rem' }}>
            {enrollments.map((enr) => (
              <div key={enr.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
                    <BookOpen size={16} />
                    <span>{enr.actividadNombre}</span>
                  </div>
                  <StatusBadge
                    label={formatEnrollmentStatusLabel(enr.estado)}
                    tone={enr.estado === 'CANCELADO' ? 'danger' : 'success'}
                  />
                </div>
                <div style={{ fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
                  {enr.idioma} · Nivel {enr.nivel} · Grupo <strong>{enr.grupo}</strong>
                </div>
                <div style={{ fontSize: '0.81rem', color: 'var(--text-main)' }}>
                  <strong>Docente:</strong> {enr.profesorNombre} · <strong>Salón:</strong> {enr.salon}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  <strong>Horario:</strong> {enr.horarioTexto}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Folio: <code>{enr.folio}</code> · Fecha inscripción: {enr.fechaInscripcion}
                </div>
                <RemoteStudentAttendanceSummaryCard
                  attendance={studentAttendanceByEnr[enr.id]}
                  compact
                />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TAB: MIS HORARIOS
  // -------------------------------------------------------------------------
  if (activeTab === 'horarios') {
    const activeEnrollments = enrollments.filter((e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO');
    return (
      <div data-testid="remote-student-horarios" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Mis horarios"
          subtitle="Horario oficial derivado de tus inscripciones activas confirmadas en Supabase."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadStudentData()} disabled={portalLoading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {activeEnrollments.length === 0 ? (
          <EmptyState
            title="Sin horarios asignados todavía"
            description="Cuando tu inscripción sea confirmada en Ventanilla, tus días, horas y salón aparecerán automáticamente."
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: '0.85rem' }}>
            {activeEnrollments.map((enr) => (
              <div key={enr.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--ipn-guinda)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <div style={{ fontWeight: 800, color: 'var(--header-title-color)' }}>
                  {enr.idioma} · Grupo {enr.grupo}
                </div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>{enr.actividadNombre}</div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Clock size={14} /> <span>{enr.horarioTexto}</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Calendar size={14} /> <span>Salón: {enr.salon} · Docente: {enr.profesorNombre}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // TABS P1.4C: CALIFICACIONES E HISTORIAL ACADÉMICO REMOTOS
  // -------------------------------------------------------------------------
  if (activeTab === 'calificaciones' || activeTab === 'historial') {
    return <RemoteStudentAcademicViews session={session} mode={activeTab} />;
  }

  // -------------------------------------------------------------------------
  // TABS PENDIENTES (P1.5 — SIN SIMULACIÓN)
  // -------------------------------------------------------------------------
  const meta = REMOTE_STUDENT_PENDING_METADATA[activeTab];
  return (
    <div
      data-testid={`remote-student-pending-${activeTab}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title={meta.title}
        subtitle={meta.subtitle}
        action={<StatusBadge label="Integración remota pendiente" tone="warning" />}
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
          <span>Módulo pendiente de integración con persistencia remota</span>
        </div>
        <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          Este apartado aún no consulta registros de la base de datos remota. Para evitar información
          engañosa, no se muestran calificaciones, constancias ni trámites demostrativos locales en modo{' '}
          <strong>SUPABASE_AUTH</strong>.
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
          <strong>Origen remoto previsto:</strong> <code>{meta.remoteTarget}</code>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('inicio')}>
            Volver al inicio <ArrowRight size={14} />
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('solicitudes')}>
            <CheckCircle2 size={14} /> Mis solicitudes
          </button>
        </div>
      </div>
    </div>
  );
};
