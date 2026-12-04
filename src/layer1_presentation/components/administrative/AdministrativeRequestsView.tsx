// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULO 3 — BANDEJA ADMINISTRATIVA DE SOLICITUDES (FASE F.4.1)
// ============================================================================

import React, { useEffect, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { PreRegistrationStatus, TipoAspirante } from '../../../types';
import type { AdminDashboardBucket } from '../../../layer2_business/adminDocumentAndPaymentRules';
import { adminPortalService } from '../../../layer2_business/adminPortalService';
import { formatMexicoCityDateOnly } from '../../../utils/mexicoDateTime';
import { EmptyState, SectionHeader } from '../teacher/teacherUi';
import {
  AcademicSituationBadge,
  DocumentAvailabilityBadge,
  PaymentValidationBadge,
  RequestStatusBadge,
  ResponsiveTableWrapper,
} from './administrativeUi';

interface AdministrativeRequestsViewProps {
  version: number;
  initialBucketFilter?: AdminDashboardBucket | 'TODOS';
  onInspectRequest: (requestId: string) => void;
}

const BUCKET_FILTER_OPTIONS: Array<{ value: AdminDashboardBucket | 'TODOS'; label: string }> = [
  { value: 'TODOS', label: 'Todas las categorías operativas' },
  { value: 'REGISTRADA', label: 'Registradas (sin inscripción)' },
  { value: 'EN_REVISION', label: 'En revisión (sin inscripción)' },
  { value: 'REQUIERE_CORRECCION', label: 'Requieren corrección (sin inscripción)' },
  { value: 'APROBADA_PENDIENTE_INSCRIPCION', label: 'Aprobadas pendientes de inscripción' },
  {
    value: 'CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE',
    label: 'Con inscripción confirmada o preexistente',
  },
  { value: 'RECHAZADA', label: 'Rechazadas' },
  { value: 'CANCELADA', label: 'Canceladas' },
  { value: 'INCONSISTENTE', label: 'Relación inconsistente / alerta' },
];

const STATUS_FILTER_OPTIONS: Array<{ value: PreRegistrationStatus | 'TODOS'; label: string }> = [
  { value: 'TODOS', label: 'Todos los estados' },
  { value: 'REGISTRADA', label: 'Registrada' },
  { value: 'EN_REVISION', label: 'En revisión' },
  { value: 'REQUIERE_CORRECCION', label: 'Requiere corrección' },
  { value: 'APROBADA', label: 'Aprobada' },
  { value: 'INSCRITA', label: 'Inscrita' },
  { value: 'RECHAZADA', label: 'Rechazada' },
  { value: 'CANCELADA', label: 'Cancelada' },
];

export const AdministrativeRequestsView: React.FC<AdministrativeRequestsViewProps> = ({
  version,
  initialBucketFilter = 'TODOS',
  onInspectRequest,
}) => {
  const [search, setSearch] = useState('');
  const [estado, setEstado] = useState<PreRegistrationStatus | 'TODOS'>('TODOS');
  const [bucket, setBucket] = useState<AdminDashboardBucket | 'TODOS'>(initialBucketFilter);
  const [idioma, setIdioma] = useState('TODOS');
  const [cursoId, setCursoId] = useState('TODOS');
  const [tipoAspirante, setTipoAspirante] = useState<TipoAspirante | 'TODOS'>('TODOS');
  const [sortOrder, setSortOrder] = useState<'NEWEST' | 'OLDEST'>('NEWEST');

  useEffect(() => {
    setBucket(initialBucketFilter);
  }, [initialBucketFilter]);

  void version;
  const catalog = adminPortalService.getCatalogReader();
  const languages = catalog.getLanguages();

  const queryRes = adminPortalService.queryRequests({
    search,
    estado,
    bucket,
    idioma,
    cursoId,
    tipoAspirante,
    sortOrder,
  });

  const handleResetFilters = () => {
    setSearch('');
    setEstado('TODOS');
    setBucket('TODOS');
    setIdioma('TODOS');
    setCursoId('TODOS');
    setTipoAspirante('TODOS');
    setSortOrder('NEWEST');
  };

  const hasActiveFilters =
    search.trim() !== '' ||
    estado !== 'TODOS' ||
    bucket !== 'TODOS' ||
    idioma !== 'TODOS' ||
    cursoId !== 'TODOS' ||
    tipoAspirante !== 'TODOS' ||
    sortOrder !== 'NEWEST';

  if (!queryRes.success || !queryRes.data) {
    return (
      <EmptyState
        title="No fue posible consultar la bandeja de solicitudes"
        description={queryRes.message}
      />
    );
  }

  const { rows, totalUnfiltered, courseOptions } = queryRes.data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
      <SectionHeader
        title="Solicitudes de prerregistro"
        subtitle={`Mostrando ${rows.length} de ${totalUnfiltered} solicitudes registradas en el prototipo.`}
        action={
          hasActiveFilters ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleResetFilters}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RotateCcw size={14} />
              Restablecer filtros
            </button>
          ) : undefined
        }
      />

      {/* Barra de búsqueda y filtros preparada para E-R2 */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            aria-label="Buscar por folio, nombre o identificador"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Folio, nombre o identificador..."
            style={{
              width: '100%',
              padding: '0.5rem 0.65rem 0.5rem 2rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.82rem',
            }}
          />
        </div>

        <select
          aria-label="Filtrar por estado"
          value={estado}
          onChange={(e) => setEstado(e.target.value as PreRegistrationStatus | 'TODOS')}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          {STATUS_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por categoría operativa"
          value={bucket}
          onChange={(e) => setBucket(e.target.value as AdminDashboardBucket | 'TODOS')}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          {BUCKET_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por idioma"
          value={idioma}
          onChange={(e) => setIdioma(e.target.value)}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {languages.map((lang) => (
            <option key={lang.id} value={lang.nombre}>
              {lang.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por curso"
          value={cursoId}
          onChange={(e) => setCursoId(e.target.value)}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los cursos</option>
          {courseOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por tipo de aspirante"
          value={tipoAspirante}
          onChange={(e) => setTipoAspirante(e.target.value as TipoAspirante | 'TODOS')}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los aspirantes</option>
          <option value="INTERNO_IPN">Comunidad IPN</option>
          <option value="EXTERNO">Público externo</option>
        </select>

        <select
          aria-label="Ordenar por fecha"
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value as 'NEWEST' | 'OLDEST')}
          style={{
            padding: '0.5rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="NEWEST">Más recientes primero</option>
          <option value="OLDEST">Más antiguas primero</option>
        </select>
      </div>

      {/* Tabla con desplazamiento interno responsivo */}
      {rows.length === 0 ? (
        <EmptyState
          title="Sin solicitudes coincidentes"
          description={
            totalUnfiltered === 0
              ? 'No existen solicitudes registradas actualmente.'
              : 'Ninguna solicitud coincide con los criterios de búsqueda y filtro activos.'
          }
        />
      ) : (
        <ResponsiveTableWrapper>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px', fontSize: '0.82rem' }}>
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  textAlign: 'left',
                  color: 'var(--text-secondary)',
                }}
              >
                <th style={{ padding: '0.65rem 0.75rem' }}>Folio</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Aspirante</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Tipo</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Idioma / Curso</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Fecha</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Estado</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Documentación</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Comprobante</th>
                <th style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>Acción</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ request, documentInfo, paymentInfo, enrollmentConsistency }) => (
                <tr
                  key={request.id}
                  style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-main)' }}
                >
                  <td style={{ padding: '0.65rem 0.75rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {request.folio}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div style={{ fontWeight: 600 }}>{request.aspiranteNombre}</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {request.identificador}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', whiteSpace: 'nowrap' }}>
                    {request.tipoAspirante === 'INTERNO_IPN' ? 'IPN' : 'Externo'}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div style={{ fontWeight: 600 }}>{request.idioma}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {request.cursoNombre}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                    {formatMexicoCityDateOnly(request.fechaRegistro)}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <RequestStatusBadge estado={request.estado} />
                      <AcademicSituationBadge consistency={enrollmentConsistency} />
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <DocumentAvailabilityBadge status={documentInfo.availabilityStatus} />
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <PaymentValidationBadge status={paymentInfo.validationStatus} />
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onInspectRequest(request.id)}
                    >
                      Ver detalle
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  );
};
