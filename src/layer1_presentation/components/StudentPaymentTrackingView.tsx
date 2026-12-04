import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  FileText,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Search,
  Filter,
  RotateCcw,
  ArrowUpDown,
  Eye,
  X,
  Upload,
  Trash2,
  FileCheck2,
  SlidersHorizontal,
  History,
  Send,
  ShieldAlert,
  Inbox,
  ArrowRight,
  BookOpen
} from 'lucide-react';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  isLegacyServiceUtcFormat,
  parseInstitutionDate
} from '../../utils/dateFormatter';
import { formatMexicoCityDateTime } from '../../utils/mexicoDateTime';
import {
  buildLocalDocumentMetadata,
  computeDocumentFingerprint,
  describeStoredDocument,
  formatFileSize,
  isSameDocumentMetadata,
  validateSelectedDocument,
  type SelectedDocument
} from '../../utils/documentUpload';
import type {
  AuthSession,
  PreRegistrationRequest,
  PreRegistrationStatus
} from '../../types';

interface StudentPaymentTrackingViewProps {
  session: AuthSession;
  focusedRequestId?: string | null;
  onConsumeFocusedRequest?: () => void;
  onNavigateStudentTab?: (tab: 'prerregistro' | 'oferta' | 'solicitudes') => void;
}

type SortOrder = 'NEWEST' | 'OLDEST';

const STATUS_LABELS: Record<PreRegistrationStatus, string> = {
  REGISTRADA: 'Registrada',
  EN_REVISION: 'En revisión',
  REQUIERE_CORRECCION: 'Requiere corrección',
  APROBADA: 'Aprobada',
  INSCRITA: 'Inscrita',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada'
};

const getStatusBadge = (estado: PreRegistrationStatus) => {
  switch (estado) {
    case 'INSCRITA':
      return {
        label: STATUS_LABELS.INSCRITA,
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
      };
    case 'APROBADA':
      return {
        label: STATUS_LABELS.APROBADA,
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
      };
    case 'CANCELADA':
      return {
        label: STATUS_LABELS.CANCELADA,
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: XCircle
      };
    case 'REQUIERE_CORRECCION':
      return {
        label: STATUS_LABELS.REQUIERE_CORRECCION,
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-bg)',
        icon: AlertTriangle
      };
    case 'RECHAZADA':
      return {
        label: STATUS_LABELS.RECHAZADA,
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: XCircle
      };
    case 'EN_REVISION':
      return {
        label: STATUS_LABELS.EN_REVISION,
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: Clock
      };
    case 'REGISTRADA':
    default:
      return {
        label: STATUS_LABELS.REGISTRADA,
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: FileText
      };
  }
};

const formatMxnCurrency = (amount?: number | null): string => {
  if (amount === undefined || amount === null || !Number.isFinite(amount)) {
    return 'No disponible';
  }
  return `$${amount.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} MXN`;
};

export const StudentPaymentTrackingView: React.FC<StudentPaymentTrackingViewProps> = ({
  session,
  focusedRequestId,
  onConsumeFocusedRequest,
  onNavigateStudentTab
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PreRegistrationStatus>('ALL');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [sortOrder, setSortOrder] = useState<SortOrder>('NEWEST');

  // Modales: consulta de detalle o atención de observaciones
  const [detailRequest, setDetailRequest] = useState<PreRegistrationRequest | null>(null);
  const [editingRequest, setEditingRequest] = useState<PreRegistrationRequest | null>(null);

  // Estado del formulario de corrección
  const [referenceInput, setReferenceInput] = useState('');
  const [voucherDoc, setVoucherDoc] = useState<SelectedDocument | null>(null);
  const [idDoc, setIdDoc] = useState<SelectedDocument | null>(null);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [idError, setIdError] = useState<string | null>(null);
  const [isProcessingVoucher, setIsProcessingVoucher] = useState(false);
  const [isProcessingId, setIsProcessingId] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmStep, setConfirmStep] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Avisos globales
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const voucherUrlRef = useRef<string | null>(null);
  const idUrlRef = useRef<string | null>(null);
  const voucherOpRef = useRef(0);
  const idOpRef = useRef(0);
  const isMountedRef = useRef(true);
  const activeEditingIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeEditingIdRef.current = editingRequest?.id ?? null;
  }, [editingRequest]);

  useEffect(() => {
    if (!session.isAuthenticated) {
      voucherOpRef.current += 1;
      idOpRef.current += 1;
      revokeUrl(voucherUrlRef);
      revokeUrl(idUrlRef);
      setIsProcessingVoucher(false);
      setIsProcessingId(false);
      setVoucherDoc(null);
      setIdDoc(null);
      setEditingRequest(null);
      setDetailRequest(null);
    }
  }, [session.isAuthenticated]);

  const revokeUrl = (ref: React.MutableRefObject<string | null>) => {
    if (ref.current) {
      URL.revokeObjectURL(ref.current);
      ref.current = null;
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => {
      isMountedRef.current = false;
      voucherOpRef.current += 1;
      idOpRef.current += 1;
      unsub();
      revokeUrl(voucherUrlRef);
      revokeUrl(idUrlRef);
    };
  }, []);

  useEffect(() => {
    if (!detailRequest && !editingRequest) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        if (editingRequest) {
          closeCorrectionModal();
        } else {
          setDetailRequest(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailRequest, editingRequest, isSubmitting]); // eslint-disable-line react-hooks/exhaustive-deps

  const studentRequests = useMemo(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];
    return enrollmentService.getRequestsForAuthenticatedStudent();
  }, [session.isAuthenticated, session.user, repoVersion]);

  // Mantener sincronizados los modales con el repositorio
  useEffect(() => {
    if (detailRequest) {
      const res = enrollmentService.getStudentRequestDetail(detailRequest.id);
      if (res.authorized && res.request) {
        setDetailRequest(res.request);
      } else {
        setDetailRequest(null);
      }
    }
    if (editingRequest) {
      const res = enrollmentService.getStudentRequestDetail(editingRequest.id);
      if (!res.authorized || !res.request || res.request.estado !== 'REQUIERE_CORRECCION') {
        closeCorrectionModal();
      } else {
        setEditingRequest(res.request);
      }
    }
  }, [repoVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apertura directa cuando se navega desde Mis solicitudes con un ID interno
  useEffect(() => {
    if (!focusedRequestId) return;
    const res = enrollmentService.getStudentRequestDetail(focusedRequestId);
    if (res.authorized && res.request) {
      if (res.request.estado === 'REQUIERE_CORRECCION') {
        openCorrectionModal(res.request);
      } else {
        setDetailRequest(res.request);
      }
    } else {
      setFeedbackError(res.error || 'No tienes autorización para consultar la solicitud seleccionada.');
    }
    onConsumeFocusedRequest?.();
  }, [focusedRequestId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4 Indicadores dinámicos sobre TODAS las solicitudes del alumno
  const indicators = useMemo(() => {
    const total = studentRequests.length;
    const enRevision = studentRequests.filter(
      (r) => r.estado === 'REGISTRADA' || r.estado === 'EN_REVISION'
    ).length;
    const requierenCorreccion = studentRequests.filter(
      (r) => r.estado === 'REQUIERE_CORRECCION'
    ).length;
    const aprobadas = studentRequests.filter((r) => r.estado === 'APROBADA').length;
    return { total, enRevision, requierenCorreccion, aprobadas };
  }, [studentRequests]);

  const availableLanguages = useMemo(() => {
    const langs = new Set<string>();
    studentRequests.forEach((r) => {
      if (r.idioma) langs.add(r.idioma);
    });
    return Array.from(langs).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [studentRequests]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL' ||
    languageFilter !== 'ALL' ||
    sortOrder !== 'NEWEST';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    setLanguageFilter('ALL');
    setSortOrder('NEWEST');
  };

  const filteredRequests = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = studentRequests.filter((req) => {
      if (query) {
        const matchesFolio = (req.folio || '').toLowerCase().includes(query);
        const matchesCourse = (req.cursoNombre || '').toLowerCase().includes(query);
        if (!matchesFolio && !matchesCourse) return false;
      }
      if (statusFilter !== 'ALL' && req.estado !== statusFilter) return false;
      if (languageFilter !== 'ALL' && req.idioma !== languageFilter) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      const timeA =
        parseInstitutionDate(a.fechaRegistro, {
          assumeUtcForNaiveServiceFormat: isLegacyServiceUtcFormat(a.id, a.fechaRegistro)
        })?.getTime() ?? 0;
      const timeB =
        parseInstitutionDate(b.fechaRegistro, {
          assumeUtcForNaiveServiceFormat: isLegacyServiceUtcFormat(b.id, b.fechaRegistro)
        })?.getTime() ?? 0;
      return sortOrder === 'NEWEST' ? timeB - timeA : timeA - timeB;
    });
  }, [studentRequests, searchQuery, statusFilter, languageFilter, sortOrder]);

  const openDetailModal = (requestId: string) => {
    setFeedbackError(null);
    const res = enrollmentService.getStudentRequestDetail(requestId);
    if (!res.authorized || !res.request) {
      setFeedbackError(res.error || 'No fue posible consultar el trámite.');
      return;
    }
    setDetailRequest(res.request);
  };

  const openCorrectionModal = (request: PreRegistrationRequest) => {
    setFeedbackError(null);
    const res = enrollmentService.getStudentRequestDetail(request.id);
    if (!res.authorized || !res.request) {
      setFeedbackError(res.error || 'Operación no autorizada.');
      return;
    }
    if (res.request.estado !== 'REQUIERE_CORRECCION') {
      setFeedbackError('Solo las solicitudes en estado "Requiere corrección" pueden modificarse.');
      return;
    }
    revokeUrl(voucherUrlRef);
    revokeUrl(idUrlRef);
    setVoucherDoc(null);
    setIdDoc(null);
    setVoucherError(null);
    setIdError(null);
    setFormError(null);
    setConfirmStep(false);
    setReferenceInput(res.request.numeroReferenciaPago || '');
    setEditingRequest(res.request);
  };

  const closeCorrectionModal = () => {
    if (isSubmitting) return;
    voucherOpRef.current += 1;
    idOpRef.current += 1;
    revokeUrl(voucherUrlRef);
    revokeUrl(idUrlRef);
    setIsProcessingVoucher(false);
    setIsProcessingId(false);
    setVoucherDoc(null);
    setIdDoc(null);
    setVoucherError(null);
    setIdError(null);
    setFormError(null);
    setConfirmStep(false);
    setEditingRequest(null);
  };

  const handleFileSelection = async (target: 'voucher' | 'id', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingRequest) {
      return;
    }

    // Invalidar de inmediato cualquier operación asíncrona anterior aunque el nuevo archivo sea inválido
    const opRef = target === 'voucher' ? voucherOpRef : idOpRef;
    const currentOp = ++opRef.current;

    const validation = validateSelectedDocument(file);
    if (!validation.valid) {
      if (target === 'voucher') {
        setIsProcessingVoucher(false);
        setVoucherError(validation.error);
      } else {
        setIsProcessingId(false);
        setIdError(validation.error);
      }
      return;
    }

    const targetRequestId = editingRequest.id;

    if (target === 'voucher') {
      setIsProcessingVoucher(true);
      setVoucherError(null);
    } else {
      setIsProcessingId(true);
      setIdError(null);
    }

    try {
      const fingerprint = await computeDocumentFingerprint(file, validation.typeLabel);
      if (
        !isMountedRef.current ||
        activeEditingIdRef.current !== targetRequestId ||
        opRef.current !== currentOp
      ) {
        return;
      }

      if (!fingerprint.valid) {
        if (target === 'voucher') {
          setVoucherError(fingerprint.error);
        } else {
          setIdError(fingerprint.error);
        }
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      if (
        !isMountedRef.current ||
        activeEditingIdRef.current !== targetRequestId ||
        opRef.current !== currentOp
      ) {
        URL.revokeObjectURL(objectUrl);
        return;
      }

      const selected: SelectedDocument = {
        file,
        name: file.name,
        size: file.size,
        mimeType: validation.mimeType,
        typeLabel: validation.typeLabel,
        objectUrl,
        sha256: fingerprint.sha256
      };

      if (target === 'voucher') {
        revokeUrl(voucherUrlRef);
        voucherUrlRef.current = objectUrl;
        setVoucherDoc(selected);
        setVoucherError(null);
      } else {
        revokeUrl(idUrlRef);
        idUrlRef.current = objectUrl;
        setIdDoc(selected);
        setIdError(null);
      }
      setFormError(null);
      setConfirmStep(false);
    } finally {
      if (isMountedRef.current && opRef.current === currentOp) {
        if (target === 'voucher') {
          setIsProcessingVoucher(false);
        } else {
          setIsProcessingId(false);
        }
      }
    }
  };

  const handleRemoveSelection = (target: 'voucher' | 'id') => {
    if (target === 'voucher') {
      voucherOpRef.current += 1;
      setIsProcessingVoucher(false);
      revokeUrl(voucherUrlRef);
      setVoucherDoc(null);
      setVoucherError(null);
    } else {
      idOpRef.current += 1;
      setIsProcessingId(false);
      revokeUrl(idUrlRef);
      setIdDoc(null);
      setIdError(null);
    }
    setConfirmStep(false);
  };

  const handlePrepareResubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRequest || isSubmitting) return;

    if (isProcessingVoucher || isProcessingId) {
      setFormError('Espera un momento mientras se termina de validar el archivo seleccionado.');
      return;
    }

    const trimmedRef = referenceInput.trim();
    const originalRef = (editingRequest.numeroReferenciaPago || '').trim();
    const refChanged = trimmedRef !== originalRef;

    if (!trimmedRef) {
      setFormError('La referencia bancaria no puede quedar vacía.');
      return;
    }
    if (refChanged && !/^[A-Za-z0-9\-_.\s]{4,60}$/.test(trimmedRef)) {
      setFormError('La referencia bancaria debe tener entre 4 y 60 caracteres válidos.');
      return;
    }

    const voucherMeta = voucherDoc ? buildLocalDocumentMetadata(voucherDoc) : undefined;
    const idMeta = idDoc ? buildLocalDocumentMetadata(idDoc) : undefined;
    const voucherChanged =
      voucherMeta !== undefined && !isSameDocumentMetadata(editingRequest.comprobantePagoUrl, voucherMeta);
    const idChanged =
      idMeta !== undefined && !isSameDocumentMetadata(editingRequest.identificacionUrl, idMeta);

    if (!voucherChanged && !idChanged && !refChanged) {
      setFormError(
        'No se detectaron cambios efectivos respecto a los documentos o referencia registrados. Realiza al menos una modificación antes de reenviar.'
      );
      return;
    }

    setFormError(null);
    setConfirmStep(true);
  };

  const handleConfirmResubmit = () => {
    if (!editingRequest || isSubmitting) return;
    setIsSubmitting(true);
    setFormError(null);

    try {
      const updatedVoucherMeta = voucherDoc ? buildLocalDocumentMetadata(voucherDoc) : undefined;
      const updatedIdMeta = idDoc ? buildLocalDocumentMetadata(idDoc) : undefined;
      const trimmedRef = referenceInput.trim();
      const refChanged = trimmedRef !== (editingRequest.numeroReferenciaPago || '').trim();

      const res = enrollmentService.resubmitCorrection(
        editingRequest.id,
        updatedVoucherMeta,
        refChanged ? trimmedRef : undefined,
        updatedIdMeta
      );

      if (!res.success) {
        setFormError(res.message);
        setConfirmStep(false);
        return;
      }

      setFeedbackSuccess(res.message);
      setFeedbackError(null);
      revokeUrl(voucherUrlRef);
      revokeUrl(idUrlRef);
      setVoucherDoc(null);
      setIdDoc(null);
      setConfirmStep(false);
      setEditingRequest(null);
    } catch {
      setFormError(
        'Ocurrió un error inesperado al procesar la corrección. Tus datos seleccionados se conservaron para que puedas reintentar.'
      );
      setConfirmStep(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          Seguimiento de comprobantes
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
          Consulta el estado documental de tus trámites, atiende observaciones administrativas y reenvía correcciones a revisión.
        </p>
      </div>

      {/* 4 Indicadores dinámicos */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Total de trámites
            </span>
            <FileText size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--text-main)' }}>
            {indicators.total}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              En revisión
            </span>
            <Clock size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {indicators.enRevision}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Requieren corrección
            </span>
            <AlertTriangle size={16} style={{ color: 'var(--color-warning)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-warning)' }}>
            {indicators.requierenCorreccion}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Solicitudes aprobadas
            </span>
            <CheckCircle2 size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success)' }}>
            {indicators.aprobadas}
          </div>
        </div>
      </div>

      {/* Avisos de éxito / error */}
      {feedbackSuccess && (
        <div
          role="status"
          style={{
            borderRadius: 'var(--radius-md)',
            padding: '0.85rem 1rem',
            border: '1px solid var(--color-success)',
            backgroundColor: 'var(--color-success-bg)',
            color: 'var(--color-success)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', fontWeight: 600 }}>
            <CheckCircle2 size={16} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span style={{ color: 'var(--text-main)' }}>{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackSuccess(null)}
            aria-label="Cerrar notificación"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-main)',
              cursor: 'pointer',
              padding: '0.25rem',
              display: 'inline-flex'
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {feedbackError && (
        <div
          role="alert"
          style={{
            borderRadius: 'var(--radius-md)',
            padding: '0.85rem 1rem',
            border: '1px solid var(--color-danger)',
            backgroundColor: 'var(--color-danger-bg)',
            color: 'var(--color-danger)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', fontWeight: 600 }}>
            <XCircle size={16} style={{ flexShrink: 0 }} aria-hidden="true" />
            <span>{feedbackError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            aria-label="Cerrar aviso"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-danger)',
              cursor: 'pointer',
              padding: '0.25rem',
              display: 'inline-flex'
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Búsqueda y filtros */}
      {studentRequests.length > 0 && (
        <section
          aria-label="Búsqueda y filtros de comprobantes"
          className="portal-section-card"
          style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <h3 style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Búsqueda y filtros
            </h3>
            <SlidersHorizontal size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>

          <div className="requests-search-row">
            <div style={{ position: 'relative', flex: '1 1 0%', minWidth: 0 }}>
              <Search
                size={16}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '0.75rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none'
                }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por folio o nombre del curso..."
                aria-label="Buscar trámites por folio o curso"
                style={{ paddingLeft: '2.25rem', backgroundColor: 'var(--bg-alt)' }}
              />
            </div>

            <div style={{ position: 'relative', minWidth: '215px' }}>
              <ArrowUpDown
                size={15}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '0.75rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none'
                }}
              />
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                aria-label="Ordenar trámites"
                style={{ paddingLeft: '2.2rem', backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="NEWEST">Más recientes primero</option>
                <option value="OLDEST">Más antiguas primero</option>
              </select>
            </div>
          </div>

          <div className="requests-detail-grid">
            <div>
              <label
                htmlFor="tracking-filter-status"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Estado del trámite
              </label>
              <div style={{ position: 'relative' }}>
                <Filter
                  size={14}
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: '0.75rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                    pointerEvents: 'none'
                  }}
                />
                <select
                  id="tracking-filter-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | PreRegistrationStatus)}
                  style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL">Todos los estados</option>
                  <option value="REGISTRADA">Registrada</option>
                  <option value="EN_REVISION">En revisión</option>
                  <option value="REQUIERE_CORRECCION">Requiere corrección</option>
                  <option value="APROBADA">Aprobada</option>
                  <option value="RECHAZADA">Rechazada</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="tracking-filter-language"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Idioma
              </label>
              <select
                id="tracking-filter-language"
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                style={{ backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="ALL">Todos los idiomas</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.65rem',
              paddingTop: '0.6rem',
              borderTop: '1px solid var(--border-color)'
            }}
          >
            <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              {filteredRequests.length === 1
                ? '1 trámite encontrado'
                : `${filteredRequests.length} trámites encontrados`}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="btn btn-secondary btn-sm"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Estados vacíos o listado de trámites */}
      {studentRequests.length === 0 ? (
        <div
          className="portal-section-card"
          style={{ textAlign: 'center', padding: '2.25rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.85rem' }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '999px',
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <Inbox size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '420px' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              No tienes trámites documentales registrados
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0 0' }}>
              Cuando registres un prerregistro podrás consultar aquí tus comprobantes y atender observaciones administrativas.
            </p>
          </div>
          {onNavigateStudentTab && (
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.65rem', marginTop: '0.35rem' }}>
              <button
                type="button"
                onClick={() => onNavigateStudentTab('prerregistro')}
                className="btn btn-primary btn-sm"
              >
                <span>Ir a Prerregistro</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateStudentTab('oferta')}
                className="btn btn-secondary btn-sm"
              >
                <BookOpen size={15} aria-hidden="true" />
                <span>Ver Oferta académica</span>
              </button>
            </div>
          )}
        </div>
      ) : filteredRequests.length === 0 ? (
        <div
          className="portal-section-card"
          style={{ textAlign: 'center', padding: '2.25rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.85rem' }}
        >
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '999px',
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <Search size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '420px' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              No se encontraron trámites con los filtros aplicados
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0 0' }}>
              Ajusta tu búsqueda o limpia los filtros para visualizar todos tus trámites.
            </p>
          </div>
          <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
            <RotateCcw size={14} aria-hidden="true" />
            <span>Limpiar filtros</span>
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {filteredRequests.map((req) => {
            const badge = getStatusBadge(req.estado);
            const BadgeIcon = badge.icon;
            const formattedDate = formatMexicoCityDateTime(req.fechaRegistro);
            const voucherInfo = describeStoredDocument(req.comprobantePagoUrl);
            const idInfo = describeStoredDocument(req.identificacionUrl);
            const historyCount = req.historialCorrecciones?.length || 0;

            return (
              <article key={req.id} className="requests-card">
                {/* Encabezado: Folio + Estado */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem', minWidth: 0 }}>
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        padding: '0.2rem 0.55rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        color: 'var(--text-main)',
                        wordBreak: 'break-word'
                      }}
                    >
                      {req.folio}
                    </span>
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        padding: '0.2rem 0.5rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--portal-icon-bg)',
                        color: 'var(--nav-active-color)'
                      }}
                    >
                      {req.idioma}
                    </span>
                    {historyCount > 0 && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '0.2rem 0.5rem',
                          borderRadius: '6px',
                          backgroundColor: 'var(--bg-alt)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        <History size={12} aria-hidden="true" />
                        <span>{historyCount} {historyCount === 1 ? 'reenvío' : 'reenvíos'}</span>
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        padding: '0.25rem 0.7rem',
                        borderRadius: '999px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        backgroundColor: badge.bg,
                        color: badge.color,
                        flexShrink: 0
                      }}
                    >
                      <BadgeIcon size={13} aria-hidden="true" />
                      <span>{badge.label}</span>
                    </span>
                    {(() => {
                      const ctx = enrollmentService.getStudentRequestContext(req);
                      if (ctx.isApprovedPendingEnrollment) {
                        return (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0.25rem 0.65rem',
                              borderRadius: '999px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: 'var(--color-info-bg)',
                              color: 'var(--color-info)',
                              border: '1px solid var(--border-color)',
                              flexShrink: 0
                            }}
                          >
                            Pendiente de inscripción
                          </span>
                        );
                      }
                      if (ctx.consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA') {
                        return (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0.25rem 0.65rem',
                              borderRadius: '999px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: 'var(--bg-alt)',
                              color: 'var(--text-secondary)',
                              border: '1px solid var(--border-color)',
                              flexShrink: 0
                            }}
                          >
                            Inscripción histórica concluida
                          </span>
                        );
                      }
                      if (ctx.consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA') {
                        return (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0.25rem 0.65rem',
                              borderRadius: '999px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: 'var(--color-success-bg)',
                              color: 'var(--color-success)',
                              border: '1px solid var(--border-color)',
                              flexShrink: 0
                            }}
                          >
                            Inscripción confirmada
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>

                {/* Curso e información del aspirante */}
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    {req.cursoNombre}
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.2rem 0 0 0' }}>
                    {req.idioma} · Nivel: {req.nivel} ·{' '}
                    {req.tipoAspirante === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Público externo'}
                  </p>
                </div>

                {/* Metadatos económicos y de fecha */}
                <div className="requests-meta-grid">
                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Fecha de registro (CDMX)
                    </span>
                    <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      {formattedDate}
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Cuota histórica registrada
                    </span>
                    <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      {formatMxnCurrency(req.montoPago)}
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Referencia bancaria
                    </span>
                    <span style={{ display: 'block', fontFamily: 'monospace', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem', overflowWrap: 'anywhere' }}>
                      {req.numeroReferenciaPago || 'No registrada'}
                    </span>
                  </div>
                </div>

                {/* Metadatos documentales */}
                <div className="requests-detail-grid">
                  <div
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.65rem 0.8rem',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.5rem',
                      minWidth: 0
                    }}
                  >
                    <FileCheck2 size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Comprobante de pago
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere', marginTop: '0.1rem' }}>
                        {voucherInfo.status}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.65rem 0.8rem',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.5rem',
                      minWidth: 0
                    }}
                  >
                    <FileCheck2 size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Identificación registrada
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere', marginTop: '0.1rem' }}>
                        {idInfo.status}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Aviso explícito OBS-24: Aprobada administrativamente con inscripción pendiente */}
                {enrollmentService.getStudentRequestContext(req).isApprovedPendingEnrollment && (
                  <div
                    role="status"
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.8rem 0.95rem',
                      border: '1px solid var(--color-info)',
                      backgroundColor: 'var(--color-info-bg)',
                      fontSize: '0.82rem',
                      lineHeight: 1.45,
                      color: 'var(--text-main)'
                    }}
                  >
                    <strong style={{ display: 'block', marginBottom: '0.2rem' }}>
                      Solicitud aprobada administrativamente
                    </strong>
                    Tu solicitud ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente. Una vez confirmada, podrás consultar tu curso, grupo, docente, aula y horario en Mis cursos.
                  </div>
                )}

                {/* Mensaje informativo según estado y observaciones */}
                {req.estado === 'REQUIERE_CORRECCION' && (
                  <div
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.8rem 0.95rem',
                      border: '1px solid var(--color-warning)',
                      backgroundColor: 'var(--color-warning-bg)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem'
                    }}
                  >
                    <AlertTriangle size={16} style={{ color: 'var(--color-warning)', flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <div style={{ fontSize: '0.82rem' }}>
                      <p style={{ margin: 0, fontWeight: 700, color: 'var(--color-warning)' }}>
                        Observación administrativa
                      </p>
                      <p style={{ margin: '0.2rem 0 0 0', color: 'var(--text-main)' }}>
                        {req.observacionesAdmin || 'Sin detalle textual registrado. Revisa tus documentos y referencia antes de reenviar.'}
                      </p>
                    </div>
                  </div>
                )}

                {req.estado !== 'REQUIERE_CORRECCION' && req.observacionesAdmin && (
                  <div
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.7rem 0.85rem',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-alt)',
                      fontSize: '0.8rem',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <strong style={{ color: 'var(--text-main)' }}>Observaciones registradas: </strong>
                    {req.observacionesAdmin}
                  </div>
                )}

                {/* Pie de tarjeta según estado */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.65rem',
                    paddingTop: '0.25rem'
                  }}
                >
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    {req.estado === 'REGISTRADA' && 'Trámite pendiente de revisión administrativa.'}
                    {req.estado === 'EN_REVISION' && 'Trámite en proceso de revisión documental.'}
                    {req.estado === 'REQUIERE_CORRECCION' && 'Puedes corregir tus datos documentales y reenviar a revisión.'}
                    {req.estado === 'APROBADA' &&
                      `Solicitud aprobada.${req.grupoAsignado ? ` Grupo asignado: ${req.grupoAsignado}.` : ''}`}
                    {req.estado === 'RECHAZADA' && 'Resolución emitida: trámite cerrado sin modificaciones directas.'}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <button
                      type="button"
                      onClick={() => openDetailModal(req.id)}
                      className="btn btn-secondary btn-sm"
                    >
                      <Eye size={14} aria-hidden="true" />
                      <span>Consultar detalles</span>
                    </button>

                    {req.estado === 'REQUIERE_CORRECCION' && (
                      <button
                        type="button"
                        onClick={() => openCorrectionModal(req)}
                        className="btn btn-primary btn-sm"
                      >
                        <Upload size={14} aria-hidden="true" />
                        <span>Atender observaciones</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal de consulta detallada e historial de correcciones */}
      {detailRequest && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tracking-detail-title"
          onClick={() => setDetailRequest(null)}
        >
          <div className="modal-content" style={{ maxWidth: 'min(720px, 100%)', minWidth: 0 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', minWidth: 0, flex: '1 1 0%' }}>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem', minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      padding: '0.2rem 0.55rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      color: 'var(--text-main)',
                      overflowWrap: 'anywhere',
                      maxWidth: '100%'
                    }}
                  >
                    {detailRequest.folio}
                  </span>
                  {(() => {
                    const badge = getStatusBadge(detailRequest.estado);
                    const BadgeIcon = badge.icon;
                    const detailCtx = enrollmentService.getStudentRequestContext(detailRequest);
                    const situationBadge =
                      detailCtx.isApprovedPendingEnrollment
                        ? {
                            label: 'Pendiente de inscripción',
                            color: 'var(--color-info)',
                            bg: 'var(--color-info-bg)'
                          }
                        : detailCtx.consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
                        ? {
                            label: 'Inscripción histórica concluida',
                            color: 'var(--text-secondary)',
                            bg: 'var(--bg-alt)'
                          }
                        : detailCtx.consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA'
                        ? {
                            label: 'Inscripción confirmada',
                            color: 'var(--color-success)',
                            bg: 'var(--color-success-bg)'
                          }
                        : null;
                    return (
                      <>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.2rem 0.65rem',
                            borderRadius: '999px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            backgroundColor: badge.bg,
                            color: badge.color
                          }}
                        >
                          <BadgeIcon size={13} aria-hidden="true" />
                          <span>{badge.label}</span>
                        </span>
                        {situationBadge && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0.2rem 0.6rem',
                              borderRadius: '999px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: situationBadge.bg,
                              color: situationBadge.color,
                              border: '1px solid var(--border-color)'
                            }}
                          >
                            {situationBadge.label}
                          </span>
                        )}
                      </>
                    );
                  })()}
                </div>
                <h3 id="tracking-detail-title" style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                  {detailRequest.cursoNombre}
                </h3>
                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Registrado el {formatMexicoCityDateTime(detailRequest.fechaRegistro)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setDetailRequest(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar detalle"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Homologación Sección 7 F.2-R3: aviso OBS-24 en modal de comprobantes (solo aprobadas sin inscripción previa) */}
              {enrollmentService.getStudentRequestContext(detailRequest).isApprovedPendingEnrollment && (
                <section
                  role="status"
                  style={{
                    backgroundColor: 'var(--color-info-bg)',
                    border: '1px solid var(--color-info)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem 1rem',
                    fontSize: '0.83rem',
                    lineHeight: 1.5,
                    color: 'var(--text-main)'
                  }}
                >
                  <strong style={{ display: 'block', marginBottom: '0.2rem' }}>
                    Solicitud aprobada administrativamente
                  </strong>
                  Tu solicitud ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente. Una vez confirmada, podrás consultar tu curso, grupo, docente, aula y horario en Mis cursos.
                </section>
              )}

              <div className="requests-detail-grid">
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem'
                  }}
                >
                  <h4 style={{ margin: '0 0 0.6rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Datos de pago y aspirante
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.84rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Tipo de aspirante</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {detailRequest.tipoAspirante === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Público externo'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Cuota histórica registrada</dt>
                      <dd style={{ margin: 0, fontWeight: 700, color: 'var(--text-main)' }}>
                        {formatMxnCurrency(detailRequest.montoPago)}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Referencia bancaria</dt>
                      <dd style={{ margin: 0, fontFamily: 'monospace', fontWeight: 600, color: 'var(--text-main)' }}>
                        {detailRequest.numeroReferenciaPago || 'No registrada'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Convenio bancario</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {detailRequest.bancoConvenio || 'No disponible'}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem'
                  }}
                >
                  <h4 style={{ margin: '0 0 0.6rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Estado documental (solo metadatos)
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.82rem' }}>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Comprobante de pago</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {describeStoredDocument(detailRequest.comprobantePagoUrl).status}
                      </dd>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Identificación</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {describeStoredDocument(detailRequest.identificacionUrl).status}
                      </dd>
                    </div>
                    {detailRequest.fechaReenvio && (
                      <div>
                        <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Último reenvío registrado</dt>
                        <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                          {formatMexicoCityDateTime(detailRequest.fechaReenvio)}
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>
              </div>

              {detailRequest.observacionesAdmin && (
                <section
                  style={{
                    backgroundColor:
                      detailRequest.estado === 'REQUIERE_CORRECCION'
                        ? 'var(--color-warning-bg)'
                        : 'var(--bg-alt)',
                    border: `1px solid ${
                      detailRequest.estado === 'REQUIERE_CORRECCION'
                        ? 'var(--color-warning)'
                        : 'var(--border-color)'
                    }`,
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem'
                  }}
                >
                  <h4 style={{ margin: '0 0 0.35rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Observaciones administrativas
                  </h4>
                  <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-main)' }}>
                    {detailRequest.observacionesAdmin}
                  </p>
                </section>
              )}

              {/* Historial de correcciones reales del prototipo */}
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.9rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <History size={16} style={{ color: 'var(--portal-icon-color)' }} aria-hidden="true" />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Historial de correcciones
                    </h4>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    Persistencia local del prototipo
                  </span>
                </div>

                {!detailRequest.historialCorrecciones || detailRequest.historialCorrecciones.length === 0 ? (
                  <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    No se han registrado reenvíos de corrección para esta solicitud.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                    {detailRequest.historialCorrecciones.map((entry) => (
                      <div
                        key={entry.id}
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          border: '1px solid var(--border-color)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '0.65rem 0.8rem',
                          fontSize: '0.8rem'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.35rem', fontWeight: 700, color: 'var(--text-main)' }}>
                          <span>{formatMexicoCityDateTime(entry.fechaReenvio)}</span>
                          <span>
                            {STATUS_LABELS[entry.estadoAnterior]} → {STATUS_LABELS[entry.estadoPosterior]}
                          </span>
                        </div>
                        <div style={{ marginTop: '0.25rem', color: 'var(--text-secondary)' }}>
                          <strong>Campos corregidos:</strong> {entry.camposCorregidos.join(', ')}
                        </div>
                        {entry.observacionAtendida && (
                          <div style={{ marginTop: '0.2rem', color: 'var(--text-muted)' }}>
                            <strong>Observación atendida:</strong> {entry.observacionAtendida}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            <div className="modal-footer">
              {detailRequest.estado === 'REQUIERE_CORRECCION' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = detailRequest;
                    setDetailRequest(null);
                    openCorrectionModal(target);
                  }}
                  className="btn btn-primary btn-sm"
                >
                  <Upload size={14} aria-hidden="true" />
                  <span>Atender observaciones</span>
                </button>
              )}
              <button type="button" onClick={() => setDetailRequest(null)} className="btn btn-secondary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de atención de observaciones y corrección documental */}
      {editingRequest && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="correction-modal-title"
          onClick={closeCorrectionModal}
        >
          <div className="modal-content" style={{ maxWidth: 'min(720px, 100%)', minWidth: 0 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '1rem' }}>
              <div>
                <span
                  style={{
                    fontFamily: 'monospace',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '0.2rem 0.55rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-main)'
                  }}
                >
                  {editingRequest.folio}
                </span>
                <h3 id="correction-modal-title" style={{ margin: '0.45rem 0 0 0', fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  Atender observaciones · {editingRequest.cursoNombre}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeCorrectionModal}
                disabled={isSubmitting}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar formulario de corrección"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handlePrepareResubmit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {/* Observación administrativa original */}
                <div
                  style={{
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem 1rem',
                    border: '1px solid var(--color-warning)',
                    backgroundColor: 'var(--color-warning-bg)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-warning)' }}>
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>Observación administrativa a atender</span>
                  </div>
                  <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-main)' }}>
                    {editingRequest.observacionesAdmin || 'Verifica tus documentos y referencia bancaria antes de reenviar.'}
                  </p>
                </div>

                {/* Referencia bancaria */}
                <div>
                  <label
                    htmlFor="correction-reference"
                    style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.35rem' }}
                  >
                    Referencia bancaria
                  </label>
                  <input
                    id="correction-reference"
                    type="text"
                    value={referenceInput}
                    onChange={(e) => {
                      setReferenceInput(e.target.value);
                      setFormError(null);
                      setConfirmStep(false);
                    }}
                    disabled={isSubmitting}
                    placeholder="Ej. BBVA-CIE-849201"
                    style={{ fontFamily: 'monospace' }}
                  />
                  <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                    Registrada anteriormente: {editingRequest.numeroReferenciaPago || 'No registrada'}
                  </span>
                </div>

                {/* Sustitución de comprobante de pago */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Comprobante de pago (PDF, JPG, JPEG o PNG · máx. 5 MB)
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                        Actual: {describeStoredDocument(editingRequest.comprobantePagoUrl).status}
                      </div>
                    </div>

                    <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={14} aria-hidden="true" />
                      <span>{voucherDoc ? 'Cambiar archivo' : 'Seleccionar nuevo archivo'}</span>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        onChange={(e) => handleFileSelection('voucher', e)}
                        disabled={isSubmitting}
                        style={{ display: 'none' }}
                      />
                    </label>
                  </div>

                  {voucherError && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-danger)', fontWeight: 600 }}>
                      {voucherError}
                    </div>
                  )}

                  {voucherDoc && (
                    <div
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-color)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '0.75rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-main)' }}>
                          <strong>Nuevo archivo:</strong> {voucherDoc.name} ({formatFileSize(voucherDoc.size)} · {voucherDoc.typeLabel})
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveSelection('voucher')}
                          disabled={isSubmitting}
                          className="btn btn-secondary btn-sm"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>Retirar</span>
                        </button>
                      </div>
                      {voucherDoc.typeLabel === 'PDF' ? (
                        <iframe
                          src={voucherDoc.objectUrl}
                          title={`Vista previa de ${voucherDoc.name}`}
                          style={{ width: '100%', height: '180px', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                        />
                      ) : (
                        <img
                          src={voucherDoc.objectUrl}
                          alt={`Vista previa de ${voucherDoc.name}`}
                          style={{ maxHeight: '180px', maxWidth: '100%', objectFit: 'contain', borderRadius: '6px', border: '1px solid var(--border-color)' }}
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Sustitución de identificación */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                        Identificación institucional u oficial (PDF, JPG, JPEG o PNG · máx. 5 MB)
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                        Actual: {describeStoredDocument(editingRequest.identificacionUrl).status}
                      </div>
                    </div>

                    <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={14} aria-hidden="true" />
                      <span>{idDoc ? 'Cambiar archivo' : 'Seleccionar nuevo archivo'}</span>
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        onChange={(e) => handleFileSelection('id', e)}
                        disabled={isSubmitting}
                        style={{ display: 'none' }}
                      />
                    </label>
                  </div>

                  {idError && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--color-danger)', fontWeight: 600 }}>
                      {idError}
                    </div>
                  )}

                  {idDoc && (
                    <div
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        border: '1px solid var(--border-color)',
                        borderRadius: 'var(--radius-sm)',
                        padding: '0.75rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-main)' }}>
                          <strong>Nuevo archivo:</strong> {idDoc.name} ({formatFileSize(idDoc.size)} · {idDoc.typeLabel})
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveSelection('id')}
                          disabled={isSubmitting}
                          className="btn btn-secondary btn-sm"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>Retirar</span>
                        </button>
                      </div>
                      {idDoc.typeLabel === 'PDF' ? (
                        <iframe
                          src={idDoc.objectUrl}
                          title={`Vista previa de ${idDoc.name}`}
                          style={{ width: '100%', height: '180px', border: '1px solid var(--border-color)', borderRadius: '6px' }}
                        />
                      ) : (
                        <img
                          src={idDoc.objectUrl}
                          alt={`Vista previa de ${idDoc.name}`}
                          style={{ maxHeight: '180px', maxWidth: '100%', objectFit: 'contain', borderRadius: '6px', border: '1px solid var(--border-color)' }}
                        />
                      )}
                    </div>
                  )}
                </div>

                <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Nota del prototipo: los archivos seleccionados se validan localmente y se registra únicamente su referencia de metadatos (sin carga remota ni almacenamiento binario en el navegador).
                </p>

                {formError && (
                  <div
                    role="alert"
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.75rem 0.9rem',
                      border: '1px solid var(--color-danger)',
                      backgroundColor: 'var(--color-danger-bg)',
                      color: 'var(--color-danger)',
                      fontSize: '0.82rem',
                      fontWeight: 600
                    }}
                  >
                    {formError}
                  </div>
                )}

                {/* Confirmación explícita antes de reenviar */}
                {confirmStep && (
                  <div
                    role="region"
                    aria-label="Confirmación de reenvío"
                    style={{
                      borderRadius: 'var(--radius-md)',
                      padding: '0.9rem 1rem',
                      border: '1px solid var(--ipn-guinda)',
                      backgroundColor: 'var(--portal-icon-bg)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.45rem'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.85rem', fontWeight: 700, color: 'var(--nav-active-color)' }}>
                      <ShieldAlert size={16} aria-hidden="true" />
                      <span>Confirma el reenvío de tu corrección</span>
                    </div>
                    <ul style={{ margin: '0.2rem 0 0 1.1rem', padding: 0, fontSize: '0.8rem', color: 'var(--text-main)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                      <li>Se conservará tu folio original (<strong>{editingRequest.folio}</strong>).</li>
                      <li>La solicitud regresará a estado <strong>En revisión</strong>.</li>
                      <li>No podrás realizar nuevas modificaciones hasta que exista otra observación administrativa.</li>
                    </ul>
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  onClick={closeCorrectionModal}
                  disabled={isSubmitting}
                  className="btn btn-secondary btn-sm"
                >
                  Cancelar
                </button>

                {!confirmStep ? (
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="btn btn-primary btn-sm"
                  >
                    <Send size={14} aria-hidden="true" />
                    <span>Continuar al reenvío</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleConfirmResubmit}
                    disabled={isSubmitting}
                    className="btn btn-primary btn-sm"
                  >
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>{isSubmitting ? 'Reenviando...' : 'Confirmar y reenviar a revisión'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
