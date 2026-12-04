import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { 
  X, 
  FileCheck2, 
  Upload, 
  CheckCircle2, 
  AlertCircle, 
  Languages, 
  User, 
  ShieldCheck,
  Landmark,
  ArrowRight,
  ArrowLeft,
  Eye,
  Trash2,
  RefreshCw,
  FileText,
  ExternalLink,
  Lock,
  Ban
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  enrollmentService,
  LANGUAGE_INACTIVE_PREREG_MESSAGE,
  validateCourseOpenForPreRegistration,
} from '../../layer2_business/enrollmentService';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import { authService } from '../../layer2_business/authService';
import { careerCatalogService } from '../../layer2_business/careerCatalogService';
import {
  buildLocalDocumentMetadata,
  computeDocumentFingerprint,
  formatFileSize,
  validateSelectedDocument,
  type SelectedDocument
} from '../../utils/documentUpload';
import logoIpn from '../../assets/logo_ipn.png';
import logoUpiicsa from '../../assets/logo_upiicsa.jpg';
import type { 
  CelexCourse, 
  AuthSession, 
  TipoAspirante, 
  CareerUPIICSA, 
  PreRegistrationRequest 
} from '../../types';

interface PreRegistrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  preSelectedCourse?: CelexCourse | null;
  courses: CelexCourse[];
  session: AuthSession;
  onSuccess: (request: PreRegistrationRequest) => void;
}

export const PreRegistrationModal: React.FC<PreRegistrationModalProps> = ({
  isOpen,
  onClose,
  preSelectedCourse,
  courses,
  session,
  onSuccess
}) => {
  const activeSession = session.isAuthenticated && session.user ? session : authService.getSession();
  const isAuthenticatedStudent = Boolean(activeSession.isAuthenticated && activeSession.user?.rol === 'ALUMNO');

  // Suscripción reactiva a cambios en el catálogo de idiomas y cursos (incluye evento storage entre pestañas)
  const [catalogVersion, setCatalogVersion] = useState(0);
  useEffect(() => {
    const unsub = enrollmentService.subscribeToPreRegistrationCatalogChanges(() => {
      setCatalogVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  // Filtrado defensivo interno: excluye siempre cursos inactivos y cursos con idioma inactivo
  const availableCourses = useMemo(() => {
    void catalogVersion;
    return courses.filter(
      (course) => course.activa && academicCatalogReader.isLanguageActive(course.idioma)
    );
  }, [courses, catalogVersion]);

  const getInitialDefaults = useCallback(() => {
    const userTipo: TipoAspirante =
      activeSession.user?.tipoAspirante ||
      (activeSession.isAuthenticated && activeSession.user?.rol === 'ALUMNO'
        ? (/^\d{10}$/.test(activeSession.user?.identificador || '') ? 'INTERNO_IPN' : 'EXTERNO')
        : 'INTERNO_IPN');
    const userBoleta =
      activeSession.user?.identificador && /^\d{10}$/.test(activeSession.user.identificador)
        ? activeSession.user.identificador
        : '';
    // No utilizar CURP como sustituto del RFC ni asignar una carrera ficticia por defecto
    const userRfc = activeSession.user?.rfc || '';
    const userNombre = activeSession.user?.nombre || '';
    const userCorreo = activeSession.user?.correo || '';
    const userTelefono = activeSession.user?.telefono || '';
    const userCarrera: CareerUPIICSA | '' = activeSession.user?.carrera || '';

    let courseId = '';
    let initialCourseError: string | null = null;

    if (preSelectedCourse) {
      const check = validateCourseOpenForPreRegistration(preSelectedCourse);
      if (check.allowed && availableCourses.some((c) => c.id === preSelectedCourse.id)) {
        courseId = preSelectedCourse.id;
      } else {
        courseId = '';
        initialCourseError = check.message || LANGUAGE_INACTIVE_PREREG_MESSAGE;
      }
    } else {
      const firstEligible = availableCourses.find(
        (course) => validateCourseOpenForPreRegistration(course).allowed
      );
      courseId = firstEligible ? firstEligible.id : '';
    }

    return {
      userTipo,
      userBoleta,
      userRfc,
      userNombre,
      userCorreo,
      userTelefono,
      userCarrera,
      courseId,
      initialCourseError
    };
  }, [activeSession.isAuthenticated, activeSession.user, preSelectedCourse, availableCourses]);

  const initialDefaults = getInitialDefaults();

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);

  // Paso 1: Tipo & Datos Personales
  const [tipoAspirante, setTipoAspirante] = useState<TipoAspirante>(initialDefaults.userTipo);
  const [boleta, setBoleta] = useState(initialDefaults.userBoleta);
  const [rfc, setRfc] = useState(initialDefaults.userRfc);
  const [nombreCompleto, setNombreCompleto] = useState(initialDefaults.userNombre);
  const [correo, setCorreo] = useState(initialDefaults.userCorreo);
  const [telefono, setTelefono] = useState(initialDefaults.userTelefono);
  const [carrera, setCarrera] = useState<CareerUPIICSA | ''>(initialDefaults.userCarrera);

  // Paso 2: Curso seleccionado
  const [selectedCourseId, setSelectedCourseId] = useState<string>(initialDefaults.courseId);

  // Paso 3: Pago y Documentos reales (sin datos residuales ni simulación)
  const [referenciaPago, setReferenciaPago] = useState('');
  const [voucherDoc, setVoucherDoc] = useState<SelectedDocument | null>(null);
  const [idDoc, setIdDoc] = useState<SelectedDocument | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [idError, setIdError] = useState<string | null>(null);
  const [isProcessingVoucher, setIsProcessingVoucher] = useState(false);
  const [isProcessingId, setIsProcessingId] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ title: string; doc: SelectedDocument } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const voucherInputRef = useRef<HTMLInputElement>(null);
  const idInputRef = useRef<HTMLInputElement>(null);
  const voucherUrlRef = useRef<string | null>(null);
  const idUrlRef = useRef<string | null>(null);
  const voucherOpRef = useRef(0);
  const idOpRef = useRef(0);
  const isMountedRef = useRef(true);
  const isOpenRef = useRef(isOpen);
  const isSubmittingRef = useRef<boolean>(false);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      voucherOpRef.current += 1;
      idOpRef.current += 1;
    };
  }, []);

  // Paso 4: Resultado
  const [createdRequest, setCreatedRequest] = useState<PreRegistrationRequest | null>(null);

  const revokeDocumentUrl = useCallback((urlRef: React.MutableRefObject<string | null>) => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  const clearPaymentAndDocuments = useCallback(() => {
    voucherOpRef.current += 1;
    idOpRef.current += 1;
    revokeDocumentUrl(voucherUrlRef);
    revokeDocumentUrl(idUrlRef);
    setIsProcessingVoucher(false);
    setIsProcessingId(false);
    setReferenciaPago('');
    setVoucherDoc(null);
    setIdDoc(null);
    setVoucherError(null);
    setIdError(null);
    setPreviewModal(null);
    setPreviewError(null);
  }, [revokeDocumentUrl]);

  const resetFormState = useCallback(() => {
    const defaults = getInitialDefaults();
    voucherOpRef.current += 1;
    idOpRef.current += 1;
    revokeDocumentUrl(voucherUrlRef);
    revokeDocumentUrl(idUrlRef);
    setStep(1);
    setErrorMessage(defaults.initialCourseError);
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    setIsProcessingVoucher(false);
    setIsProcessingId(false);
    setShowCancelConfirm(false);
    setTipoAspirante(defaults.userTipo);
    setBoleta(defaults.userBoleta);
    setRfc(defaults.userRfc);
    setNombreCompleto(defaults.userNombre);
    setCorreo(defaults.userCorreo);
    setTelefono(defaults.userTelefono);
    setCarrera(defaults.userCarrera);
    setSelectedCourseId(defaults.courseId);
    setReferenciaPago('');
    setVoucherDoc(null);
    setIdDoc(null);
    setVoucherError(null);
    setIdError(null);
    setPreviewModal(null);
    setPreviewError(null);
    setCreatedRequest(null);
  }, [getInitialDefaults, revokeDocumentUrl]);

  // Si el coordinador desactiva el idioma o el curso mientras el formulario está abierto:
  // invalida la selección, limpia referencias/documentos de pago sin archivos huérfanos,
  // conserva los datos seguros del aspirante y regresa al paso de selección cuando corresponda.
  useEffect(() => {
    if (!isOpen || step === 4 || createdRequest || !selectedCourseId) return;
    const stillListed = availableCourses.some((course) => course.id === selectedCourseId);
    const liveValidation = enrollmentService.validateCourseIdOpenForPreRegistration(selectedCourseId);
    const becameUnavailable =
      !stillListed ||
      liveValidation.code === 'LANGUAGE_INACTIVE' ||
      liveValidation.code === 'COURSE_INACTIVE' ||
      liveValidation.code === 'COURSE_NOT_FOUND';

    if (becameUnavailable) {
      setSelectedCourseId('');
      clearPaymentAndDocuments();
      if (step === 3) {
        setStep(2);
      }
      setErrorMessage(
        liveValidation.code === 'LANGUAGE_INACTIVE'
          ? LANGUAGE_INACTIVE_PREREG_MESSAGE
          : liveValidation.message || LANGUAGE_INACTIVE_PREREG_MESSAGE
      );
    }
  }, [isOpen, step, createdRequest, selectedCourseId, availableCourses, catalogVersion, clearPaymentAndDocuments]);

  // Liberar URLs temporales al desmontar el componente
  useEffect(() => {
    return () => {
      revokeDocumentUrl(voucherUrlRef);
      revokeDocumentUrl(idUrlRef);
    };
  }, [revokeDocumentUrl]);

  // Limpiar documentos si el usuario cierra sesión
  useEffect(() => {
    if (!session.isAuthenticated) {
      revokeDocumentUrl(voucherUrlRef);
      revokeDocumentUrl(idUrlRef);
      setVoucherDoc(null);
      setIdDoc(null);
      setPreviewModal(null);
    }
  }, [session.isAuthenticated, revokeDocumentUrl]);

  // Reiniciar completamente el formulario cada vez que se abre una nueva solicitud o cambia la sesión
  useEffect(() => {
    if (isOpen) {
      resetFormState();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, preSelectedCourse?.id, activeSession.isAuthenticated, activeSession.user?.id]);

  // Detectar si existen cambios capturados o documentos adjuntos en una solicitud sin finalizar
  const hasUnsavedChanges = (() => {
    if (step === 4 || createdRequest) return false;
    const defaults = getInitialDefaults();
    if (step > 1) return true;
    if (referenciaPago.trim() !== '') return true;
    if (voucherDoc !== null || idDoc !== null) return true;
    if (
      tipoAspirante !== defaults.userTipo ||
      boleta !== defaults.userBoleta ||
      rfc !== defaults.userRfc ||
      nombreCompleto !== defaults.userNombre ||
      correo !== defaults.userCorreo ||
      telefono !== defaults.userTelefono ||
      carrera !== defaults.userCarrera ||
      selectedCourseId !== defaults.courseId
    ) {
      return true;
    }
    return false;
  })();

  const handleAttemptClose = useCallback(() => {
    if (step === 4 || createdRequest) {
      resetFormState();
      onClose();
      return;
    }
    if (hasUnsavedChanges) {
      setShowCancelConfirm(true);
      return;
    }
    resetFormState();
    onClose();
  }, [step, createdRequest, hasUnsavedChanges, resetFormState, onClose]);

  const handleDiscardAndClose = () => {
    resetFormState();
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewModal) {
          setPreviewModal(null);
        } else if (showCancelConfirm) {
          setShowCancelConfirm(false);
        } else {
          handleAttemptClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, previewModal, showCancelConfirm, handleAttemptClose]);

  if (!isOpen) return null;

  const currentCourse = selectedCourseId
    ? availableCourses.find(c => c.id === selectedCourseId) || null
    : null;
  const costoFinal = tipoAspirante === 'INTERNO_IPN' ? (currentCourse?.costoInterno || 850) : (currentCourse?.costoExterno || 1450);

  const handleSelectCourse = (course: CelexCourse) => {
    const check = validateCourseOpenForPreRegistration(course);
    if (!check.allowed) {
      setErrorMessage(check.message);
      return;
    }
    if (course.id !== selectedCourseId && (referenciaPago.trim() !== '' || voucherDoc !== null)) {
      // Evitar reutilizar referencia bancaria o comprobante específico de otro curso
      voucherOpRef.current += 1;
      revokeDocumentUrl(voucherUrlRef);
      setIsProcessingVoucher(false);
      setReferenciaPago('');
      setVoucherDoc(null);
      setVoucherError(null);
      setPreviewModal(null);
    }
    setSelectedCourseId(course.id);
    setErrorMessage(null);
  };

  const handleNextStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (tipoAspirante === 'INTERNO_IPN') {
      const v = authService.validateBoleta(boleta);
      if (!v.valid) {
        setErrorMessage(v.error!);
        return;
      }
    }

    if (rfc.trim().length > 0) {
      const vr = authService.validateRfc(rfc);
      if (!vr.valid) {
        setErrorMessage(vr.error!);
        return;
      }
    } else {
      setErrorMessage('El RFC es obligatorio para el registro en CELEX.');
      return;
    }

    if (!nombreCompleto.trim()) {
      setErrorMessage('Ingresa tu nombre completo.');
      return;
    }
    if (!correo.trim() || !correo.includes('@')) {
      setErrorMessage('Ingresa un correo electrónico válido.');
      return;
    }
    if (!telefono.trim() || telefono.replace(/\D/g, '').length < 10) {
      setErrorMessage('Ingresa un teléfono móvil válido de al menos 10 dígitos.');
      return;
    }
    if (tipoAspirante === 'INTERNO_IPN' && !carrera) {
      setErrorMessage('Selecciona tu carrera o programa académico.');
      return;
    }

    setStep(2);
  };

  const handleNextStep2 = () => {
    if (!selectedCourseId || !currentCourse) {
      setErrorMessage(
        availableCourses.length === 0
          ? 'No hay cursos disponibles para nuevos prerregistros en este momento.'
          : 'Selecciona un curso disponible para continuar.'
      );
      return;
    }
    const liveValidation = enrollmentService.validateCourseIdOpenForPreRegistration(selectedCourseId);
    if (!liveValidation.allowed) {
      if (
        liveValidation.code === 'LANGUAGE_INACTIVE' ||
        liveValidation.code === 'COURSE_INACTIVE' ||
        liveValidation.code === 'COURSE_NOT_FOUND'
      ) {
        setSelectedCourseId('');
        clearPaymentAndDocuments();
      }
      setErrorMessage(liveValidation.message);
      return;
    }
    setErrorMessage(null);
    setStep(3);
  };

  const handleRealFileChange = async (type: 'voucher' | 'id', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Resetear input para permitir reseleccionar el mismo archivo tras eliminarlo
    e.target.value = '';

    // Si el usuario cancela el explorador de archivos, conservar el documento previo
    if (!file) {
      return;
    }

    // Invalidar cualquier operación asíncrona previa desde el instante de la nueva selección
    const opRef = type === 'voucher' ? voucherOpRef : idOpRef;
    const currentOp = ++opRef.current;

    const validation = validateSelectedDocument(file);
    if (!validation.valid) {
      if (type === 'voucher') {
        setIsProcessingVoucher(false);
        setVoucherError(validation.error);
      } else {
        setIsProcessingId(false);
        setIdError(validation.error);
      }
      return;
    }

    if (type === 'voucher') {
      setIsProcessingVoucher(true);
      setVoucherError(null);
    } else {
      setIsProcessingId(true);
      setIdError(null);
    }

    try {
      const fingerprint = await computeDocumentFingerprint(file, validation.typeLabel);
      if (!isMountedRef.current || !isOpenRef.current || opRef.current !== currentOp) {
        return;
      }

      if (!fingerprint.valid) {
        if (type === 'voucher') {
          setVoucherError(fingerprint.error);
        } else {
          setIdError(fingerprint.error);
        }
        return;
      }

      const newObjectUrl = URL.createObjectURL(file);
      if (!isMountedRef.current || !isOpenRef.current || opRef.current !== currentOp) {
        URL.revokeObjectURL(newObjectUrl);
        return;
      }

      const nextDoc: SelectedDocument = {
        file,
        name: file.name,
        size: file.size,
        mimeType: validation.mimeType,
        typeLabel: validation.typeLabel,
        objectUrl: newObjectUrl,
        sha256: fingerprint.sha256
      };

      if (type === 'voucher') {
        revokeDocumentUrl(voucherUrlRef);
        voucherUrlRef.current = newObjectUrl;
        setVoucherDoc(nextDoc);
        setVoucherError(null);
      } else {
        revokeDocumentUrl(idUrlRef);
        idUrlRef.current = newObjectUrl;
        setIdDoc(nextDoc);
        setIdError(null);
      }
      setErrorMessage(null);
    } finally {
      if (isMountedRef.current && opRef.current === currentOp) {
        if (type === 'voucher') {
          setIsProcessingVoucher(false);
        } else {
          setIsProcessingId(false);
        }
      }
    }
  };

  const handleRemoveDocument = (type: 'voucher' | 'id') => {
    if (type === 'voucher') {
      voucherOpRef.current += 1;
      setIsProcessingVoucher(false);
      revokeDocumentUrl(voucherUrlRef);
      setVoucherDoc(null);
      setVoucherError(null);
      if (previewModal?.doc === voucherDoc) {
        setPreviewModal(null);
      }
    } else {
      idOpRef.current += 1;
      setIsProcessingId(false);
      revokeDocumentUrl(idUrlRef);
      setIdDoc(null);
      setIdError(null);
      if (previewModal?.doc === idDoc) {
        setPreviewModal(null);
      }
    }
  };

  const handleOpenPreview = (title: string, doc: SelectedDocument) => {
    if (!doc.objectUrl) {
      setErrorMessage('No se pudo visualizar el archivo seleccionado.');
      return;
    }
    setPreviewError(null);
    setPreviewModal({ title, doc });
  };

  const handleSubmitPreRegistration = () => {
    if (isSubmittingRef.current || isSubmitting) return;
    setErrorMessage(null);

    if (isProcessingVoucher || isProcessingId) {
      setErrorMessage('Espera un momento mientras se termina de validar el archivo seleccionado.');
      return;
    }

    if (!referenciaPago.trim() || referenciaPago.trim().length < 4) {
      setErrorMessage('Captura el número de autorización o referencia impreso en tu ticket de pago.');
      return;
    }

    if (!voucherDoc) {
      setVoucherError('El comprobante bancario de pago es obligatorio.');
      setErrorMessage('Adjunta el comprobante bancario de pago (PDF, JPG, JPEG o PNG) antes de enviar.');
      return;
    }

    if (!idDoc) {
      setIdError('La identificación oficial o credencial IPN es obligatoria.');
      setErrorMessage('Adjunta tu identificación oficial o credencial IPN (PDF, JPG, JPEG o PNG) antes de enviar.');
      return;
    }

    if (!selectedCourseId) {
      clearPaymentAndDocuments();
      setStep(2);
      setErrorMessage(LANGUAGE_INACTIVE_PREREG_MESSAGE);
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    const identificador =
      isAuthenticatedStudent && activeSession.user?.identificador
        ? activeSession.user.identificador
        : tipoAspirante === 'INTERNO_IPN'
        ? boleta.trim()
        : rfc.trim().toUpperCase();

    const resolvedCarrera: CareerUPIICSA = (carrera ||
      (tipoAspirante === 'EXTERNO'
        ? 'Público Externo / Otra Institución'
        : 'Licenciatura en Ciencias de la Informática')) as CareerUPIICSA;

    // No se persisten URLs temporales blob: ni archivos completos en localStorage;
    // se envía únicamente la referencia documental local del entorno académico.
    // Capa 2 revalida el estado vigente del idioma y curso incluso si la UI estaba desactualizada.
    const result = enrollmentService.submitPreRegistration({
      aspiranteNombre: nombreCompleto.trim(),
      tipoAspirante,
      identificador,
      rfc: rfc.trim().toUpperCase(),
      correo: correo.trim().toLowerCase(),
      telefono: telefono.trim(),
      carrera: resolvedCarrera,
      cursoId: selectedCourseId,
      numeroReferenciaPago: referenciaPago.trim(),
      comprobantePagoUrl: buildLocalDocumentMetadata(voucherDoc),
      identificacionUrl: buildLocalDocumentMetadata(idDoc)
    });

    isSubmittingRef.current = false;
    setIsSubmitting(false);

    if (result.success && result.request) {
      confetti({
        particleCount: 100,
        spread: 80,
        origin: { y: 0.6 }
      });
      setCreatedRequest(result.request);
      setStep(4);
      onSuccess(result.request);
    } else {
      if (
        result.code === 'LANGUAGE_INACTIVE' ||
        result.code === 'COURSE_INACTIVE' ||
        result.code === 'COURSE_NOT_FOUND'
      ) {
        setSelectedCourseId('');
        clearPaymentAndDocuments();
        setStep(2);
      }
      setErrorMessage(result.message);
    }
  };

  return (
    <div className="modal-overlay" onClick={handleAttemptClose}>
      <div 
        className="modal-content" 
        style={{ maxWidth: '720px' }} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado con Logos Oficiales */}
        <div className="modal-header" style={{
          background: 'linear-gradient(90deg, var(--ipn-guinda) 0%, #892658 100%)',
          color: '#ffffff',
          padding: '1rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          position: 'sticky',
          top: 0,
          zIndex: 10
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.35rem',
              backgroundColor: '#ffffff',
              padding: '3px 6px',
              borderRadius: '8px',
              flexShrink: 0
            }}>
              <img src={logoIpn} alt="IPN" style={{ height: '30px', width: 'auto', objectFit: 'contain' }} />
              <div style={{ width: '1px', height: '18px', backgroundColor: '#e2e8f0' }} />
              <img src={logoUpiicsa} alt="UPIICSA" style={{ height: '30px', width: 'auto', objectFit: 'contain' }} />
            </div>
            <div style={{ minWidth: 0 }}>
              <span style={{ fontSize: '0.72rem', color: '#fed7aa', fontWeight: 700, letterSpacing: '0.04em', display: 'block' }}>
                MÓDULO CELEX UPIICSA · TRÁMITE DIGITAL
              </span>
              <h2 style={{ fontSize: 'clamp(1.05rem, 2.5vw, 1.35rem)', fontWeight: 800, marginTop: '2px', lineHeight: 1.2, color: '#ffffff' }}>
                Prerregistro de Aspirantes a Lenguas Extranjeras
              </h2>
            </div>
          </div>
          <button 
            onClick={handleAttemptClose} 
            className="btn btn-secondary btn-sm" 
            aria-label="Cerrar ventana"
            style={{ 
              borderRadius: '50%', 
              width: '40px', 
              height: '40px', 
              color: '#ffffff', 
              backgroundColor: 'rgba(255,255,255,0.2)', 
              border: 'none', 
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Stepper Visual de 4 Pasos Adaptable */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          padding: '0.75rem 1rem',
          backgroundColor: 'var(--bg-alt)',
          borderBottom: '1px solid var(--border-color)',
          fontSize: '0.78rem',
          fontWeight: 700,
          gap: '0.35rem',
          overflowX: 'auto'
        }}>
          <div style={{ color: step >= 1 ? 'var(--header-sub-guinda)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
            <span style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: step >= 1 ? 'var(--ipn-guinda)' : 'var(--border-color)', color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>1</span>
            <span>Aspirante</span>
          </div>

          <div style={{ color: step >= 2 ? 'var(--header-sub-guinda)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
            <span style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: step >= 2 ? 'var(--ipn-guinda)' : 'var(--border-color)', color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>2</span>
            <span>Curso</span>
          </div>

          <div style={{ color: step >= 3 ? 'var(--header-sub-guinda)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
            <span style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: step >= 3 ? 'var(--ipn-guinda)' : 'var(--border-color)', color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>3</span>
            <span>Pago</span>
          </div>

          <div style={{ color: step === 4 ? 'var(--color-success)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
            <span style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: step === 4 ? 'var(--color-success)' : 'var(--border-color)', color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem' }}>4</span>
            <span>Folio</span>
          </div>
        </div>

        {/* Mensaje de Error */}
        {errorMessage && (
          <div style={{
            margin: '1rem 1.75rem 0',
            padding: '0.75rem 1rem',
            backgroundColor: 'var(--color-danger-bg)',
            border: '1px solid var(--color-danger)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-danger)',
            fontSize: '0.875rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}>
            <AlertCircle size={18} />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* CUERPO DEL FORMULARIO SEGÚN PASO */}
        <div className="modal-body" style={{ padding: '1.75rem' }}>
          {/* PASO 1: DATOS PERSONALES */}
          {step === 1 && (() => {
            const lockBoleta = isAuthenticatedStudent && Boolean(initialDefaults.userBoleta);
            const lockRfc = isAuthenticatedStudent && Boolean(initialDefaults.userRfc);
            const lockNombre = isAuthenticatedStudent && Boolean(initialDefaults.userNombre);
            const lockCorreo = isAuthenticatedStudent && Boolean(initialDefaults.userCorreo);
            const lockCarrera = isAuthenticatedStudent && Boolean(initialDefaults.userCarrera);

            return (
            <form onSubmit={handleNextStep1} style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
              {isAuthenticatedStudent && (
                <div style={{
                  padding: '0.75rem 1rem',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.65rem'
                }}>
                  <ShieldCheck size={18} color="var(--color-success)" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ fontSize: '0.82rem', lineHeight: 1.45 }}>
                    <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>Identidad vinculada a tu cuenta</div>
                    <div style={{ color: 'var(--text-secondary)' }}>Los datos registrados se obtienen de tu perfil.</div>
                  </div>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                  {isAuthenticatedStudent ? 'Tipo de aspirante (asignado a tu cuenta):' : 'Selecciona tu tipo de aspirante:'}
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))', gap: '0.75rem' }}>
                  <button
                    type="button"
                    disabled={isAuthenticatedStudent && tipoAspirante !== 'INTERNO_IPN'}
                    aria-disabled={isAuthenticatedStudent}
                    onClick={() => {
                      if (isAuthenticatedStudent) return;
                      setTipoAspirante('INTERNO_IPN');
                      if (carrera === 'Público Externo / Otra Institución') setCarrera('');
                    }}
                    className={`btn ${tipoAspirante === 'INTERNO_IPN' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{
                      padding: '0.75rem',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem',
                      justifyContent: 'flex-start',
                      opacity: isAuthenticatedStudent && tipoAspirante !== 'INTERNO_IPN' ? 0.5 : 1,
                      cursor: isAuthenticatedStudent ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <User size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <div style={{ fontWeight: 700 }}>Comunidad IPN</div>
                      <div style={{ fontSize: '0.75rem', opacity: 0.9 }}>Alumnos / Egresados ($850)</div>
                      {isAuthenticatedStudent && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', marginTop: '4px', opacity: 0.92 }}>
                          {tipoAspirante === 'INTERNO_IPN' ? <><Lock size={11} /><span>Perfil asignado</span></> : <><Ban size={11} /><span>No disponible</span></>}
                        </div>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={isAuthenticatedStudent && tipoAspirante !== 'EXTERNO'}
                    aria-disabled={isAuthenticatedStudent}
                    onClick={() => {
                      if (isAuthenticatedStudent) return;
                      setTipoAspirante('EXTERNO');
                      setCarrera('Público Externo / Otra Institución');
                    }}
                    className={`btn ${tipoAspirante === 'EXTERNO' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{
                      padding: '0.75rem',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem',
                      justifyContent: 'flex-start',
                      opacity: isAuthenticatedStudent && tipoAspirante !== 'EXTERNO' ? 0.5 : 1,
                      cursor: isAuthenticatedStudent ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <div style={{ fontWeight: 700 }}>Público Externo</div>
                      <div style={{ fontSize: '0.75rem', opacity: 0.9 }}>Comunidad general ($1,450)</div>
                      {isAuthenticatedStudent && (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', marginTop: '4px', opacity: 0.92 }}>
                          {tipoAspirante === 'EXTERNO' ? <><Lock size={11} /><span>Perfil asignado</span></> : <><Ban size={11} /><span>No disponible</span></>}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              </div>

              {/* Fila 1: Boleta IPN y RFC */}
              <div className="form-row-2col">
                {tipoAspirante === 'INTERNO_IPN' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                      Número de boleta IPN *
                    </label>
                    <div style={{ position: 'relative' }}>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ej. 2023600123"
                        maxLength={10}
                        value={boleta}
                        readOnly={lockBoleta}
                        disabled={lockBoleta}
                        onChange={(e) => {
                          if (lockBoleta) return;
                          setBoleta(e.target.value.replace(/\D/g, ''));
                        }}
                        style={{
                          width: '100%',
                          paddingRight: lockBoleta ? '2.2rem' : undefined,
                          backgroundColor: lockBoleta ? 'var(--bg-alt)' : undefined
                        }}
                        required
                      />
                      {lockBoleta && (
                        <Lock size={14} color="var(--text-muted)" aria-hidden="true" style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                      )}
                    </div>
                  </div>
                )}

                <div style={{ gridColumn: tipoAspirante === 'INTERNO_IPN' ? 'auto' : '1 / -1' }}>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    RFC *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="Ej. HERA030415XX8"
                      maxLength={13}
                      value={rfc}
                      readOnly={lockRfc}
                      disabled={lockRfc}
                      onChange={(e) => {
                        if (lockRfc) return;
                        setRfc(e.target.value.toUpperCase());
                      }}
                      style={{
                        width: '100%',
                        paddingRight: lockRfc ? '2.2rem' : undefined,
                        backgroundColor: lockRfc ? 'var(--bg-alt)' : undefined
                      }}
                      required
                    />
                    {lockRfc && (
                      <Lock size={14} color="var(--text-muted)" aria-hidden="true" style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                    )}
                  </div>
                </div>
              </div>

              {/* Fila 2: Nombre Completo (Ancho Completo) */}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                  Nombre completo del aspirante *
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Nombre(s) y apellidos"
                    value={nombreCompleto}
                    readOnly={lockNombre}
                    disabled={lockNombre}
                    onChange={(e) => {
                      if (lockNombre) return;
                      setNombreCompleto(e.target.value);
                    }}
                    style={{
                      width: '100%',
                      paddingRight: lockNombre ? '2.2rem' : undefined,
                      backgroundColor: lockNombre ? 'var(--bg-alt)' : undefined
                    }}
                    required
                  />
                  {lockNombre && (
                    <Lock size={14} color="var(--text-muted)" aria-hidden="true" style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                  )}
                </div>
              </div>

              {/* Fila 3: Correo Electrónico y Teléfono */}
              <div className="form-row-2col">
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Correo electrónico *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="email"
                      className="input-field"
                      placeholder="correo@ejemplo.mx"
                      value={correo}
                      readOnly={lockCorreo}
                      disabled={lockCorreo}
                      onChange={(e) => {
                        if (lockCorreo) return;
                        setCorreo(e.target.value);
                      }}
                      style={{
                        width: '100%',
                        paddingRight: lockCorreo ? '2.2rem' : undefined,
                        backgroundColor: lockCorreo ? 'var(--bg-alt)' : undefined
                      }}
                      required
                    />
                    {lockCorreo && (
                      <Lock size={14} color="var(--text-muted)" aria-hidden="true" style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                    )}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Teléfono móvil *
                  </label>
                  <input
                    type="tel"
                    className="input-field"
                    placeholder="55 1234 5678"
                    value={telefono}
                    onChange={(e) => setTelefono(e.target.value)}
                    style={{ width: '100%' }}
                    required
                  />
                  {isAuthenticatedStudent && (
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', display: 'block', marginTop: '3px' }}>
                      Campo editable
                    </span>
                  )}
                </div>
              </div>

              {/* Fila 4: Carrera o Programa Académico (Ancho Completo) */}
              {tipoAspirante === 'INTERNO_IPN' && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                    Carrera o programa académico *
                  </label>
                  <div style={{ position: 'relative' }}>
                    <select
                      className="input-field"
                      value={carrera}
                      disabled={lockCarrera}
                      onChange={(e) => {
                        if (lockCarrera) return;
                        setCarrera(e.target.value as CareerUPIICSA);
                      }}
                      style={{
                        width: '100%',
                        paddingRight: lockCarrera ? '2.2rem' : undefined,
                        backgroundColor: lockCarrera ? 'var(--bg-alt)' : undefined
                      }}
                    >
                      <option value="">Selecciona tu carrera o programa académico</option>
                      {careerCatalogService
                        .getSelectableCareersForEdit(carrera || undefined, false)
                        .map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    {lockCarrera && (
                      <Lock size={14} color="var(--text-muted)" aria-hidden="true" style={{ position: 'absolute', right: '26px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                    )}
                  </div>
                </div>
              )}

              {isAuthenticatedStudent && (
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  Para actualizar tus datos personales autorizados, dirígete a <strong>Mi perfil</strong>.
                </p>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                <button type="submit" className="btn btn-primary btn-lg">
                  <span>Continuar a Selección de Curso</span>
                  <ArrowRight size={18} />
                </button>
              </div>
            </form>
            );
          })()}

          {/* PASO 2: SELECCIÓN DE CURSO */}
          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                  Selecciona el curso de lengua extranjera a pre-registrarte:
                </label>
                {availableCourses.length === 0 ? (
                  <div
                    role="status"
                    style={{
                      padding: '1.35rem 1rem',
                      borderRadius: 'var(--radius-md)',
                      border: '1px dashed var(--border-color)',
                      backgroundColor: 'var(--bg-alt)',
                      textAlign: 'center',
                      color: 'var(--text-secondary)',
                      fontSize: '0.88rem',
                      lineHeight: 1.5
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.3rem' }}>
                      No hay cursos disponibles para nuevos prerregistros
                    </div>
                    <div>
                      Actualmente no existen grupos activos con idioma habilitado en la oferta académica CELEX. Intenta nuevamente más tarde o consulta la convocatoria vigente.
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', maxHeight: '320px', overflowY: 'auto', paddingRight: '0.5rem' }}>
                    {availableCourses.map(course => {
                      const isSelected = course.id === selectedCourseId;
                      const eligibility = validateCourseOpenForPreRegistration(course);
                      const isFull = eligibility.code === 'COURSE_FULL';
                      const slots = eligibility.availableSlots ?? Math.max(0, course.cupoMaximo - course.cupoOcupado);
                      return (
                        <div
                          key={course.id}
                          onClick={() => !isFull && handleSelectCourse(course)}
                          style={{
                            padding: '1rem',
                            borderRadius: 'var(--radius-md)',
                            border: isSelected ? '2px solid var(--nav-active-color)' : '1px solid var(--border-color)',
                            backgroundColor: isSelected ? 'var(--ipn-guinda-glow)' : 'var(--bg-card)',
                            cursor: isFull ? 'not-allowed' : 'pointer',
                            opacity: isFull ? 0.6 : 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '1rem'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                            <div style={{
                              width: '38px',
                              height: '38px',
                              borderRadius: '8px',
                              background: isSelected ? 'var(--ipn-guinda)' : 'var(--bg-alt)',
                              color: isSelected ? '#ffffff' : 'var(--text-main)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}>
                              <Languages size={20} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                                {course.nombre}
                              </div>
                              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                {course.dias.join(', ')} • {course.horaInicio} - {course.horaFin} • {course.salonOEspacio}
                              </div>
                            </div>
                          </div>

                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <span className="badge badge-gold" style={{ fontSize: '0.75rem' }}>
                              {course.modalidad}
                            </span>
                            <div style={{ fontSize: '0.75rem', color: isFull ? 'var(--color-danger)' : 'var(--color-success)', marginTop: '0.25rem', fontWeight: 600 }}>
                              {isFull ? 'Agotado' : `${slots} lugares`}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Resumen del curso elegido */}
              {currentCourse && (
                <div style={{
                  padding: '1rem',
                  backgroundColor: 'var(--bg-alt)',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Cuota a depositar ({tipoAspirante === 'INTERNO_IPN' ? 'Alumno IPN' : 'Público Externo'}):</div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--header-sub-guinda)' }}>
                      ${costoFinal}.00 MXN
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    <div>Convenio BBVA CIE IPN: <strong>1849201</strong></div>
                    <div>Concepto: <strong>CELEX UPIICSA</strong></div>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.5rem' }}>
                <button type="button" onClick={() => setStep(1)} className="btn btn-secondary">
                  <ArrowLeft size={18} />
                  <span>Regresar</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextStep2}
                  disabled={!currentCourse || availableCourses.length === 0}
                  className="btn btn-primary btn-lg"
                  style={{
                    opacity: !currentCourse || availableCourses.length === 0 ? 0.55 : 1,
                    cursor: !currentCourse || availableCourses.length === 0 ? 'not-allowed' : 'pointer'
                  }}
                >
                  <span>Continuar a Validación de Pago</span>
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* PASO 3: PAGO Y SUBIDA DE DOCUMENTOS */}
          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              {/* Información bancaria oficial */}
              <div style={{
                padding: '1.25rem',
                backgroundColor: 'rgba(197, 155, 39, 0.1)',
                border: '1px solid var(--ipn-oro)',
                borderRadius: 'var(--radius-md)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, color: 'var(--header-sub-oro)', marginBottom: '0.4rem' }}>
                  <Landmark size={18} />
                  <span>Depósito Bancario Obligatorio (BBVA México)</span>
                </div>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Realiza tu depósito en practicaja o sucursal por la cantidad exacta de <strong>${costoFinal}.00 MXN</strong> a nombre del Instituto Politécnico Nacional (Convenio CIE <strong>1849201</strong>). Ingresa a continuación los datos de tu comprobante físico:
                </p>
                <div style={{ marginTop: '0.5rem', fontSize: '0.78rem', color: 'var(--header-sub-oro)', fontWeight: 600, display: 'flex', alignItems: 'flex-start', gap: '0.35rem', lineHeight: 1.45 }}>
                  <span>ⓘ Entorno de demostración académica. No realizar pagos reales ni adjuntar documentación personal auténtica. Utilizar únicamente archivos y datos de prueba.</span>
                </div>
              </div>

              {/* Captura de número de autorización / referencia */}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  Número de Autorización / Referencia de Pago (Impreso en el voucher) *
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder="Ej. BBVA-AUT-904128"
                  value={referenciaPago}
                  onChange={(e) => setReferenciaPago(e.target.value.toUpperCase())}
                  required
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Este número será verificado de manera manual y automatizada por la Unidad de Informática de UPIICSA.
                </span>
              </div>

              {/* Subida real del Voucher Bancario */}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  Copia Digital / Fotografía del Voucher de Pago *
                </label>
                <input
                  ref={voucherInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  style={{ display: 'none' }}
                  onChange={(e) => handleRealFileChange('voucher', e)}
                />

                {!voucherDoc ? (
                  <div style={{
                    border: `2px dashed ${voucherError ? 'var(--color-danger)' : 'var(--border-color)'}`,
                    borderRadius: 'var(--radius-md)',
                    padding: '1.25rem',
                    textAlign: 'center',
                    backgroundColor: 'var(--bg-alt)'
                  }}>
                    <Upload size={24} color="var(--portal-icon-color)" style={{ margin: '0 auto 0.5rem', display: 'block' }} />
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                      Selecciona un comprobante de pago
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.2rem', marginBottom: '0.85rem' }}>
                      PDF, JPG, JPEG o PNG · Máximo 5 MB
                    </div>
                    <button
                      type="button"
                      onClick={() => voucherInputRef.current?.click()}
                      className="btn btn-sm btn-primary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                    >
                      <Upload size={14} />
                      <span>Seleccionar archivo</span>
                    </button>
                  </div>
                ) : (
                  <div style={{
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    backgroundColor: 'var(--bg-alt)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', minWidth: 0 }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--portal-icon-bg)',
                        color: 'var(--portal-icon-color)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}>
                        <FileText size={18} />
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)', wordBreak: 'break-word' }}>
                          {voucherDoc.name}
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {voucherDoc.typeLabel} · {formatFileSize(voucherDoc.size)}
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76rem', fontWeight: 600, color: 'var(--color-success)', marginTop: '4px' }}>
                          <CheckCircle2 size={13} />
                          <span>Archivo seleccionado correctamente</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => handleOpenPreview('Vista previa: Comprobante bancario', voucherDoc)}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <Eye size={14} />
                        <span>Ver vista previa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => voucherInputRef.current?.click()}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <RefreshCw size={14} />
                        <span>Reemplazar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveDocument('voucher')}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--color-danger)' }}
                      >
                        <Trash2 size={14} />
                        <span>Eliminar</span>
                      </button>
                    </div>
                  </div>
                )}

                {voucherError && (
                  <div role="alert" style={{ marginTop: '0.4rem', fontSize: '0.78rem', color: 'var(--color-danger)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <AlertCircle size={14} style={{ flexShrink: 0 }} />
                    <span>{voucherError}</span>
                  </div>
                )}
              </div>

              {/* Subida real de Identificación Oficial */}
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                  Identificación Oficial (INE o Credencial IPN) *
                </label>
                <input
                  ref={idInputRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  style={{ display: 'none' }}
                  onChange={(e) => handleRealFileChange('id', e)}
                />

                {!idDoc ? (
                  <div style={{
                    border: `2px dashed ${idError ? 'var(--color-danger)' : 'var(--border-color)'}`,
                    borderRadius: 'var(--radius-md)',
                    padding: '1.25rem',
                    textAlign: 'center',
                    backgroundColor: 'var(--bg-alt)'
                  }}>
                    <FileText size={24} color="var(--portal-icon-color)" style={{ margin: '0 auto 0.5rem', display: 'block' }} />
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                      Selecciona un documento de identificación
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.2rem', marginBottom: '0.85rem' }}>
                      PDF, JPG, JPEG o PNG · Máximo 5 MB
                    </div>
                    <button
                      type="button"
                      onClick={() => idInputRef.current?.click()}
                      className="btn btn-sm btn-primary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                    >
                      <Upload size={14} />
                      <span>Cargar documento</span>
                    </button>
                  </div>
                ) : (
                  <div style={{
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    backgroundColor: 'var(--bg-alt)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', minWidth: 0 }}>
                      <div style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--portal-icon-bg)',
                        color: 'var(--portal-icon-color)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}>
                        <FileText size={18} />
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)', wordBreak: 'break-word' }}>
                          {idDoc.name}
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {idDoc.typeLabel} · {formatFileSize(idDoc.size)}
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.76rem', fontWeight: 600, color: 'var(--color-success)', marginTop: '4px' }}>
                          <CheckCircle2 size={13} />
                          <span>Archivo seleccionado correctamente</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => handleOpenPreview('Vista previa: Identificación oficial', idDoc)}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <Eye size={14} />
                        <span>Ver vista previa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => idInputRef.current?.click()}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                      >
                        <RefreshCw size={14} />
                        <span>Reemplazar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveDocument('id')}
                        className="btn btn-sm btn-secondary"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--color-danger)' }}
                      >
                        <Trash2 size={14} />
                        <span>Eliminar</span>
                      </button>
                    </div>
                  </div>
                )}

                {idError && (
                  <div role="alert" style={{ marginTop: '0.4rem', fontSize: '0.78rem', color: 'var(--color-danger)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <AlertCircle size={14} style={{ flexShrink: 0 }} />
                    <span>{idError}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.5rem' }}>
                <button type="button" onClick={() => setStep(2)} className="btn btn-secondary">
                  <ArrowLeft size={18} />
                  <span>Regresar</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSubmitPreRegistration}
                  className="btn btn-primary btn-lg"
                  style={{
                    fontWeight: 700,
                    opacity: isSubmitting ? 0.65 : 1,
                    cursor: isSubmitting ? 'not-allowed' : 'pointer'
                  }}
                >
                  <FileCheck2 size={18} />
                  <span>{isSubmitting ? 'Enviando solicitud...' : 'Confirmar y Enviar Pre-Registro'}</span>
                </button>
              </div>
            </div>
          )}

          {/* PASO 4: RESULTADO EXITOSO Y FOLIO */}
          {step === 4 && createdRequest && (
            <div style={{ textAlign: 'center', padding: '1rem 0' }}>
              <div style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                backgroundColor: 'var(--color-success-bg)',
                color: 'var(--color-success)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '1rem'
              }}>
                <CheckCircle2 size={36} />
              </div>

              <h3 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '0.5rem' }}>
                ¡Pre-Registro Recibido Exitosamente!
              </h3>

              <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', maxWidth: '520px', margin: '0 auto 1.5rem', lineHeight: 1.5 }}>
                Tu solicitud ha sido ingresada en la bandeja centralizada de validación del CELEX UPIICSA. Conserva tu folio de trámite oficial:
              </p>

              <div style={{
                backgroundColor: 'var(--bg-alt)',
                border: '2px solid var(--ipn-guinda)',
                borderRadius: 'var(--radius-md)',
                padding: '1.25rem',
                display: 'inline-block',
                marginBottom: '1.5rem',
                minWidth: '280px'
              }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 700 }}>FOLIO OFICIAL SISAE</div>
                <div style={{ fontSize: '1.6rem', fontWeight: 900, color: 'var(--ipn-guinda)', letterSpacing: '0.05em' }}>
                  {createdRequest.folio}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.35rem' }}>
                  Curso: <strong>{createdRequest.cursoNombre}</strong>
                </div>
              </div>

              {/* Notificaciones y Validación (Aclaración de Simulación en Prototipo Académico) */}
              <div style={{
                backgroundColor: 'var(--color-info-bg, rgba(14, 165, 233, 0.1))',
                border: '1px solid var(--color-info, #0284c7)',
                borderRadius: 'var(--radius-md)',
                padding: '1.15rem',
                textAlign: 'left',
                fontSize: '0.85rem',
                color: 'var(--text-main)',
                marginBottom: '1.75rem'
              }}>
                <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--color-info, #0284c7)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>ℹ</span> Canales de Notificación y Verificación (Simulación en Prototipo Académico):
                </div>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.825rem', margin: '0 0 0.5rem 0', lineHeight: 1.45 }}>
                  Tu solicitud y folio quedaron registrados exitosamente en la base de datos del sistema SISAE. Los siguientes canales operan en modalidad de <strong>simulación académica controlada</strong>:
                </p>
                <div style={{ paddingLeft: '0.25rem', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.825rem' }}>
                  <div>• <strong>Correo electrónico de acuse:</strong> Notificación simulada para <em>{createdRequest.correo}</em>.</div>
                  <div>• <strong>Alerta móvil por WhatsApp:</strong> Envío simulado al teléfono <em>{createdRequest.telefono}</em>.</div>
                  <div>• <strong>Validación bancaria automatizada:</strong> Conciliación simulada para el comprobante y referencia BBVA capturados.</div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', gap: '0.75rem' }}>
                <button
                  onClick={handleDiscardAndClose}
                  className="btn btn-primary btn-lg"
                >
                  Entendido y Finalizar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal nativo de vista previa para imágenes y PDF */}
      {previewModal && (
        <div
          className="modal-overlay"
          style={{ zIndex: 10040 }}
          onClick={(e) => {
            e.stopPropagation();
            setPreviewModal(null);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-preview-title"
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '760px',
              width: '100%',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              overflow: 'hidden',
              color: 'var(--text-main)'
            }}
          >
            <div style={{
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              padding: '0.9rem 1.2rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              borderBottom: '3px solid var(--ipn-oro)'
            }}>
              <div style={{ minWidth: 0 }}>
                <div id="doc-preview-title" style={{ fontWeight: 800, fontSize: '1rem', color: '#ffffff' }}>
                  {previewModal.title}
                </div>
                <div style={{ fontSize: '0.76rem', color: '#FDE68A', wordBreak: 'break-word' }}>
                  {previewModal.doc.name} · {previewModal.doc.typeLabel} · {formatFileSize(previewModal.doc.size)}
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar vista previa"
                onClick={() => setPreviewModal(null)}
                style={{ background: 'none', border: 'none', color: '#ffffff', cursor: 'pointer', padding: '4px', flexShrink: 0 }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ padding: '1rem', backgroundColor: 'var(--bg-alt)', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {previewError ? (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--color-danger)', fontSize: '0.9rem', fontWeight: 600 }}>
                  {previewError}
                </div>
              ) : previewModal.doc.typeLabel === 'PDF' ? (
                <iframe
                  src={previewModal.doc.objectUrl}
                  title={previewModal.doc.name}
                  style={{
                    width: '100%',
                    height: '60vh',
                    minHeight: '320px',
                    border: '1px solid var(--border-color)',
                    borderRadius: '6px',
                    backgroundColor: '#ffffff'
                  }}
                />
              ) : (
                <div style={{ textAlign: 'center', maxHeight: '65vh', overflow: 'auto' }}>
                  <img
                    src={previewModal.doc.objectUrl}
                    alt={previewModal.doc.name}
                    onError={() => setPreviewError('No se pudo visualizar el archivo seleccionado. Verifica que sea una imagen válida.')}
                    style={{
                      maxWidth: '100%',
                      maxHeight: '60vh',
                      objectFit: 'contain',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)'
                    }}
                  />
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
                <a
                  href={previewModal.doc.objectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', textDecoration: 'none' }}
                >
                  <ExternalLink size={14} />
                  <span>Abrir en pestaña nueva</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewModal(null)}
                  className="btn btn-primary btn-sm"
                >
                  Cerrar vista previa
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmación de cancelación cuando hay cambios sin guardar */}
      {showCancelConfirm && (
        <div
          className="modal-overlay"
          style={{ zIndex: 10050 }}
          onClick={(e) => {
            e.stopPropagation();
            setShowCancelConfirm(false);
          }}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="cancel-prereg-title"
          aria-describedby="cancel-prereg-desc"
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '440px',
              width: '100%',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '1.5rem',
              color: 'var(--text-main)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.75rem' }}>
              <AlertCircle size={22} color="var(--color-warning)" style={{ flexShrink: 0 }} />
              <h3 id="cancel-prereg-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>
                ¿Cancelar prerregistro?
              </h3>
            </div>
            <p id="cancel-prereg-desc" style={{ margin: '0 0 1.25rem 0', fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Si sales del formulario, perderás la información capturada en esta solicitud. Podrás iniciar un nuevo prerregistro posteriormente.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowCancelConfirm(false)}
                className="btn btn-secondary btn-sm"
              >
                Continuar registro
              </button>
              <button
                type="button"
                onClick={handleDiscardAndClose}
                className="btn btn-primary btn-sm"
              >
                Descartar solicitud
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
