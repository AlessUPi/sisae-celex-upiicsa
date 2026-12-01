import React, { useState, useMemo, useEffect } from 'react';
import {
  FileText,
  FileCheck2,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  BookOpen,
  Landmark,
  ArrowRight,
  GraduationCap,
  Send,
  Inbox
} from 'lucide-react';
import { activityService } from '../../layer2_business/activityService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { dbRepository } from '../../layer3_data/dbRepository';
import type {
  AuthSession,
  CelexCourse,
  Enrollment,
  PreRegistrationRequest,
  StudentPortalFunctionalTab
} from '../../types';

interface StudentPreRegistrationViewProps {
  session: AuthSession;
  activities: CelexCourse[];
  enrollments: Enrollment[];
  requests: PreRegistrationRequest[];
  onOpenPreRegister: (course?: CelexCourse) => void;
  onNavigateStudentTab: (tab: StudentPortalFunctionalTab | 'oferta') => void;
  onRefreshData: () => void;
}

const ACTIVE_REQUEST_STATUSES = new Set([
  'REGISTRADA',
  'EN_REVISION',
  'REQUIERE_CORRECCION',
  'APROBADA'
]);

const getStatusBadge = (estado: PreRegistrationRequest['estado']) => {
  switch (estado) {
    case 'APROBADA':
      return {
        label: 'Aprobada',
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
      };
    case 'REQUIERE_CORRECCION':
      return {
        label: 'Requiere corrección',
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-bg)',
        icon: AlertTriangle
      };
    case 'RECHAZADA':
      return {
        label: 'Rechazada',
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: XCircle
      };
    case 'EN_REVISION':
    case 'REGISTRADA':
    default:
      return {
        label: estado === 'EN_REVISION' ? 'En revisión' : 'Registrada',
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: Clock
      };
  }
};

export const StudentPreRegistrationView: React.FC<StudentPreRegistrationViewProps> = ({
  session,
  activities,
  enrollments,
  requests,
  onOpenPreRegister,
  onNavigateStudentTab,
  onRefreshData
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [correctingRequestId, setCorrectingRequestId] = useState<string | null>(null);
  const [newReference, setNewReference] = useState('');
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  const isExternalStudent = useMemo(() => {
    if (session.user?.tipoAspirante) {
      return session.user.tipoAspirante === 'EXTERNO';
    }
    const id = (session.user?.identificador || '').toUpperCase();
    return id.startsWith('EXT-') || !/^\d{10}$/.test(id);
  }, [session.user]);

  const userIdentifiers = useMemo(() => {
    const ids = [
      session.user?.identificador,
      session.user?.id,
      session.user?.rfc,
      session.user?.curp
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim().toLowerCase());
    return new Set(ids);
  }, [session.user]);

  // Solicitudes pertenecientes exclusivamente al usuario autenticado
  const myRequests = useMemo(() => {
    void requests;
    void repoVersion;
    return dbRepository
      .getRequests()
      .filter(
        (r) =>
          userIdentifiers.has((r.identificador || '').trim().toLowerCase()) ||
          userIdentifiers.has((r.boleta || '').trim().toLowerCase()) ||
          userIdentifiers.has((r.rfc || '').trim().toLowerCase()) ||
          userIdentifiers.has((r.curp || '').trim().toLowerCase())
      );
  }, [requests, repoVersion, userIdentifiers]);

  // Cursos activos elegibles (con cupo y sin duplicado activo o inscripción vigente)
  const eligibleCourses = useMemo(() => {
    void activities;
    void enrollments;
    void repoVersion;

    const active = activityService.getActiveActivities();
    return active.filter((course) => {
      if (course.cupoOcupado >= course.cupoMaximo) return false;

      const hasActiveEnrollment = enrollments.some(
        (e) =>
          e.actividadId === course.id &&
          e.estado !== 'CANCELADO' &&
          (userIdentifiers.has((e.alumnoBoleta || '').toLowerCase()) ||
            userIdentifiers.has((e.alumnoId || '').toLowerCase()) ||
            userIdentifiers.has((e.alumnoRfc || '').toLowerCase()))
      );
      if (hasActiveEnrollment) return false;

      const hasActiveReq = myRequests.some(
        (r) => r.cursoId === course.id && ACTIVE_REQUEST_STATUSES.has(r.estado)
      );
      return !hasActiveReq;
    });
  }, [activities, enrollments, myRequests, repoVersion, userIdentifiers]);

  useEffect(() => {
    if (eligibleCourses.length > 0 && !eligibleCourses.some((c) => c.id === selectedCourseId)) {
      setSelectedCourseId(eligibleCourses[0].id);
    } else if (eligibleCourses.length === 0) {
      setSelectedCourseId('');
    }
  }, [eligibleCourses, selectedCourseId]);

  const selectedCourse = eligibleCourses.find((c) => c.id === selectedCourseId) || eligibleCourses[0];
  const pendingCount = myRequests.filter((r) => ACTIVE_REQUEST_STATUSES.has(r.estado)).length;

  const handleSubmitCorrection = (reqId: string) => {
    setActionFeedback(null);
    const cleanRef = newReference.trim().toUpperCase();
    if (cleanRef.length < 4) {
      setActionFeedback({
        type: 'error',
        text: 'Captura una referencia bancaria válida de al menos 4 caracteres.'
      });
      return;
    }

    const res = enrollmentService.resubmitCorrection(reqId, undefined, cleanRef);
    if (res.success) {
      setCorrectingRequestId(null);
      setNewReference('');
      setActionFeedback({ type: 'success', text: res.message });
      onRefreshData();
    } else {
      setActionFeedback({ type: 'error', text: res.message });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Prerregistro
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
            Inicia tu solicitud de inscripción a cursos CELEX y da seguimiento al estado de tus trámites registrados.
          </p>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.45rem',
            padding: '0.4rem 0.8rem',
            borderRadius: '999px',
            backgroundColor: 'var(--portal-icon-bg)',
            border: '1px solid var(--border-color)',
            fontSize: '0.78rem',
            fontWeight: 700,
            color: 'var(--nav-active-color)'
          }}
        >
          <GraduationCap size={14} aria-hidden="true" />
          <span>{isExternalStudent ? 'Perfil: Público externo' : 'Perfil: Comunidad IPN'}</span>
        </div>
      </div>

      {/* Indicadores dinámicos */}
      <div className="student-compact-stats-grid">
        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Mis solicitudes
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.15rem' }}>
            {myRequests.length}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Trámites activos
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.15rem' }}>
            {pendingCount}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Cursos elegibles
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--color-success)', marginTop: '0.15rem' }}>
            {eligibleCourses.length}
          </div>
        </div>
      </div>

      {/* Feedback de acción */}
      {actionFeedback && (
        <div
          role="status"
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '8px',
            backgroundColor: actionFeedback.type === 'success' ? 'var(--color-success-bg)' : 'var(--color-danger-bg)',
            color: actionFeedback.type === 'success' ? 'var(--color-success)' : 'var(--color-danger)',
            border: `1px solid ${actionFeedback.type === 'success' ? 'var(--color-success)' : 'var(--color-danger)'}`,
            fontSize: '0.85rem',
            fontWeight: 600
          }}
        >
          {actionFeedback.text}
        </div>
      )}

      {/* Bloque 1: Iniciar nuevo prerregistro */}
      <div className="portal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Iniciar nueva solicitud de prerregistro
          </h3>
          <p style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
            Selecciona uno de los cursos disponibles para abrir el formulario de 4 pasos (Aspirante, Curso, Pago/Documentos y Folio).
          </p>
        </div>

        {eligibleCourses.length === 0 ? (
          <div
            style={{
              padding: '1.25rem',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-alt)',
              border: '1px dashed var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.65rem',
              alignItems: 'flex-start'
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
              No hay cursos elegibles disponibles para un nuevo prerregistro en este momento
            </div>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              Esto ocurre cuando ya cuentas con una solicitud activa o inscripción vigente en los cursos publicados, o cuando los grupos tienen cupo agotado.
            </p>
            <button
              type="button"
              onClick={() => onNavigateStudentTab('oferta')}
              className="btn btn-secondary btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <BookOpen size={14} />
              <span>Consultar Oferta académica</span>
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div>
              <label htmlFor="prereg-course-select" style={{ display: 'block', fontSize: '0.83rem', fontWeight: 700, marginBottom: '0.35rem', color: 'var(--text-main)' }}>
                Curso disponible
              </label>
              <select
                id="prereg-course-select"
                value={selectedCourseId}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="input-field"
                style={{ width: '100%' }}
              >
                {eligibleCourses.map((course) => {
                  const slots = Math.max(0, course.cupoMaximo - course.cupoOcupado);
                  const fee = isExternalStudent ? course.costoExterno : course.costoInterno;
                  return (
                    <option key={course.id} value={course.id}>
                      {course.nombre} · {course.modalidad} ({course.turno}) · ${fee} MXN · {slots} lugares
                    </option>
                  );
                })}
              </select>
            </div>

            {selectedCourse && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                  gap: '0.55rem 1rem',
                  padding: '0.85rem 1rem',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  fontSize: '0.82rem',
                  color: 'var(--text-secondary)'
                }}
              >
                <div><strong>Horario:</strong> {selectedCourse.dias.join(', ')} · {selectedCourse.horaInicio}–{selectedCourse.horaFin}</div>
                <div><strong>Aula:</strong> {selectedCourse.salonOEspacio}</div>
                <div><strong>Cupo disponible:</strong> {Math.max(0, selectedCourse.cupoMaximo - selectedCourse.cupoOcupado)} de {selectedCourse.cupoMaximo}</div>
                <div>
                  <strong>Cuota aplicable:</strong>{' '}
                  <span style={{ color: 'var(--header-sub-guinda)', fontWeight: 800 }}>
                    ${(isExternalStudent ? selectedCourse.costoExterno : selectedCourse.costoInterno).toLocaleString('es-MX')} MXN
                  </span>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center' }}>
              <button
                type="button"
                disabled={!selectedCourse}
                onClick={() => onOpenPreRegister(selectedCourse)}
                className="btn btn-primary btn-sm"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: '40px', padding: '0.5rem 1rem' }}
              >
                <FileCheck2 size={16} />
                <span>Iniciar prerregistro</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigateStudentTab('oferta')}
                className="btn btn-secondary btn-sm"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minHeight: '40px', padding: '0.5rem 0.9rem' }}
              >
                <BookOpen size={15} />
                <span>Ver todos los cursos</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Guía rápida + aviso bancario simulado */}
        <div
          style={{
            padding: '0.8rem 1rem',
            borderRadius: '8px',
            backgroundColor: 'rgba(197, 155, 39, 0.08)',
            border: '1px solid var(--ipn-oro)',
            fontSize: '0.79rem',
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.6rem',
            lineHeight: 1.5
          }}
        >
          <Landmark size={16} color="var(--header-sub-oro)" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div>
            <strong>Requisitos para el envío:</strong> Ten a la mano tu comprobante de pago y tu identificación oficial (INE o credencial IPN) en formato <strong>PDF, JPG, JPEG o PNG</strong> (máximo 5 MB cada uno).
            <span style={{ display: 'block', marginTop: '2px', color: 'var(--text-muted)' }}>
              Aviso de prototipo académico: los datos bancarios (BBVA Convenio CIE 1849201) son simulados. No realices pagos reales.
            </span>
          </div>
        </div>
      </div>

      {/* Bloque 2: Historial de solicitudes del alumno */}
      <div className="portal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        <div>
          <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Solicitudes registradas en tu cuenta
          </h3>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
            Consulta el folio único y el estado de validación administrativa de tus trámites.
          </p>
        </div>

        {myRequests.length === 0 ? (
          <div
            style={{
              padding: '2rem 1rem',
              textAlign: 'center',
              backgroundColor: 'var(--bg-alt)',
              borderRadius: '8px',
              border: '1px dashed var(--border-color)'
            }}
          >
            <Inbox size={32} color="var(--text-muted)" style={{ margin: '0 auto 0.6rem', display: 'block' }} />
            <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--text-main)' }}>
              Aún no has enviado solicitudes de prerregistro
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.25rem 0 0 0' }}>
              Selecciona un curso arriba para generar tu primer folio SISAE-CELEX.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {myRequests.map((req) => {
              const badge = getStatusBadge(req.estado);
              const StatusIcon = badge.icon;
              const isCorrecting = correctingRequestId === req.id;

              return (
                <div
                  key={req.id}
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem',
                    minWidth: 0
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <FileText size={15} color="var(--header-sub-oro)" style={{ flexShrink: 0 }} />
                        <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '0.85rem', color: 'var(--header-sub-guinda)' }}>
                          {req.folio}
                        </span>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--text-main)', marginTop: '2px' }}>
                        {req.cursoNombre}
                      </div>
                    </div>

                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '3px 10px',
                        borderRadius: '999px',
                        backgroundColor: badge.bg,
                        color: badge.color,
                        flexShrink: 0
                      }}
                    >
                      <StatusIcon size={13} />
                      <span>{badge.label}</span>
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                      gap: '0.35rem 0.85rem',
                      fontSize: '0.8rem',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <div><strong>Idioma / Nivel:</strong> {req.idioma} · {req.nivel}</div>
                    <div><strong>Modalidad:</strong> {req.modalidad}</div>
                    <div><strong>Referencia:</strong> {req.numeroReferenciaPago}</div>
                    <div><strong>Monto:</strong> ${req.montoPago.toLocaleString('es-MX')} MXN</div>
                    <div><strong>Fecha:</strong> {req.fechaRegistro}</div>
                    {req.grupoAsignado && <div><strong>Grupo asignado:</strong> {req.grupoAsignado}</div>}
                  </div>

                  {req.observacionesAdmin && (
                    <div
                      style={{
                        padding: '0.65rem 0.8rem',
                        borderRadius: '6px',
                        backgroundColor: req.estado === 'REQUIERE_CORRECCION' ? 'var(--color-warning-bg)' : 'var(--bg-card)',
                        border: '1px solid var(--border-color)',
                        fontSize: '0.8rem',
                        color: 'var(--text-main)'
                      }}
                    >
                      <strong>Observación administrativa:</strong> {req.observacionesAdmin}
                    </div>
                  )}

                  {req.estado === 'REQUIERE_CORRECCION' && (
                    <div style={{ paddingTop: '0.25rem' }}>
                      {!isCorrecting ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCorrectingRequestId(req.id);
                            setNewReference(req.numeroReferenciaPago || '');
                            setActionFeedback(null);
                          }}
                          className="btn btn-secondary btn-sm"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        >
                          <Send size={13} />
                          <span>Actualizar referencia y reenviar a revisión</span>
                        </button>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                          <input
                            type="text"
                            value={newReference}
                            onChange={(e) => setNewReference(e.target.value.toUpperCase())}
                            placeholder="Nueva referencia BBVA"
                            className="input-field"
                            style={{ flex: '1 1 200px', minWidth: 0 }}
                          />
                          <button
                            type="button"
                            onClick={() => handleSubmitCorrection(req.id)}
                            className="btn btn-primary btn-sm"
                          >
                            Enviar corrección
                          </button>
                          <button
                            type="button"
                            onClick={() => setCorrectingRequestId(null)}
                            className="btn btn-secondary btn-sm"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
