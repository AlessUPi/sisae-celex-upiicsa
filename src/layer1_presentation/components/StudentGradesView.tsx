import React, { useState, useMemo, useEffect } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Search,
  Filter,
  RotateCcw,
  ArrowUpDown,
  Eye,
  X,
  SlidersHorizontal,
  BookOpen,
  FileText,
  ArrowRight,
  Info,
  ChevronDown,
  ChevronUp,
  HelpCircle
} from 'lucide-react';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  gradeService,
  type EvaluationConceptualStatus,
  type StudentGradeItem
} from '../../layer2_business/gradeService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { parseInstitutionDate } from '../../utils/dateFormatter';
import type { AuthSession } from '../../types';

interface StudentGradesViewProps {
  session: AuthSession;
  onNavigateStudentTab?: (tab: 'cursos' | 'solicitudes') => void;
}

type SortOrder = 'NEWEST' | 'OLDEST';

const formatScore = (score: number | null | undefined): string => {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return 'Pendiente';
  }
  return Number.isInteger(score) ? `${score}` : `${Number(score.toFixed(2))}`;
};

const getGradeStatusBadge = (status: EvaluationConceptualStatus) => {
  switch (status) {
    case 'ACREDITADO':
      return {
        label: 'Acreditado',
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
      };
    case 'NO_ACREDITADO':
      return {
        label: 'No acreditado',
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: XCircle
      };
    case 'EVALUACION_COMPLETA':
      return {
        label: 'Evaluación completa',
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: CheckCircle2
      };
    case 'MT_PUBLICADA':
      return {
        label: 'Evaluación MT publicada',
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: Clock
      };
    case 'FN_PUBLICADA':
      return {
        label: 'Evaluación FN publicada',
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: Clock
      };
    case 'INCONSISTENTE':
      return {
        label: 'Resultado no disponible por inconsistencias',
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: AlertTriangle
      };
    case 'PENDIENTE_EVALUACION':
    default:
      return {
        label: 'Pendiente de evaluación',
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-bg)',
        icon: Clock
      };
  }
};

export const StudentGradesView: React.FC<StudentGradesViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [periodFilter, setPeriodFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EvaluationConceptualStatus>('ALL');
  const [sortOrder, setSortOrder] = useState<SortOrder>('NEWEST');

  const [selectedItem, setSelectedItem] = useState<StudentGradeItem | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [showCriteriaGuide, setShowCriteriaGuide] = useState(false);

  const referenceSchema = CELEX_DEFAULT_EVALUATION_SCHEMA;

  const schemaTotals = useMemo(() => {
    const mtDepMax = referenceSchema.mtCriteria
      .filter((c) => c.block === 'PRIMER_DEPARTAMENTAL')
      .reduce((s, c) => s + c.maxPoints, 0);
    const mtContMax = referenceSchema.mtCriteria
      .filter((c) => c.block === 'EVALUACION_CONTINUA_MT')
      .reduce((s, c) => s + c.maxPoints, 0);
    const fnDepMax = referenceSchema.fnCriteria
      .filter((c) => c.block === 'SEGUNDO_DEPARTAMENTAL')
      .reduce((s, c) => s + c.maxPoints, 0);
    const fnTiMax = referenceSchema.fnCriteria
      .filter((c) => c.block === 'EVIDENCIAS_TI')
      .reduce((s, c) => s + c.maxPoints, 0);
    const fnContMax = referenceSchema.fnCriteria
      .filter((c) => c.block === 'EVALUACION_CONTINUA_FN')
      .reduce((s, c) => s + c.maxPoints, 0);
    return {
      mtDepMax,
      mtContMax,
      mtTotalMax: mtDepMax + mtContMax,
      fnDepMax,
      fnTiMax,
      fnContMax,
      fnTotalMax: fnDepMax + fnTiMax + fnContMax
    };
  }, [referenceSchema]);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!selectedItem) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedItem]);

  const gradeItems = useMemo<StudentGradeItem[]>(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];
    return gradeService.getGradesForAuthenticatedStudent();
  }, [session.isAuthenticated, session.user, repoVersion]);

  useEffect(() => {
    if (!selectedItem) return;
    const res = gradeService.getStudentGradeDetail(selectedItem.enrollment.id);
    if (res.authorized && res.item) {
      setSelectedItem(res.item);
    } else {
      setSelectedItem(null);
    }
  }, [repoVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4 Indicadores dinámicos (sin afectar por filtros visuales)
  const indicators = useMemo(
    () => gradeService.computeIndicators(gradeItems),
    [gradeItems]
  );

  const availableLanguages = useMemo(() => {
    const set = new Set<string>();
    gradeItems.forEach((item) => {
      if (item.enrollment.idioma) set.add(item.enrollment.idioma);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [gradeItems]);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    gradeItems.forEach((item) => {
      if (item.course?.semestrePeriodo) set.add(item.course.semestrePeriodo);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a, 'es-MX'));
  }, [gradeItems]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    languageFilter !== 'ALL' ||
    periodFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    sortOrder !== 'NEWEST';

  const clearFilters = () => {
    setSearchQuery('');
    setLanguageFilter('ALL');
    setPeriodFilter('ALL');
    setStatusFilter('ALL');
    setSortOrder('NEWEST');
  };

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = gradeItems.filter((item) => {
      if (query) {
        const matchesCourse = (item.enrollment.actividadNombre || '').toLowerCase().includes(query);
        if (!matchesCourse) return false;
      }
      if (languageFilter !== 'ALL' && item.enrollment.idioma !== languageFilter) {
        return false;
      }
      if (periodFilter !== 'ALL' && item.course?.semestrePeriodo !== periodFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && item.status !== statusFilter) {
        return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const timeA =
        parseInstitutionDate(a.course?.fechaInicio || a.enrollment.fechaInscripcion)?.getTime() ?? 0;
      const timeB =
        parseInstitutionDate(b.course?.fechaInicio || b.enrollment.fechaInscripcion)?.getTime() ?? 0;
      return sortOrder === 'NEWEST' ? timeB - timeA : timeA - timeB;
    });
  }, [gradeItems, searchQuery, languageFilter, periodFilter, statusFilter, sortOrder]);

  const handleOpenBreakdown = (enrollmentId: string) => {
    setDetailError(null);
    const res = gradeService.getStudentGradeDetail(enrollmentId);
    if (!res.authorized || !res.item) {
      setDetailError(res.error || 'No fue posible consultar el desglose de calificación.');
      return;
    }
    setSelectedItem(res.item);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          Calificaciones
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
          Consulta tus evaluaciones de medio curso (MT), fin de curso (FN), desglose de criterios y acreditación.
        </p>
      </div>

      {/* 4 Indicadores principales */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Promedio general
            </span>
            <Award size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--text-main)' }}>
            {indicators.averageScore !== null ? formatScore(indicators.averageScore) : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            {indicators.averageScore !== null ? 'Evaluaciones completas' : 'Sin evaluaciones completas'}
          </span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos evaluados
            </span>
            <CheckCircle2 size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {indicators.evaluatedCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            Resultados publicados
          </span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos acreditados
            </span>
            <Award size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success)' }}>
            {indicators.accreditedCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            Calificación mínima: {referenceSchema.passingScore}
          </span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Pendientes de evaluación
            </span>
            <Clock size={16} style={{ color: 'var(--color-warning)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-warning)' }}>
            {indicators.pendingCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            Inscripciones por evaluar
          </span>
        </div>
      </div>

      {detailError && (
        <div
          role="alert"
          style={{
            borderRadius: 'var(--radius-md)',
            padding: '0.85rem 1rem',
            border: '1px solid var(--color-danger)',
            backgroundColor: 'var(--color-danger-bg)',
            color: 'var(--color-danger)',
            fontSize: '0.85rem',
            fontWeight: 600
          }}
        >
          {detailError}
        </div>
      )}

      {/* Búsqueda y filtros */}
      {gradeItems.length > 0 && (
        <section
          aria-label="Búsqueda y filtros de calificaciones"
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
                placeholder="Buscar por nombre del curso..."
                aria-label="Buscar calificaciones por curso"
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
                aria-label="Ordenar calificaciones"
                style={{ paddingLeft: '2.2rem', backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="NEWEST">Más recientes primero</option>
                <option value="OLDEST">Más antiguas primero</option>
              </select>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
              gap: '0.75rem'
            }}
          >
            <div>
              <label
                htmlFor="grades-filter-language"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Idioma
              </label>
              <select
                id="grades-filter-language"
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
                htmlFor="grades-filter-period"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Periodo académico
              </label>
              <select
                id="grades-filter-period"
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value)}
                style={{ backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="ALL">Todos los periodos</option>
                {availablePeriods.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="grades-filter-status"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Estado de evaluación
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
                  id="grades-filter-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | EvaluationConceptualStatus)}
                  style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL">Todos los estados</option>
                  <option value="ACREDITADO">Acreditado</option>
                  <option value="NO_ACREDITADO">No acreditado</option>
                  <option value="MT_PUBLICADA">Evaluación MT publicada</option>
                  <option value="FN_PUBLICADA">Evaluación FN publicada</option>
                  <option value="PENDIENTE_EVALUACION">Pendiente de evaluación</option>
                  <option value="INCONSISTENTE">Con inconsistencias</option>
                </select>
              </div>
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
              {filteredItems.length === 1
                ? '1 registro encontrado'
                : `${filteredItems.length} registros encontrados`}
            </span>

            {hasActiveFilters && (
              <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
                <RotateCcw size={14} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Estados vacíos o tarjetas */}
      {gradeItems.length === 0 ? (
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
            <Award size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '460px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Aún no tienes calificaciones registradas.
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.4rem 0 0 0' }}>
              Podrás consultar tus resultados cuando tus evaluaciones hayan sido publicadas por tu docente.
            </p>
          </div>
          {onNavigateStudentTab && (
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.65rem', marginTop: '0.35rem' }}>
              <button type="button" onClick={() => onNavigateStudentTab('cursos')} className="btn btn-primary btn-sm">
                <BookOpen size={15} aria-hidden="true" />
                <span>Consultar Mis cursos</span>
              </button>
              <button type="button" onClick={() => onNavigateStudentTab('solicitudes')} className="btn btn-secondary btn-sm">
                <FileText size={15} aria-hidden="true" />
                <span>Consultar Mis solicitudes</span>
              </button>
            </div>
          )}
        </div>
      ) : filteredItems.length === 0 ? (
        <div
          className="portal-section-card"
          style={{ textAlign: 'center', padding: '2.25rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.85rem' }}
        >
          <Search size={24} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          <div>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
              No se encontraron calificaciones con los filtros aplicados
            </h3>
            <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              Limpia los filtros para consultar todos tus cursos inscritos.
            </p>
          </div>
          <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
            <RotateCcw size={14} aria-hidden="true" />
            <span>Limpiar filtros</span>
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {filteredItems.map((item) => {
            const { enrollment, course, status, mt, fn, finalScore, accredited, schema } = item;
            const badge = getGradeStatusBadge(status);
            const BadgeIcon = badge.icon;

            return (
              <article key={enrollment.id} className="requests-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.5rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '0.2rem 0.55rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--portal-icon-bg)',
                        color: 'var(--nav-active-color)'
                      }}
                    >
                      {enrollment.idioma}
                    </span>
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        padding: '0.2rem 0.55rem',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        color: 'var(--text-main)'
                      }}
                    >
                      Grupo: {enrollment.grupo || 'Pendiente'}
                    </span>
                  </div>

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
                      color: badge.color
                    }}
                  >
                    <BadgeIcon size={13} aria-hidden="true" />
                    <span>{badge.label}</span>
                  </span>
                </div>

                <div>
                  <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    {enrollment.actividadNombre}
                  </h3>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    Nivel: {course?.nivel || enrollment.nivel}
                    {course?.subnivel ? ` (${course.subnivel})` : ''} · Modalidad: {course?.modalidad || 'No disponible'} · Periodo: {course?.semestrePeriodo || 'No disponible'}
                  </p>
                </div>

                {/* Bloques diferenciados MT y FN */}
                <div className="requests-detail-grid">
                  {/* Bloque MT */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.75rem 0.9rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>Medio curso (MT) · 50%</span>
                      <span style={{ fontWeight: 800, color: 'var(--nav-active-color)' }}>
                        {mt.published && mt.total !== null ? `${formatScore(mt.total)} / 100` : 'Pendiente'}
                      </span>
                    </div>
                    {mt.published && mt.total !== null ? (
                      <div
                        style={{
                          width: '100%',
                          height: '8px',
                          borderRadius: '999px',
                          backgroundColor: 'var(--border-color)',
                          overflow: 'hidden'
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, mt.total))}%`,
                            height: '100%',
                            backgroundColor: 'var(--ipn-guinda)',
                            borderRadius: '999px'
                          }}
                        />
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        Evaluación aún no publicada.
                      </span>
                    )}
                  </div>

                  {/* Bloque FN */}
                  <div
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '0.75rem 0.9rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>Fin de curso (FN) · 50%</span>
                      <span style={{ fontWeight: 800, color: 'var(--nav-active-color)' }}>
                        {fn.published && fn.total !== null ? `${formatScore(fn.total)} / 100` : 'Pendiente'}
                      </span>
                    </div>
                    {fn.published && fn.total !== null ? (
                      <div
                        style={{
                          width: '100%',
                          height: '8px',
                          borderRadius: '999px',
                          backgroundColor: 'var(--border-color)',
                          overflow: 'hidden'
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(0, fn.total))}%`,
                            height: '100%',
                            backgroundColor: 'var(--ipn-oro)',
                            borderRadius: '999px'
                          }}
                        />
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        Evaluación aún no publicada.
                      </span>
                    )}
                  </div>
                </div>

                {/* Pie: Calificación final + Acción */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.75rem',
                    paddingTop: '0.45rem',
                    borderTop: '1px solid var(--border-color)'
                  }}
                >
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    <strong>Calificación final: </strong>
                    <span style={{ fontWeight: 800, color: 'var(--text-main)' }}>
                      {finalScore !== null ? `${formatScore(finalScore)} / 100` : 'Pendiente'}
                    </span>
                    {accredited !== null && (
                      <span> · Mínima aprobatoria: {schema.passingScore}</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenBreakdown(enrollment.id)}
                    className="btn btn-primary btn-sm"
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>Consultar desglose</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Sección informativa permanente: ¿Cómo se calcula mi calificación? */}
      <section
        aria-label="¿Cómo se calcula mi calificación?"
        className="portal-section-card"
        style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <HelpCircle size={18} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
            <div>
              <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 800, color: 'var(--text-main)' }}>
                ¿Cómo se calcula mi calificación?
              </h3>
              <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                {referenceSchema.name} · Esquema {referenceSchema.id} (v{referenceSchema.version}) · Idiomas:{' '}
                {referenceSchema.supportedLanguages.join(', ')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCriteriaGuide((prev) => !prev)}
            aria-expanded={showCriteriaGuide}
            aria-controls="evaluation-criteria-panel"
            className="btn btn-secondary btn-sm"
          >
            <span>Consultar criterios de evaluación</span>
            {showCriteriaGuide ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
          </button>
        </div>

        {/* Dos tarjetas diferenciadas: MT y FN */}
        <div className="requests-detail-grid">
          <div
            style={{
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderTop: '3px solid var(--ipn-guinda)',
              borderRadius: 'var(--radius-md)',
              padding: '0.95rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.45rem'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Medio curso (MT)
              </h4>
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  padding: '0.18rem 0.55rem',
                  borderRadius: '999px',
                  backgroundColor: 'var(--portal-icon-bg)',
                  color: 'var(--nav-active-color)'
                }}
              >
                Ponderación: {Math.round(referenceSchema.mtWeight * 100)}%
              </span>
            </div>
            <ul style={{ margin: '0.2rem 0 0 1.1rem', padding: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <li>Primer departamental: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.mtDepMax} puntos</strong></li>
              <li>Evaluación continua: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.mtContMax} puntos</strong></li>
              <li>Total: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.mtTotalMax} puntos</strong></li>
            </ul>
          </div>

          <div
            style={{
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderTop: '3px solid var(--ipn-oro)',
              borderRadius: 'var(--radius-md)',
              padding: '0.95rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.45rem'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
              <h4 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Fin de curso (FN)
              </h4>
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  padding: '0.18rem 0.55rem',
                  borderRadius: '999px',
                  backgroundColor: 'var(--color-warning-bg)',
                  color: 'var(--header-sub-oro)'
                }}
              >
                Ponderación: {Math.round(referenceSchema.fnWeight * 100)}%
              </span>
            </div>
            <ul style={{ margin: '0.2rem 0 0 1.1rem', padding: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <li>Segundo departamental: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.fnDepMax} puntos</strong></li>
              <li>Evidencias finales de la tarea integradora: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.fnTiMax} puntos</strong></li>
              <li>Evaluación continua: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.fnContMax} puntos</strong></li>
              <li>Total: <strong style={{ color: 'var(--text-main)' }}>{schemaTotals.fnTotalMax} puntos</strong></li>
            </ul>
          </div>
        </div>

        {/* Fórmula y calificación mínima aprobatoria */}
        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.75rem 0.95rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.6rem',
            fontSize: '0.84rem'
          }}
        >
          <div style={{ color: 'var(--text-main)' }}>
            <strong>Fórmula:</strong> Calificación final = (MT + FN) / 2
          </div>
          <div style={{ color: 'var(--color-success)', fontWeight: 700 }}>
            Calificación mínima aprobatoria: {referenceSchema.passingScore}/100
          </div>
        </div>

        {/* Sección desplegable: Consultar criterios de evaluación */}
        {showCriteriaGuide && (
          <div
            id="evaluation-criteria-panel"
            style={{
              borderTop: '1px solid var(--border-color)',
              paddingTop: '0.9rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.85rem'
            }}
          >
            <div className="requests-detail-grid">
              <div
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.85rem 1rem'
                }}
              >
                <h5 style={{ margin: '0 0 0.55rem 0', fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Criterios de Medio curso (MT)
                </h5>
                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem' }}>
                  {referenceSchema.mtCriteria.map((c) => (
                    <li key={c.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>{c.label}</span>
                      <strong style={{ color: 'var(--text-main)', whiteSpace: 'nowrap' }}>{c.maxPoints} puntos</strong>
                    </li>
                  ))}
                </ul>
              </div>

              <div
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.85rem 1rem'
                }}
              >
                <h5 style={{ margin: '0 0 0.55rem 0', fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Criterios de Fin de curso (FN)
                </h5>
                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem' }}>
                  {referenceSchema.fnCriteria.map((c) => (
                    <li key={c.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>{c.label}</span>
                      <strong style={{ color: 'var(--text-main)', whiteSpace: 'nowrap' }}>{c.maxPoints} puntos</strong>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
              <span>
                Los puntos de evaluación continua y tarea integradora no están condicionados por el resultado de los exámenes. Esta sección es informativa y no representa calificaciones obtenidas por el alumno.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Modal de desglose de evaluación */}
      {selectedItem && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="grade-detail-title"
          onClick={() => setSelectedItem(null)}
        >
          <div className="modal-content" style={{ maxWidth: '780px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '1rem' }}>
              <div>
                <span
                  style={{
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    padding: '0.2rem 0.55rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-main)'
                  }}
                >
                  {selectedItem.schema.id} v{selectedItem.schema.version}
                </span>
                <h3 id="grade-detail-title" style={{ margin: '0.45rem 0 0 0', fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  {selectedItem.enrollment.actividadNombre}
                </h3>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {selectedItem.enrollment.idioma} · Grupo {selectedItem.enrollment.grupo || 'Pendiente'} · Periodo {selectedItem.course?.semestrePeriodo || 'No disponible'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar desglose"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Información académica */}
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.9rem 1rem'
                }}
              >
                <h4 style={{ margin: '0 0 0.55rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Información académica
                </h4>
                <div className="requests-meta-grid" style={{ paddingTop: 0, borderTop: 'none' }}>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Docente</dt>
                    <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>
                      {selectedItem.enrollment.evaluacion?.docenteNombre ||
                        selectedItem.enrollment.profesorNombre ||
                        selectedItem.course?.profesorNombre ||
                        'No disponible'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Nivel</dt>
                    <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>
                      {selectedItem.course?.nivel || selectedItem.enrollment.nivel}
                      {selectedItem.course?.subnivel ? ` (${selectedItem.course.subnivel})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Esquema aplicable</dt>
                    <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>
                      {selectedItem.schema.name}
                    </dd>
                  </div>
                </div>
              </section>

              {selectedItem.inconsistencyReason && (
                <div
                  role="alert"
                  style={{
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem 1rem',
                    border: '1px solid var(--color-danger)',
                    backgroundColor: 'var(--color-danger-bg)',
                    color: 'var(--color-danger)',
                    fontSize: '0.82rem',
                    fontWeight: 600
                  }}
                >
                  Resultado no disponible por inconsistencias: {selectedItem.inconsistencyReason}
                </div>
              )}

              {/* Desglose MT y FN */}
              <div className="requests-detail-grid">
                {/* Medio curso (MT) */}
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Medio curso (MT)
                    </h4>
                    <span style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--nav-active-color)' }}>
                      {selectedItem.mt.published && selectedItem.mt.total !== null
                        ? `${formatScore(selectedItem.mt.total)} / 100`
                        : 'Pendiente'}
                    </span>
                  </div>

                  {!selectedItem.mt.published ? (
                    <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Evaluación de medio curso aún no publicada.
                    </p>
                  ) : selectedItem.mt.criteriaAvailable ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', fontSize: '0.8rem' }}>
                      {selectedItem.mt.criteria.map((c) => (
                        <div key={c.config.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <span style={{ color: 'var(--text-secondary)' }}>
                            {c.config.label}
                            {c.config.academicCode ? ` (${c.config.academicCode})` : ''}
                          </span>
                          <strong style={{ color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                            {c.score !== null ? `${formatScore(c.score)} / ${c.config.maxPoints}` : 'Pendiente'}
                          </strong>
                        </div>
                      ))}
                      <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.4rem', marginTop: '0.2rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        <div>Primer departamental: <strong>{formatScore(selectedItem.mt.subtotals.departamental)} / 80</strong></div>
                        <div>Evaluación continua MT: <strong>{formatScore(selectedItem.mt.subtotals.continua)} / 20</strong></div>
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Total MT publicado: <strong>{formatScore(selectedItem.mt.total)} / 100</strong>. Desglose individual por criterio no registrado en este expediente histórico.
                    </p>
                  )}
                </section>

                {/* Fin de curso (FN) */}
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Fin de curso (FN)
                    </h4>
                    <span style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--nav-active-color)' }}>
                      {selectedItem.fn.published && selectedItem.fn.total !== null
                        ? `${formatScore(selectedItem.fn.total)} / 100`
                        : 'Pendiente'}
                    </span>
                  </div>

                  {!selectedItem.fn.published ? (
                    <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Evaluación de fin de curso aún no publicada.
                    </p>
                  ) : selectedItem.fn.criteriaAvailable ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', fontSize: '0.8rem' }}>
                      {selectedItem.fn.criteria.map((c) => (
                        <div key={c.config.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <span style={{ color: 'var(--text-secondary)' }}>
                            {c.config.label}
                            {c.config.academicCode ? ` (${c.config.academicCode})` : ''}
                          </span>
                          <strong style={{ color: 'var(--text-main)', whiteSpace: 'nowrap' }}>
                            {c.score !== null ? `${formatScore(c.score)} / ${c.config.maxPoints}` : 'Pendiente'}
                          </strong>
                        </div>
                      ))}
                      <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.4rem', marginTop: '0.2rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        <div>Segundo departamental: <strong>{formatScore(selectedItem.fn.subtotals.departamental)} / 60</strong></div>
                        <div>Evidencias finales TI: <strong>{formatScore(selectedItem.fn.subtotals.evidenciasTi)} / 20</strong></div>
                        <div>Evaluación continua FN: <strong>{formatScore(selectedItem.fn.subtotals.continua)} / 20</strong></div>
                      </div>
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Total FN publicado: <strong>{formatScore(selectedItem.fn.total)} / 100</strong>. Desglose individual por criterio no registrado en este expediente histórico.
                    </p>
                  )}
                </section>
              </div>

              {/* Resultado final */}
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.95rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.55rem'
                }}
              >
                <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Resultado final
                </h4>
                <div className="requests-meta-grid" style={{ paddingTop: 0, borderTop: 'none' }}>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Fórmula aplicada</dt>
                    <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)', fontSize: '0.84rem' }}>
                      (MT + FN) / 2
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Calificación final</dt>
                    <dd style={{ margin: 0, fontWeight: 800, color: 'var(--text-main)', fontSize: '0.95rem' }}>
                      {selectedItem.finalScore !== null ? `${formatScore(selectedItem.finalScore)} / 100` : 'Pendiente'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Mínima aprobatoria / Acreditación</dt>
                    <dd style={{ margin: 0, fontWeight: 700, fontSize: '0.84rem', color: selectedItem.accredited ? 'var(--color-success)' : selectedItem.accredited === false ? 'var(--color-danger)' : 'var(--text-main)' }}>
                      {selectedItem.schema.passingScore} pts ·{' '}
                      {selectedItem.accredited === true
                        ? 'Acreditado'
                        : selectedItem.accredited === false
                        ? 'No acreditado'
                        : 'Pendiente'}
                    </dd>
                  </div>
                </div>

                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', paddingTop: '0.35rem', borderTop: '1px solid var(--border-color)' }}>
                  <strong style={{ color: 'var(--text-main)' }}>Nivel siguiente: </strong>
                  {selectedItem.nextLevelText}
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.4rem', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                  <span>{selectedItem.schema.roundingRuleNote}</span>
                </div>
              </section>
            </div>

            <div className="modal-footer">
              {onNavigateStudentTab && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedItem(null);
                    onNavigateStudentTab('cursos');
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <span>Ir a Mis cursos</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={() => setSelectedItem(null)} className="btn btn-primary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
