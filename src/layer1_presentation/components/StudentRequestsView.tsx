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
  ArrowRight
} from 'lucide-react';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  formatDateTimeMexicoCity,
  getMexicoCityDateKey,
  isLegacyServiceUtcFormat,
  parseInstitutionDate
} from '../../utils/dateFormatter';
import type {
  AuthSession,
  PreRegistrationRequest,
  PreRegistrationStatus
} from '../../types';

interface StudentRequestsViewProps {
  session: AuthSession;
  requests?: PreRegistrationRequest[];
  onNavigateStudentTab?: (tab: 'prerregistro' | 'oferta') => void;
}

type SortOrder = 'NEWEST' | 'OLDEST';

const STATUS_LABELS: Record<PreRegistrationStatus, string> = {
  REGISTRADA: 'Registrada',
  EN_REVISION: 'En revisión',
  REQUIERE_CORRECCION: 'Requiere corrección',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada'
};

const getStatusBadge = (estado: PreRegistrationStatus) => {
  switch (estado) {
    case 'APROBADA':
      return {
        label: STATUS_LABELS.APROBADA,
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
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

const formatMxnCurrency = (amount: number): string => {
  if (!Number.isFinite(amount)) return '$0.00 MXN';
  return `$${amount.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} MXN`;
};

const describeDocumentStatus = (url?: string): { status: string; attached: boolean } => {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { status: 'No adjuntado', attached: false };
  }
  if (trimmed.startsWith('archivo-local://')) {
    const rawName = trimmed.slice('archivo-local://'.length);
    try {
      const decoded = decodeURIComponent(rawName);
      return {
        status: `Adjunto en sesión local: ${decoded} (referencia temporal sin almacenamiento remoto)`,
        attached: true
      };
    } catch {
      return {
        status: `Adjunto en sesión local: ${rawName} (referencia temporal sin almacenamiento remoto)`,
        attached: true
      };
    }
  }
  return {
    status: 'Documento registrado en el expediente de solicitud',
    attached: true
  };
};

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
      { key: 'APROBADA', label: 'Aprobada', state: 'pending' }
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
      { key: 'APROBADA', label: 'Aprobada', state: 'pending' }
    ];
  }

  return [
    { key: 'REGISTRADA', label: 'Registrada', state: 'current' },
    { key: 'EN_REVISION', label: 'En revisión', state: 'pending' },
    { key: 'APROBADA', label: 'Aprobada', state: 'pending' }
  ];
};

export const StudentRequestsView: React.FC<StudentRequestsViewProps> = ({
  session,
  requests: _propRequests,
  onNavigateStudentTab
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
    dateTo !== '';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    setLanguageFilter('ALL');
    setDateFrom('');
    setDateTo('');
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
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-main)' }}>
            Mis solicitudes
          </h2>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Consulta el estado actual, folio institucional, observaciones y detalles de tus trámites de inscripción CELEX.
          </p>
        </div>
      </div>

      {/* 4 Indicadores dinámicos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          className="rounded-xl p-4 border transition-colors"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Total de solicitudes
            </span>
            <FileText className="w-4 h-4" style={{ color: 'var(--ipn-guinda)' }} />
          </div>
          <p className="text-2xl font-bold" style={{ color: 'var(--text-main)' }}>
            {indicators.total}
          </p>
        </div>

        <div
          className="rounded-xl p-4 border transition-colors"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              En proceso
            </span>
            <Clock className="w-4 h-4" style={{ color: 'var(--color-info)' }} />
          </div>
          <p className="text-2xl font-bold" style={{ color: 'var(--color-info)' }}>
            {indicators.enProceso}
          </p>
        </div>

        <div
          className="rounded-xl p-4 border transition-colors"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Requieren corrección
            </span>
            <AlertTriangle className="w-4 h-4" style={{ color: 'var(--color-warning)' }} />
          </div>
          <p className="text-2xl font-bold" style={{ color: 'var(--color-warning)' }}>
            {indicators.requierenCorreccion}
          </p>
        </div>

        <div
          className="rounded-xl p-4 border transition-colors"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Aprobadas
            </span>
            <CheckCircle2 className="w-4 h-4" style={{ color: 'var(--color-success)' }} />
          </div>
          <p className="text-2xl font-bold" style={{ color: 'var(--color-success)' }}>
            {indicators.aprobadas}
          </p>
        </div>
      </div>

      {/* Mensaje de error de autorización si existiera */}
      {detailError && (
        <div
          className="rounded-xl p-4 border flex items-center justify-between gap-3"
          style={{
            background: 'var(--color-danger-bg)',
            borderColor: 'var(--color-danger)',
            color: 'var(--color-danger)'
          }}
          role="alert"
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{detailError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDetailError(null)}
            className="p-1 rounded-lg hover:opacity-80"
            aria-label="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Barra de búsqueda y filtros */}
      {studentRequests.length > 0 && (
        <div
          className="rounded-xl p-4 border space-y-4"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div className="flex flex-col lg:flex-row gap-3">
            {/* Buscador por folio o nombre del curso */}
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por folio (ej. SISAE-CELEX-...) o nombre del curso..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border outline-none transition-colors"
                style={{
                  background: 'var(--bg-alt)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-main)'
                }}
                aria-label="Buscar solicitudes por folio o curso"
              />
            </div>

            {/* Ordenamiento */}
            <div className="flex items-center gap-2">
              <ArrowUpDown className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                className="px-3 py-2 text-sm rounded-lg border outline-none"
                style={{
                  background: 'var(--bg-alt)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-main)'
                }}
                aria-label="Ordenar solicitudes"
              >
                <option value="NEWEST">Más recientes primero</option>
                <option value="OLDEST">Más antiguas primero</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            {/* Filtro por estado */}
            <div>
              <label
                htmlFor="filter-status"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Estado de solicitud
              </label>
              <div className="relative">
                <Filter
                  className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--text-muted)' }}
                />
                <select
                  id="filter-status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'ALL' | PreRegistrationStatus)
                  }
                  className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border outline-none"
                  style={{
                    background: 'var(--bg-alt)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-main)'
                  }}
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

            {/* Filtro por idioma */}
            <div>
              <label
                htmlFor="filter-language"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Idioma
              </label>
              <select
                id="filter-language"
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border outline-none"
                style={{
                  background: 'var(--bg-alt)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-main)'
                }}
              >
                <option value="ALL">Todos los idiomas</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            {/* Fecha desde */}
            <div>
              <label
                htmlFor="filter-date-from"
                className="block text-xs font-medium mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Desde
              </label>
              <div className="relative">
                <Calendar
                  className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  id="filter-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 text-sm rounded-lg border outline-none"
                  style={{
                    background: 'var(--bg-alt)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-main)'
                  }}
                />
              </div>
            </div>

            {/* Fecha hasta + limpiar */}
            <div className="flex gap-2 items-end">
              <div className="flex-1">
                <label
                  htmlFor="filter-date-to"
                  className="block text-xs font-medium mb-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Hasta
                </label>
                <input
                  id="filter-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border outline-none"
                  style={{
                    background: 'var(--bg-alt)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-main)'
                  }}
                />
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-3 py-2 text-sm font-medium rounded-lg border flex items-center gap-1.5 shrink-0 hover:opacity-80 transition-opacity"
                  style={{
                    background: 'var(--bg-alt)',
                    borderColor: 'var(--border-color)',
                    color: 'var(--text-main)'
                  }}
                  title="Limpiar filtros"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              )}
            </div>
          </div>

          <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            {filteredRequests.length === 1
              ? '1 solicitud encontrada'
              : `${filteredRequests.length} solicitudes encontradas`}
          </div>
        </div>
      )}

      {/* Estado vacío: sin solicitudes registradas */}
      {studentRequests.length === 0 ? (
        <div
          className="rounded-xl p-8 border text-center space-y-4"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div
            className="w-12 h-12 rounded-full mx-auto flex items-center justify-center"
            style={{ background: 'var(--bg-alt)' }}
          >
            <Inbox className="w-6 h-6" style={{ color: 'var(--text-muted)' }} />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-main)' }}>
              Aún no tienes solicitudes registradas
            </h3>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Explora la oferta académica disponible o inicia un nuevo trámite desde el módulo de Prerregistro.
            </p>
          </div>
          {onNavigateStudentTab && (
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigateStudentTab('prerregistro')}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white inline-flex items-center gap-2 transition-opacity hover:opacity-90"
                style={{ background: 'var(--ipn-guinda)' }}
              >
                <span>Ir a Prerregistro</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateStudentTab('oferta')}
                className="px-4 py-2 rounded-lg text-sm font-medium border inline-flex items-center gap-2 transition-opacity hover:opacity-80"
                style={{
                  background: 'var(--bg-alt)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-main)'
                }}
              >
                <BookOpen className="w-4 h-4" />
                <span>Ver Oferta académica</span>
              </button>
            </div>
          )}
        </div>
      ) : filteredRequests.length === 0 ? (
        /* Estado vacío: sin coincidencias tras filtrar */
        <div
          className="rounded-xl p-8 border text-center space-y-4"
          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
        >
          <div
            className="w-12 h-12 rounded-full mx-auto flex items-center justify-center"
            style={{ background: 'var(--bg-alt)' }}
          >
            <Search className="w-6 h-6" style={{ color: 'var(--text-muted)' }} />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-main)' }}>
              No se encontraron solicitudes con los filtros aplicados
            </h3>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Intenta ajustar los criterios de búsqueda o limpia los filtros para ver todas tus solicitudes.
            </p>
          </div>
          <button
            type="button"
            onClick={clearFilters}
            className="px-4 py-2 rounded-lg text-sm font-medium border inline-flex items-center gap-2 hover:opacity-80 transition-opacity"
            style={{
              background: 'var(--bg-alt)',
              borderColor: 'var(--border-color)',
              color: 'var(--text-main)'
            }}
          >
            <RotateCcw className="w-4 h-4" />
            <span>Limpiar filtros</span>
          </button>
        </div>
      ) : (
        /* Listado de tarjetas de solicitudes */
        <div className="space-y-4">
          {filteredRequests.map((req) => {
            const badge = getStatusBadge(req.estado);
            const BadgeIcon = badge.icon;
            const formattedDate = formatDateTimeMexicoCity(req.fechaRegistro, {
              assumeUtcForNaiveServiceFormat: isLegacyServiceUtcFormat(req.id, req.fechaRegistro)
            });

            return (
              <article
                key={req.id}
                className="rounded-xl p-5 border transition-colors space-y-4"
                style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-md border"
                        style={{
                          background: 'var(--bg-alt)',
                          borderColor: 'var(--border-color)',
                          color: 'var(--text-main)'
                        }}
                      >
                        {req.folio}
                      </span>
                      <span
                        className="text-xs px-2 py-0.5 rounded-md font-medium"
                        style={{
                          background: 'var(--bg-alt)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        {req.idioma}
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-bold" style={{ color: 'var(--text-main)' }}>
                      {req.cursoNombre}
                    </h3>
                    <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                      Nivel: {req.nivel} · Modalidad: {req.modalidad}
                    </p>
                  </div>

                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold shrink-0 self-start"
                    style={{ background: badge.bg, color: badge.color }}
                  >
                    <BadgeIcon className="w-3.5 h-3.5" />
                    <span>{badge.label}</span>
                  </span>
                </div>

                <div
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t text-sm"
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  <div>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      Fecha y hora de registro
                    </span>
                    <span className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {formattedDate}
                    </span>
                  </div>

                  <div>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      Cuota registrada
                    </span>
                    <span className="font-semibold" style={{ color: 'var(--text-main)' }}>
                      {formatMxnCurrency(req.montoPago)}
                    </span>
                  </div>

                  <div>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      Referencia bancaria
                    </span>
                    <span className="font-mono text-xs sm:text-sm" style={{ color: 'var(--text-main)' }}>
                      {req.numeroReferenciaPago || 'No registrada'}
                    </span>
                  </div>
                </div>

                {req.estado === 'REQUIERE_CORRECCION' && (
                  <div
                    className="rounded-lg p-3 border flex items-start gap-2.5 text-xs sm:text-sm"
                    style={{
                      background: 'var(--color-warning-bg)',
                      borderColor: 'var(--color-warning)',
                      color: 'var(--color-warning)'
                    }}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Observación administrativa pendiente</p>
                      {req.observacionesAdmin && (
                        <p className="mt-0.5" style={{ color: 'var(--text-main)' }}>
                          {req.observacionesAdmin}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => handleOpenDetails(req.id)}
                    className="px-4 py-2 rounded-lg text-sm font-medium border inline-flex items-center gap-2 hover:opacity-85 transition-opacity"
                    style={{
                      background: 'var(--bg-alt)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-main)'
                    }}
                  >
                    <Eye className="w-4 h-4" />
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-detail-title"
          onClick={() => setSelectedRequest(null)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border shadow-2xl p-6 space-y-6"
            style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Encabezado del modal */}
            <div
              className="flex items-start justify-between gap-4 pb-4 border-b"
              style={{ borderColor: 'var(--border-color)' }}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="text-xs font-mono font-semibold px-2.5 py-0.5 rounded-md border"
                    style={{
                      background: 'var(--bg-alt)',
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-main)'
                    }}
                  >
                    {selectedRequest.folio}
                  </span>
                  {(() => {
                    const badge = getStatusBadge(selectedRequest.estado);
                    const BadgeIcon = badge.icon;
                    return (
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold"
                        style={{ background: badge.bg, color: badge.color }}
                      >
                        <BadgeIcon className="w-3.5 h-3.5" />
                        <span>{badge.label}</span>
                      </span>
                    );
                  })()}
                </div>
                <h3
                  id="request-detail-title"
                  className="text-lg sm:text-xl font-bold"
                  style={{ color: 'var(--text-main)' }}
                >
                  {selectedRequest.cursoNombre}
                </h3>
                <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                  Registrada el{' '}
                  {formatDateTimeMexicoCity(selectedRequest.fechaRegistro, {
                    assumeUtcForNaiveServiceFormat: isLegacyServiceUtcFormat(
                      selectedRequest.id,
                      selectedRequest.fechaRegistro
                    )
                  })}{' '}
                  (hora del centro de México)
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="p-2 rounded-lg border hover:opacity-80 transition-opacity"
                style={{
                  background: 'var(--bg-alt)',
                  borderColor: 'var(--border-color)',
                  color: 'var(--text-main)'
                }}
                aria-label="Cerrar detalle de solicitud"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Seguimiento visual del estado actual */}
            <section
              className="rounded-xl p-4 border space-y-3"
              style={{ background: 'var(--bg-alt)', borderColor: 'var(--border-color)' }}
            >
              <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                Seguimiento del estado actual
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3">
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
                      className="rounded-lg p-3 border flex items-center gap-2.5"
                      style={{ background: bg, borderColor }}
                    >
                      <span
                        className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 border"
                        style={{ borderColor, color: textColor }}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate" style={{ color: textColor }}>
                          {step.label}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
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

            {/* Observaciones administrativas */}
            {(selectedRequest.observacionesAdmin ||
              selectedRequest.estado === 'REQUIERE_CORRECCION') && (
              <section
                className="rounded-xl p-4 border space-y-2"
                style={{
                  background:
                    selectedRequest.estado === 'REQUIERE_CORRECCION'
                      ? 'var(--color-warning-bg)'
                      : 'var(--bg-alt)',
                  borderColor:
                    selectedRequest.estado === 'REQUIERE_CORRECCION'
                      ? 'var(--color-warning)'
                      : 'var(--border-color)'
                }}
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0"
                    style={{
                      color:
                        selectedRequest.estado === 'REQUIERE_CORRECCION'
                          ? 'var(--color-warning)'
                          : 'var(--text-secondary)'
                    }}
                  />
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    Observaciones administrativas
                  </h4>
                </div>
                <p className="text-sm" style={{ color: 'var(--text-main)' }}>
                  {selectedRequest.observacionesAdmin ||
                    'Se solicitó revisión adicional de la información o comprobante registrado.'}
                </p>
                {selectedRequest.estado === 'REQUIERE_CORRECCION' && (
                  <div
                    className="pt-2 border-t flex items-start gap-2 text-xs"
                    style={{
                      borderColor: 'var(--border-color)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <Info className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      La actualización de comprobantes y el reenvío a revisión se gestionarán en el apartado{' '}
                      <strong>Seguimiento de comprobantes</strong>.
                    </span>
                  </div>
                )}
              </section>
            )}

            {/* Información del curso y pago */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section
                className="rounded-xl p-4 border space-y-3"
                style={{ background: 'var(--bg-alt)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4" style={{ color: 'var(--ipn-guinda)' }} />
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    Datos académicos del curso
                  </h4>
                </div>
                <dl className="space-y-2 text-sm">
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Idioma y nivel
                    </dt>
                    <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.idioma} · {selectedRequest.nivel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Modalidad
                    </dt>
                    <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.modalidad}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Horario solicitado
                    </dt>
                    <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.horarioDeseado || 'Por definir'}
                    </dd>
                  </div>
                </dl>
              </section>

              <section
                className="rounded-xl p-4 border space-y-3"
                style={{ background: 'var(--bg-alt)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4" style={{ color: 'var(--ipn-guinda)' }} />
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    Información de cuota y pago
                  </h4>
                </div>
                <dl className="space-y-2 text-sm">
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Tipo de aspirante registrado
                    </dt>
                    <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.tipoAspirante === 'INTERNO_IPN'
                        ? 'Comunidad IPN'
                        : 'Público externo'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Cuota registrada
                    </dt>
                    <dd className="font-semibold" style={{ color: 'var(--text-main)' }}>
                      {formatMxnCurrency(selectedRequest.montoPago)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Referencia bancaria
                    </dt>
                    <dd className="font-mono text-xs sm:text-sm" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.numeroReferenciaPago || 'No registrada'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Convenio bancario
                    </dt>
                    <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                      {selectedRequest.bancoConvenio || 'BBVA Convenio CIE IPN'}
                    </dd>
                  </div>
                </dl>
              </section>
            </div>

            {/* Estado de documentos y asignación escolar */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section
                className="rounded-xl p-4 border space-y-3"
                style={{ background: 'var(--bg-alt)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4" style={{ color: 'var(--ipn-guinda)' }} />
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    Estado de documentos
                  </h4>
                </div>
                <dl className="space-y-2.5 text-sm">
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Comprobante de pago
                    </dt>
                    <dd className="text-xs sm:text-sm font-medium" style={{ color: 'var(--text-main)' }}>
                      {describeDocumentStatus(selectedRequest.comprobantePagoUrl).status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Identificación oficial / Credencial
                    </dt>
                    <dd className="text-xs sm:text-sm font-medium" style={{ color: 'var(--text-main)' }}>
                      {describeDocumentStatus(selectedRequest.identificacionUrl).status}
                    </dd>
                  </div>
                </dl>
              </section>

              <section
                className="rounded-xl p-4 border space-y-3"
                style={{ background: 'var(--bg-alt)', borderColor: 'var(--border-color)' }}
              >
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4" style={{ color: 'var(--ipn-guinda)' }} />
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                    Asignación escolar
                  </h4>
                </div>
                {(() => {
                  const fallbackLabel =
                    selectedRequest.estado === 'RECHAZADA'
                      ? 'No disponible'
                      : 'Pendiente de asignación';
                  return (
                    <dl className="space-y-2 text-sm">
                      <div>
                        <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Grupo asignado
                        </dt>
                        <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                          {selectedRequest.grupoAsignado || fallbackLabel}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Salón o aula
                        </dt>
                        <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                          {selectedRequest.salonAsignado || fallbackLabel}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Profesor asignado
                        </dt>
                        <dd className="font-medium flex items-center gap-1.5" style={{ color: 'var(--text-main)' }}>
                          <UserCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                          <span>{selectedRequest.profesorAsignado || fallbackLabel}</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Horario asignado
                        </dt>
                        <dd className="font-medium" style={{ color: 'var(--text-main)' }}>
                          {selectedRequest.horarioAsignado || fallbackLabel}
                        </dd>
                      </div>
                    </dl>
                  );
                })()}
              </section>
            </div>

            <div
              className="flex justify-end pt-3 border-t"
              style={{ borderColor: 'var(--border-color)' }}
            >
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white hover:opacity-90 transition-opacity"
                style={{ background: 'var(--ipn-guinda)' }}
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
