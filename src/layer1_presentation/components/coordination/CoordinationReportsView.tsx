// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.11 REPORTES E INDICADORES ACADÉMICOS Y EXPORTACIÓN CSV LOCAL
// ============================================================================

import React, { useState } from 'react';
import { Download, FileBarChart } from 'lucide-react';
import {
  CURRENT_ACADEMIC_PERIOD,
  formatAttendancePercentage,
} from '../../../layer2_business/coordinationRules';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import {
  coordinationService,
  type CoordinationReportId,
} from '../../../layer2_business/coordinationService';
import {
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';
import { downloadCsvFile } from './coordinationTabs';

export const CoordinationReportsView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [periodo, setPeriodo] = useState('TODOS');
  const [idioma, setIdioma] = useState('TODOS');

  const reportsRes = coordinationService.getReports({ periodo, idioma });
  if (!reportsRes.ok) {
    return <InlineNotice type="error" text={reportsRes.error} />;
  }

  const data = reportsRes.data;

  const handleExport = (reportId: CoordinationReportId, filename: string) => {
    const csvRes = coordinationService.exportReportCsv(reportId, { periodo, idioma });
    if (!csvRes.ok) {
      onError(csvRes.error);
      return;
    }
    downloadCsvFile(filename, csvRes.data);
    onSuccess(`Reporte ${filename} exportado localmente en formato CSV.`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Reportes e indicadores académicos"
        subtitle="Métricas calculadas dinámicamente desde registros existentes con exportación CSV local (sin llamadas externas)"
        action={<FileBarChart size={20} color="var(--portal-icon-color)" />}
      />

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Filtrar reporte por periodo"
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los periodos</option>
          <option value={CURRENT_ACADEMIC_PERIOD}>{CURRENT_ACADEMIC_PERIOD} (Vigente)</option>
          <option value="2026-1">2026-1</option>
        </select>

        <select
          aria-label="Filtrar reporte por idioma"
          value={idioma}
          onChange={(e) => setIdioma(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {academicCatalogReader.getLanguages().map((l) => (
            <option key={l.id} value={l.nombre}>
              {l.nombre}
            </option>
          ))}
        </select>
      </div>

      {/* Acreditación y promedio */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--header-title-color)' }}>
            Acreditación y promedio académico
          </h3>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => handleExport('accreditacion', 'celex_acreditacion.csv')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            <Download size={14} /> Exportar CSV
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
          <StatCard label="Acreditados" value={data.accreditation.acreditados} tone="success" />
          <StatCard label="No acreditados" value={data.accreditation.noAcreditados} tone="guinda" />
          <StatCard label="En curso / parciales" value={data.accreditation.enCurso} tone="oro" />
          <StatCard
            label="Promedio académico"
            value={data.accreditation.promedio !== null ? data.accreditation.promedio : 'Sin evaluaciones finales'}
            tone="info"
          />
        </div>
      </div>

      {/* Distribución por idioma */}
      <ReportSection
        title="Distribución de grupos por idioma"
        onExport={() => handleExport('idiomas', 'celex_grupos_idioma.csv')}
        isEmpty={data.byLanguage.length === 0}
        emptyText="No existen grupos ni inscripciones registradas para el filtro de idioma/periodo."
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Idioma</th>
              <th style={{ padding: '0.45rem' }}>Grupos</th>
              <th style={{ padding: '0.45rem' }}>Inscripciones activas</th>
            </tr>
          </thead>
          <tbody>
            {data.byLanguage.map((row) => (
              <tr key={row.idioma} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.idioma}</td>
                <td style={{ padding: '0.45rem' }}>{row.grupos}</td>
                <td style={{ padding: '0.45rem' }}>{row.inscripcionesActivas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>

      {/* Carga docente */}
      <ReportSection
        title="Carga académica docente"
        onExport={() => handleExport('carga', 'celex_carga_docente.csv')}
        isEmpty={data.teacherLoad.length === 0}
        emptyText="No hay docentes que coincidan con el idioma seleccionado."
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Docente</th>
              <th style={{ padding: '0.45rem' }}>Estado</th>
              <th style={{ padding: '0.45rem' }}>Grupos vigentes</th>
              <th style={{ padding: '0.45rem' }}>Horas semanales</th>
              <th style={{ padding: '0.45rem' }}>Alumnos activos</th>
            </tr>
          </thead>
          <tbody>
            {data.teacherLoad.map((row) => (
              <tr key={row.teacherId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.nombre}</td>
                <td style={{ padding: '0.45rem' }}>
                  <StatusBadge label={row.activo ? 'Activo' : 'Inactivo'} tone={row.activo ? 'success' : 'neutral'} />
                </td>
                <td style={{ padding: '0.45rem' }}>{row.grupos}</td>
                <td style={{ padding: '0.45rem' }}>{row.horasSemana} h</td>
                <td style={{ padding: '0.45rem' }}>{row.alumnos}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>

      {/* Ocupación de grupos */}
      <ReportSection
        title="Ocupación de grupos"
        onExport={() => handleExport('ocupacion', 'celex_ocupacion_grupos.csv')}
        isEmpty={data.occupancy.length === 0}
        emptyText="Sin grupos para calcular ocupación bajo el filtro actual."
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Código</th>
              <th style={{ padding: '0.45rem' }}>Grupo</th>
              <th style={{ padding: '0.45rem' }}>Idioma</th>
              <th style={{ padding: '0.45rem' }}>Ocupación</th>
              <th style={{ padding: '0.45rem' }}>% Ocupación</th>
            </tr>
          </thead>
          <tbody>
            {data.occupancy.map((row) => (
              <tr key={row.groupId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.codigo}</td>
                <td style={{ padding: '0.45rem' }}>{row.nombre}</td>
                <td style={{ padding: '0.45rem' }}>{row.idioma}</td>
                <td style={{ padding: '0.45rem' }}>
                  {row.cupoMaximo !== null ? `${row.ocupacion}/${row.cupoMaximo}` : `${row.ocupacion} (N/D)`}
                </td>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>
                  {row.pct !== null ? `${row.pct}%` : 'No aplicable'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>

      {/* Asistencias y evaluaciones */}
      <ReportSection
        title="Seguimiento de asistencias por grupo"
        onExport={() => handleExport('asistencia', 'celex_asistencia_grupos.csv')}
        isEmpty={data.attendance.length === 0}
        emptyText="No hay grupos en el filtro actual."
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
          <StatusBadge
            label={`Asistencia registrada: ${
              data.attendanceSummary.asistenciaRegistradaPct !== null
                ? formatAttendancePercentage(data.attendanceSummary.asistenciaRegistradaPct)
                : 'Sin datos'
            }`}
            tone="info"
          />
          <StatusBadge
            label={`Cobertura de captura: ${
              data.attendanceSummary.coberturaCapturaPct !== null
                ? `${formatAttendancePercentage(data.attendanceSummary.coberturaCapturaPct)} (${data.attendanceSummary.gruposConAsistencia}/${data.attendanceSummary.gruposElegibles})`
                : 'Sin grupos elegibles'
            }`}
            tone="warning"
          />
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Código</th>
              <th style={{ padding: '0.45rem' }}>Grupo</th>
              <th style={{ padding: '0.45rem' }}>Sesiones</th>
              <th style={{ padding: '0.45rem' }}>Asistencia registrada</th>
            </tr>
          </thead>
          <tbody>
            {data.attendance.map((row) => (
              <tr key={row.groupId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.codigo}</td>
                <td style={{ padding: '0.45rem' }}>{row.nombre}</td>
                <td style={{ padding: '0.45rem' }}>{row.sesiones}</td>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>
                  {row.pct !== null ? row.asistenciaDisplay : <StatusBadge label="Sin registro" tone="neutral" />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>

      <ReportSection
        title="Evaluaciones pendientes y publicadas por grupo"
        onExport={() => handleExport('evaluaciones', 'celex_evaluaciones_grupos.csv')}
        isEmpty={data.evaluations.length === 0}
        emptyText="No hay grupos para reportar evaluaciones."
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Código</th>
              <th style={{ padding: '0.45rem' }}>Grupo</th>
              <th style={{ padding: '0.45rem' }}>Pendientes</th>
              <th style={{ padding: '0.45rem' }}>Publicadas</th>
              <th style={{ padding: '0.45rem' }}>Borradores</th>
            </tr>
          </thead>
          <tbody>
            {data.evaluations.map((row) => (
              <tr key={row.groupId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.codigo}</td>
                <td style={{ padding: '0.45rem' }}>{row.nombre}</td>
                <td style={{ padding: '0.45rem' }}>{row.pendientes}</td>
                <td style={{ padding: '0.45rem', fontWeight: 700 }}>{row.publicadas}</td>
                <td style={{ padding: '0.45rem' }}>{row.borradores}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>

      {/* Conflictos */}
      <ReportSection
        title="Conflictos de programación"
        onExport={() => handleExport('empalmes', 'celex_conflictos_horarios.csv')}
        isEmpty={data.conflicts.length === 0}
        emptyText="Sin conflictos de horario o salón en el filtro seleccionado."
      >
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
              <th style={{ padding: '0.45rem' }}>Tipo</th>
              <th style={{ padding: '0.45rem' }}>Día</th>
              <th style={{ padding: '0.45rem' }}>Grupo A</th>
              <th style={{ padding: '0.45rem' }}>Grupo B</th>
              <th style={{ padding: '0.45rem' }}>Recurso en conflicto</th>
            </tr>
          </thead>
          <tbody>
            {data.conflicts.map((c) => (
              <tr key={c.key} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '0.45rem' }}>
                  <StatusBadge label={c.tipo} tone="danger" />
                </td>
                <td style={{ padding: '0.45rem' }}>{c.dia}</td>
                <td style={{ padding: '0.45rem' }}>
                  {c.groupA.codigo} ({c.groupA.horario})
                </td>
                <td style={{ padding: '0.45rem' }}>
                  {c.groupB.codigo} ({c.groupB.horario})
                </td>
                <td style={{ padding: '0.45rem' }}>{c.teacherName || c.salon}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSection>
    </div>
  );
};

const ReportSection: React.FC<{
  title: string;
  onExport: () => void;
  isEmpty: boolean;
  emptyText: string;
  children: React.ReactNode;
}> = ({ title, onExport, isEmpty, emptyText, children }) => (
  <div
    style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '8px',
      padding: '1rem',
      display: 'flex',
      flexDirection: 'column',
      gap: '0.75rem',
    }}
  >
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
      <h3 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--header-title-color)' }}>{title}</h3>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={onExport}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
      >
        <Download size={14} /> Exportar CSV
      </button>
    </div>
    {isEmpty ? (
      <EmptyState title="Sin datos disponibles" description={emptyText} />
    ) : (
      <div style={{ overflowX: 'auto' }}>{children}</div>
    )}
  </div>
);
