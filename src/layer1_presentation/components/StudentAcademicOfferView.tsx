import React, { useState, useEffect, useMemo } from 'react';
import {
  BookOpen,
  Search,
  Filter,
  Calendar,
  Clock,
  MapPin,
  User,
  Users,
  CheckCircle2,
  AlertCircle,
  X,
  RotateCcw,
  FileCheck2,
  Eye,
  GraduationCap
} from 'lucide-react';
import { activityService } from '../../layer2_business/activityService';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import {
  enrollmentService,
  validateCourseOpenForPreRegistration,
} from '../../layer2_business/enrollmentService';
import { GENERIC_LANGUAGE_VISUAL_URI } from '../../utils/languageVisuals';
import type {
  AuthSession,
  CelexCourse,
  Enrollment,
  PreRegistrationRequest,
  LanguageCategory,
  CourseLevel,
  CourseModality,
  TurnoType
} from '../../types';

interface StudentAcademicOfferViewProps {
  session: AuthSession;
  activities: CelexCourse[];
  enrollments: Enrollment[];
  requests: PreRegistrationRequest[];
  onOpenPreRegister: (course: CelexCourse) => void;
}

const LEVELS: CourseLevel[] = ['Básico', 'Intermedio', 'Avanzado', 'Certificación'];
const MODALITIES: CourseModality[] = ['Regular', 'Intensivo', 'Sabatino'];
const TURNOS: TurnoType[] = ['Matutino', 'Vespertino', 'Sabatino', 'Mixto'];

const formatDateLabel = (iso?: string): string => {
  if (!iso) return 'Por definir';
  try {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return iso;
  }
};

export const StudentAcademicOfferView: React.FC<StudentAcademicOfferViewProps> = ({
  session,
  activities,
  enrollments,
  requests,
  onOpenPreRegister
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState<string>('TODAS');
  const [levelFilter, setLevelFilter] = useState<string>('TODOS');
  const [modalityFilter, setModalityFilter] = useState<string>('TODAS');
  const [turnoFilter, setTurnoFilter] = useState<string>('TODOS');
  const [onlyWithSlots, setOnlyWithSlots] = useState<boolean>(false);
  const [repoVersion, setRepoVersion] = useState<number>(0);
  const [detailCourse, setDetailCourse] = useState<CelexCourse | null>(null);

  // Mantener sincronización reactiva si se modifican cursos/cupos o catálogo de idiomas
  useEffect(() => {
    const unsub = enrollmentService.subscribeToPreRegistrationCatalogChanges(() => {
      setRepoVersion(v => v + 1);
    });
    return () => unsub();
  }, []);

  // Cerrar modal de detalle con tecla Escape
  useEffect(() => {
    if (!detailCourse) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailCourse(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailCourse]);

  // Determinar tipo de alumno desde la sesión autenticada
  const isExternalStudent = useMemo(() => {
    if (session.user?.tipoAspirante) {
      return session.user.tipoAspirante === 'EXTERNO';
    }
    const id = (session.user?.identificador || '').toUpperCase();
    return id.startsWith('EXT-') || !/^\d{10}$/.test(id);
  }, [session.user]);

  // Idiomas activos dinámicos desde AcademicCatalogReader (E-R2-MVP)
  const availableLanguages = useMemo<LanguageCategory[]>(() => {
    void activities;
    void repoVersion;
    return academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
  }, [activities, repoVersion]);

  // Cursos activos totales (fuente única: activityService)
  const activeCourses = useMemo(() => {
    void activities;
    void repoVersion;
    return activityService.getActiveActivities();
  }, [activities, repoVersion]);

  // Cursos filtrados reutilizando activityService.filterActivities()
  const filteredCourses = useMemo(() => {
    void activities;
    void repoVersion;
    return activityService.filterActivities({
      language: languageFilter,
      level: levelFilter,
      modality: modalityFilter,
      turno: turnoFilter,
      searchQuery,
      onlyWithSlots
    });
  }, [activities, repoVersion, languageFilter, levelFilter, modalityFilter, turnoFilter, searchQuery, onlyWithSlots]);

  // Indicadores dinámicos basados en cursos activos
  const indicators = useMemo(() => {
    const distinctLanguages = new Set(activeCourses.map(c => c.idioma)).size;
    const withAvailability = activeCourses.filter(c => c.cupoOcupado < c.cupoMaximo).length;
    return {
      languages: distinctLanguages,
      activeCount: activeCourses.length,
      availableCount: withAvailability
    };
  }, [activeCourses]);

  // Identificadores normalizados del usuario autenticado para detectar trámites duplicados
  const userIdentifiers = useMemo(() => {
    const ids = [
      session.user?.identificador,
      session.user?.id,
      session.user?.rfc,
      session.user?.curp
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map(v => v.trim().toLowerCase());
    return new Set(ids);
  }, [session.user]);

  const getCourseUserStatus = (courseId: string) => {
    const activeEnrollment = enrollments.find(
      e =>
        e.actividadId === courseId &&
        e.estado !== 'CANCELADO' &&
        (userIdentifiers.has((e.alumnoBoleta || '').toLowerCase()) ||
          userIdentifiers.has((e.alumnoId || '').toLowerCase()) ||
          userIdentifiers.has((e.alumnoRfc || '').toLowerCase()))
    );

    if (activeEnrollment) {
      return {
        blocked: true,
        type: 'ENROLLED' as const,
        label: `Inscripción confirmada (${activeEnrollment.grupo})`
      };
    }

    const activeRequest = requests.find(
      r =>
        r.cursoId === courseId &&
        r.estado !== 'RECHAZADA' &&
        r.estado !== 'CANCELADA' &&
        (userIdentifiers.has((r.identificador || '').toLowerCase()) ||
          userIdentifiers.has((r.boleta || '').toLowerCase()) ||
          userIdentifiers.has((r.rfc || '').toLowerCase()))
    );

    if (activeRequest) {
      return {
        blocked: true,
        type: 'REQUESTED' as const,
        label: `Solicitud registrada (${activeRequest.folio})`
      };
    }

    return { blocked: false, type: 'NONE' as const, label: '' };
  };

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    languageFilter !== 'TODAS' ||
    levelFilter !== 'TODOS' ||
    modalityFilter !== 'TODAS' ||
    turnoFilter !== 'TODOS' ||
    onlyWithSlots;

  const handleClearFilters = () => {
    setSearchQuery('');
    setLanguageFilter('TODAS');
    setLevelFilter('TODOS');
    setModalityFilter('TODAS');
    setTurnoFilter('TODOS');
    setOnlyWithSlots(false);
  };

  const handleStartPreRegister = (course: CelexCourse) => {
    const eligibility = enrollmentService.validateCourseIdOpenForPreRegistration(course.id);
    const userStatus = getCourseUserStatus(course.id);
    if (!eligibility.allowed || userStatus.blocked) {
      return;
    }
    setDetailCourse(null);
    onOpenPreRegister(eligibility.course ?? course);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Encabezado institucional */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Oferta académica
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
            Consulta los cursos activos de lenguas extranjeras del CELEX UPIICSA y selecciona tu próxima formación académica.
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
          <span>{isExternalStudent ? 'Tarifa: Público externo' : 'Tarifa: Comunidad IPN'}</span>
        </div>
      </div>

      {/* Indicadores dinámicos */}
      <div className="student-compact-stats-grid">
        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.75rem 0.9rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Idiomas
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.15rem' }}>
            {indicators.languages}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.75rem 0.9rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Cursos activos
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.15rem' }}>
            {indicators.activeCount}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.75rem 0.9rem',
            minWidth: 0
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Con disponibilidad
          </div>
          <div style={{ fontSize: 'clamp(1.35rem, 4vw, 1.65rem)', fontWeight: 800, color: 'var(--color-success)', marginTop: '0.15rem' }}>
            {indicators.availableCount}
          </div>
        </div>
      </div>

      {/* Buscador y Filtros */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '0.65rem',
          padding: '0.85rem',
          backgroundColor: 'var(--bg-alt)',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          minWidth: 0
        }}
      >
        {/* Buscador */}
        <div style={{ position: 'relative' }}>
          <Search
            size={16}
            color="var(--text-muted)"
            aria-hidden="true"
            style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          />
          <input
            type="search"
            aria-label="Buscar curso, idioma, nivel o docente"
            placeholder="Buscar curso, idioma, nivel, docente o aula..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              width: '100%',
              padding: '0.58rem 0.85rem 0.58rem 2.3rem',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.86rem'
            }}
          />
        </div>

        {/* Selectores de filtro */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))',
            gap: '0.55rem',
            alignItems: 'center'
          }}
        >
          <select
            aria-label="Filtrar por idioma"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            style={{
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.82rem'
            }}
          >
            <option value="TODAS">Idioma: Todos</option>
            {availableLanguages.map(lang => (
              <option key={lang} value={lang}>{lang}</option>
            ))}
          </select>

          <select
            aria-label="Filtrar por nivel"
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value)}
            style={{
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.82rem'
            }}
          >
            <option value="TODOS">Nivel: Todos</option>
            {LEVELS.map(lvl => (
              <option key={lvl} value={lvl}>{lvl}</option>
            ))}
          </select>

          <select
            aria-label="Filtrar por modalidad"
            value={modalityFilter}
            onChange={(e) => setModalityFilter(e.target.value)}
            style={{
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.82rem'
            }}
          >
            <option value="TODAS">Modalidad: Todas</option>
            {MODALITIES.map(mod => (
              <option key={mod} value={mod}>{mod}</option>
            ))}
          </select>

          <select
            aria-label="Filtrar por turno"
            value={turnoFilter}
            onChange={(e) => setTurnoFilter(e.target.value)}
            style={{
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.82rem'
            }}
          >
            <option value="TODOS">Turno: Todos</option>
            {TURNOS.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>

        {/* Cupos disponibles + limpiar filtros + contador */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', paddingTop: '0.15rem' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.83rem',
              fontWeight: 600,
              color: 'var(--text-main)',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={onlyWithSlots}
              onChange={(e) => setOnlyWithSlots(e.target.checked)}
              style={{ accentColor: 'var(--checkbox-accent)', width: '15px', height: '15px', cursor: 'pointer' }}
            />
            <span>Solo cursos con cupo disponible</span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
              {filteredCourses.length} {filteredCourses.length === 1 ? 'curso encontrado' : 'cursos encontrados'} de {activeCourses.length} activos
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.35rem 0.7rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Limpiar filtros</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Listado de Cursos o Estado Vacío */}
      {filteredCourses.length === 0 ? (
        <div
          style={{
            padding: '2.5rem 1.5rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-alt)',
            borderRadius: '8px',
            border: '1px dashed var(--border-color)'
          }}
        >
          <Filter size={34} color="var(--text-muted)" style={{ margin: '0 auto 0.75rem', display: 'block' }} />
          <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: '0 0 0.35rem 0' }}>
            {activeCourses.length === 0
              ? 'No hay cursos activos publicados en este momento'
              : 'No se encontraron cursos con los filtros aplicados'}
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 1rem 0' }}>
            {activeCourses.length === 0
              ? 'Consulta más tarde las próximas aperturas del periodo escolar CELEX UPIICSA.'
              : 'Prueba ajustando el idioma, nivel, modalidad, turno o limpiando los filtros actuales.'}
          </p>
          {hasActiveFilters && (
            <button type="button" onClick={handleClearFilters} className="btn btn-secondary btn-sm">
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {filteredCourses.map((course) => {
            const eligibility = validateCourseOpenForPreRegistration(course, enrollments);
            const availableSlots =
              eligibility.availableSlots ?? Math.max(0, course.cupoMaximo - course.cupoOcupado);
            const effectiveOccupancy = eligibility.effectiveOccupancy ?? course.cupoOcupado;
            const occupancyPct = course.cupoMaximo > 0 ? Math.min(100, Math.round((effectiveOccupancy / course.cupoMaximo) * 100)) : 100;
            const isFull = eligibility.code === 'COURSE_FULL';
            const isLowSlots = !isFull && availableSlots <= 5;
            const fee = isExternalStudent ? course.costoExterno : course.costoInterno;
            const userStatus = getCourseUserStatus(course.id);
            const cannotStart = !eligibility.allowed || userStatus.blocked;

            const statusBadge = isFull
              ? { text: 'Cupo agotado', color: 'var(--color-danger)', bg: 'var(--color-danger-bg)' }
              : isLowSlots
              ? { text: `Últimos ${availableSlots} lugares`, color: 'var(--color-warning)', bg: 'var(--color-warning-bg)' }
              : { text: 'Disponible', color: 'var(--color-success)', bg: 'var(--color-success-bg)' };

            const courseVisual = academicCatalogReader.resolveCourseVisual(course.idioma);
            return (
              <article
                key={course.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '10px',
                  padding: '0.95rem 1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.75rem',
                  minWidth: 0
                }}
              >
                {/* Fila superior: Título + Idioma/Bandera/Nivel + Estado */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '4px',
                          backgroundColor: 'var(--portal-icon-bg)',
                          color: 'var(--nav-active-color)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.35rem'
                        }}
                      >
                        <img
                          src={courseVisual.imageUri || GENERIC_LANGUAGE_VISUAL_URI}
                          alt={`Bandera de ${course.idioma}`}
                          style={{
                            width: '18px',
                            height: '12px',
                            objectFit: 'cover',
                            borderRadius: '2px',
                            border: '1px solid var(--border-color)',
                            flexShrink: 0
                          }}
                        />
                        <span>{course.idioma}</span>
                      </span>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                        {course.nivel} · {course.subnivel} · {course.modalidad} · Periodo {course.semestrePeriodo}
                      </span>
                    </div>
                    <h3 style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--text-main)', margin: '0.35rem 0 0 0' }}>
                      {course.nombre}
                    </h3>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    {userStatus.blocked && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          padding: '3px 9px',
                          borderRadius: '999px',
                          backgroundColor: 'var(--color-info-bg)',
                          color: 'var(--color-info)'
                        }}
                      >
                        <CheckCircle2 size={12} aria-hidden="true" />
                        <span>{userStatus.label}</span>
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '3px 10px',
                        borderRadius: '999px',
                        backgroundColor: statusBadge.bg,
                        color: statusBadge.color
                      }}
                    >
                      {statusBadge.text}
                    </span>
                  </div>
                </div>

                {/* Metadatos clave */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
                    gap: '0.45rem 0.85rem',
                    fontSize: '0.82rem',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <User size={14} color="var(--header-sub-oro)" aria-hidden="true" />
                    <span>Docente: <strong style={{ color: 'var(--text-main)' }}>{course.profesorNombre || 'Por asignar'}</strong></span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Calendar size={14} color="var(--header-sub-oro)" aria-hidden="true" />
                    <span>{course.dias.join(', ')}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Clock size={14} color="var(--header-sub-oro)" aria-hidden="true" />
                    <span>{course.horaInicio}–{course.horaFin} hrs ({course.turno})</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <MapPin size={14} color="var(--header-sub-oro)" aria-hidden="true" />
                    <span>{course.salonOEspacio}</span>
                  </div>
                </div>

                {/* Barra de cupos */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.25rem 0.6rem', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                      <Users size={13} aria-hidden="true" />
                      <span>{availableSlots} lugares disponibles de {course.cupoMaximo}</span>
                    </span>
                    <span style={{ fontWeight: 600 }}>{occupancyPct}% ocupado</span>
                  </div>
                  <div
                    style={{
                      height: '6px',
                      width: '100%',
                      borderRadius: '999px',
                      backgroundColor: 'var(--bg-alt)',
                      overflow: 'hidden'
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        width: `${occupancyPct}%`,
                        backgroundColor: isFull ? 'var(--color-danger)' : 'var(--header-sub-oro)',
                        borderRadius: '999px',
                        transition: 'width 0.2s ease'
                      }}
                    />
                  </div>
                </div>

                {/* Pie de tarjeta: Cuota por tipo de alumno + Acciones */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.75rem',
                    paddingTop: '0.65rem',
                    borderTop: '1px solid var(--border-color)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                      {isExternalStudent ? 'Cuota público externo' : 'Cuota comunidad IPN'}
                    </div>
                    <div style={{ fontSize: '1.08rem', fontWeight: 800, color: 'var(--text-main)' }}>
                      ${fee.toLocaleString('es-MX')} MXN
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => setDetailCourse(course)}
                      className="btn btn-secondary btn-sm"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', minHeight: '38px', padding: '0.45rem 0.85rem' }}
                    >
                      <Eye size={14} aria-hidden="true" />
                      <span>Ver detalles</span>
                    </button>

                    <button
                      type="button"
                      disabled={cannotStart}
                      onClick={() => handleStartPreRegister(course)}
                      className="btn btn-primary btn-sm"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        minHeight: '38px',
                        padding: '0.45rem 0.9rem',
                        opacity: cannotStart ? 0.55 : 1,
                        cursor: cannotStart ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <FileCheck2 size={14} aria-hidden="true" />
                      <span>
                        {userStatus.blocked
                          ? userStatus.type === 'ENROLLED'
                            ? 'Ya inscrito'
                            : 'Solicitud registrada'
                          : eligibility.code === 'LANGUAGE_INACTIVE'
                          ? 'Idioma no disponible'
                          : eligibility.code === 'COURSE_INACTIVE' || eligibility.code === 'COURSE_NOT_FOUND'
                          ? 'Curso inactivo'
                          : isFull
                          ? 'Cupo agotado'
                          : 'Iniciar prerregistro'}
                      </span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Nota informativa */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
        <BookOpen size={13} aria-hidden="true" />
        <span>
          Catálogo académico de demostración conectado a activityService y dbRepository. Las cuotas y cupos mostrados corresponden a tu perfil autenticado.
        </span>
      </div>

      {/* Modal de Detalles Completos del Curso */}
      {detailCourse && (() => {
        void repoVersion;
        const liveDetailCourse =
          activities.find((a) => a.id === detailCourse.id) || detailCourse;
        const eligibility = enrollmentService.validateCourseIdOpenForPreRegistration(
          liveDetailCourse.id
        );
        const availableSlots =
          eligibility.availableSlots ??
          Math.max(0, liveDetailCourse.cupoMaximo - liveDetailCourse.cupoOcupado);
        const isFull = eligibility.code === 'COURSE_FULL';
        const isLanguageInactive = eligibility.code === 'LANGUAGE_INACTIVE';
        const isCourseInactive =
          eligibility.code === 'COURSE_INACTIVE' || eligibility.code === 'COURSE_NOT_FOUND';
        const userStatus = getCourseUserStatus(liveDetailCourse.id);
        const cannotStartPreReg = !eligibility.allowed || userStatus.blocked;
        const fee = isExternalStudent ? liveDetailCourse.costoExterno : liveDetailCourse.costoInterno;

        return (
          <div
            className="modal-overlay"
            onClick={() => setDetailCourse(null)}
            role="dialog"
            aria-modal="true"
            aria-labelledby="course-detail-title"
          >
            <div
              className="modal-content"
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: '620px',
                width: '100%',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                overflow: 'hidden',
                color: 'var(--text-main)'
              }}
            >
              {/* Encabezado guinda */}
              <div
                style={{
                  backgroundColor: 'var(--ipn-guinda)',
                  color: '#ffffff',
                  padding: '1.15rem 1.4rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '1rem',
                  borderBottom: '3px solid var(--ipn-oro)'
                }}
              >
                <div>
                  <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#FDE68A', textTransform: 'uppercase' }}>
                    {detailCourse.idioma} · {detailCourse.nivel} ({detailCourse.subnivel}) · {detailCourse.modalidad}
                  </div>
                  <h3 id="course-detail-title" style={{ margin: '4px 0 0 0', fontSize: '1.2rem', fontWeight: 800, color: '#ffffff' }}>
                    {detailCourse.nombre}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar detalles del curso"
                  onClick={() => setDetailCourse(null)}
                  style={{ background: 'none', border: 'none', color: '#ffffff', cursor: 'pointer', padding: '2px' }}
                >
                  <X size={20} />
                </button>
              </div>

              {/* Contenido del detalle */}
              <div style={{ padding: '1.35rem 1.4rem', display: 'flex', flexDirection: 'column', gap: '1rem', maxHeight: '75vh', overflowY: 'auto' }}>
                <p style={{ margin: 0, fontSize: '0.87rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  {detailCourse.descripcion}
                </p>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '0.65rem',
                    padding: '0.9rem',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    fontSize: '0.83rem'
                  }}
                >
                  <div><strong>Idioma:</strong> {detailCourse.idioma}</div>
                  <div><strong>Nivel / Subnivel:</strong> {detailCourse.nivel} ({detailCourse.subnivel})</div>
                  <div><strong>Modalidad:</strong> {detailCourse.modalidad}</div>
                  <div><strong>Turno:</strong> {detailCourse.turno}</div>
                  <div><strong>Profesor:</strong> {detailCourse.profesorNombre || 'Por asignar'}</div>
                  <div><strong>Aula / Espacio:</strong> {detailCourse.salonOEspacio}</div>
                  <div><strong>Días y horario:</strong> {detailCourse.dias.join(', ')} · {detailCourse.horaInicio}–{detailCourse.horaFin} hrs</div>
                  <div><strong>Periodo escolar:</strong> {detailCourse.semestrePeriodo}</div>
                  <div><strong>Fecha de inicio:</strong> {formatDateLabel(detailCourse.fechaInicio)}</div>
                  <div><strong>Fecha de cierre:</strong> {formatDateLabel(detailCourse.fechaFin)}</div>
                  <div><strong>Cupo disponible:</strong> {availableSlots} de {detailCourse.cupoMaximo} lugares</div>
                  <div>
                    <strong>{isExternalStudent ? 'Cuota externo:' : 'Cuota comunidad IPN:'}</strong>{' '}
                    ${fee.toLocaleString('es-MX')} MXN
                  </div>
                </div>

                <div
                  style={{
                    padding: '0.85rem 1rem',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    fontSize: '0.83rem'
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--header-sub-guinda)', marginBottom: '0.3rem' }}>
                    Requisitos académicos
                  </div>
                  <div style={{ color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {detailCourse.requisitos}
                  </div>
                </div>

                {userStatus.blocked && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      padding: '0.7rem 0.9rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--color-info-bg)',
                      color: 'var(--color-info)',
                      fontSize: '0.82rem',
                      fontWeight: 600
                    }}
                  >
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>Ya cuentas con un registro para este curso ({userStatus.label}).</span>
                  </div>
                )}

                {!userStatus.blocked && (isLanguageInactive || isCourseInactive) && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.5rem',
                      padding: '0.75rem 0.9rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--color-danger-bg)',
                      border: '1px solid var(--color-danger)',
                      color: 'var(--color-danger)',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      lineHeight: 1.45
                    }}
                  >
                    <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>{eligibility.message}</span>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border-color)' }}>
                  <button type="button" onClick={() => setDetailCourse(null)} className="btn btn-secondary btn-sm">
                    Cerrar
                  </button>
                  <button
                    type="button"
                    disabled={cannotStartPreReg}
                    onClick={() => handleStartPreRegister(liveDetailCourse)}
                    className="btn btn-primary btn-sm"
                    style={{
                      opacity: cannotStartPreReg ? 0.55 : 1,
                      cursor: cannotStartPreReg ? 'not-allowed' : 'pointer'
                    }}
                  >
                    {userStatus.blocked
                      ? userStatus.type === 'ENROLLED'
                        ? 'Ya inscrito'
                        : 'Solicitud registrada'
                      : isLanguageInactive
                      ? 'Idioma no disponible'
                      : isCourseInactive
                      ? 'Curso inactivo'
                      : isFull
                      ? 'Cupo agotado'
                      : 'Iniciar prerregistro'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
