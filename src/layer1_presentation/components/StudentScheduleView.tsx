import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Clock,
  BookOpen,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  List,
  LayoutGrid,
  Filter,
  RotateCcw,
  Eye,
  X,
  MapPin,
  UserCheck,
  FileText,
  ArrowRight,
  Info,
  CheckCircle2
} from 'lucide-react';
import {
  formatDateOnlyMexicoCity,
  getMexicoCityTimeInfo
} from '../../utils/dateFormatter';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import {
  addDaysToDateKey,
  getMondayWeekStartKey,
  getWeekDateKeys,
  scheduleService,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  type ResolvedAcademicAssignment,
  type ScheduleOccurrence,
  type ScheduleOverlap,
  type WeekdayNumber
} from '../../layer2_business/scheduleService';
import { dbRepository } from '../../layer3_data/dbRepository';
import type { AuthSession } from '../../types';

interface StudentScheduleViewProps {
  session: AuthSession;
  onNavigateStudentTab?: (tab: 'solicitudes' | 'cursos') => void;
}

type ViewMode = 'CALENDAR' | 'LIST';

const COURSE_PALETTE = [
  { bg: '#59152F', text: '#FFFFFF', border: '#791D42' }, // Guinda IPN
  { bg: '#916733', text: '#FFFFFF', border: '#B58849' }, // Oro IPN
  { bg: '#0369A1', text: '#FFFFFF', border: '#38BDF8' }, // Azul institucional
  { bg: '#15803D', text: '#FFFFFF', border: '#34D399' }, // Verde académico
  { bg: '#6D28D9', text: '#FFFFFF', border: '#A78BFA' }  // Violeta contraste
];

const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const formatShortDayDate = (dateKey: string): string => {
  const [, m, d] = dateKey.split('-').map(Number);
  return `${d} ${SHORT_MONTHS[(m || 1) - 1] || ''}`;
};

const formatWeekRangeLabel = (weekStartKey: string): string => {
  const weekEndKey = addDaysToDateKey(weekStartKey, 6);
  const [y1, m1, d1] = weekStartKey.split('-').map(Number);
  const [y2, m2, d2] = weekEndKey.split('-').map(Number);
  const mon1 = SHORT_MONTHS[(m1 || 1) - 1] || '';
  const mon2 = SHORT_MONTHS[(m2 || 1) - 1] || '';

  if (y1 !== y2) {
    return `${d1} ${mon1} ${y1} – ${d2} ${mon2} ${y2}`;
  }
  if (m1 !== m2) {
    return `${d1} ${mon1} – ${d2} ${mon2}, ${y1}`;
  }
  return `${d1} – ${d2} ${mon1}, ${y1}`;
};

const formatDurationLabel = (minutes: number): string => {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs > 0 && mins > 0) return `${hrs} h ${mins} min`;
  if (hrs > 0) return `${hrs} ${hrs === 1 ? 'hora' : 'horas'}`;
  return `${mins} min`;
};

const PIXELS_PER_HOUR = 56;

export const StudentScheduleView: React.FC<StudentScheduleViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [nowTick, setNowTick] = useState(() => new Date());
  const [weekStartKey, setWeekStartKey] = useState(() => getMondayWeekStartKey(new Date()));
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'LIST' : 'CALENDAR'
  );
  const [courseFilter, setCourseFilter] = useState<string>('ALL');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [selectedOccurrence, setSelectedOccurrence] = useState<ScheduleOccurrence | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    const timer = window.setInterval(() => {
      setNowTick(new Date());
    }, 60_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!selectedOccurrence) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedOccurrence(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedOccurrence]);

  // 1. Asignaciones resueltas del alumno autenticado (sin cancelar)
  const assignments = useMemo<ResolvedAcademicAssignment[]>(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];
    return scheduleService.getAuthenticatedStudentAssignments();
  }, [session.isAuthenticated, session.user, repoVersion]);

  const scheduledAssignments = useMemo(
    () =>
      assignments.filter(
        (a) =>
          a.hasSchedule &&
          a.scheduleSource === 'ENROLLMENT' &&
          scheduleService.hasValidPeriod(a)
      ),
    [assignments]
  );

  const pendingScheduleAssignments = useMemo(
    () =>
      assignments.filter(
        (a) =>
          !a.hasSchedule ||
          a.scheduleSource !== 'ENROLLMENT' ||
          !scheduleService.hasValidPeriod(a)
      ),
    [assignments]
  );

  // Mapa estable de colores por inscripción
  const colorByEnrollmentId = useMemo(() => {
    const map = new Map<string, (typeof COURSE_PALETTE)[number]>();
    assignments.forEach((a, idx) => {
      map.set(a.enrollmentId, COURSE_PALETTE[idx % COURSE_PALETTE.length]);
    });
    return map;
  }, [assignments]);

  // 2. Ocurrencias y traslapes reales de la semana seleccionada (sin filtros visuales)
  const weeklyOccurrences = useMemo(
    () => scheduleService.generateWeeklyOccurrences(scheduledAssignments, weekStartKey),
    [scheduledAssignments, weekStartKey]
  );

  const weeklyOverlaps = useMemo(
    () => scheduleService.detectWeeklyOverlaps(weeklyOccurrences),
    [weeklyOccurrences]
  );

  // 3. 4 indicadores dinámicos de la semana seleccionada
  const metrics = useMemo(
    () => scheduleService.computeWeeklyScheduleMetrics(weeklyOccurrences, weeklyOverlaps),
    [weeklyOccurrences, weeklyOverlaps]
  );

  // 4. Próxima clase y clase en curso (independientes de la semana vista)
  const { currentClass, nextClass } = useMemo(
    () => scheduleService.findCurrentAndNextClass(scheduledAssignments, nowTick),
    [scheduledAssignments, nowTick]
  );

  // 5. Opciones de filtro y ocurrencias filtradas
  const availableLanguages = useMemo(() => {
    const set = new Set<string>();
    assignments.forEach((a) => {
      if (a.idioma) set.add(a.idioma);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [assignments]);

  const hasActiveFilters = courseFilter !== 'ALL' || languageFilter !== 'ALL';

  const clearFilters = () => {
    setCourseFilter('ALL');
    setLanguageFilter('ALL');
  };

  const filteredOccurrences = useMemo(
    () =>
      weeklyOccurrences.filter((occ) => {
        if (courseFilter !== 'ALL' && occ.enrollmentId !== courseFilter) return false;
        if (languageFilter !== 'ALL' && occ.idioma !== languageFilter) return false;
        return true;
      }),
    [weeklyOccurrences, courseFilter, languageFilter]
  );

  // Conjunto de ocurrencias con traslape para etiquetado visual y textual
  const overlappingOccurrenceIds = useMemo(() => {
    const ids = new Set<string>();
    weeklyOverlaps.forEach((ov) => {
      ids.add(ov.occurrenceA.occurrenceId);
      ids.add(ov.occurrenceB.occurrenceId);
    });
    return ids;
  }, [weeklyOverlaps]);

  // Rango dinámico del eje vertical (formato 24 horas)
  const { minHour, maxHour } = useMemo(() => {
    const source = filteredOccurrences.length > 0 ? filteredOccurrences : weeklyOccurrences;
    if (source.length === 0) {
      return { minHour: 8, maxHour: 18 };
    }
    let minM = 24 * 60;
    let maxM = 0;
    source.forEach((occ) => {
      if (occ.startMinutes < minM) minM = occ.startMinutes;
      if (occ.endMinutes > maxM) maxM = occ.endMinutes;
    });
    const startH = Math.max(0, Math.floor(minM / 60) - 1);
    const endH = Math.min(24, Math.ceil(maxM / 60) + 1);
    return {
      minHour: startH,
      maxHour: Math.max(startH + 2, endH)
    };
  }, [filteredOccurrences, weeklyOccurrences]);

  const weekDateKeys = useMemo(() => getWeekDateKeys(weekStartKey), [weekStartKey]);
  const todayKey = useMemo(() => getMexicoCityTimeInfo(nowTick).dateKey, [nowTick]);

  const handleSelectOccurrence = (occ: ScheduleOccurrence) => {
    setDetailError(null);
    const res = enrollmentService.getStudentEnrollmentDetail(occ.enrollmentId);
    if (!res.authorized) {
      setDetailError(res.error || 'Operación no autorizada para consultar este horario.');
      return;
    }
    setSelectedOccurrence(occ);
  };

  const selectedOccurrenceOverlaps = useMemo<ScheduleOverlap[]>(() => {
    if (!selectedOccurrence) return [];
    return scheduleService.detectClassOverlapsOnDate(scheduledAssignments, selectedOccurrence);
  }, [selectedOccurrence, scheduledAssignments]);

  // Posicionamiento de bloques por día (manejo de traslapes lado a lado)
  const positionedByDay = useMemo(() => {
    const map = new Map<
      string,
      Array<{ occ: ScheduleOccurrence; lane: number; totalLanes: number }>
    >();

    for (const dateKey of weekDateKeys) {
      const dayList = filteredOccurrences
        .filter((o) => o.dateKey === dateKey)
        .sort((a, b) => a.startMinutes - b.startMinutes);

      // Asignar carriles (lanes) para bloques que se traslapan visualmente
      const laneEnds: number[] = [];
      const temp: Array<{ occ: ScheduleOccurrence; lane: number }> = [];

      for (const occ of dayList) {
        let assignedLane = laneEnds.findIndex((endMin) => endMin <= occ.startMinutes);
        if (assignedLane === -1) {
          assignedLane = laneEnds.length;
          laneEnds.push(occ.endMinutes);
        } else {
          laneEnds[assignedLane] = occ.endMinutes;
        }
        temp.push({ occ, lane: assignedLane });
      }

      const totalLanes = Math.max(1, laneEnds.length);
      map.set(
        dateKey,
        temp.map((item) => ({ ...item, totalLanes }))
      );
    }

    return map;
  }, [weekDateKeys, filteredOccurrences]);

  const hoursAxis = useMemo(
    () => Array.from({ length: maxHour - minHour + 1 }, (_, i) => minHour + i),
    [minHour, maxHour]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Mis horarios
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
            Consulta tus clases programadas en formato semanal o de lista, próximas sesiones y posibles traslapes.
          </p>
        </div>
      </div>

      {/* 4 Indicadores dinámicos de la semana seleccionada */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos programados
            </span>
            <BookOpen size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--text-main)' }}>
            {metrics.scheduledCoursesCount}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Clases semanales
            </span>
            <Calendar size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {metrics.weeklyClassesCount}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Horas semanales
            </span>
            <Clock size={16} style={{ color: 'var(--header-sub-oro)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--header-sub-oro)' }}>
            {metrics.weeklyHours}
          </div>
          <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Horas programadas</span>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Traslapes detectados
            </span>
            {metrics.overlapsCount > 0 ? (
              <AlertTriangle size={16} style={{ color: 'var(--color-danger)', flexShrink: 0 }} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
            )}
          </div>
          <div
            style={{
              fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)',
              fontWeight: 800,
              color: metrics.overlapsCount > 0 ? 'var(--color-danger)' : 'var(--color-success)'
            }}
          >
            {metrics.overlapsCount}
          </div>
        </div>
      </div>

      {/* Error de autorización */}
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

      {/* Estado vacío 1: Sin inscripciones confirmadas */}
      {assignments.length === 0 ? (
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
            <Calendar size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '460px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Aún no tienes horarios asignados.
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.4rem 0 0 0' }}>
              Tus clases aparecerán aquí cuando tu inscripción haya sido confirmada y se te haya asignado un horario académico.
            </p>
          </div>
          {onNavigateStudentTab && (
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0.65rem', marginTop: '0.35rem' }}>
              <button
                type="button"
                onClick={() => onNavigateStudentTab('solicitudes')}
                className="btn btn-primary btn-sm"
              >
                <FileText size={15} aria-hidden="true" />
                <span>Consultar Mis solicitudes</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateStudentTab('cursos')}
                className="btn btn-secondary btn-sm"
              >
                <span>Ir a Mis cursos</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Aviso de cursos pendientes de asignación horaria */}
          {pendingScheduleAssignments.length > 0 && (
            <div
              style={{
                borderRadius: 'var(--radius-md)',
                padding: '0.8rem 1rem',
                border: '1px solid var(--color-warning)',
                backgroundColor: 'var(--color-warning-bg)',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.55rem',
                fontSize: '0.82rem'
              }}
            >
              <Info size={16} style={{ color: 'var(--color-warning)', flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
              <div style={{ color: 'var(--text-main)' }}>
                <strong>Cursos con horario pendiente de asignación ({pendingScheduleAssignments.length}):</strong>{' '}
                {pendingScheduleAssignments.map((a) => a.courseName).join(', ')}. Los indicadores superiores reflejan únicamente las clases con horario asignado.
              </div>
            </div>
          )}

          {/* Sección destacada: Clase en curso / Próxima clase */}
          <section className="portal-section-card" aria-label="Próxima clase">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {currentClass && (
                <div
                  style={{
                    backgroundColor: 'var(--color-info-bg)',
                    border: '1px solid var(--color-info)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.75rem 0.9rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.6rem'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--color-info)', textTransform: 'uppercase' }}>
                      Clase actualmente en curso
                    </div>
                    <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {currentClass.courseName} ({currentClass.startTime} – {currentClass.endTime})
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Grupo {currentClass.grupo} · {currentClass.aula} · {currentClass.modalidad}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectOccurrence(currentClass)}
                    className="btn btn-secondary btn-sm"
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>Detalles</span>
                  </button>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.75rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--portal-icon-bg)',
                      color: 'var(--nav-active-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <Clock size={20} aria-hidden="true" />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--nav-active-color)', textTransform: 'uppercase' }}>
                      Próxima clase
                    </div>
                    {nextClass ? (
                      <>
                        <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                          {nextClass.courseName}
                        </div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                          {nextClass.weekdayLabel} {nextClass.dateFormatted} · {nextClass.startTime} – {nextClass.endTime} · Grupo {nextClass.grupo} · {nextClass.aula} · {nextClass.modalidad}
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                        No existen próximas clases programadas a partir de la fecha y hora actual.
                      </div>
                    )}
                  </div>
                </div>

                {nextClass && (
                  <button
                    type="button"
                    onClick={() => handleSelectOccurrence(nextClass)}
                    className="btn btn-secondary btn-sm"
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>Ver clase</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Advertencia general de traslapes detectados en la semana */}
          {weeklyOverlaps.length > 0 && (
            <section
              role="alert"
              style={{
                borderRadius: 'var(--radius-md)',
                padding: '0.9rem 1rem',
                border: '1px solid var(--color-danger)',
                backgroundColor: 'var(--color-danger-bg)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: 700, fontSize: '0.875rem', color: 'var(--color-danger)' }}>
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  Se detectaron {weeklyOverlaps.length}{' '}
                  {weeklyOverlaps.length === 1 ? 'traslape de horario' : 'traslapes de horario'} en esta semana
                </span>
              </div>
              <ul style={{ margin: '0 0 0 1.1rem', padding: 0, fontSize: '0.8rem', color: 'var(--text-main)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                {weeklyOverlaps.map((ov) => (
                  <li key={ov.pairKey}>
                    <strong>{ov.dateFormatted}</strong> ({ov.overlapStartTime} – {ov.overlapEndTime}):{' '}
                    {ov.occurrenceA.courseName} y {ov.occurrenceB.courseName}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Barra de navegación semanal, cambio de vista y filtros */}
          <section className="portal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
            <div className="schedule-toolbar">
              <div className="schedule-view-toggle" role="group" aria-label="Modo de visualización">
                <button
                  type="button"
                  aria-pressed={viewMode === 'CALENDAR'}
                  onClick={() => setViewMode('CALENDAR')}
                >
                  <LayoutGrid size={14} aria-hidden="true" />
                  <span>Horario semanal</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'LIST'}
                  onClick={() => setViewMode('LIST')}
                >
                  <List size={14} aria-hidden="true" />
                  <span>Vista de lista</span>
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setWeekStartKey((prev) => addDaysToDateKey(prev, -7))}
                  className="btn btn-secondary btn-sm"
                  aria-label="Semana anterior"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  <span>Anterior</span>
                </button>

                <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-main)', minWidth: '165px', textAlign: 'center' }}>
                  {formatWeekRangeLabel(weekStartKey)}
                </span>

                <button
                  type="button"
                  onClick={() => setWeekStartKey((prev) => addDaysToDateKey(prev, 7))}
                  className="btn btn-secondary btn-sm"
                  aria-label="Semana siguiente"
                >
                  <span>Siguiente</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setWeekStartKey(getMondayWeekStartKey(nowTick))}
                  className="btn btn-secondary btn-sm"
                >
                  Semana actual
                </button>
              </div>
            </div>

            {/* Filtros combinables */}
            <div className="requests-detail-grid">
              <div>
                <label
                  htmlFor="schedule-filter-course"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Filtrar por curso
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
                    id="schedule-filter-course"
                    value={courseFilter}
                    onChange={(e) => setCourseFilter(e.target.value)}
                    style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                  >
                    <option value="ALL">Todos los cursos</option>
                    {assignments.map((a) => (
                      <option key={a.enrollmentId} value={a.enrollmentId}>
                        {a.courseName} ({a.grupo})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="schedule-filter-language"
                  style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Filtrar por idioma
                </label>
                <select
                  id="schedule-filter-language"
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
                paddingTop: '0.55rem',
                borderTop: '1px solid var(--border-color)'
              }}
            >
              <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                {filteredOccurrences.length === 1
                  ? '1 clase visible en la semana'
                  : `${filteredOccurrences.length} clases visibles en la semana`}
              </span>

              {hasActiveFilters && (
                <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Limpiar filtros</span>
                </button>
              )}
            </div>
          </section>

          {/* Contenido principal: Calendario o Lista o Estados vacíos */}
          {weeklyOccurrences.length === 0 ? (
            <div
              className="portal-section-card"
              style={{ textAlign: 'center', padding: '2rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}
            >
              <Calendar size={26} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  No existen clases programadas para la semana seleccionada
                </h3>
                <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Navega hacia otra semana del periodo académico para consultar tus sesiones programadas.
                </p>
              </div>
            </div>
          ) : filteredOccurrences.length === 0 ? (
            <div
              className="portal-section-card"
              style={{ textAlign: 'center', padding: '2rem 1.25rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}
            >
              <Filter size={26} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  No hay clases que coincidan con los filtros aplicados
                </h3>
                <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                  Limpia los filtros para volver a visualizar todas las clases de la semana.
                </p>
              </div>
              <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
                <RotateCcw size={14} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            </div>
          ) : viewMode === 'CALENDAR' ? (
            /* VISTA DE CALENDARIO SEMANAL */
            <div className="portal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div className="schedule-calendar-scroll">
                <div className="schedule-calendar-board">
                  {/* Encabezado de columnas Lunes - Domingo */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '64px repeat(7, minmax(0, 1fr))',
                      borderBottom: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-alt)'
                    }}
                  >
                    <div style={{ padding: '0.6rem 0.4rem', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textAlign: 'center' }}>
                      Hora
                    </div>
                    {weekDateKeys.map((dateKey, idx) => {
                      const weekday = (idx + 1) as WeekdayNumber;
                      const isToday = dateKey === todayKey;
                      return (
                        <div
                          key={dateKey}
                          style={{
                            padding: '0.55rem 0.35rem',
                            textAlign: 'center',
                            borderLeft: '1px solid var(--border-color)',
                            backgroundColor: isToday ? 'var(--portal-icon-bg)' : 'transparent'
                          }}
                        >
                          <div style={{ fontSize: '0.78rem', fontWeight: 800, color: isToday ? 'var(--nav-active-color)' : 'var(--text-main)' }}>
                            {WEEKDAY_SHORT[weekday]}
                          </div>
                          <div style={{ fontSize: '0.7rem', color: isToday ? 'var(--nav-active-color)' : 'var(--text-secondary)' }}>
                            {formatShortDayDate(dateKey)}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Cuerpo horario */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '64px repeat(7, minmax(0, 1fr))',
                      position: 'relative',
                      height: `${(maxHour - minHour) * PIXELS_PER_HOUR}px`
                    }}
                  >
                    {/* Eje vertical de horas (24h) */}
                    <div style={{ position: 'relative', borderRight: '1px solid var(--border-color)' }}>
                      {hoursAxis.slice(0, -1).map((hour, i) => (
                        <div
                          key={hour}
                          style={{
                            position: 'absolute',
                            top: `${i * PIXELS_PER_HOUR}px`,
                            left: 0,
                            right: 0,
                            height: `${PIXELS_PER_HOUR}px`,
                            borderBottom: '1px dashed var(--border-color)',
                            padding: '0.2rem 0.35rem',
                            fontSize: '0.7rem',
                            fontWeight: 600,
                            color: 'var(--text-muted)'
                          }}
                        >
                          {String(hour).padStart(2, '0')}:00
                        </div>
                      ))}
                    </div>

                    {/* Columnas de días */}
                    {weekDateKeys.map((dateKey) => {
                      const items = positionedByDay.get(dateKey) || [];
                      const isToday = dateKey === todayKey;
                      return (
                        <div
                          key={dateKey}
                          style={{
                            position: 'relative',
                            borderLeft: '1px solid var(--border-color)',
                            backgroundColor: isToday ? 'rgba(89, 21, 47, 0.03)' : 'transparent'
                          }}
                        >
                          {/* Líneas guía horizontales */}
                          {hoursAxis.slice(0, -1).map((hour, i) => (
                            <div
                              key={hour}
                              style={{
                                position: 'absolute',
                                top: `${i * PIXELS_PER_HOUR}px`,
                                left: 0,
                                right: 0,
                                height: `${PIXELS_PER_HOUR}px`,
                                borderBottom: '1px dashed var(--border-color)',
                                pointerEvents: 'none'
                              }}
                            />
                          ))}

                          {/* Bloques de clases */}
                          {items.map(({ occ, lane, totalLanes }) => {
                            const topPx = ((occ.startMinutes - minHour * 60) / 60) * PIXELS_PER_HOUR;
                            const heightPx = Math.max(28, (occ.durationMinutes / 60) * PIXELS_PER_HOUR);
                            const palette = colorByEnrollmentId.get(occ.enrollmentId) || COURSE_PALETTE[0];
                            const hasConflict = overlappingOccurrenceIds.has(occ.occurrenceId);
                            const widthPct = 100 / totalLanes;
                            const leftPct = lane * widthPct;

                            return (
                              <button
                                key={occ.occurrenceId}
                                type="button"
                                onClick={() => handleSelectOccurrence(occ)}
                                className="schedule-block"
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                  left: `calc(${leftPct}% + 2px)`,
                                  width: `calc(${widthPct}% - 4px)`,
                                  backgroundColor: palette.bg,
                                  color: palette.text,
                                  borderColor: hasConflict ? '#F87171' : palette.border,
                                  borderWidth: hasConflict ? '2px' : '1px'
                                }}
                                aria-label={`${occ.courseName}, ${occ.startTime} a ${occ.endTime}${hasConflict ? ', con traslape detectado' : ''}`}
                              >
                                <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {occ.courseName}
                                </div>
                                <div style={{ fontSize: '0.68rem', opacity: 0.92 }}>
                                  {occ.startTime}–{occ.endTime}
                                </div>
                                {hasConflict && (
                                  <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#FEF08A', marginTop: '1px' }}>
                                    ⚠ Traslape
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Leyenda de cursos */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', fontSize: '0.76rem' }}>
                {assignments.map((a) => {
                  const palette = colorByEnrollmentId.get(a.enrollmentId) || COURSE_PALETTE[0];
                  return (
                    <span key={a.enrollmentId} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-secondary)' }}>
                      <span
                        style={{
                          width: '10px',
                          height: '10px',
                          borderRadius: '999px',
                          backgroundColor: palette.bg,
                          display: 'inline-block'
                        }}
                      />
                      <span>{a.courseName} ({a.grupo})</span>
                    </span>
                  );
                })}
              </div>
            </div>
          ) : (
            /* VISTA DE LISTA CRONOLÓGICA */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {weekDateKeys.map((dateKey, idx) => {
                const weekday = (idx + 1) as WeekdayNumber;
                const dayOccurrences = filteredOccurrences
                  .filter((o) => o.dateKey === dateKey)
                  .sort((a, b) => a.startMinutes - b.startMinutes);
                const isToday = dateKey === todayKey;

                return (
                  <section
                    key={dateKey}
                    className="portal-section-card"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.65rem',
                      borderLeft: isToday ? '4px solid var(--ipn-guinda)' : undefined
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: isToday ? 'var(--nav-active-color)' : 'var(--text-main)' }}>
                        {WEEKDAY_NAMES[weekday]} · {formatDateOnlyMexicoCity(dateKey)}
                        {isToday ? ' (Hoy)' : ''}
                      </h3>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {dayOccurrences.length === 0
                          ? 'Sin clases programadas'
                          : dayOccurrences.length === 1
                          ? '1 clase'
                          : `${dayOccurrences.length} clases`}
                      </span>
                    </div>

                    {dayOccurrences.length === 0 ? (
                      <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        No tienes clases programadas para este día.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                        {dayOccurrences.map((occ) => {
                          const hasConflict = overlappingOccurrenceIds.has(occ.occurrenceId);
                          const palette = colorByEnrollmentId.get(occ.enrollmentId) || COURSE_PALETTE[0];
                          return (
                            <div
                              key={occ.occurrenceId}
                              style={{
                                backgroundColor: 'var(--bg-alt)',
                                border: `1px solid ${hasConflict ? 'var(--color-danger)' : 'var(--border-color)'}`,
                                borderLeft: `4px solid ${palette.bg}`,
                                borderRadius: 'var(--radius-sm)',
                                padding: '0.75rem 0.9rem',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '0.75rem'
                              }}
                            >
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                                  <span style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                                    {occ.courseName}
                                  </span>
                                  {hasConflict && (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '0.25rem',
                                        fontSize: '0.7rem',
                                        fontWeight: 700,
                                        padding: '0.15rem 0.5rem',
                                        borderRadius: '999px',
                                        backgroundColor: 'var(--color-danger-bg)',
                                        color: 'var(--color-danger)'
                                      }}
                                    >
                                      <AlertTriangle size={12} aria-hidden="true" />
                                      <span>Traslape</span>
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                  <strong>{occ.startTime} – {occ.endTime}</strong> · Grupo {occ.grupo} · {occ.modalidad}
                                </div>
                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                                    <UserCheck size={13} aria-hidden="true" />
                                    {occ.docente}
                                  </span>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                                    <MapPin size={13} aria-hidden="true" />
                                    {occ.aula}
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleSelectOccurrence(occ)}
                                className="btn btn-primary btn-sm"
                              >
                                <Eye size={14} aria-hidden="true" />
                                <span>Consultar detalles</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal de detalles de clase */}
      {selectedOccurrence && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="schedule-detail-title"
          onClick={() => setSelectedOccurrence(null)}
        >
          <div className="modal-content" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '1rem' }}>
              <div>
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
                  Grupo {selectedOccurrence.grupo}
                </span>
                <h3 id="schedule-detail-title" style={{ margin: '0.45rem 0 0 0', fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  {selectedOccurrence.courseName}
                </h3>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  {selectedOccurrence.weekdayLabel} {selectedOccurrence.dateFormatted} · {selectedOccurrence.startTime} – {selectedOccurrence.endTime}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOccurrence(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar detalle de clase"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {selectedOccurrenceOverlaps.length > 0 && (
                <div
                  role="alert"
                  style={{
                    borderRadius: 'var(--radius-md)',
                    padding: '0.85rem 1rem',
                    border: '1px solid var(--color-danger)',
                    backgroundColor: 'var(--color-danger-bg)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, fontSize: '0.85rem', color: 'var(--color-danger)' }}>
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>Advertencia de traslape de horario</span>
                  </div>
                  {selectedOccurrenceOverlaps.map((ov) => {
                    const other =
                      ov.occurrenceA.occurrenceId === selectedOccurrence.occurrenceId
                        ? ov.occurrenceB
                        : ov.occurrenceA;
                    return (
                      <p key={ov.pairKey} style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-main)' }}>
                        Coincide con <strong>{other.courseName}</strong> ({other.startTime} – {other.endTime}) en el intervalo{' '}
                        <strong>{ov.overlapStartTime} – {ov.overlapEndTime}</strong>.
                      </p>
                    );
                  })}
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
                  <h4 style={{ margin: '0 0 0.6rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Información de la sesión
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.84rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Fecha de la clase</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.weekdayLabel} {selectedOccurrence.dateFormatted}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Horario y duración</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.startTime} – {selectedOccurrence.endTime} ({formatDurationLabel(selectedOccurrence.durationMinutes)})
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Idioma y nivel</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.idioma} · {selectedOccurrence.nivel}
                        {selectedOccurrence.subnivel ? ` (${selectedOccurrence.subnivel})` : ''}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Periodo académico</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.periodo}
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
                    Asignación académica
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.84rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Grupo</dt>
                      <dd style={{ margin: 0, fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-main)' }}>
                        {selectedOccurrence.grupo}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Docente</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.docente}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Aula o espacio</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.aula}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Modalidad</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedOccurrence.modalidad}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>
            </div>

            <div className="modal-footer">
              {onNavigateStudentTab && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOccurrence(null);
                    onNavigateStudentTab('cursos');
                  }}
                  className="btn btn-secondary btn-sm"
                >
                  <BookOpen size={14} aria-hidden="true" />
                  <span>Ir a Mis cursos</span>
                </button>
              )}
              <button type="button" onClick={() => setSelectedOccurrence(null)} className="btn btn-primary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
