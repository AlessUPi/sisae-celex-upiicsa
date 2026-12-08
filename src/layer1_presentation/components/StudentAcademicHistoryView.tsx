import React, { useState, useMemo, useEffect } from 'react';
import {
  Award,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Search,
  Filter,
  RotateCcw,
  ArrowUpDown,
  Eye,
  X,
  SlidersHorizontal,
  BookOpen,
  GraduationCap,
  Info
} from 'lucide-react';
import {
  academicHistoryService,
  type AcademicHistoryRecord,
  type AcademicHistoryStatus
} from '../../layer2_business/academicHistoryService';
import { formatExactScore } from '../../layer2_business/gradeService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { formatDateOnlyMexicoCity, parseInstitutionDate } from '../../utils/dateFormatter';
import type { AuthSession } from '../../types';

interface StudentAcademicHistoryViewProps {
  session: AuthSession;
  onNavigateStudentTab?: (tab: 'cursos' | 'calificaciones') => void;
}

type SortOrder = 'NEWEST' | 'OLDEST';

const getHistoryStatusBadge = (status: AcademicHistoryStatus) => {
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
    case 'INCONSISTENTE':
      return {
        label: 'Resultado no disponible por inconsistencias',
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: AlertTriangle
      };
    case 'CONCLUIDO_PENDIENTE':
    default:
      return {
        label: 'Concluido pendiente de evaluación',
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-bg)',
        icon: Clock
      };
  }
};

export const StudentAcademicHistoryView: React.FC<StudentAcademicHistoryViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [periodFilter, setPeriodFilter] = useState<string>('ALL');
  const [resultFilter, setResultFilter] = useState<'ALL' | AcademicHistoryStatus>('ALL');
  const [sortOrder, setSortOrder] = useState<SortOrder>('NEWEST');

  const [selectedRecord, setSelectedRecord] = useState<AcademicHistoryRecord | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!selectedRecord) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedRecord(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedRecord]);

  const historyRecords = useMemo<AcademicHistoryRecord[]>(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];
    return academicHistoryService.getAuthenticatedStudentHistory();
  }, [session.isAuthenticated, session.user, repoVersion]);

  useEffect(() => {
    if (!selectedRecord) return;
    const res = academicHistoryService.getStudentHistoryDetail(selectedRecord.enrollment.id);
    if (res.authorized && res.record) {
      setSelectedRecord(res.record);
    } else {
      setSelectedRecord(null);
    }
  }, [repoVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4 Indicadores dinámicos (independientes de los filtros)
  const indicators = useMemo(
    () => academicHistoryService.computeIndicators(historyRecords),
    [historyRecords]
  );

  // Trayectoria académica por idioma
  const languageTrajectories = useMemo(
    () => academicHistoryService.buildLanguageTrajectories(historyRecords),
    [historyRecords]
  );

  const availableLanguages = useMemo(() => {
    const set = new Set<string>();
    historyRecords.forEach((r) => {
      if (r.enrollment.idioma) set.add(r.enrollment.idioma);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [historyRecords]);

  const availableLevels = useMemo(() => {
    const set = new Set<string>();
    historyRecords.forEach((r) => {
      if (r.levelDisplay && r.levelDisplay !== 'No disponible') set.add(r.levelDisplay);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [historyRecords]);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    historyRecords.forEach((r) => {
      if (r.period && r.period !== 'No disponible') set.add(r.period);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a, 'es-MX'));
  }, [historyRecords]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    languageFilter !== 'ALL' ||
    levelFilter !== 'ALL' ||
    periodFilter !== 'ALL' ||
    resultFilter !== 'ALL' ||
    sortOrder !== 'NEWEST';

  const clearFilters = () => {
    setSearchQuery('');
    setLanguageFilter('ALL');
    setLevelFilter('ALL');
    setPeriodFilter('ALL');
    setResultFilter('ALL');
    setSortOrder('NEWEST');
  };

  const filteredRecords = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = historyRecords.filter((rec) => {
      if (query) {
        const matchesName = (rec.enrollment.actividadNombre || '').toLowerCase().includes(query);
        if (!matchesName) return false;
      }
      if (languageFilter !== 'ALL' && rec.enrollment.idioma !== languageFilter) {
        return false;
      }
      if (levelFilter !== 'ALL' && rec.levelDisplay !== levelFilter) {
        return false;
      }
      if (periodFilter !== 'ALL' && rec.period !== periodFilter) {
        return false;
      }
      if (resultFilter !== 'ALL' && rec.historyStatus !== resultFilter) {
        return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const timeA =
        parseInstitutionDate(a.fechaFin || a.fechaInicio || a.enrollment.fechaInscripcion)?.getTime() ?? 0;
      const timeB =
        parseInstitutionDate(b.fechaFin || b.fechaInicio || b.enrollment.fechaInscripcion)?.getTime() ?? 0;
      return sortOrder === 'NEWEST' ? timeB - timeA : timeA - timeB;
    });
  }, [historyRecords, searchQuery, languageFilter, levelFilter, periodFilter, resultFilter, sortOrder]);

  const handleOpenDetail = (enrollmentId: string) => {
    setDetailError(null);
    const res = academicHistoryService.getStudentHistoryDetail(enrollmentId);
    if (!res.authorized || !res.record) {
      setDetailError(res.error || 'No fue posible consultar el registro histórico.');
      return;
    }
    setSelectedRecord(res.record);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div>
        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
          Historial académico
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
          Consulta tu trayectoria académica, cursos concluidos, resultados históricos y niveles acreditados en CELEX.
        </p>
      </div>

      {/* 4 Indicadores dinámicos */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos concluidos
            </span>
            <BookOpen size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {indicators.concludedCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Registros históricos</span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos acreditados
            </span>
            <CheckCircle2 size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success)' }}>
            {indicators.accreditedCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Aprobados con calificación válida</span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos no acreditados
            </span>
            <XCircle size={16} style={{ color: 'var(--color-danger)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-danger)' }}>
            {indicators.notAccreditedCount}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Sin acreditar en periodo</span>
        </div>

        <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Promedio histórico general
            </span>
            <Award size={16} style={{ color: 'var(--header-sub-oro)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--header-sub-oro)' }}>
            {indicators.historicalAverage !== null ? formatExactScore(indicators.historicalAverage) : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            {indicators.historicalAverage !== null ? 'Evaluaciones completas publicadas' : 'Sin evaluaciones completas'}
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

      {/* Estado vacío general */}
      {historyRecords.length === 0 ? (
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
            <GraduationCap size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '460px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Aún no tienes registros en tu historial académico.
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.4rem 0 0 0' }}>
              Tu trayectoria académica estará disponible conforme concluyas tus cursos y se publiquen tus resultados.
            </p>
          </div>
          {onNavigateStudentTab && (
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.65rem', marginTop: '0.35rem' }}>
              <button type="button" onClick={() => onNavigateStudentTab('cursos')} className="btn btn-primary btn-sm">
                <BookOpen size={15} aria-hidden="true" />
                <span>Consultar Mis cursos</span>
              </button>
              <button type="button" onClick={() => onNavigateStudentTab('calificaciones')} className="btn btn-secondary btn-sm">
                <Award size={15} aria-hidden="true" />
                <span>Consultar Calificaciones</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Trayectoria por idioma */}
          <section aria-label="Trayectoria por idioma" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Trayectoria por idioma
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {languageTrajectories.map((traj) => (
                <article key={traj.idioma} className="portal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>
                      {traj.idioma}
                    </h4>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--nav-active-color)' }}>
                      {traj.uniqueAccreditedLevels.length}{' '}
                      {traj.uniqueAccreditedLevels.length === 1 ? 'nivel único acreditado' : 'niveles únicos acreditados'} ·{' '}
                      {traj.attemptsCount} {traj.attemptsCount === 1 ? 'intento registrado' : 'intentos registrados'}
                    </span>
                  </div>

                  {/* Niveles únicos acreditados */}
                  {traj.uniqueAccreditedLevels.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                      {traj.uniqueAccreditedLevels.map((lvl) => (
                        <span
                          key={lvl.key}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.3rem',
                            padding: '0.3rem 0.7rem',
                            borderRadius: 'var(--radius-sm)',
                            backgroundColor: 'var(--color-success-bg)',
                            border: '1px solid var(--color-success)',
                            color: 'var(--color-success)',
                            fontSize: '0.78rem',
                            fontWeight: 700
                          }}
                        >
                          <CheckCircle2 size={13} aria-hidden="true" />
                          <span>{lvl.label}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Sin niveles acreditados registrados en este idioma.
                    </p>
                  )}

                  <div className="requests-meta-grid">
                    <div>
                      <span style={{ display: 'block', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        Último nivel acreditado (secuencia)
                      </span>
                      <span style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--text-main)' }}>
                        {traj.highestAccreditedLevelLabel || 'No disponible'}
                      </span>
                    </div>
                    <div>
                      <span style={{ display: 'block', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        Promedio histórico en {traj.idioma}
                      </span>
                      <span style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--text-main)' }}>
                        {traj.languageAverage !== null ? formatExactScore(traj.languageAverage) : '—'}
                      </span>
                    </div>
                    <div>
                      <span style={{ display: 'block', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        Nivel siguiente
                      </span>
                      <span style={{ fontWeight: 600, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        {traj.nextLevelText}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Búsqueda y filtros del registro académico */}
          <section
            aria-label="Búsqueda y filtros del historial académico"
            className="portal-section-card"
            style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
              <h3 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Registro académico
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
                  aria-label="Buscar registros académicos por curso"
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
                  aria-label="Ordenar historial"
                  style={{ paddingLeft: '2.2rem', backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="NEWEST">Más recientes primero</option>
                  <option value="OLDEST">Más antiguos primero</option>
                </select>
              </div>
            </div>

            <div className="requests-filters-grid">
              <div>
                <label
                  htmlFor="history-filter-language"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Idioma
                </label>
                <select
                  id="history-filter-language"
                  value={languageFilter}
                  onChange={(e) => setLanguageFilter(e.target.value)}
                  style={{ backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL">Todos los idiomas</option>
                  {availableLanguages.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="history-filter-level"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Nivel
                </label>
                <select
                  id="history-filter-level"
                  value={levelFilter}
                  onChange={(e) => setLevelFilter(e.target.value)}
                  style={{ backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL">Todos los niveles</option>
                  {availableLevels.map((lv) => (
                    <option key={lv} value={lv}>{lv}</option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="history-filter-period"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Periodo escolar
                </label>
                <select
                  id="history-filter-period"
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value)}
                  style={{ backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL">Todos los periodos</option>
                  {availablePeriods.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="history-filter-result"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Resultado académico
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
                    id="history-filter-result"
                    value={resultFilter}
                    onChange={(e) => setResultFilter(e.target.value as 'ALL' | AcademicHistoryStatus)}
                    style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                  >
                    <option value="ALL">Todos los resultados</option>
                    <option value="ACREDITADO">Acreditado</option>
                    <option value="NO_ACREDITADO">No acreditado</option>
                    <option value="CONCLUIDO_PENDIENTE">Concluido pendiente de evaluación</option>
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
                {filteredRecords.length === 1
                  ? '1 registro encontrado'
                  : `${filteredRecords.length} registros encontrados`}
              </span>

              {hasActiveFilters && (
                <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Limpiar filtros</span>
                </button>
              )}
            </div>
          </section>

          {/* Listado o estado sin coincidencias */}
          {filteredRecords.length === 0 ? (
            <div
              className="portal-section-card"
              style={{ textAlign: 'center', padding: '2rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}
            >
              <Search size={24} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  No se encontraron registros con los filtros aplicados
                </h3>
                <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Limpia los filtros para visualizar todo tu historial académico.
                </p>
              </div>
              <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
                <RotateCcw size={14} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
              {filteredRecords.map((rec) => {
                const { enrollment, grade, historyStatus, levelDisplay, period, fechaInicio, fechaFin, modalidad } = rec;
                const badge = getHistoryStatusBadge(historyStatus);
                const BadgeIcon = badge.icon;

                return (
                  <article key={enrollment.id} className="requests-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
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
                          Grupo: {enrollment.grupo || 'No disponible'}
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
                      <h4 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: 'var(--text-main)' }}>
                        {enrollment.actividadNombre}
                      </h4>
                      <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        Nivel: {levelDisplay} · Periodo: {period} · Modalidad: {modalidad}
                        {(fechaInicio || fechaFin) && (
                          <> · {fechaInicio ? formatDateOnlyMexicoCity(fechaInicio) : 'No disponible'} — {fechaFin ? formatDateOnlyMexicoCity(fechaFin) : 'No disponible'}</>
                        )}
                        {rec.usesCatalogReference && (
                          <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}> · (Referencia del catálogo actual)</span>
                        )}
                      </p>
                    </div>

                    <div className="requests-meta-grid">
                      <div>
                        <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Evaluación MT</span>
                        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                          {grade.mt.published && grade.mt.total !== null ? `${formatExactScore(grade.mt.total)} / ${grade.mt.maxPoints}` : 'Pendiente'}
                        </span>
                      </div>
                      <div>
                        <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Evaluación FN</span>
                        <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                          {grade.fn.published && grade.fn.total !== null ? `${formatExactScore(grade.fn.total)} / ${grade.fn.maxPoints}` : 'Pendiente'}
                        </span>
                      </div>
                      <div>
                        <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Calificación final</span>
                        <span style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--nav-active-color)' }}>
                          {grade.finalScore !== null ? `${formatExactScore(grade.finalScore)} / 100` : 'Pendiente'}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '0.2rem' }}>
                      <button type="button" onClick={() => handleOpenDetail(enrollment.id)} className="btn btn-primary btn-sm">
                        <Eye size={14} aria-hidden="true" />
                        <span>Consultar detalles</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal de detalle de registro histórico (solo lectura) */}
      {selectedRecord && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-detail-title"
          onClick={() => setSelectedRecord(null)}
        >
          <div className="modal-content" style={{ maxWidth: '760px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '1rem' }}>
              <div>
                <h3 id="history-detail-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  {selectedRecord.enrollment.actividadNombre}
                </h3>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  {selectedRecord.enrollment.idioma} · {selectedRecord.levelDisplay} · Periodo {selectedRecord.period}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar detalle histórico"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.9rem 1rem'
                }}
              >
                <h4 style={{ margin: '0 0 0.6rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Información del registro académico
                </h4>
                <div className="requests-meta-grid" style={{ paddingTop: 0, borderTop: 'none' }}>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Folio / ID de inscripción</dt>
                    <dd style={{ margin: 0, fontFamily: 'monospace', fontWeight: 600, fontSize: '0.82rem', color: 'var(--text-main)' }}>
                      {selectedRecord.enrollment.folio || selectedRecord.enrollment.id}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Grupo y docente</dt>
                    <dd style={{ margin: 0, fontWeight: 600, fontSize: '0.84rem', color: 'var(--text-main)' }}>
                      {selectedRecord.enrollment.grupo || 'No disponible'} · {selectedRecord.docente}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Modalidad y fechas</dt>
                    <dd style={{ margin: 0, fontWeight: 600, fontSize: '0.84rem', color: 'var(--text-main)' }}>
                      {selectedRecord.modalidad} ·{' '}
                      {selectedRecord.fechaInicio ? formatDateOnlyMexicoCity(selectedRecord.fechaInicio) : 'No disponible'} —{' '}
                      {selectedRecord.fechaFin ? formatDateOnlyMexicoCity(selectedRecord.fechaFin) : 'No disponible'}
                    </dd>
                  </div>
                </div>
              </section>

              {selectedRecord.grade.inconsistencyReason && (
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
                  Resultado no disponible por inconsistencias: {selectedRecord.grade.inconsistencyReason}
                </div>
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Medio curso (MT)
                    </h4>
                    <strong style={{ color: 'var(--nav-active-color)' }}>
                      {selectedRecord.grade.mt.published && selectedRecord.grade.mt.total !== null
                        ? `${formatExactScore(selectedRecord.grade.mt.total)} / ${selectedRecord.grade.mt.maxPoints}`
                        : 'Pendiente'}
                    </strong>
                  </div>
                  {!selectedRecord.grade.mt.published ? (
                    <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Evaluación no publicada.
                    </p>
                  ) : selectedRecord.grade.mt.criteriaAvailable ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem' }}>
                      {selectedRecord.grade.mt.criteria.map((c) => (
                        <div key={c.config.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <span style={{ color: 'var(--text-secondary)' }}>{c.config.label}</span>
                          <strong style={{ color: 'var(--text-main)' }}>
                            {c.score !== null ? `${formatExactScore(c.score)} / ${c.config.maxPoints}` : 'Pendiente'}
                          </strong>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Desglose individual no registrado en este expediente histórico.
                    </p>
                  )}
                </section>

                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.9rem 1rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <h4 style={{ margin: 0, fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Fin de curso (FN)
                    </h4>
                    <strong style={{ color: 'var(--nav-active-color)' }}>
                      {selectedRecord.grade.fn.published && selectedRecord.grade.fn.total !== null
                        ? `${formatExactScore(selectedRecord.grade.fn.total)} / ${selectedRecord.grade.fn.maxPoints}`
                        : 'Pendiente'}
                    </strong>
                  </div>
                  {!selectedRecord.grade.fn.published ? (
                    <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      Evaluación no publicada.
                    </p>
                  ) : selectedRecord.grade.fn.criteriaAvailable ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.8rem' }}>
                      {selectedRecord.grade.fn.criteria.map((c) => (
                        <div key={c.config.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                          <span style={{ color: 'var(--text-secondary)' }}>{c.config.label}</span>
                          <strong style={{ color: 'var(--text-main)' }}>
                            {c.score !== null ? `${formatExactScore(c.score)} / ${c.config.maxPoints}` : 'Pendiente'}
                          </strong>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Desglose individual no registrado en este expediente histórico.
                    </p>
                  )}
                </section>
              </div>

              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.9rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.45rem'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', fontSize: '0.9rem' }}>
                  <span><strong>Calificación final:</strong> {selectedRecord.grade.finalScore !== null ? `${formatExactScore(selectedRecord.grade.finalScore)} / 100` : 'Pendiente'}</span>
                  <span><strong>Resultado:</strong> {getHistoryStatusBadge(selectedRecord.historyStatus).label}</span>
                </div>
                {selectedRecord.enrollment.evaluacion?.fechaEvaluacion && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                    <strong>Fecha de publicación registrada:</strong> {selectedRecord.enrollment.evaluacion.fechaEvaluacion}
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.4rem', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                  <span>Consulta histórica de solo lectura de tus inscripciones y resultados académicos registrados en SISAE CELEX.</span>
                </div>
              </section>
            </div>

            <div className="modal-footer">
              <button type="button" onClick={() => setSelectedRecord(null)} className="btn btn-primary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
