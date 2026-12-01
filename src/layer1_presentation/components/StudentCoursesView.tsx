import React, { useState, useMemo, useEffect } from 'react';
import {
  BookOpen,
  Clock,
  CheckCircle2,
  Calendar,
  Search,
  Filter,
  RotateCcw,
  ArrowUpDown,
  Eye,
  X,
  SlidersHorizontal,
  GraduationCap,
  MapPin,
  UserCheck,
  FileText,
  ArrowRight,
  XCircle,
  Info
} from 'lucide-react';
import {
  enrollmentService,
  type ClassifiedStudentCourse,
  type StudentCourseCategory
} from '../../layer2_business/enrollmentService';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  formatDateOnlyMexicoCity,
  parseInstitutionDate
} from '../../utils/dateFormatter';
import type { AuthSession, EnrollmentStatus } from '../../types';

interface StudentCoursesViewProps {
  session: AuthSession;
  onNavigateStudentTab?: (tab: 'solicitudes' | 'oferta') => void;
}

type SortOrder = 'NEWEST' | 'OLDEST';
type CourseStatusFilter = 'ALL_ACTIVE' | 'EN_PROGRESO' | 'CONCLUIDO' | 'PROXIMO' | 'CANCELADO' | 'ALL';

const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  INSCRITO: 'Inscrito',
  EN_CURSO: 'En curso',
  ACREDITADO: 'Acreditado',
  CANCELADO: 'Cancelado'
};

const getCategoryBadge = (category: StudentCourseCategory, rawStatus: EnrollmentStatus) => {
  switch (category) {
    case 'CONCLUIDO':
      return {
        label: 'Concluido',
        color: 'var(--color-success)',
        bg: 'var(--color-success-bg)',
        icon: CheckCircle2
      };
    case 'PROXIMO':
      return {
        label: 'Próximo a iniciar',
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-bg)',
        icon: Calendar
      };
    case 'CANCELADO':
      return {
        label: 'Cancelado (Histórico)',
        color: 'var(--color-danger)',
        bg: 'var(--color-danger-bg)',
        icon: XCircle
      };
    case 'EN_PROGRESO':
      return {
        label: 'En progreso',
        color: 'var(--color-info)',
        bg: 'var(--color-info-bg)',
        icon: Clock
      };
    case 'ESTADO_REGISTRADO':
    default:
      return {
        label: ENROLLMENT_STATUS_LABELS[rawStatus] || 'Estado no disponible',
        color: 'var(--nav-active-color)',
        bg: 'var(--portal-icon-bg)',
        icon: BookOpen
      };
  }
};

export const StudentCoursesView: React.FC<StudentCoursesViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [repoVersion, setRepoVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<CourseStatusFilter>('ALL_ACTIVE');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [periodFilter, setPeriodFilter] = useState<string>('ALL');
  const [sortOrder, setSortOrder] = useState<SortOrder>('NEWEST');

  const [selectedDetail, setSelectedDetail] = useState<ClassifiedStudentCourse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = dbRepository.subscribe(() => {
      setRepoVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!selectedDetail) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedDetail(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedDetail]);

  // Obtener exclusivamente inscripciones confirmadas del alumno autenticado
  const classifiedCourses = useMemo<ClassifiedStudentCourse[]>(() => {
    void repoVersion;
    if (!session.isAuthenticated || !session.user) return [];

    const enrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    const activities = dbRepository.getActivities();

    return enrollments.map((enrollment) => {
      const course = activities.find((a) => a.id === enrollment.actividadId);
      const { category, temporal } = enrollmentService.classifyEnrollment(enrollment, course);
      return { enrollment, course, category, temporal };
    });
  }, [session.isAuthenticated, session.user, repoVersion]);

  // Mantener sincronizado el modal de detalle si cambia el repositorio
  useEffect(() => {
    if (!selectedDetail) return;
    const res = enrollmentService.getStudentEnrollmentDetail(selectedDetail.enrollment.id);
    if (res.authorized && res.detail) {
      setSelectedDetail(res.detail);
    } else {
      setSelectedDetail(null);
    }
  }, [repoVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4 Indicadores dinámicos (excluyen CANCELADO, categorías mutuamente excluyentes, sin afectarse por filtros)
  const indicators = useMemo(() => {
    const vigentes = classifiedCourses.filter((c) => c.category !== 'CANCELADO');
    const inscritos = vigentes.length;
    const enProgreso = vigentes.filter((c) => c.category === 'EN_PROGRESO').length;
    const concluidos = vigentes.filter((c) => c.category === 'CONCLUIDO').length;
    const proximos = vigentes.filter((c) => c.category === 'PROXIMO').length;
    return { inscritos, enProgreso, concluidos, proximos };
  }, [classifiedCourses]);

  const availableLanguages = useMemo(() => {
    const langs = new Set<string>();
    classifiedCourses.forEach((c) => {
      if (c.enrollment.idioma) langs.add(c.enrollment.idioma);
    });
    return Array.from(langs).sort((a, b) => a.localeCompare(b, 'es-MX'));
  }, [classifiedCourses]);

  const availablePeriods = useMemo(() => {
    const periods = new Set<string>();
    classifiedCourses.forEach((c) => {
      if (c.course?.semestrePeriodo) periods.add(c.course.semestrePeriodo);
    });
    return Array.from(periods).sort((a, b) => b.localeCompare(a, 'es-MX'));
  }, [classifiedCourses]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL_ACTIVE' ||
    languageFilter !== 'ALL' ||
    periodFilter !== 'ALL' ||
    sortOrder !== 'NEWEST';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL_ACTIVE');
    setLanguageFilter('ALL');
    setPeriodFilter('ALL');
    setSortOrder('NEWEST');
  };

  const filteredCourses = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = classifiedCourses.filter((item) => {
      const { enrollment, course, category } = item;

      if (query) {
        const matchesName = (enrollment.actividadNombre || '').toLowerCase().includes(query);
        const matchesLang = (enrollment.idioma || '').toLowerCase().includes(query);
        const matchesGroup = (enrollment.grupo || '').toLowerCase().includes(query);
        if (!matchesName && !matchesLang && !matchesGroup) return false;
      }

      if (statusFilter === 'ALL_ACTIVE') {
        if (category === 'CANCELADO') return false;
      } else if (statusFilter !== 'ALL') {
        if (category !== statusFilter) return false;
      }

      if (languageFilter !== 'ALL' && enrollment.idioma !== languageFilter) {
        return false;
      }

      if (periodFilter !== 'ALL' && course?.semestrePeriodo !== periodFilter) {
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
  }, [classifiedCourses, searchQuery, statusFilter, languageFilter, periodFilter, sortOrder]);

  const handleOpenDetail = (enrollmentId: string) => {
    setDetailError(null);
    const res = enrollmentService.getStudentEnrollmentDetail(enrollmentId);
    if (!res.authorized || !res.detail) {
      setDetailError(res.error || 'No fue posible consultar el detalle del curso.');
      return;
    }
    setSelectedDetail(res.detail);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Mis cursos
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
            Consulta tus inscripciones académicas confirmadas, asignaciones de grupo, horario y avance temporal.
          </p>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.45rem',
            padding: '0.4rem 0.8rem',
            borderRadius: '999px',
            backgroundColor: 'var(--portal-icon-bg)',
            border: '1px solid var(--border-color)',
            fontSize: '0.78rem',
            fontWeight: 700,
            color: 'var(--nav-active-color)'
          }}
        >
          <GraduationCap size={14} aria-hidden="true" />
          <span>Inscripciones confirmadas</span>
        </div>
      </div>

      {/* 4 Indicadores dinámicos */}
      <div className="requests-stats-grid">
        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Cursos inscritos
            </span>
            <BookOpen size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--text-main)' }}>
            {indicators.inscritos}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              En progreso
            </span>
            <Clock size={16} style={{ color: 'var(--color-info)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info)' }}>
            {indicators.enProgreso}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Concluidos
            </span>
            <CheckCircle2 size={16} style={{ color: 'var(--color-success)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success)' }}>
            {indicators.concluidos}
          </div>
        </div>

        <div className="requests-stat-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Próximos a iniciar
            </span>
            <Calendar size={16} style={{ color: 'var(--color-warning)', flexShrink: 0 }} aria-hidden="true" />
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-warning)' }}>
            {indicators.proximos}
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
            style={{ background: 'transparent', border: 'none', color: 'var(--color-danger)', cursor: 'pointer', padding: '0.25rem', display: 'inline-flex' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Búsqueda y filtros */}
      {classifiedCourses.length > 0 && (
        <section
          aria-label="Búsqueda y filtros de cursos"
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
                placeholder="Buscar por nombre del curso, idioma o grupo..."
                aria-label="Buscar cursos por nombre, idioma o grupo"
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
                aria-label="Ordenar cursos"
                style={{ paddingLeft: '2.2rem', backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="NEWEST">Más recientes primero</option>
                <option value="OLDEST">Más antiguos primero</option>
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
                htmlFor="courses-filter-status"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Estado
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
                  id="courses-filter-status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as CourseStatusFilter)}
                  style={{ paddingLeft: '2.1rem', backgroundColor: 'var(--bg-alt)' }}
                >
                  <option value="ALL_ACTIVE">Cursos vigentes</option>
                  <option value="EN_PROGRESO">En progreso</option>
                  <option value="CONCLUIDO">Concluidos</option>
                  <option value="PROXIMO">Próximos a iniciar</option>
                  <option value="CANCELADO">Histórico: Cancelados</option>
                  <option value="ALL">Todos (incluye cancelados)</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="courses-filter-language"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Idioma
              </label>
              <select
                id="courses-filter-language"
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
                htmlFor="courses-filter-period"
                style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
              >
                Periodo escolar
              </label>
              <select
                id="courses-filter-period"
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value)}
                style={{ backgroundColor: 'var(--bg-alt)' }}
              >
                <option value="ALL">Todos los periodos</option>
                {availablePeriods.map((period) => (
                  <option key={period} value={period}>
                    {period}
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
              {filteredCourses.length === 1
                ? '1 curso encontrado'
                : `${filteredCourses.length} cursos encontrados`}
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

      {/* Estados vacíos o tarjetas de cursos */}
      {classifiedCourses.length === 0 ? (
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
            <BookOpen size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          </div>
          <div style={{ maxWidth: '460px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Aún no tienes cursos inscritos.
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.4rem 0 0 0' }}>
              Tus cursos aparecerán aquí cuando tu inscripción haya sido confirmada por el personal de CELEX.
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
                onClick={() => onNavigateStudentTab('oferta')}
                className="btn btn-secondary btn-sm"
              >
                <span>Explorar Oferta académica</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      ) : filteredCourses.length === 0 ? (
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
              No se encontraron cursos con los filtros aplicados
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: '0.35rem 0 0 0' }}>
              Ajusta tus criterios de búsqueda o limpia los filtros para ver tus inscripciones disponibles.
            </p>
          </div>
          <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
            <RotateCcw size={14} aria-hidden="true" />
            <span>Limpiar filtros</span>
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {filteredCourses.map(({ enrollment, course, category, temporal }) => {
            const badge = getCategoryBadge(category, enrollment.estado);
            const BadgeIcon = badge.icon;

            const nivelTexto = course?.subnivel
              ? `${enrollment.nivel} (${course.subnivel})`
              : enrollment.nivel || 'No disponible';

            const grupoAsignado = enrollment.grupo || 'Pendiente de asignación';
            const docenteAsignado = enrollment.profesorNombre || course?.profesorNombre || 'Pendiente de asignación';
            const modalidadTexto = course?.modalidad || 'No disponible';
            const diasTexto = course?.dias && course.dias.length > 0 ? course.dias.join(', ') : 'No disponible';
            const horarioTexto =
              enrollment.horarioTexto ||
              (course?.horaInicio && course?.horaFin
                ? `${course.horaInicio} - ${course.horaFin}`
                : 'Pendiente de asignación');
            const aulaTexto = enrollment.salon || course?.salonOEspacio || 'Pendiente de asignación';
            const periodoTexto = course?.semestrePeriodo || 'No disponible';
            const inicioTexto = course?.fechaInicio ? formatDateOnlyMexicoCity(course.fechaInicio) : 'No disponible';
            const finTexto = course?.fechaFin ? formatDateOnlyMexicoCity(course.fechaFin) : 'No disponible';

            return (
              <article key={enrollment.id} className="requests-card">
                {/* Encabezado: Idioma / Nivel + Estado */}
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
                      Grupo: {grupoAsignado}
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
                      color: badge.color,
                      flexShrink: 0
                    }}
                  >
                    <BadgeIcon size={13} aria-hidden="true" />
                    <span>{badge.label}</span>
                  </span>
                </div>

                {/* Título del curso */}
                <div>
                  <h3 style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                    {enrollment.actividadNombre}
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.2rem 0 0 0' }}>
                    Nivel: {nivelTexto} · Modalidad: {modalidadTexto} · Periodo escolar: {periodoTexto}
                  </p>
                </div>

                {/* Asignación académica */}
                <div className="requests-meta-grid">
                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Docente asignado
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      <UserCheck size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
                      <span>{docenteAsignado}</span>
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Horario y días
                    </span>
                    <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      {horarioTexto}
                    </span>
                    <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}>
                      Días: {diasTexto}
                    </span>
                  </div>

                  <div>
                    <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                      Aula / Espacio y fechas
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', marginTop: '0.15rem' }}>
                      <MapPin size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
                      <span>{aulaTexto}</span>
                    </span>
                    <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}>
                      {inicioTexto} — {finTexto}
                    </span>
                  </div>
                </div>

                {/* Barra de Avance temporal del curso */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '0.7rem 0.85rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.4rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem' }}>
                    <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                      Avance temporal del curso
                    </span>
                    <span style={{ fontWeight: 800, color: 'var(--nav-active-color)' }}>
                      {temporal.available && temporal.percentage !== null ? `${temporal.percentage}%` : 'No disponible'}
                    </span>
                  </div>
                  {temporal.available && temporal.percentage !== null ? (
                    <div
                      role="progressbar"
                      aria-valuenow={temporal.percentage}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`Avance temporal de ${enrollment.actividadNombre}`}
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
                          width: `${temporal.percentage}%`,
                          height: '100%',
                          backgroundColor: 'var(--ipn-guinda)',
                          borderRadius: '999px',
                          transition: 'width 0.3s ease'
                        }}
                      />
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Sin fechas de inicio y cierre registradas para calcular avance temporal.
                    </p>
                  )}
                </div>

                {/* Acción */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '0.15rem' }}>
                  <button
                    type="button"
                    onClick={() => handleOpenDetail(enrollment.id)}
                    className="btn btn-primary btn-sm"
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>Consultar detalles</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal de detalles del curso inscrito */}
      {selectedDetail && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-detail-title"
          onClick={() => setSelectedDetail(null)}
        >
          <div className="modal-content" style={{ maxWidth: '760px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ alignItems: 'flex-start', gap: '1rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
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
                    {selectedDetail.enrollment.folio || selectedDetail.enrollment.id}
                  </span>
                  {(() => {
                    const badge = getCategoryBadge(selectedDetail.category, selectedDetail.enrollment.estado);
                    const BadgeIcon = badge.icon;
                    return (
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
                    );
                  })()}
                </div>
                <h3 id="course-detail-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-main)' }}>
                  {selectedDetail.enrollment.actividadNombre}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="btn btn-secondary btn-sm"
                aria-label="Cerrar detalle de curso"
                style={{ padding: '0.4rem', flexShrink: 0 }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Información de inscripción e Información académica */}
              <div className="requests-detail-grid">
                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem'
                  }}
                >
                  <h4 style={{ margin: '0 0 0.65rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Información de inscripción
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.84rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Identificador / Folio de inscripción</dt>
                      <dd style={{ margin: 0, fontFamily: 'monospace', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedDetail.enrollment.folio || selectedDetail.enrollment.id}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Fecha de inscripción</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {formatDateOnlyMexicoCity(selectedDetail.enrollment.fechaInscripcion)}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Estado registrado</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {ENROLLMENT_STATUS_LABELS[selectedDetail.enrollment.estado] || 'Estado no disponible'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Solicitud de origen</dt>
                      <dd style={{ margin: 0, fontFamily: 'monospace', fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedDetail.originRequestFolio || 'No disponible'}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    padding: '0.95rem 1rem'
                  }}
                >
                  <h4 style={{ margin: '0 0 0.65rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Información académica
                  </h4>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.84rem' }}>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Idioma, nivel y subnivel</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedDetail.enrollment.idioma} · {selectedDetail.course?.nivel || selectedDetail.enrollment.nivel}
                        {selectedDetail.course?.subnivel ? ` (${selectedDetail.course.subnivel})` : ''}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Modalidad y periodo escolar</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedDetail.course?.modalidad || 'No disponible'} · {selectedDetail.course?.semestrePeriodo || 'No disponible'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Créditos de electiva</dt>
                      <dd style={{ margin: 0, fontWeight: 600, color: 'var(--text-main)' }}>
                        {selectedDetail.course?.creditosElectiva !== undefined
                          ? `${selectedDetail.course.creditosElectiva} créditos`
                          : 'No disponible'}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Descripción</dt>
                      <dd style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                        {selectedDetail.course?.descripcion || 'No disponible'}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              {/* Asignación académica */}
              <section
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '0.95rem 1rem'
                }}
              >
                <h4 style={{ margin: '0 0 0.65rem 0', fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Asignación académica
                </h4>
                <div className="requests-meta-grid" style={{ paddingTop: 0, borderTop: 'none' }}>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Grupo</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-main)' }}>
                      {selectedDetail.enrollment.grupo || 'Pendiente de asignación'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Docente</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                      {selectedDetail.enrollment.profesorNombre ||
                        selectedDetail.course?.profesorNombre ||
                        'Pendiente de asignación'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Aula</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                      {selectedDetail.enrollment.salon ||
                        selectedDetail.course?.salonOEspacio ||
                        'Pendiente de asignación'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Días de clase</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                      {selectedDetail.course?.dias && selectedDetail.course.dias.length > 0
                        ? selectedDetail.course.dias.join(', ')
                        : 'No disponible'}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Horario</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                      {selectedDetail.enrollment.horarioTexto ||
                        (selectedDetail.course?.horaInicio && selectedDetail.course?.horaFin
                          ? `${selectedDetail.course.horaInicio} - ${selectedDetail.course.horaFin}`
                          : 'Pendiente de asignación')}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Periodo de impartición</dt>
                    <dd style={{ margin: '0.1rem 0 0 0', fontWeight: 600, color: 'var(--text-main)' }}>
                      {selectedDetail.course?.fechaInicio
                        ? formatDateOnlyMexicoCity(selectedDetail.course.fechaInicio)
                        : 'No disponible'}{' '}
                      —{' '}
                      {selectedDetail.course?.fechaFin
                        ? formatDateOnlyMexicoCity(selectedDetail.course.fechaFin)
                        : 'No disponible'}
                    </dd>
                  </div>
                </div>
              </section>

              {/* Seguimiento temporal */}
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.875rem' }}>
                  <h4 style={{ margin: 0, fontWeight: 700, color: 'var(--text-main)' }}>
                    Avance temporal del curso
                  </h4>
                  <span style={{ fontWeight: 800, color: 'var(--nav-active-color)' }}>
                    {selectedDetail.temporal.available && selectedDetail.temporal.percentage !== null
                      ? `${selectedDetail.temporal.percentage}%`
                      : 'No disponible'}
                  </span>
                </div>

                {selectedDetail.temporal.available && selectedDetail.temporal.percentage !== null && (
                  <div
                    style={{
                      width: '100%',
                      height: '10px',
                      borderRadius: '999px',
                      backgroundColor: 'var(--border-color)',
                      overflow: 'hidden'
                    }}
                  >
                    <div
                      style={{
                        width: `${selectedDetail.temporal.percentage}%`,
                        height: '100%',
                        backgroundColor: 'var(--ipn-guinda)',
                        borderRadius: '999px'
                      }}
                    />
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                  <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                  <span>
                    Este porcentaje refleja únicamente el tiempo transcurrido entre la fecha de inicio y cierre del curso; no representa calificaciones, asistencia ni acreditación.
                  </span>
                </div>
              </section>
            </div>

            <div className="modal-footer">
              <button type="button" onClick={() => setSelectedDetail(null)} className="btn btn-primary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
