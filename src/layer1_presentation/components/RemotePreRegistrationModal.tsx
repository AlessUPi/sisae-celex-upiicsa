// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MODAL REMOTO DE PRERREGISTRO EN LÍNEA CON STORAGE PRIVADO (FASE P1.4B)
// ============================================================================
// - Exclusivo para modo `SUPABASE_AUTH` y cuentas activas con rol `ALUMNO`.
// - Sube identificación y comprobante de pago (PDF/JPG/JPEG/PNG <= 5 MB) al
//   bucket privado `celex-prereg-docs` y ejecuta `submit_preregistration_atomic`.
// - Jamás importa `dbRepository`, `enrollmentService` ni `authService`.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  FileText,
  Landmark,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { AcademicLanguage, AuthSession, CelexCourse } from '../../types';
import {
  computeAvailableSlotsWithReservations,
  generateIdempotentKey,
  REMOTE_CLIENT_HASH_DISCLAIMER,
  REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER,
  remotePreregistrationService,
  type RemotePreregistrationService,
} from '../../layer2_business/remotePreregistrationService';
import {
  formatFileSize,
  validateSelectedDocument,
} from '../../utils/documentUpload';

export interface RemotePreRegistrationSuccessPayload {
  readonly id: string;
  readonly folio: string;
  readonly montoPago: number;
  readonly cursoNombre: string;
  readonly cursoId: string;
}

export interface RemotePreRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: AuthSession;
  courses: readonly CelexCourse[];
  activeLanguages?: readonly AcademicLanguage[];
  preSelectedCourse?: CelexCourse | null;
  enrolledCourseIds?: readonly string[];
  activeRequestCourseIds?: readonly string[];
  service?: RemotePreregistrationService;
  onSuccess?: (result: RemotePreRegistrationSuccessPayload) => void;
  onGoToRequests?: () => void;
}

export const RemotePreRegistrationModal: React.FC<RemotePreRegistrationModalProps> = ({
  isOpen,
  onClose,
  session,
  courses,
  activeLanguages,
  preSelectedCourse,
  enrolledCourseIds = [],
  activeRequestCourseIds = [],
  service = remotePreregistrationService,
  onSuccess,
  onGoToRequests,
}) => {
  const isAuthorizedStudent =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'ALUMNO';

  const activeLangNames = useMemo(() => {
    if (!activeLanguages || activeLanguages.length === 0) return null;
    return new Set(activeLanguages.filter((l) => l.activo).map((l) => l.nombre.trim().toLowerCase()));
  }, [activeLanguages]);

  const eligibleCourses = useMemo(() => {
    return courses.filter((c) => {
      if (!c.activa) return false;
      if (activeLangNames && !activeLangNames.has(c.idioma.trim().toLowerCase())) return false;
      return true;
    });
  }, [courses, activeLangNames]);

  // INC-P1.4B-004: Excluir del selector los grupos donde el alumno ya está inscrito o tiene solicitud activa
  const selectableCourses = useMemo(() => {
    return eligibleCourses.filter(
      (c) => !enrolledCourseIds.includes(c.id) && !activeRequestCourseIds.includes(c.id)
    );
  }, [eligibleCourses, enrolledCourseIds, activeRequestCourseIds]);

  const preSelectedEnrolled = Boolean(
    preSelectedCourse && enrolledCourseIds.includes(preSelectedCourse.id)
  );
  const preSelectedActiveRequest = Boolean(
    preSelectedCourse && !preSelectedEnrolled && activeRequestCourseIds.includes(preSelectedCourse.id)
  );

  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [referenciaPago, setReferenciaPago] = useState<string>('');
  const [telefonoContacto, setTelefonoContacto] = useState<string>('');
  const [identificacionFile, setIdentificacionFile] = useState<File | null>(null);
  const [comprobanteFile, setComprobanteFile] = useState<File | null>(null);
  const [idFileError, setIdFileError] = useState<string | null>(null);
  const [payFileError, setPayFileError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Clave de idempotencia estable por intento y guarda síncrona anti doble envío (INC-P1.4B-001)
  const idempotencyKeyRef = useRef<string>(generateIdempotentKey('prereg'));
  const submittingRef = useRef<boolean>(false);
  const idFileInputRef = useRef<HTMLInputElement | null>(null);
  const payFileInputRef = useRef<HTMLInputElement | null>(null);

  const resetTemporaryFormState = () => {
    idempotencyKeyRef.current = generateIdempotentKey('prereg');
    setFormError(null);
    setIdFileError(null);
    setPayFileError(null);
    setIdentificacionFile(null);
    setComprobanteFile(null);
    setReferenciaPago('');
    setTelefonoContacto(session.user?.telefono || '');
    if (idFileInputRef.current) idFileInputRef.current.value = '';
    if (payFileInputRef.current) payFileInputRef.current.value = '';
  };

  useEffect(() => {
    if (!isOpen) return;
    submittingRef.current = false;
    setSubmitting(false);
    idempotencyKeyRef.current = generateIdempotentKey('prereg');
    setFormError(null);
    setIdFileError(null);
    setPayFileError(null);
    setIdentificacionFile(null);
    setComprobanteFile(null);
    setReferenciaPago('');
    setTelefonoContacto(session.user?.telefono || '');
    if (idFileInputRef.current) idFileInputRef.current.value = '';
    if (payFileInputRef.current) payFileInputRef.current.value = '';
  }, [isOpen, preSelectedCourse?.id, session.user?.telefono]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedCourseId((prev) => {
      if (preSelectedCourse && selectableCourses.some((c) => c.id === preSelectedCourse.id)) {
        return preSelectedCourse.id;
      }
      if (prev && selectableCourses.some((c) => c.id === prev)) {
        return prev;
      }
      const firstOpen = selectableCourses.find((c) => computeAvailableSlotsWithReservations(c) > 0);
      return firstOpen?.id || selectableCourses[0]?.id || '';
    });
  }, [isOpen, preSelectedCourse, selectableCourses]);

  if (!isOpen) return null;

  const selectedCourse = selectableCourses.find((c) => c.id === selectedCourseId) || null;
  const tipoAspirante = session.user?.tipoAspirante === 'EXTERNO' ? 'EXTERNO' : 'INTERNO_IPN';
  const expectedAmount = selectedCourse
    ? tipoAspirante === 'EXTERNO'
      ? selectedCourse.costoExterno
      : selectedCourse.costoInterno
    : 0;
  const availableSlots = selectedCourse ? computeAvailableSlotsWithReservations(selectedCourse) : 0;
  const alreadyEnrolledInSelected = selectedCourse ? enrolledCourseIds.includes(selectedCourse.id) : false;
  const alreadyRequestedInSelected = selectedCourse ? activeRequestCourseIds.includes(selectedCourse.id) : false;
  const noEligibleCoursesRemaining = selectableCourses.length === 0;

  const handleSelectFile = (kind: 'identificacion' | 'comprobante', file: File | null) => {
    // Cambiar archivos o payload invalida la huella anterior -> generar nueva clave de idempotencia
    idempotencyKeyRef.current = generateIdempotentKey('prereg');
    setFormError(null);
    if (!file) {
      if (kind === 'identificacion') {
        setIdentificacionFile(null);
        setIdFileError(null);
      } else {
        setComprobanteFile(null);
        setPayFileError(null);
      }
      return;
    }

    const check = validateSelectedDocument(file);
    if (!check.valid) {
      if (kind === 'identificacion') {
        setIdentificacionFile(null);
        setIdFileError(check.error);
      } else {
        setComprobanteFile(null);
        setPayFileError(check.error);
      }
      return;
    }

    if (kind === 'identificacion') {
      setIdentificacionFile(file);
      setIdFileError(null);
    } else {
      setComprobanteFile(file);
      setPayFileError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || submitting || !isAuthorizedStudent) return;
    setFormError(null);

    if (!selectedCourse) {
      setFormError('Selecciona un grupo activo con disponibilidad.');
      return;
    }
    if (availableSlots <= 0) {
      setFormError('El grupo seleccionado no cuenta con lugares disponibles considerando inscritos y reservas.');
      return;
    }
    if (alreadyEnrolledInSelected) {
      setFormError('Ya cuentas con una inscripción activa en este grupo.');
      return;
    }
    if (alreadyRequestedInSelected) {
      setFormError('Ya tienes una solicitud activa en trámite para este grupo.');
      return;
    }
    if (!identificacionFile) {
      setIdFileError('Debes adjuntar tu identificación oficial (Credencial IPN o INE) en PDF, JPG o PNG.');
      return;
    }
    if (!comprobanteFile) {
      setPayFileError('Debes adjuntar tu comprobante de pago en PDF, JPG o PNG.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await service.submitStudentPreregistration(session, {
        cursoId: selectedCourse.id,
        horarioDeseado: `${selectedCourse.dias.join(', ')} ${selectedCourse.horaInicio} - ${selectedCourse.horaFin}`,
        numeroReferenciaPago: referenciaPago.trim(),
        identificacionFile,
        comprobanteFile,
        telefonoContacto: telefonoContacto.trim() || null,
        idempotencyKey: idempotencyKeyRef.current,
      });

      if (!res.ok) {
        setFormError(res.error);
        return;
      }

      // INC-P1.4B-001: limpiar estado temporal, notificar éxito fuera del modal y cerrar automáticamente
      const payload: RemotePreRegistrationSuccessPayload = {
        id: res.data.id,
        folio: res.data.folio,
        montoPago: res.data.montoPago,
        cursoNombre: selectedCourse.nombre,
        cursoId: selectedCourse.id,
      };
      resetTemporaryFormState();
      onSuccess?.(payload);
      onClose();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSafeClose = () => {
    if (submittingRef.current || submitting) return;
    onClose();
  };

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="remote-prereg-modal-title"
      data-testid="remote-preregistration-modal"
      onClick={handleSafeClose}
    >
      <div
        className="modal-content"
        style={{
          maxWidth: '740px',
          width: 'min(96vw, 740px)',
          maxHeight: '92vh',
          overflowY: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            backgroundColor: 'var(--ipn-guinda)',
            color: '#ffffff',
            padding: '1.15rem 1.35rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
            <FileCheck2 size={22} />
            <div>
              <h2 id="remote-prereg-modal-title" style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: '#ffffff' }}>
                Prerregistro CELEX en línea (Supabase)
              </h2>
              <div style={{ fontSize: '0.76rem', opacity: 0.9 }}>
                Almacenamiento documental privado y validación administrativa en Ventanilla
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            disabled={submitting}
            aria-label="Cerrar prerregistro remoto"
            style={{
              background: 'rgba(255,255,255,0.16)',
              border: 'none',
              color: '#ffffff',
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '1.35rem', display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          {!isAuthorizedStudent ? (
            <div
              role="alert"
              data-testid="remote-prereg-non-student-blocked"
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--color-warning)',
                borderRadius: '8px',
                padding: '1.25rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
                <Lock size={18} />
                <span>Prerregistro exclusivo para cuentas de ALUMNO</span>
              </div>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Tu sesión actual corresponde al perfil <strong>{session.user?.rol || 'invitado'}</strong>.
                Para registrar una solicitud en línea debes iniciar sesión con una cuenta activa de
                <strong> ALUMNO</strong> verificada en Supabase Auth. Tu sesión actual no ha sido modificada.
              </p>
              <div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
                  Entendido
                </button>
              </div>
            </div>
          ) : preSelectedEnrolled || preSelectedActiveRequest || noEligibleCoursesRemaining ? (
            <div
              role="status"
              data-testid="remote-prereg-duplicate-blocked"
              style={{
                backgroundColor: 'var(--color-warning-bg)',
                border: '1px solid var(--color-warning)',
                borderRadius: '10px',
                padding: '1.25rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.8rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
                <CheckCircle2 size={20} color="var(--color-warning)" />
                <span>
                  {preSelectedEnrolled
                    ? 'Ya cuentas con una inscripción activa en este grupo'
                    : preSelectedActiveRequest
                    ? 'Ya tienes una solicitud activa para este grupo'
                    : 'No hay grupos adicionales elegibles para nueva solicitud'}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {preSelectedEnrolled && preSelectedCourse
                  ? `Tu expediente ya registra una inscripción vigente en ${preSelectedCourse.nombre} (${preSelectedCourse.codigoGrupo || preSelectedCourse.subnivel}). No es necesario ni está permitido adjuntar documentos ni enviar un duplicado.`
                  : preSelectedActiveRequest && preSelectedCourse
                  ? `Ya existe una solicitud activa en seguimiento para ${preSelectedCourse.nombre} (${preSelectedCourse.codigoGrupo || preSelectedCourse.subnivel}). Consulta su estado, atiende correcciones o cancela desde Mis solicitudes antes de registrar una nueva.`
                  : 'Todos los grupos activos disponibles actualmente ya cuentan con una inscripción vigente o una solicitud en trámite registrada en tu expediente. Consulta su seguimiento desde Mis solicitudes.'}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                {onGoToRequests && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      onClose();
                      onGoToRequests();
                    }}
                  >
                    Ir a Mis solicitudes
                  </button>
                )}
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleSafeClose}>
                  Cerrar
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.05rem' }}>
              {/* 1. Identidad verificada (solo lectura desde Supabase Auth) */}
              <div
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.9rem 1rem',
                  fontSize: '0.83rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--header-title-color)', marginBottom: '0.5rem' }}>
                  <ShieldCheck size={16} color="var(--color-success)" />
                  <span>Expediente de alumno verificado en servidor</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.45rem 0.9rem', color: 'var(--text-secondary)' }}>
                  <div><strong>Nombre:</strong> {session.user?.nombre}</div>
                  <div><strong>{tipoAspirante === 'EXTERNO' ? 'RFC' : 'Boleta IPN'}:</strong> {session.user?.identificador}</div>
                  <div><strong>Tarifa:</strong> {tipoAspirante === 'EXTERNO' ? 'Público Externo' : 'Comunidad IPN'}</div>
                  <div style={{ wordBreak: 'break-word' }}><strong>Correo:</strong> {session.user?.correo}</div>
                </div>
              </div>

              {/* 2. Selección de grupo activo */}
              <div>
                <label htmlFor="remote-prereg-course" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  1. Selecciona el curso / grupo CELEX activo *
                </label>
                <select
                  id="remote-prereg-course"
                  className="input-field"
                  style={{ width: '100%' }}
                  value={selectedCourseId}
                  onChange={(e) => {
                    idempotencyKeyRef.current = generateIdempotentKey('prereg');
                    setSelectedCourseId(e.target.value);
                    setFormError(null);
                  }}
                  required
                >
                  <option value="">-- Selecciona un grupo disponible --</option>
                  {selectableCourses.map((c) => {
                    const free = computeAvailableSlotsWithReservations(c);
                    return (
                      <option key={c.id} value={c.id} disabled={free <= 0}>
                        {c.idioma} · {c.codigoGrupo || c.subnivel} — {c.nombre} ({c.dias.join('/')} {c.horaInicio}-{c.horaFin}) · {free} libre(s)
                      </option>
                    );
                  })}
                </select>

                {selectedCourse && (
                  <div
                    style={{
                      marginTop: '0.6rem',
                      padding: '0.75rem 0.95rem',
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      fontSize: '0.8rem',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                      gap: '0.5rem',
                    }}
                  >
                    <div><strong>Periodo:</strong> {selectedCourse.semestrePeriodo}</div>
                    <div><strong>Salón:</strong> {selectedCourse.salonOEspacio || 'Por asignar'}</div>
                    <div><strong>Docente:</strong> {selectedCourse.profesorNombre || 'Por asignar'}</div>
                    <div>
                      <strong>Cupo real:</strong> {selectedCourse.cupoOcupado} inscritos ·{' '}
                      {selectedCourse.reservasActivas ?? 0} en reserva ·{' '}
                      <strong style={{ color: availableSlots > 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                        {availableSlots} libre(s)
                      </strong>
                    </div>
                    <div>
                      <strong>Cuota ({tipoAspirante === 'EXTERNO' ? 'Externo' : 'IPN'}):</strong>{' '}
                      <span style={{ fontWeight: 800, color: 'var(--header-sub-guinda)' }}>
                        ${expectedAmount.toFixed(2)} MXN
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Referencia bancaria y aviso administrativo */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.85rem' }}>
                <div>
                  <label htmlFor="remote-prereg-ref" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                    2. Número de referencia de pago *
                  </label>
                  <input
                    id="remote-prereg-ref"
                    type="text"
                    className="input-field"
                    style={{ width: '100%' }}
                    placeholder="Ej. BBVA-2026-184920"
                    value={referenciaPago}
                    onChange={(e) => {
                      idempotencyKeyRef.current = generateIdempotentKey('prereg');
                      setReferenciaPago(e.target.value);
                      setFormError(null);
                    }}
                    minLength={4}
                    maxLength={50}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="remote-prereg-tel" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                    Teléfono de contacto (opcional)
                  </label>
                  <input
                    id="remote-prereg-tel"
                    type="tel"
                    className="input-field"
                    style={{ width: '100%' }}
                    placeholder="55 1234 5678"
                    value={telefonoContacto}
                    onChange={(e) => {
                      idempotencyKeyRef.current = generateIdempotentKey('prereg');
                      setTelefonoContacto(e.target.value);
                    }}
                    maxLength={50}
                  />
                </div>
              </div>

              <div
                style={{
                  backgroundColor: 'rgba(197, 155, 39, 0.09)',
                  border: '1px solid var(--ipn-oro)',
                  borderRadius: '8px',
                  padding: '0.75rem 0.95rem',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                  lineHeight: 1.45,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700, color: 'var(--header-sub-oro)', marginBottom: '0.25rem' }}>
                  <Landmark size={15} />
                  <span>Acreditación administrativa en Ventanilla</span>
                </div>
                {REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER}
              </div>

              {/* 4. Carga documental real a bucket privado celex-prereg-docs */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '0.9rem' }}>
                <div
                  style={{
                    border: `1px solid ${idFileError ? 'var(--color-danger)' : 'var(--border-color)'}`,
                    borderRadius: '8px',
                    padding: '0.85rem',
                    backgroundColor: 'var(--bg-card)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.45rem',
                  }}
                >
                  <label htmlFor="remote-prereg-id-file" style={{ fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <FileText size={15} />
                    <span>3. Identificación oficial *</span>
                  </label>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    Credencial IPN vigente o INE/Pasaporte · PDF, JPG o PNG (máx. 5 MB)
                  </span>
                  <input
                    ref={idFileInputRef}
                    id="remote-prereg-id-file"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    disabled={submitting}
                    onChange={(e) => handleSelectFile('identificacion', e.target.files?.[0] ?? null)}
                    style={{ fontSize: '0.78rem' }}
                  />
                  {identificacionFile && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--color-success)', fontWeight: 600 }}>
                      ✓ {identificacionFile.name} ({formatFileSize(identificacionFile.size)})
                    </div>
                  )}
                  {idFileError && (
                    <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--color-danger)' }}>
                      {idFileError}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    border: `1px solid ${payFileError ? 'var(--color-danger)' : 'var(--border-color)'}`,
                    borderRadius: '8px',
                    padding: '0.85rem',
                    backgroundColor: 'var(--bg-card)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.45rem',
                  }}
                >
                  <label htmlFor="remote-prereg-pay-file" style={{ fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Upload size={15} />
                    <span>4. Comprobante de pago *</span>
                  </label>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    Comprobante legible del depósito · PDF, JPG o PNG (máx. 5 MB)
                  </span>
                  <input
                    ref={payFileInputRef}
                    id="remote-prereg-pay-file"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    disabled={submitting}
                    onChange={(e) => handleSelectFile('comprobante', e.target.files?.[0] ?? null)}
                    style={{ fontSize: '0.78rem' }}
                  />
                  {comprobanteFile && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--color-success)', fontWeight: 600 }}>
                      ✓ {comprobanteFile.name} ({formatFileSize(comprobanteFile.size)})
                    </div>
                  )}
                  {payFileError && (
                    <div role="alert" style={{ fontSize: '0.75rem', color: 'var(--color-danger)' }}>
                      {payFileError}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                <strong>Privacidad y validación:</strong> {REMOTE_CLIENT_HASH_DISCLAIMER}
              </div>

              {formError && (
                <div
                  role="alert"
                  data-testid="remote-prereg-error"
                  style={{
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid var(--color-danger)',
                    color: 'var(--color-danger)',
                    borderRadius: '8px',
                    padding: '0.75rem 0.95rem',
                    fontSize: '0.84rem',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.5rem',
                  }}
                >
                  <AlertCircle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>{formError}</span>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '0.65rem',
                  flexWrap: 'wrap',
                  borderTop: '1px solid var(--border-color)',
                  paddingTop: '1rem',
                }}
              >
                <button type="button" className="btn btn-secondary" onClick={handleSafeClose} disabled={submitting}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || !selectedCourse || availableSlots <= 0 || alreadyEnrolledInSelected || alreadyRequestedInSelected}
                >
                  <FileCheck2 size={16} />
                  <span>{submitting ? 'Subiendo documentos y registrando…' : 'Enviar solicitud de prerregistro'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
