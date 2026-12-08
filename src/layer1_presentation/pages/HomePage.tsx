import React, { useState, useEffect } from 'react';
import { 
  Search, 
  Languages, 
  Calendar,
  BookOpen,
  FileCheck2,
  ArrowRight,
  Megaphone,
  ClipboardCheck,
  Info
} from 'lucide-react';
import { HeroBanner } from '../components/HeroBanner';
import { ActivityCard } from '../components/ActivityCard';
import { AnnouncementsSection } from '../components/AnnouncementsSection';
import { PortalsSection } from '../components/PortalsSection';
import { FaqSection } from '../components/FaqSection';
import type { AcademicLanguage, CelexCourse, Announcement, AuthSession } from '../../types';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import type { AuthPortalContext } from '../../layer2_business/portalAuthContext';

interface HomePageProps {
  session?: AuthSession;
  activities: CelexCourse[];
  announcements: Announcement[];
  totalRequests: number;
  onViewActivityDetails: (activity: CelexCourse) => void;
  onEnrollDirectly: (activity: CelexCourse) => void;
  onOpenPreRegister: () => void;
  onOpenPortales?: () => void;
  onSelectRolePortal?: (role: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR') => void;
  onOpenAuth?: (portalContext?: AuthPortalContext | null) => void;
  onOpenCalendar?: () => void;
  onOpenManual?: () => void;
  enrolledActivityIds: string[];
  activeRequestActivityIds?: readonly string[];
  onGoToRequests?: () => void;
  remoteActiveLanguages?: readonly AcademicLanguage[];
  isRemoteMode?: boolean;
  remoteOfferLoading?: boolean;
  remoteOfferError?: string | null;
  onRetryRemoteOffer?: () => void;
  announcementsLoading?: boolean;
  announcementsError?: string | null;
  onRetryAnnouncements?: () => void;
}

const LANGUAGE_FLAGS: Record<string, string> = {
  Inglés: '🇬🇧',
  Francés: '🇫🇷',
  Alemán: '🇩🇪',
  Italiano: '🇮🇹',
  Portugués: '🇧🇷',
  Japonés: '🇯🇵',
  'Chino mandarín': '🇨🇳',
};

const LEVELS = [
  { label: 'Todos los Niveles', value: 'TODOS' },
  { label: 'Básico (B1 - B5)', value: 'Básico' },
  { label: 'Intermedio (I1 - I5)', value: 'Intermedio' },
  { label: 'Avanzado (A1 - A5)', value: 'Avanzado' },
  { label: 'Certificación / TOEFL', value: 'Certificación' }
];

const MODALITIES = [
  { label: 'Todas las Modalidades', value: 'TODAS' },
  { label: 'Regular (Semanal)', value: 'Regular' },
  { label: 'Sabatino', value: 'Sabatino' },
  { label: 'Intensivo', value: 'Intensivo' }
];

export const HomePage: React.FC<HomePageProps> = ({
  session,
  activities,
  announcements,
  totalRequests: _totalRequests,
  onViewActivityDetails,
  onEnrollDirectly,
  onOpenPreRegister,
  onOpenPortales,
  onSelectRolePortal,
  onOpenAuth,
  onOpenCalendar,
  onOpenManual,
  enrolledActivityIds,
  activeRequestActivityIds = [],
  onGoToRequests,
  remoteActiveLanguages,
  isRemoteMode = false,
  remoteOfferLoading = false,
  remoteOfferError = null,
  onRetryRemoteOffer,
  announcementsLoading = false,
  announcementsError = null,
  onRetryAnnouncements,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('TODAS');
  const [selectedPeriod, setSelectedPeriod] = useState('TODOS');
  const [selectedLevel, setSelectedLevel] = useState('TODOS');
  const [selectedModality, setSelectedModality] = useState('TODAS');
  const [selectedTurno, setSelectedTurno] = useState('TODOS');
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const activeLanguages = React.useMemo(
    () =>
      isRemoteMode
        ? (remoteActiveLanguages ?? []).filter((l) => l.activo)
        : academicCatalogReader.getActiveLanguages(),
    [isRemoteMode, remoteActiveLanguages]
  );
  const activeLanguageNames = React.useMemo(
    () => new Set(activeLanguages.map((l) => l.nombre.trim().toLowerCase())),
    [activeLanguages]
  );

  // Cursos elegibles (activos y con idioma activo) para derivar periodos académicos dinámicos (OBS-P1.4A-02)
  const eligibleActivities = React.useMemo(
    () =>
      activities.filter((act) => {
        if (!act.activa) return false;
        if (isRemoteMode) {
          return activeLanguageNames.has(act.idioma.trim().toLowerCase());
        }
        return academicCatalogReader.isLanguageActive(act.idioma);
      }),
    [activities, isRemoteMode, activeLanguageNames]
  );

  const availablePeriods = React.useMemo(() => {
    const unique = new Set<string>();
    for (const act of eligibleActivities) {
      const p = (act.semestrePeriodo || '').trim();
      if (p) unique.add(p);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [eligibleActivities]);

  // Si el idioma seleccionado en el filtro fue desactivado, restablecer a 'TODAS'
  useEffect(() => {
    if (
      selectedLanguage !== 'TODAS' &&
      !activeLanguages.some((l) => l.nombre === selectedLanguage)
    ) {
      setSelectedLanguage('TODAS');
    }
  }, [selectedLanguage, activeLanguages]);

  // Si el periodo seleccionado deja de existir en los grupos activos, restablecer a 'TODOS'
  useEffect(() => {
    if (selectedPeriod !== 'TODOS' && !availablePeriods.includes(selectedPeriod)) {
      setSelectedPeriod('TODOS');
    }
  }, [selectedPeriod, availablePeriods]);

  // Estados dinámicos del banner de prerregistro según periodo escolar (Lámina 3.6)
  type BannerState = 'abierto' | 'proxima' | 'cerrado' | 'agotado' | 'validacion';
  const [bannerState, setBannerState] = useState<BannerState>('abierto');

  const BANNER_CONFIG: Record<BannerState, {
    tag: string;
    tagColor: string;
    title: string;
    desc: string;
    buttonText: string;
    icon: React.ReactNode;
    action: () => void;
  }> = {
    abierto: {
      tag: 'INSCRIPCIONES ABIERTAS',
      tagColor: 'var(--ipn-oro)',
      title: 'Inicia tu proceso de prerregistro',
      desc: 'Realiza tu solicitud en línea, adjunta tu comprobante de depósito y obtén tu asignación de grupo oficial.',
      buttonText: 'Comenzar prerregistro',
      icon: <FileCheck2 size={18} />,
      action: onOpenPreRegister
    },
    proxima: {
      tag: 'PRÓXIMA APERTURA',
      tagColor: '#6ee7b7',
      title: 'Próxima apertura de prerregistro',
      desc: 'Consulta las fechas del calendario oficial para conocer el inicio del periodo de registro de los cursos CELEX.',
      buttonText: 'Consultar fechas',
      icon: <Calendar size={18} />,
      action: () => {
        if (onOpenCalendar) onOpenCalendar();
        else document.getElementById('calendario')?.scrollIntoView({ behavior: 'smooth' });
      }
    },
    cerrado: {
      tag: 'PERIODO CONCLUIDO',
      tagColor: '#fca5a5',
      title: 'Periodo de prerregistro ordinario cerrado',
      desc: 'El registro ordinario ha concluido. Consulta las convocatorias vigentes para posibles bajas o cupos extraordinarios.',
      buttonText: 'Consultar convocatoria',
      icon: <Megaphone size={18} />,
      action: () => {
        document.getElementById('convocatorias')?.scrollIntoView({ behavior: 'smooth' });
      }
    },
    agotado: {
      tag: 'CUPO AGOTADO',
      tagColor: '#fde047',
      title: 'Cupo completo en grupos prioritarios',
      desc: 'Se han cubierto los lugares previstos. Te invitamos a consultar horarios alternativos en otros idiomas o turnos.',
      buttonText: 'Consultar otros grupos',
      icon: <Languages size={18} />,
      action: () => {
        document.getElementById('catalogo-cursos')?.scrollIntoView({ behavior: 'smooth' });
      }
    },
    validacion: {
      tag: 'EXPEDIENTES EN REVISIÓN',
      tagColor: '#93c5fd',
      title: 'Validación documental y bancaria en proceso',
      desc: 'Si ya enviaste tu comprobante, consulta el estado de tu folio de solicitud o el avance de tu expediente de inscripción.',
      buttonText: 'Consultar solicitud',
      icon: <ClipboardCheck size={18} />,
      action: () => {
        if (session?.isAuthenticated) {
          if (onSelectRolePortal) onSelectRolePortal('ALUMNO');
          else if (onOpenPortales) onOpenPortales();
        } else if (onOpenAuth) {
          onOpenAuth('alumno');
        } else {
          onOpenPreRegister();
        }
      }
    }
  };

  // Filtrado de cursos de idiomas (excluye cursos inactivos y cursos con idioma inactivo)
  const filteredActivities = eligibleActivities.filter(act => {
    if (selectedLanguage !== 'TODAS' && act.idioma !== selectedLanguage) return false;
    if (selectedPeriod !== 'TODOS' && (act.semestrePeriodo || '').trim() !== selectedPeriod) return false;
    if (selectedLevel !== 'TODOS' && act.nivel !== selectedLevel) return false;
    if (selectedModality !== 'TODAS' && act.modalidad !== selectedModality) return false;
    if (selectedTurno !== 'TODOS' && act.turno !== selectedTurno && act.turno !== 'Mixto') return false;
    if (onlyAvailable && act.cupoOcupado + (act.reservasActivas ?? 0) >= act.cupoMaximo) return false;

    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase().trim();
      const matchName = act.nombre.toLowerCase().includes(q);
      const matchIdioma = act.idioma.toLowerCase().includes(q);
      const matchPeriodo = (act.semestrePeriodo || '').toLowerCase().includes(q);
      const matchTeacher = act.profesorNombre?.toLowerCase().includes(q) || false;
      const matchSalon = act.salonOEspacio.toLowerCase().includes(q);
      const matchDesc = act.descripcion.toLowerCase().includes(q);
      if (!matchName && !matchIdioma && !matchPeriodo && !matchTeacher && !matchSalon && !matchDesc) return false;
    }

    return true;
  });

  // Encabezado dinámico de oferta: neutral cuando conviven varios periodos (sin asumir vigente)
  const offerPeriodHeading =
    selectedPeriod !== 'TODOS'
      ? `Oferta Académica · Periodo ${selectedPeriod}`
      : availablePeriods.length === 1
      ? `Oferta Académica · Periodo ${availablePeriods[0]}`
      : 'Oferta Académica CELEX';

  return (
    <div>
      {/* Aviso Institucional: Entorno de Demostración Académica */}
      <div className="container" style={{ paddingTop: '1.25rem', paddingBottom: '0.25rem' }}>
        <div style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderLeft: '4px solid var(--header-sub-oro)',
          borderRadius: 'var(--radius-md)',
          padding: '0.85rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '0.85rem',
          boxShadow: 'var(--shadow-sm)'
        }}>
          <div style={{
            width: '32px',
            height: '32px',
            borderRadius: '50%',
            backgroundColor: 'rgba(212, 170, 101, 0.15)',
            color: 'var(--header-sub-oro)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}>
            <Info size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--header-sub-oro)' }}>
              {isRemoteMode
                ? 'Oferta académica y prerregistro conectados a Supabase (Fase P1.4B)'
                : 'Entorno de demostración académica'}
            </div>
            <div style={{ fontSize: '0.825rem', color: 'var(--text-secondary)', marginTop: '2px', lineHeight: 1.4 }}>
              {isRemoteMode
                ? 'Los idiomas, grupos, horarios, reservas e inscripciones operan directamente con Supabase y almacenamiento documental privado.'
                : 'Los datos presentados son simulados y no corresponden a trámites institucionales vigentes.'}
            </div>
          </div>
        </div>
      </div>

      {/* 1. Zona de Bienvenida (Hero Conforme a Propuesta SISAE) */}
      <HeroBanner
        onExploreClick={() => {
          const el = document.getElementById('catalogo-cursos');
          if (el) el.scrollIntoView({ behavior: 'smooth' });
        }}
        onOpenPreRegister={onOpenPreRegister}
        onOpenCalendar={onOpenCalendar}
        onOpenManual={onOpenManual}
        remoteActiveLanguages={isRemoteMode ? activeLanguages : undefined}
        isRemoteMode={isRemoteMode}
        languagesLoading={isRemoteMode ? remoteOfferLoading : false}
        languagesError={isRemoteMode ? remoteOfferError : null}
        onRetryLanguages={isRemoteMode ? onRetryRemoteOffer : undefined}
      />

      {/* 2. Servicios Escolares: 4 Portales Institucionales (Imagen 4) */}
      <PortalsSection
        session={session}
        onSelectRolePortal={(role) => {
          if (onSelectRolePortal) {
            onSelectRolePortal(role);
          } else if (onOpenPortales) {
            onOpenPortales();
          }
        }}
        onOpenAuth={onOpenAuth || (() => {})}
      />

      {/* 3. Avisos y Convocatorias Vigentes */}
      <AnnouncementsSection
        announcements={announcements}
        loading={announcementsLoading}
        error={announcementsError}
        onRetry={onRetryAnnouncements}
        isRemoteMode={isRemoteMode}
      />

      {/* 4. Zona de Oferta Académica: Catálogo Oficial de Cursos */}
      <section id="catalogo-cursos" style={{ padding: '3.5rem 0', backgroundColor: 'var(--bg-main)' }}>
        <div className="container">
          <div style={{ textAlign: 'center', maxWidth: '750px', margin: '0 auto 2.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
              <span className="badge badge-guinda" data-testid="home-offer-period-badge">
                <Languages size={14} /> {offerPeriodHeading}
              </span>
              {selectedPeriod === 'TODOS' && availablePeriods.length > 1 && (
                <span className="badge badge-gold" data-testid="home-offer-periods-summary">
                  Periodos disponibles: {availablePeriods.join(', ')}
                </span>
              )}
            </div>
            <h2 style={{ fontSize: '2.2rem', fontWeight: 800, color: 'var(--header-title-color)', letterSpacing: '-0.02em' }}>
              Catálogo Oficial de Cursos de Idiomas CELEX
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '1rem', marginTop: '0.5rem' }}>
              Consulta grupos, salones en el Edificio CELEX de UPIICSA, horarios matutinos, vespertinos o sabatinos, y asegura tu lugar realizando tu pre-registro.
            </p>
          </div>

          {/* Barra de Filtros Avanzada */}
          <div className="card" style={{ padding: 'clamp(1rem, 2.5vw, 1.5rem)', marginBottom: '2.5rem' }}>
            {/* Buscador de texto */}
            <div style={{ position: 'relative', marginBottom: '1.25rem' }}>
              <Search
                size={18}
                style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                placeholder="Buscar por idioma, profesor, salón o nivel..."
                className="input-field"
                style={{ paddingLeft: '2.75rem', width: '100%' }}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {/* Selectores de Filtro Responsivos (1 col en móvil, 2 col en tablet/escritorio) */}
            <div className="filters-selectors-grid">
              {/* Filtro Idioma */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem', letterSpacing: '0.03em' }}>
                  IDIOMA
                </label>
                <select
                  className="input-field"
                  style={{ width: '100%' }}
                  value={selectedLanguage}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                >
                  <option value="TODAS">Todos los Idiomas</option>
                  {activeLanguages.map((lang) => (
                    <option key={lang.id} value={lang.nombre}>
                      {LANGUAGE_FLAGS[lang.nombre]
                        ? `${LANGUAGE_FLAGS[lang.nombre]} ${lang.nombre}`
                        : lang.nombre}
                    </option>
                  ))}
                </select>
              </div>

              {/* Filtro Periodo (dinámico cuando coexisten múltiples periodos académicos) */}
              {availablePeriods.length > 1 && (
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem', letterSpacing: '0.03em' }}>
                    PERIODO ACADÉMICO
                  </label>
                  <select
                    className="input-field"
                    style={{ width: '100%' }}
                    value={selectedPeriod}
                    onChange={(e) => setSelectedPeriod(e.target.value)}
                    aria-label="Filtrar oferta por periodo académico"
                    data-testid="home-period-filter"
                  >
                    <option value="TODOS">Todos los periodos ({availablePeriods.join(', ')})</option>
                    {availablePeriods.map((period) => (
                      <option key={period} value={period}>
                        Periodo {period}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Filtro Nivel */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem', letterSpacing: '0.03em' }}>
                  NIVEL ACADÉMICO
                </label>
                <select
                  className="input-field"
                  style={{ width: '100%' }}
                  value={selectedLevel}
                  onChange={(e) => setSelectedLevel(e.target.value)}
                >
                  {LEVELS.map(lev => (
                    <option key={lev.value} value={lev.value}>{lev.label}</option>
                  ))}
                </select>
              </div>

              {/* Filtro Modalidad */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem', letterSpacing: '0.03em' }}>
                  MODALIDAD
                </label>
                <select
                  className="input-field"
                  style={{ width: '100%' }}
                  value={selectedModality}
                  onChange={(e) => setSelectedModality(e.target.value)}
                >
                  {MODALITIES.map(m => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>

              {/* Filtro Turno */}
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem', letterSpacing: '0.03em' }}>
                  TURNO
                </label>
                <select
                  className="input-field"
                  style={{ width: '100%' }}
                  value={selectedTurno}
                  onChange={(e) => setSelectedTurno(e.target.value)}
                >
                  <option value="TODOS">Todos los Turnos</option>
                  <option value="Matutino">Matutino (07:00 a 13:00)</option>
                  <option value="Vespertino">Vespertino (13:00 a 19:00)</option>
                  <option value="Sabatino">Sabatino (08:00 a 14:00)</option>
                </select>
              </div>
            </div>

            {/* Checkbox solo con cupo en su propia fila independiente */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.25rem', marginBottom: '0.5rem' }}>
              <input
                type="checkbox"
                id="onlyAvailable"
                checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)}
                style={{ width: '18px', height: '18px', accentColor: 'var(--checkbox-accent)', cursor: 'pointer' }}
              />
              <label htmlFor="onlyAvailable" style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-main)', cursor: 'pointer' }}>
                Solo con cupo disponible
              </label>
            </div>

            {/* Contador de resultados */}
            <div style={{
              marginTop: '1rem',
              paddingTop: '0.75rem',
              borderTop: '1px solid var(--border-color)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '0.825rem',
              color: 'var(--text-muted)'
            }}>
              <span>Mostrando <strong>{filteredActivities.length}</strong> de {eligibleActivities.length} cursos en oferta</span>
              {(selectedLanguage !== 'TODAS' || selectedPeriod !== 'TODOS' || selectedLevel !== 'TODOS' || selectedModality !== 'TODAS' || selectedTurno !== 'TODOS' || onlyAvailable || searchQuery !== '') && (
                <button
                  onClick={() => {
                    setSelectedLanguage('TODAS');
                    setSelectedPeriod('TODOS');
                    setSelectedLevel('TODOS');
                    setSelectedModality('TODAS');
                    setSelectedTurno('TODOS');
                    setSearchQuery('');
                    setOnlyAvailable(false);
                  }}
                  className="btn btn-sm btn-secondary"
                  style={{ fontSize: '0.75rem', padding: '0.2rem 0.6rem' }}
                >
                  Limpiar Filtros
                </button>
              )}
            </div>
          </div>

          {/* Grid de Cursos de Idiomas (1 col celular, 2 col tablet, 3 col computadora) */}
          {isRemoteMode && remoteOfferError ? (
            <div
              role="alert"
              data-testid="home-remote-offer-error"
              style={{
                textAlign: 'center',
                padding: '2.5rem 1.25rem',
                backgroundColor: 'var(--bg-card)',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--color-danger)',
              }}
            >
              <h3 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                Error al cargar la oferta académica desde Supabase
              </h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', maxWidth: '460px', margin: '0 auto 1.25rem' }}>
                {remoteOfferError}
              </p>
              {onRetryRemoteOffer && (
                <button type="button" onClick={onRetryRemoteOffer} className="btn btn-primary">
                  Reintentar conexión
                </button>
              )}
            </div>
          ) : isRemoteMode && remoteOfferLoading ? (
            <div
              role="status"
              data-testid="home-remote-offer-loading"
              style={{
                textAlign: 'center',
                padding: '3rem 1rem',
                backgroundColor: 'var(--bg-card)',
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--border-color)',
                color: 'var(--text-secondary)',
              }}
            >
              Cargando oferta académica real desde Supabase...
            </div>
          ) : filteredActivities.length > 0 ? (
            <div className="courses-grid">
              {filteredActivities.map(activity => (
                <ActivityCard
                  key={activity.id}
                  activity={activity}
                  onViewDetails={onViewActivityDetails}
                  onEnrollDirectly={onEnrollDirectly}
                  isEnrolled={enrolledActivityIds.includes(activity.id)}
                  hasActiveRequest={activeRequestActivityIds.includes(activity.id)}
                  onViewActiveRequest={onGoToRequests}
                  languagesCatalog={isRemoteMode ? activeLanguages : undefined}
                  isRemoteMode={isRemoteMode}
                />
              ))}
            </div>
          ) : (
            <div style={{
              textAlign: 'center',
              padding: '4rem 1rem',
              backgroundColor: 'var(--bg-card)',
              borderRadius: 'var(--radius-lg)',
              border: '1px solid var(--border-color)'
            }}>
              <Languages size={48} color="var(--text-muted)" style={{ margin: '0 auto 1rem', opacity: 0.5 }} />
              <h3 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                No se encontraron cursos con los filtros seleccionados
              </h3>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', maxWidth: '400px', margin: '0 auto 1.5rem' }}>
                Intenta ajustar la búsqueda, restablecer el idioma o seleccionar otro turno.
              </p>
              <button
                onClick={() => {
                  setSelectedLanguage('TODAS');
                  setSelectedPeriod('TODOS');
                  setSelectedLevel('TODOS');
                  setSelectedModality('TODAS');
                  setSelectedTurno('TODOS');
                  setOnlyAvailable(false);
                  setSearchQuery('');
                }}
                className="btn btn-primary"
              >
                Ver Todo el Catálogo
              </button>
            </div>
          )}

          {/* Banner de Prerregistro Dinámico según Periodo Escolar (Lámina 3.6) */}
          <div style={{ marginTop: '3rem' }}>
            {/* Simulador de Estados del Periodo Escolar */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '0.5rem',
              marginBottom: '0.75rem',
              padding: '0 0.25rem'
            }}>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                Periodo escolar de prerregistro:
              </span>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                {(['abierto', 'proxima', 'cerrado', 'agotado', 'validacion'] as BannerState[]).map((state) => (
                  <button
                    key={state}
                    onClick={() => setBannerState(state)}
                    style={{
                      background: bannerState === state ? 'var(--ipn-guinda)' : 'var(--bg-card)',
                      color: bannerState === state ? '#ffffff' : 'var(--text-secondary)',
                      border: `1px solid ${bannerState === state ? 'var(--ipn-guinda)' : 'var(--border-color)'}`,
                      padding: '3px 9px',
                      borderRadius: '12px',
                      fontSize: '0.72rem',
                      fontWeight: bannerState === state ? 700 : 500,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {state === 'abierto' ? 'Abierto' : state === 'proxima' ? 'Próxima apertura' : state === 'cerrado' ? 'Cerrado' : state === 'agotado' ? 'Cupo agotado' : 'Validación'}
                  </button>
                ))}
              </div>
            </div>

            {/* Banner Dinámico Responsivo */}
            <div className="banner-dinamico" style={{
              padding: 'clamp(1.25rem, 3vw, 2.25rem)',
              borderRadius: '12px',
              backgroundColor: 'var(--ipn-guinda)',
              color: '#ffffff',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '1.25rem',
              boxShadow: '0 4px 14px rgba(89, 21, 47, 0.25)',
              transition: 'all 0.25s ease'
            }}>
              <div>
                <div style={{
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  color: BANNER_CONFIG[bannerState].tagColor,
                  textTransform: 'uppercase',
                  marginBottom: '0.35rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: BANNER_CONFIG[bannerState].tagColor, display: 'inline-block' }} />
                  {BANNER_CONFIG[bannerState].tag}
                </div>
                <h3 style={{
                  fontSize: '1.75rem',
                  fontWeight: 800,
                  color: '#ffffff',
                  margin: '0 0 0.35rem 0'
                }}>
                  {BANNER_CONFIG[bannerState].title}
                </h3>
                <p style={{
                  color: 'rgba(255, 255, 255, 0.9)',
                  fontSize: '0.95rem',
                  maxWidth: '580px',
                  margin: 0,
                  lineHeight: 1.5
                }}>
                  {BANNER_CONFIG[bannerState].desc}
                </p>
              </div>

              <button
                onClick={BANNER_CONFIG[bannerState].action}
                style={{
                  backgroundColor: '#ffffff',
                  color: 'var(--ipn-guinda)',
                  border: 'none',
                  fontWeight: 700,
                  fontSize: '0.95rem',
                  padding: '0.85rem 1.6rem',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  whiteSpace: 'nowrap',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.1)'
                }}
              >
                {BANNER_CONFIG[bannerState].icon}
                <span>{BANNER_CONFIG[bannerState].buttonText}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Zona de Servicios de Apoyo: Preguntas Frecuentes (FAQ) */}
      <FaqSection />

      {/* 6. Zona de Servicios de Apoyo: Calendario y Manual de Usuario */}
      <section style={{ padding: '3rem 0', backgroundColor: 'var(--bg-alt)', borderTop: '1px solid var(--border-color)' }}>
        <div className="container">
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
            gap: '1.5rem'
          }}>
            {/* Tarjeta Calendario */}
            <div style={{
              backgroundColor: 'var(--bg-card)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-color)',
              padding: '1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between'
            }}>
              <div>
                <div style={{
                  display: 'inline-flex',
                  padding: '8px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--portal-icon-color)',
                  marginBottom: '1rem'
                }}>
                  <Calendar size={22} />
                </div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--header-title-color)', marginBottom: '0.35rem' }}>
                  Calendario Escolar Oficial
                </h3>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '1.25rem' }}>
                  Consulta las fechas límite para pre-registro, exámenes de colocación, inicio de clases y periodos de captura de evaluaciones ordinarias.
                </p>
              </div>
              <button
                onClick={onOpenCalendar}
                className="btn btn-secondary btn-sm"
                style={{ width: 'fit-content', fontWeight: 700 }}
              >
                <span>Consultar Calendario Escolar</span>
                <ArrowRight size={15} style={{ marginLeft: '4px' }} />
              </button>
            </div>

            {/* Tarjeta Manual de Usuario */}
            <div style={{
              backgroundColor: 'var(--bg-card)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-color)',
              padding: '1.75rem',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between'
            }}>
              <div>
                <div style={{
                  display: 'inline-flex',
                  padding: '8px',
                  borderRadius: 'var(--radius-sm)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--portal-icon-color)',
                  marginBottom: '1rem'
                }}>
                  <BookOpen size={22} />
                </div>
                <h3 style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--header-title-color)', marginBottom: '0.35rem' }}>
                  Manual de Usuario y Guías
                </h3>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '1.25rem' }}>
                  Instrucciones detalladas para aspirantes, alumnos y profesores sobre el uso de la plataforma, prerregistro, seguimiento académico y pase de lista.
                </p>
              </div>
              <button
                onClick={onOpenManual}
                className="btn btn-secondary btn-sm"
                style={{ width: 'fit-content', fontWeight: 700 }}
              >
                <span>Ver Manual de Operación</span>
                <ArrowRight size={15} style={{ marginLeft: '4px' }} />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
