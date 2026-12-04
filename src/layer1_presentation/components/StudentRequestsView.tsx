import React, { useState, useMemo, useEffect } from 'react';
import {
  FileText,
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Search,
  Filter,
  RotateCcw,
  Calendar,
  ArrowUpDown,
  Eye,
  X,
  BookOpen,
  CreditCard,
  FileCheck2,
  MapPin,
  UserCheck,
  Info,
  Inbox,
  ArrowRight,
  SlidersHorizontal
} from 'lucide-react';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  getMexicoCityDateKey,
  isLegacyServiceUtcFormat,
  parseInstitutionDate
} from '../../utils/dateFormatter';
import { formatMexicoCityDateTime } from '../../utils/mexicoDateTime';
import { describeStoredDocument } from '../../utils/documentUpload';
import type {
  AuthSession,
  PreRegistrationRequest,
  PreRegistrationStatus
} from '../../types';

interface StudentRequestsViewProps {
  session: AuthSession;
  requests?: PreRegistrationRequest[];
  onNavigateStudentTab?: (tab: 'prerregistro' | 'oferta') => void;
  onNavigateToPaymentTracking?: (requestId: string) => void;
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

const describeDocumentStatus = (url?: string): { status: string; attached: boolean } =>
  describeStoredDocument(url);

interface TrackerStep {
  key: string;
  label: string;
  state: 'completed' | 'current' | 'pending' | 'warning' | 'rejected';
}

const buildStatusTrackerSteps = (estado: PreRegistrationStatus): TrackerStep[] => {
  if (estado === 'RECHAZADA') {
    return [
      { key: 'REGISTRADA', label: 'Registrada', state: 'completed' },
      { key: 'EN_REVISION', label: 'En revisión', state: 'completed' },
      { key: 'RECHAZADA', label: 'Rechazada', state: 'rejected' }
    ];
  }

  if (estado === 'REQUIERE_CORRECCION') {
    return [
      { key: 'REGISTRADA', label: 'Registrada', state: 'completed' },
      { key: 'EN_REVISION', label: 'En revisión', state: 'completed' },
      { key: 'REQUIERE_CORRECCION', label: 'Requiere corrección', state: 'warning' },
      { key: 'RESOLUCION', label: 'Resolución administrativa', state: 'pending' }
    ];
  }

  if (estado === 'APROBADA') {
    return [
      { key: 'REGISTRADA', label: 'Registrada', state: 'completed' },
      { key: 'EN_REVISION', label: 'En revisión', state: 'completed' },
      { key: 'APROBADA', label: 'Aprobada', state: 'current' }
    ];
  }

  if (estado === 'EN_REVISION') {
    return [
      { key: 'REGISTRADA', label: 'Registrada', state: 'completed' },
      { key: 'EN_REVISION', label: 'En revisión', state: 'current' },
      { key: 'RESOLUCION', label: 'Resolución administrativa', state: 'pending' }
    ];
  }

  return [
    { key: 'REGISTRADA', label: 'Registrada', state: 'current' },
    { key: 'EN_REVISION', label: 'En revisión', state: 'pending' },
    { key: 'RESOLUCION', label: 'Resolución administrativa', state: 'pending' }
  ];
};

export const StudentRequestsView: React.FC<StudentRequestsViewProps> = ({
  session,
  requests: _propRequests,
  onNavigateStudentTab,
  onNavigateToPaymentTracking
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PreRegistrationStatus>('ALL');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('NEWEST');
  const [selectedRequest, setSelectedRequest] = useState<PreRegistrationRequest | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!selectedRequest) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedRequest(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRequest]);

  // Obtener exclusivamente las solicitudes del alumno autenticado desde la Capa 2
  const studentRequests = useMemo(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];
    return enrollmentService.getRequestsForAuthenticatedStudent();
  }, [session.isAuthenticated, session.user, repoVersion]);

  // Mantener sincronizado el modal de detalle si cambian los datos en el repositorio
  useEffect(() => {
    if (!selectedRequest) return;
    const result = enrollmentService.getStudentRequestDetail(selectedRequest.id);
    if (result.authorized && result.request) {
      setSelectedRequest(result.request);
    } else {
      setSelectedRequest(null);
    }
  }, [repoVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4 indicadores dinámicos calculados sobre TODAS las solicitudes del usuario (sin afectar por filtros)
  const indicators = useMemo(() => {
    const total = studentRequests.length;
    const enProceso = studentRequests.filter(
      (r) => r.estado === 'REGISTRADA' || r.estado === 'EN_REVISION'
    ).length;
    const requierenCorreccion = studentRequests.filter(
      (r) => r.estado === 'REQUIERE_CORRECCION'
    ).length;
    const aprobadas = studentRequests.filter((r) => r.estado === 'APROBADA').length;
    return { total, enProceso, requierenCorreccion, aprobadas };
  }, [studentRequests]);

  // Idiomas disponibles en las solicitudes del alumno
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
    dateFrom !== '' ||
    dateTo !== '' ||
    sortOrder !== 'NEWEST';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    setLanguageFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setSortOrder('NEWEST');
  };

  // Filtrado y ordenamiento
  const filteredRequests = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filtered = studentRequests.filter((req) => {
      if (normalizedQuery) {
        const matchesFolio = (req.folio || '').toLowerCase().includes(normalizedQuery);
        const matchesCourse = (req.cursoNombre || '').toLowerCase().includes(normalizedQuery);
        if (!matchesFolio && !matchesCourse) return false;
      }

      if (statusFilter !== 'ALL' && req.estado !== statusFilter) {
        return false;
      }

      if (languageFilter !== 'ALL' && req.idioma !== languageFilter) {
        return false;
      }

      if (dateFrom || dateTo) {
        const dateKey = getMexicoCityDateKey(req.fechaRegistro, {
          assumeUtcForNaiveServiceFormat: isLegacyServiceUtcFormat(req.id, req.fechaRegistro)
        });
        if (!dateKey) return false;
        if (dateFrom && dateKey < dateFrom) return false;
        if (dateTo && dateKey > dateTo) return false;
      }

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
  }, [studentRequests, searchQuery, statusFilter, languageFilter, dateFrom, dateTo, sortOrder]);

  const handleOpenDetails = (requestId: string) => {
    setDetailError(null);
    const result = enrollmentService.getStudentRequestDetail(requestId);
    if (!result.authorized || !result.request) {
      setDetailError(result.error || 'No fue posible consultar el detalle de la solicitud.');
      return;
    }
    setSelectedRequest(result.request);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          Mis solicitudes
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
          Consulta el estado actual, folio institucional, observaciones y detalles de tus trámites de inscripción CELEX.
        </p>
      </div>

      {/* 4 Indicadores dinámicos */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Total de solicitudes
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
              En proceso
            </span>
            <Clock size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {indicators.enProceso}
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
              Aprobadas
            </span>
            <CheckCircle2 size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success)' }}>
            {indicators.aprobadas}
          </div>
        </div>
      </div>

      {/* Mensaje de error de autorización si existiera */}
      {detailError && (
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
            <span>{detailError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDetailError(null)}
            aria-label="Cerrar aviso"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-danger)',
              cursor: 'pointer',
              padding: '0.25rem',
              display: 'inline-flex',
              alignItems: 'center'
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Contenedor visual independiente de Búsqueda y filtros */}
      {studentRequests.length > 0 && (
        <section
          aria-label="Búsqueda y filtros de solicitudes"
          className="portal-section-card"
          style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <h3 style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Búsqueda y filtros
            </h3>
            <SlidersHorizontal size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>

          {/* Fila principal: Buscador + Ordenamiento */}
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
                placeholder="Buscar por folio (ej. SISAE-CELEX-...) o nombre del curso..."
                aria-label="Buscar solicitudes por folio o curso"
                style={{ paddingLeft: '2.25rem', backgroundColor: 'var(--bg-alt)' }}
              />
            </div>

            <div style={{ position: 'relative', flex: '0 1 215px', minWidth: 0, width: '100%' }}>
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
                aria-label="Ordenar solicitudes"
                style={{ paddingLeft: '2.2rem', backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="NEWEST">Más recientes primero</option>
                <option value="OLDEST">Más antiguas primero</option>
              </select>
            </div>
          </div>

          {/* Cuadrícula responsiva de filtros */}
          <div className="requests-filters-grid">
            <div>
              <label
                htmlFor="filter-status"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Estado de solicitud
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
                  id="filter-status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'ALL' | PreRegistrationStatus)
                  }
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
                htmlFor="filter-language"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Idioma
              </label>
              <select
                id="filter-language"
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

            <div>
              <label
                htmlFor="filter-date-from"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Desde
              </label>
              <div style={{ position: 'relative' }}>
                <Calendar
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
                <input
                  id="filter-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="filter-date-to"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Hasta
              </label>
              <div style={{ position: 'relative' }}>
                <Calendar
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
                <input
                  id="filter-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                />
              </div>
            </div>
          </div>

          {/* Contador y botón limpiar filtros */}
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
                ? '1 solicitud encontrada'
                : `${filteredRequests.length} solicitudes encontradas`}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="btn btn-secondary btn-sm"
                title="Limpiar filtros"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Estado vacío: sin solicitudes registradas */}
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
              Aún no tienes solicitudes registradas
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0 0' }}>
              Explora la oferta académica disponible o inicia un nuevo trámite desde el módulo de Prerregistro.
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
        /* Estado vacío: sin coincidencias tras filtrar */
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
              No se encontraron solicitudes con los filtros aplicados
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0 0' }}>
              Intenta ajustar los criterios de búsqueda o limpia los filtros para ver todas tus solicitudes.
            </p>
          </div>
          <button
            type="button"
            onClick={clearFilters}
            className="btn btn-secondary btn-sm"
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Limpiar filtros</span>
          </button>
        </div>
      ) : (
        /* Listado de tarjetas de solicitudes */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {filteredRequests.map((req) => {
            const badge = getStatusBadge(req.estado);
            const BadgeIcon = badge.icon;
            const formattedDate = formatMexicoCityDateTime(req.fechaRegistro);
            const requestCtx = enrollmentService.getStudentRequestContext(req);
            const situationBadge =
              requestCtx.isApprovedPendingEnrollment
                ? { label: 'Pendiente de inscripción', color: 'var(--color-info)', bg: 'var(--color-info-bg)' }
                : requestCtx.consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
                ? { label: 'Inscripción histórica concluida', color: 'var(--text-secondary)', bg: 'var(--bg-alt)' }
                : requestCtx.consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA'
                ? { label: 'Inscripción confirmada', color: 'var(--color-success)', bg: 'var(--color-success-bg)' }
                : null;

            return (
              <article key={req.id} className="requests-card">
                {/* Encabezado de tarjeta: Folio a la izquierda, Estado a la derecha */}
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
                        overflowWrap: 'anywhere',
                        maxWidth: '100%'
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
                    {situationBadge && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '0.25rem 0.65rem',
                          borderRadius: '999px',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          backgroundColor: situationBadge.bg,
                          color: situationBadge.color,
                          border: '1px solid var(--border-color)',
                          flexShrink: 0
                        }}
                      >
                        {situationBadge.label}
                      </span>
                    )}
                  </div>
                </div>

                {/* Información principal */}
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                    {req.cursoNombre}
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.2rem 0 0 0' }}>
                    {req.idioma} · Nivel: {req.nivel} · Modalidad: {req.modalidad}
                  </p>
                </div>

                {/* Información complementaria */}
                <div className="requests-meta-grid">
                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Fecha y hora de registro
                    </span>
                    <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      {formattedDate}
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Cuota registrada
                    </span>
                    <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      {formatMxnCurrency(req.montoPago)}
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Referencia bancaria
                    </span>
                    <span
                      style={{
                        display: 'block',
                        fontFamily: 'monospace',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        color: 'var(--text-main)',
                        marginTop: '0.15rem',
                        overflowWrap: 'anywhere'
                      }}
                    >
                      {req.numeroReferenciaPago || 'No registrada'}
                    </span>
                  </div>
                </div>

                {/* Aviso explícito OBS-24: Aprobada administrativamente con inscripción pendiente (nunca en históricas/confirmadas) */}
                {requestCtx.isApprovedPendingEnrollment && (
                  <div
                    role="status"
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.75rem 0.9rem',
                      border: '1px solid var(--color-info)',
                      backgroundColor: 'var(--color-info-bg)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem'
                    }}
                  >
                    <Info
                      size={16}
                      style={{ color: 'var(--color-info)', flexShrink: 0, marginTop: '2px' }}
                      aria-hidden="true"
                    />
                    <div style={{ fontSize: '0.82rem', lineHeight: 1.45 }}>
                      <p style={{ margin: 0, fontWeight: 700, color: 'var(--text-main)' }}>
                        Solicitud aprobada administrativamente
                      </p>
                      <p style={{ margin: '0.2rem 0 0 0', color: 'var(--text-main)' }}>
                        Tu solicitud ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente. Una vez confirmada, podrás consultar tu curso, grupo, docente, aula y horario en Mis cursos.
                      </p>
                    </div>
                  </div>
                )}

                {/* Alerta visual de observación administrativa */}
                {req.estado === 'REQUIERE_CORRECCION' && (
                  <div
                    style={{
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.75rem 0.9rem',
                      border: '1px solid var(--color-warning)',
                      backgroundColor: 'var(--color-warning-bg)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem'
                    }}
                  >
                    <AlertTriangle
                      size={16}
                      style={{ color: 'var(--color-warning)', flexShrink: 0, marginTop: '2px' }}
                      aria-hidden="true"
                    />
                    <div style={{ fontSize: '0.82rem' }}>
                      <p style={{ margin: 0, fontWeight: 700, color: 'var(--color-warning)' }}>
                        Observación administrativa pendiente
                      </p>
                      {req.observacionesAdmin && (
                        <p style={{ margin: '0.2rem 0 0 0', color: 'var(--text-main)' }}>
                          {req.observacionesAdmin}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Acciones */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '0.25rem' }}>
                  <button
                    type="button"
                    onClick={() => handleOpenDetails(req.id)}
                    className="btn btn-primary btn-sm"
                  >
                    <Eye size={15} aria-hidden="true" />
                    <span>Consultar detalles</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal accesible de detalle de solicitud */}
      {selectedRequest && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-detail-title"
          onClick={() => setSelectedRequest(null)}
        >
          <div
            className="modal-content"
            style={{ maxWidth: 'min(760px, 100%)', minWidth: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Encabezado del modal */}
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
                    {selectedRequest.folio}
                  </span>
                  {(() => {
                    const badge = getStatusBadge(selectedRequest.estado);
                    const BadgeIcon = badge.icon;
                    const selectedCtx = enrollmentService.getStudentRequestContext(selectedRequest);
                    const detailSituation =
                      selectedCtx.isApprovedPendingEnrollment
                        ? { label: 'Pendiente de inscripción', color: 'var(--color-info)', bg: 'var(--color-info-bg)' }
                        : selectedCtx.consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
                        ? { label: 'Inscripción histórica concluida', color: 'var(--text-secondary)', bg: 'var(--bg-alt)' }
                        : selectedCtx.consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA'
                        ? { label: 'Inscripción confirmada', color: 'var(--color-success)', bg: 'var(--color-success-bg)' }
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
                        {detailSituation && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0.2rem 0.6rem',
                              borderRadius: '999px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: detailSituation.bg,
                              color: detailSituation.color,
                              border: '1px solid var(--border-color)'
                            }}
                          >
                            {detailSituation.label}
                          </span>
                        )}
                      </>
                    );
                  })()}
                </div>
                <h3
                  id="request-detail-title"
                  style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}
                >
                  {selectedRequest.cursoNombre}
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                  Registrada el {formatMexicoCityDateTime(selectedRequest.fechaRegistro)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar detalle de solicitud"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Seguimiento visual del estado actual */}
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.95rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.75rem'
                }}
              >
                <h4 style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                  Seguimiento del estado actual
                </h4>
                <div className="requests-tracker-grid">
                  {buildStatusTrackerSteps(selectedRequest.estado).map((step, index) => {
                    const isCompleted = step.state === 'completed';
                    const isCurrent = step.state === 'current';
                    const isWarning = step.state === 'warning';
                    const isRejected = step.state === 'rejected';

                    let borderColor = 'var(--border-color)';
                    let textColor = 'var(--text-muted)';
                    let bg = 'var(--bg-card)';

                    if (isCompleted) {
                      borderColor = 'var(--color-success)';
                      textColor = 'var(--color-success)';
                      bg = 'var(--color-success-bg)';
                    } else if (isCurrent) {
                      borderColor =
                        selectedRequest.estado === 'APROBADA'
                          ? 'var(--color-success)'
                          : 'var(--color-info)';
                      textColor =
                        selectedRequest.estado === 'APROBADA'
                          ? 'var(--color-success)'
                          : 'var(--color-info)';
                      bg =
                        selectedRequest.estado === 'APROBADA'
                          ? 'var(--color-success-bg)'
                          : 'var(--color-info-bg)';
                    } else if (isWarning) {
                      borderColor = 'var(--color-warning)';
                      textColor = 'var(--color-warning)';
                      bg = 'var(--color-warning-bg)';
                    } else if (isRejected) {
                      borderColor = 'var(--color-danger)';
                      textColor = 'var(--color-danger)';
                      bg = 'var(--color-danger-bg)';
                    }

                    return (
                      <div
                        key={step.key}
                        style={{
                          backgroundColor: bg,
                          border: `1px solid ${borderColor}`,
                          borderRadius: 'var(--radius-sm)',
                          padding: '0.65rem 0.75rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.6rem',
                          minWidth: 0
                        }}
                      >
                        <span
                          style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '999px',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            border: `1px solid ${borderColor}`,
                            color: textColor
                          }}
                        >
                          {index + 1}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 700, color: textColor }}>
                            {step.label}
                          </p>
                          <p style={{ margin: '0.1rem 0 0 0', fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                            {isCompleted
                              ? 'Completado'
                              : isCurrent || isWarning || isRejected
                              ? 'Estado actual'
                              : 'Pendiente'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Aviso explícito OBS-24 en detalle de solicitud (solo aprobadas sin inscripción previa) */}
              {enrollmentService.getStudentRequestContext(selectedRequest).isApprovedPendingEnrollment && (
                <section
                  role="status"
                  style={{
                    backgroundColor: 'var(--color-info-bg)',
                    border: '1px solid var(--color-info)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.55rem'
                  }}
                >
                  <Info
                    size={16}
                    style={{ color: 'var(--color-info)', flexShrink: 0, marginTop: '2px' }}
                    aria-hidden="true"
                  />
                  <div style={{ fontSize: '0.85rem', lineHeight: 1.5 }}>
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Solicitud aprobada administrativamente
                    </h4>
                    <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-main)' }}>
                      Tu solicitud ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente. Una vez confirmada, podrás consultar tu curso, grupo, docente, aula y horario en Mis cursos.
                    </p>
                  </div>
                </section>
              )}

              {/* Observaciones administrativas (pendientes o resolución definitiva, nunca pendientes falsos) */}
              {(selectedRequest.estado === 'REQUIERE_CORRECCION' ||
                (selectedRequest.estado === 'RECHAZADA' && selectedRequest.motivoRechazo) ||
                (selectedRequest.estado === 'CANCELADA' && selectedRequest.motivoCancelacion)) && (
                <section
                  style={{
                    backgroundColor:
                      selectedRequest.estado === 'REQUIERE_CORRECCION'
                        ? 'var(--color-warning-bg)'
                        : 'var(--bg-alt)',
                    border: `1px solid ${
                      selectedRequest.estado === 'REQUIERE_CORRECCION'
                        ? 'var(--color-warning)'
                        : 'var(--border-color)'
                    }`,
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.5rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <AlertTriangle
                      size={16}
                      style={{
                        color:
                          selectedRequest.estado === 'REQUIERE_CORRECCION'
                            ? 'var(--color-warning)'
                            : 'var(--text-secondary)',
                        flexShrink: 0
                      }}
                      aria-hidden="true"
                    />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {selectedRequest.estado === 'REQUIERE_CORRECCION'
                        ? 'Observación pendiente de atención'
                        : selectedRequest.estado === 'RECHAZADA'
                        ? 'Motivo de rechazo administrativo'
                        : 'Motivo de cancelación'}
                    </h4>
                  </div>
                  <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                    {selectedRequest.estado === 'REQUIERE_CORRECCION'
                      ? selectedRequest.observacionesAdmin ||
                        'Se solicitó revisión adicional de la información o comprobante registrado.'
                      : selectedRequest.estado === 'RECHAZADA'
                      ? selectedRequest.motivoRechazo
                      : selectedRequest.motivoCancelacion}
                  </p>
                  {selectedRequest.estado === 'REQUIERE_CORRECCION' && (
                    <div
                      style={{
                        paddingTop: '0.5rem',
                        borderTop: '1px solid var(--border-color)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.6rem',
                        fontSize: '0.78rem',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem' }}>
                        <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                        <span>
                          La actualización de comprobantes y el reenvío a revisión se gestionan en{' '}
                          <strong>Seguimiento de comprobantes</strong>.
                        </span>
                      </div>
                      {onNavigateToPaymentTracking && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const targetId = selectedRequest.id;
                              setSelectedRequest(null);
                              onNavigateToPaymentTracking(targetId);
                            }}
                            className="btn btn-primary btn-sm"
                          >
                            <span>Atender observaciones</span>
                            <ArrowRight size={14} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Información del curso y pago */}
              <div className="requests-detail-grid">
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <BookOpen size={16} style={{ color: 'var(--portal-icon-color)' }} aria-hidden="true" />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Datos académicos del curso
                    </h4>
                  </div>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.85rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Idioma y nivel</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedRequest.idioma} · {selectedRequest.nivel}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Modalidad</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedRequest.modalidad}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Horario solicitado</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedRequest.horarioDeseado || 'Por definir'}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <CreditCard size={16} style={{ color: 'var(--portal-icon-color)' }} aria-hidden="true" />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Información de cuota y pago
                    </h4>
                  </div>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.85rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Tipo de aspirante registrado</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedRequest.tipoAspirante === 'INTERNO_IPN'
                          ? 'Comunidad IPN'
                          : 'Público externo'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Cuota registrada</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 700, color: 'var(--text-main)' }}>
                        {formatMxnCurrency(selectedRequest.montoPago)}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Referencia bancaria</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontFamily: 'monospace', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {selectedRequest.numeroReferenciaPago || 'No registrada'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Convenio bancario</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {selectedRequest.bancoConvenio || 'No disponible'}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              {/* Estado de documentos y asignación escolar */}
              <div className="requests-detail-grid">
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem',
                    minWidth: 0,
                    maxWidth: '100%'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                    <FileCheck2 size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Estado de documentos
                    </h4>
                  </div>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem', fontSize: '0.82rem', minWidth: 0 }}>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Comprobante de pago</dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {describeDocumentStatus(selectedRequest.comprobantePagoUrl).status}
                      </dd>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        Identificación oficial / Credencial
                      </dt>
                      <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                        {describeDocumentStatus(selectedRequest.identificacionUrl).status}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.75rem',
                    minWidth: 0,
                    maxWidth: '100%'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
                    <MapPin size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Asignación escolar
                    </h4>
                  </div>
                  {(() => {
                    const selectedCtx = enrollmentService.getStudentRequestContext(selectedRequest);
                    const assignment = selectedCtx.academicAssignment;
                    const fallbackLabel =
                      assignment.source === 'NOT_AVAILABLE'
                        ? 'No disponible'
                        : assignment.source === 'ENROLLMENT_LINKED'
                        ? 'No disponible'
                        : 'Pendiente de asignación';
                    return (
                      <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.85rem', minWidth: 0 }}>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Grupo asignado</dt>
                          <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                            {assignment.grupo || fallbackLabel}
                          </dd>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Salón o aula</dt>
                          <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                            {assignment.salon || fallbackLabel}
                          </dd>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Profesor asignado</dt>
                          <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.35rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                            <UserCheck size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
                            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{assignment.profesor || fallbackLabel}</span>
                          </dd>
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Horario asignado</dt>
                          <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                            {assignment.horario || fallbackLabel}
                          </dd>
                        </div>
                        {selectedRequest.confirmadoEn && assignment.source === 'ENROLLMENT_LINKED' && (
                          <div style={{ minWidth: 0 }}>
                            <dt style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Fecha de confirmación</dt>
                            <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)', overflowWrap: 'anywhere' }}>
                              {formatMexicoCityDateTime(selectedRequest.confirmadoEn)}
                            </dd>
                          </div>
                        )}
                      </dl>
                    );
                  })()}
                </section>
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="btn btn-primary btn-sm"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
