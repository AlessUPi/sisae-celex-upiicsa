import { useState, useEffect, useMemo } from 'react';
import { Navbar } from './layer1_presentation/components/Navbar';
import { Footer } from './layer1_presentation/components/Footer';
import { HomePage } from './layer1_presentation/pages/HomePage';
import { StudentDashboard } from './layer1_presentation/pages/StudentDashboard';
import { AdminDashboard } from './layer1_presentation/pages/AdminDashboard';
import { SaesPortalView } from './layer1_presentation/pages/SaesPortalView';
import { UnifiedPortalsView } from './layer1_presentation/pages/UnifiedPortalsView';
import { CalendarPage } from './layer1_presentation/pages/CalendarPage';
import { AuthModal } from './layer1_presentation/components/AuthModal';
import { ActivityDetailModal } from './layer1_presentation/components/ActivityDetailModal';
import { PreRegistrationModal } from './layer1_presentation/components/PreRegistrationModal';
import { EnrollmentReceiptModal } from './layer1_presentation/components/EnrollmentReceiptModal';
import { LayerInspectorModal } from './layer1_presentation/components/LayerInspectorModal';
import { AcademicCalendarModal } from './layer1_presentation/components/AcademicCalendarModal';
import { UserManualModal } from './layer1_presentation/components/UserManualModal';
import { PrivacyPolicyModal } from './layer1_presentation/components/PrivacyPolicyModal';
import { SessionInactivityModal } from './layer1_presentation/components/SessionInactivityModal';
import { AnnouncementsSection } from './layer1_presentation/components/AnnouncementsSection';
import { WeeklyScheduleView } from './layer1_presentation/components/WeeklyScheduleView';

import { authService, NAV_STORAGE_KEY } from './layer2_business/authService';
import { getResolvedAuthConfiguration } from './layer2_business/authModeConfig';
import type { AuthError } from './layer2_business/auth/authContracts';
import { activityService } from './layer2_business/activityService';
import { announcementService } from './layer2_business/announcementService';
import { enrollmentService } from './layer2_business/enrollmentService';
import {
  evaluateRouteAccess,
  getDefaultPortalDestinationForRole,
  PRIVATE_TABS,
} from './layer2_business/routeAuthorizationRules';
import {
  inferAuthPortalContextFromRoute,
  type AuthPortalContext,
} from './layer2_business/portalAuthContext';
import { dbRepository } from './layer3_data/dbRepository';
import type {
  AuthSession,
  CelexCourse,
  Enrollment,
  Announcement,
  Teacher,
  Student,
  PreRegistrationRequest
} from './types';

// Función para restaurar la vista y sub-pestaña navegada antes de recargar la página (F5)
function getInitialNavState(): {
  tab: string;
  subTab?: string;
  docenteSubTab?: string;
  adminSubTab?: string;
  coordSubTab?: string;
  studentDashboardTab?: string;
} {
  try {
    const curSession = authService.getSession();

    // 1. Revisar URL hash primero (ej. #portales/perfil o #horarios) con validación por rol
    const hash = typeof window !== 'undefined' ? window.location.hash.toLowerCase().replace('#', '') : '';
    if (hash) {
      const parts = hash.split('/');
      const main = parts[0];
      const subFull = parts.slice(1).join('/') || undefined;
      const decision = evaluateRouteAccess(curSession, main, subFull);

      if (decision.allowed) {
        if (main === 'portales' && (parts[1] === 'docente' || parts[1] === 'admin' || parts[1] === 'coord')) {
          return {
            tab: main,
            docenteSubTab: parts[1] === 'docente' ? parts[2] : undefined,
            adminSubTab: parts[1] === 'admin' ? parts[2] : undefined,
            coordSubTab: parts[1] === 'coord' ? parts[2] : undefined
          };
        }
        if (main === 'docente') {
          return { tab: main, docenteSubTab: parts[1] };
        }
        return { tab: main, subTab: parts[1] };
      }

      if (decision.redirectTab === 'portales' && decision.redirectSubTab) {
        const rParts = decision.redirectSubTab.split('/');
        return {
          tab: 'portales',
          subTab: rParts.length === 1 ? rParts[0] : undefined,
          docenteSubTab: rParts[0] === 'docente' ? rParts[1] : undefined,
          adminSubTab: rParts[0] === 'admin' ? rParts[1] : undefined,
          coordSubTab: rParts[0] === 'coord' ? rParts[1] : undefined
        };
      }
      return { tab: 'inicio' };
    }

    // 2. Revisar localStorage (sisae_celex_nav_state) validando sesión y rol
    const raw = typeof window !== 'undefined' ? localStorage.getItem(NAV_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.tab) {
        const storedSub =
          parsed.docenteSubTab
            ? `docente/${parsed.docenteSubTab}`
            : parsed.adminSubTab
            ? `admin/${parsed.adminSubTab}`
            : parsed.coordSubTab
            ? `coord/${parsed.coordSubTab}`
            : parsed.subTab;
        const decision = evaluateRouteAccess(curSession, parsed.tab, storedSub);
        if (decision.allowed) {
          return {
            tab: parsed.tab,
            subTab: parsed.subTab,
            docenteSubTab: parsed.docenteSubTab,
            adminSubTab: parsed.adminSubTab,
            coordSubTab: parsed.coordSubTab,
            studentDashboardTab: parsed.studentDashboardTab
          };
        }
        if (!curSession.isAuthenticated) {
          localStorage.removeItem(NAV_STORAGE_KEY);
          return { tab: 'inicio' };
        }
        if (decision.redirectTab === 'portales' && decision.redirectSubTab) {
          const rParts = decision.redirectSubTab.split('/');
          return {
            tab: 'portales',
            subTab: rParts.length === 1 ? rParts[0] : undefined,
            docenteSubTab: rParts[0] === 'docente' ? rParts[1] : undefined,
            adminSubTab: rParts[0] === 'admin' ? rParts[1] : undefined,
            coordSubTab: rParts[0] === 'coord' ? rParts[1] : undefined
          };
        }
        return { tab: 'inicio' };
      }
    }
  } catch {
    // fallback
  }
  return { tab: 'inicio' };
}

function ConfigErrorScreen({ error }: { error: AuthError }) {
  return (
    <div
      role="alert"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '2rem',
        backgroundColor: '#0f172a',
        color: '#f8fafc',
        fontFamily: 'Inter, system-ui, sans-serif'
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          width: '100%',
          backgroundColor: '#1e293b',
          border: '1px solid #ef4444',
          borderRadius: '12px',
          padding: '2rem'
        }}
      >
        <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#f87171', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          SISAE – CELEX UPIICSA IPN • CONFIG_ERROR
        </div>
        <h1 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0.5rem 0 0.75rem' }}>
          Configuración de autenticación no válida
        </h1>
        <p style={{ fontSize: '0.95rem', lineHeight: 1.6, color: '#cbd5e1', marginBottom: '1rem' }}>
          {error.userMessage}
        </p>
        <div
          style={{
            backgroundColor: '#0f172a',
            border: '1px solid #334155',
            borderRadius: '8px',
            padding: '0.75rem 1rem',
            fontSize: '0.82rem',
            color: '#94a3b8'
          }}
        >
          <div><strong>Código:</strong> {error.code}</div>
          <div>El acceso a portales, sesiones y consultas protegidas permanece bloqueado de forma segura (fail-closed).</div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const authConfigResult = getResolvedAuthConfiguration();
  if (!authConfigResult.ok) {
    return <ConfigErrorScreen error={authConfigResult.error} />;
  }
  return <AppContent />;
}

function AppContent() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sisae_theme');
      if (saved) return saved === 'dark';
      return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  const [session, setSession] = useState<AuthSession>(authService.getSession());

  // Estado de Navegación Persistente
  const initialNav = getInitialNavState();
  const [activeTab, setActiveTabState] = useState<string>(initialNav.tab);
  const [portalInitialSubTab, setPortalInitialSubTab] = useState<string | undefined>(initialNav.subTab);
  const [docenteInitialSubTab, setDocenteInitialSubTab] = useState<string | undefined>(initialNav.docenteSubTab);
  const [adminInitialSubTab, setAdminInitialSubTab] = useState<string | undefined>(initialNav.adminSubTab);
  const [coordInitialSubTab, setCoordInitialSubTab] = useState<string | undefined>(initialNav.coordSubTab);
  const [studentDashboardInitialTab, setStudentDashboardInitialTab] = useState<any>(initialNav.studentDashboardTab);

  // Estados de control de inactividad institucional (10 min / aviso 2 min)
  const [inactivityModalOpen, setInactivityModalOpen] = useState(false);
  const [inactivityRemainingSeconds, setInactivityRemainingSeconds] = useState(120);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(authService.getExpiredNotice());

  // Datos reactivos de Capa 3 (Repositorio)
  const [activities, setActivities] = useState<CelexCourse[]>(activityService.getAllActivities());
  const [teachers, setTeachers] = useState<Teacher[]>(dbRepository.getTeachers());
  const [students, setStudents] = useState<Student[]>(dbRepository.getStudents());
  const [enrollments, setEnrollments] = useState<Enrollment[]>(dbRepository.getEnrollments());
  const [announcements, setAnnouncements] = useState<Announcement[]>(announcementService.getAllAnnouncements());
  const [requests, setRequests] = useState<PreRegistrationRequest[]>(dbRepository.getRequests());
  const [catalogVersion, setCatalogVersion] = useState<number>(0);

  // Estados de Modales
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalContext, setAuthModalContext] = useState<AuthPortalContext | null>(null);
  const openAuthModal = (portalContext: AuthPortalContext | null = null) => {
    setAuthModalContext(portalContext);
    setIsAuthModalOpen(true);
  };
  const [isPreRegisterModalOpen, setIsPreRegisterModalOpen] = useState(false);
  const [isLayerInspectorOpen, setIsLayerInspectorOpen] = useState(false);
  const [isCalendarModalOpen, setIsCalendarModalOpen] = useState(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState<CelexCourse | null>(null);
  const [preRegisterCourse, setPreRegisterCourse] = useState<CelexCourse | null>(null);
  const [receiptEnrollment, setReceiptEnrollment] = useState<Enrollment | null>(null);

  // Función transversal de navegación persistente con guarda centralizada por sesión y rol
  const handleNavigation = (tab: string, sub?: string) => {
    const curSession = authService.getSession();
    const access = evaluateRouteAccess(curSession, tab, sub);

    let effectiveTab = tab;
    let effectiveSub = sub;

    if (!access.allowed) {
      if (access.reason === 'UNAUTHENTICATED') {
        effectiveTab = 'inicio';
        effectiveSub = undefined;
        openAuthModal(inferAuthPortalContextFromRoute(tab, sub));
      } else {
        effectiveTab = access.redirectTab || 'inicio';
        effectiveSub = access.redirectSubTab;
      }
    } else if (effectiveTab === 'portales' && !effectiveSub && curSession.user?.rol) {
      effectiveSub = getDefaultPortalDestinationForRole(curSession.user.rol).subTab;
    }

    setActiveTabState(effectiveTab);
    let nextPortalSubTab = effectiveTab === 'portales' ? portalInitialSubTab : undefined;
    let nextDocenteSubTab = docenteInitialSubTab;
    let nextAdminSubTab = adminInitialSubTab;
    let nextCoordSubTab = coordInitialSubTab;

    if (effectiveSub) {
      if (!effectiveSub.includes('/')) {
        if (effectiveTab === 'docente') {
          nextDocenteSubTab = effectiveSub;
          setDocenteInitialSubTab(effectiveSub);
        } else {
          nextPortalSubTab = effectiveSub;
          setPortalInitialSubTab(effectiveSub);
        }
      } else if (effectiveSub.startsWith('docente/')) {
        nextDocenteSubTab = effectiveSub.split('/')[1];
        setDocenteInitialSubTab(nextDocenteSubTab);
      } else if (effectiveSub.startsWith('admin/')) {
        nextAdminSubTab = effectiveSub.split('/')[1];
        setAdminInitialSubTab(nextAdminSubTab);
      } else if (effectiveSub.startsWith('coord/')) {
        nextCoordSubTab = effectiveSub.split('/')[1];
        setCoordInitialSubTab(nextCoordSubTab);
      }
    }
    try {
      localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
        tab: effectiveTab,
        subTab: nextPortalSubTab,
        docenteSubTab: nextDocenteSubTab,
        adminSubTab: nextAdminSubTab,
        coordSubTab: nextCoordSubTab,
        studentDashboardTab: studentDashboardInitialTab,
        updatedAt: Date.now()
      }));
    } catch {
      // ignore
    }

    const hashStr = effectiveSub ? `#${effectiveTab}/${effectiveSub}` : (effectiveTab === 'inicio' ? '' : `#${effectiveTab}`);
    window.history.replaceState(null, '', hashStr || window.location.pathname);
  };

  // Subpestañas por rol dentro de UnifiedPortalsView
  const handleSubTabChange = (role: string, subTab: string) => {
    if (role === 'ALUMNO') {
      setPortalInitialSubTab(subTab);
      handleNavigation('portales', subTab);
    } else if (role === 'DOCENTE') {
      setDocenteInitialSubTab(subTab);
      handleNavigation('portales', `docente/${subTab}`);
    } else if (role === 'ADMINISTRATIVO') {
      setAdminInitialSubTab(subTab);
      handleNavigation('portales', `admin/${subTab}`);
    } else if (role === 'COORDINADOR') {
      setCoordInitialSubTab(subTab);
      handleNavigation('portales', `coord/${subTab}`);
    }
  };

  // Cierre de sesión seguro: invalida memoria, storage y bloquea historial (botón Atrás)
  const handleLogout = (reason: 'MANUAL' | 'INACTIVITY' | 'UNAUTHORIZED' = 'MANUAL') => {
    authService.logout(reason);
    setActiveTabState('inicio');
    setPortalInitialSubTab(undefined);
    setDocenteInitialSubTab(undefined);
    setAdminInitialSubTab(undefined);
    setCoordInitialSubTab(undefined);
    setStudentDashboardInitialTab(undefined);
    setInactivityModalOpen(false);

    try {
      localStorage.removeItem(NAV_STORAGE_KEY);
    } catch {
      // ignore
    }

    window.history.replaceState(null, '', window.location.pathname);
    if (reason === 'INACTIVITY') {
      const timeoutMin = authService.getInactivityConfig().timeoutMinutes;
      setSessionExpiredNotice(`Tu sesión institucional ha finalizado automáticamente tras ${timeoutMin} minutos de inactividad.`);
    }
  };

  // Protección de rutas: impide el acceso a portales y paneles privados sin sesión activa
  useEffect(() => {
    const protectedTabs = ['alumno', 'portales', 'admin', 'docente', 'administrativo', 'coordinador', 'saes'];
    if (protectedTabs.includes(activeTab) && !session.isAuthenticated) {
      setActiveTabState('inicio');
      window.history.replaceState(null, '', window.location.pathname);
      setIsAuthModalOpen(true);
    }
  }, [activeTab, session.isAuthenticated]);

  // Temporizador de inactividad institucional (10 minutos) con preaviso visual (2 minutos)
  useEffect(() => {
    if (!session.isAuthenticated) {
      setInactivityModalOpen(false);
      return;
    }

    const onUserInteraction = () => {
      authService.recordActivity();
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach(evt => window.addEventListener(evt, onUserInteraction, { passive: true }));

    // Verificación regular por segundo del estado de inactividad
    const intervalId = setInterval(() => {
      const status = authService.getSessionTimeRemaining();
      if (!status.isAuthenticated) {
        setInactivityModalOpen(false);
        return;
      }

      if (status.isExpired) {
        setInactivityModalOpen(false);
        handleLogout('INACTIVITY');
      } else if (status.isWarning) {
        setInactivityRemainingSeconds(status.remainingSeconds);
        setInactivityModalOpen(true);
      } else {
        setInactivityModalOpen(false);
      }
    }, 1000);

    return () => {
      events.forEach(evt => window.removeEventListener(evt, onUserInteraction));
      clearInterval(intervalId);
    };
  }, [session.isAuthenticated]);

  // Subscripciones a servicios y control del botón Atrás/Adelante (popstate)
  useEffect(() => {
    const unsubAuth = authService.subscribe(setSession);
    const unsubCatalogAndDb = enrollmentService.subscribeToPreRegistrationCatalogChanges(() => {
      setActivities(activityService.getAllActivities());
      setTeachers(dbRepository.getTeachers());
      setStudents(dbRepository.getStudents());
      setEnrollments(dbRepository.getEnrollments());
      setAnnouncements(announcementService.getAllAnnouncements());
      setRequests(dbRepository.getRequests());
      setCatalogVersion((v) => v + 1);
    });

    const handlePopState = () => {
      const curSession = authService.getSession();
      const h = window.location.hash.toLowerCase().replace('#', '');
      const parts = h.split('/');
      const main = parts[0] || 'inicio';
      const subFull = parts.slice(1).join('/') || undefined;
      const access = evaluateRouteAccess(curSession, main, subFull);

      if (!access.allowed) {
        if (access.reason === 'UNAUTHENTICATED') {
          window.history.replaceState(null, '', window.location.pathname);
          setActiveTabState('inicio');
          if (PRIVATE_TABS.has(main)) {
            setIsAuthModalOpen(true);
          }
          return;
        }
        const redirTab = access.redirectTab || 'inicio';
        const redirSub = access.redirectSubTab;
        setActiveTabState(redirTab);
        const hashStr = redirSub ? `#${redirTab}/${redirSub}` : '';
        window.history.replaceState(null, '', hashStr || window.location.pathname);
        return;
      }

      setActiveTabState(main);
      if (subFull) {
        if (subFull.startsWith('docente/')) setDocenteInitialSubTab(subFull.split('/')[1]);
        else if (subFull.startsWith('admin/')) setAdminInitialSubTab(subFull.split('/')[1]);
        else if (subFull.startsWith('coord/')) setCoordInitialSubTab(subFull.split('/')[1]);
        else setPortalInitialSubTab(parts[1]);
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);

    return () => {
      unsubAuth();
      unsubCatalogAndDb();
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  // Sincronización de clase en <html> y <body> para Modo Oscuro sin parpadeos
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark-theme');
      document.body.classList.add('dark-theme');
      try {
        localStorage.setItem('sisae_theme', 'dark');
      } catch {
        // Ignorar restricciones en sandbox
      }
    } else {
      document.documentElement.classList.remove('dark-theme');
      document.body.classList.remove('dark-theme');
      try {
        localStorage.setItem('sisae_theme', 'light');
      } catch {
        // Ignorar restricciones en sandbox
      }
    }
  }, [darkMode]);

  const refreshData = () => {
    setActivities(activityService.getAllActivities());
    setTeachers(dbRepository.getTeachers());
    setStudents(dbRepository.getStudents());
    setEnrollments(dbRepository.getEnrollments());
    setAnnouncements(announcementService.getAllAnnouncements());
    setRequests(dbRepository.getRequests());
  };

  // Fuente única de cursos elegibles para nuevos prerregistros (excluye cursos e idiomas inactivos)
  const preRegistrationCourses = useMemo(() => {
    void activities;
    void catalogVersion;
    return enrollmentService.getAvailablePreRegistrationCourses();
  }, [activities, catalogVersion]);

  // Manejo de Pre-registro directo desde catálogo o ficha de curso
  const handleStartPreRegister = (course?: CelexCourse) => {
    setSelectedActivity(null);
    if (course) {
      const check = enrollmentService.validateCourseIdOpenForPreRegistration(course.id);
      setPreRegisterCourse(check.allowed ? check.course ?? course : course);
    } else {
      setPreRegisterCourse(null);
    }
    setIsPreRegisterModalOpen(true);
  };

  const handleOpenProfile = () => {
    if (!session.isAuthenticated || !session.user) {
      openAuthModal(null);
      return;
    }
    if (session.user.rol === 'ALUMNO') {
      setPortalInitialSubTab('perfil');
      handleNavigation('portales', 'perfil');
      return;
    }
    const dest = getDefaultPortalDestinationForRole(session.user.rol);
    handleNavigation(dest.tab, dest.subTab);
  };

  // IDs de actividades en las que el usuario actual está inscrito
  const myEnrolledIds = session.user?.rol === 'ALUMNO'
    ? enrollments
      .filter(e => e.alumnoBoleta === session.user?.identificador && e.estado !== 'CANCELADO')
      .map(e => e.actividadId)
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Barra de Navegación Institucional */}
      <Navbar
        session={session}
        darkMode={darkMode}
        setDarkMode={setDarkMode}
        activeTab={activeTab}
        setActiveTab={(t) => handleNavigation(t)}
        onOpenAuth={() => openAuthModal(null)}
        onOpenPreRegister={() => handleStartPreRegister()}
        onOpenCalendar={() => setIsCalendarModalOpen(true)}
        onOpenProfile={handleOpenProfile}
        onLogout={() => handleLogout('MANUAL')}
      />

      {/* Aviso Institucional de Sesión Caducada por Inactividad (10 min) */}
      {sessionExpiredNotice && (
        <div style={{
          backgroundColor: 'rgba(220, 38, 38, 0.12)',
          borderBottom: '1px solid rgba(220, 38, 38, 0.3)',
          color: 'var(--text-main)',
          padding: '0.65rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          fontSize: '0.85rem',
          fontWeight: 600,
          zIndex: 50
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <span style={{ color: '#DC2626', fontSize: '1rem' }}>⚠️</span>
            <span>{sessionExpiredNotice}</span>
          </div>
          <button
            onClick={() => {
              authService.clearExpiredNotice();
              setSessionExpiredNotice(null);
            }}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--text-secondary)',
              fontSize: '1.1rem',
              fontWeight: 700,
              padding: '0 4px',
              lineHeight: 1
            }}
            title="Cerrar aviso"
          >
            ✕
          </button>
        </div>
      )}

      {/* Franja Institucional de Avisos Académicos Vigentes (Conforme a Propuesta SISAE) */}
      <div
        onClick={() => {
          if (activeTab !== 'inicio') handleNavigation('inicio');
          setTimeout(() => {
            document.getElementById('convocatorias')?.scrollIntoView({ behavior: 'smooth' });
          }, 120);
        }}
        style={{
          backgroundColor: 'var(--ipn-guinda)',
          color: '#ffffff',
          padding: '0.35rem 0.75rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.4rem',
          fontSize: 'clamp(0.72rem, 2vw, 0.85rem)',
          cursor: 'pointer',
          borderBottom: '1px solid var(--ipn-guinda-dark)',
          zIndex: 40,
          textAlign: 'center'
        }}
        title="Consultar convocatorias oficiales y fechas del semestre 2026-2"
      >
        <span>Consulta las convocatorias y fechas del periodo escolar vigente</span>
        <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>↓</span>
      </div>

      {/* Contenido Principal según la pestaña activa */}
      <main style={{ flexGrow: 1 }}>
        {activeTab === 'inicio' && (
          <HomePage
            session={session}
            activities={activities}
            announcements={announcements}
            totalRequests={requests.length}
            onViewActivityDetails={(act) => setSelectedActivity(act)}
            onEnrollDirectly={(act) => handleStartPreRegister(act)}
            onOpenPreRegister={() => handleStartPreRegister()}
            onOpenPortales={() => handleNavigation('portales')}
            onSelectRolePortal={(role) => {
              if (role === 'ADMINISTRATIVO') handleNavigation('portales', 'admin/inicio');
              else if (role === 'COORDINADOR') handleNavigation('portales', 'coord/inicio');
              else if (role === 'DOCENTE') handleNavigation('portales', 'docente/inicio');
              else handleNavigation('portales');
            }}
            onOpenAuth={(portalContext) => openAuthModal(portalContext ?? null)}
            onOpenCalendar={() => setIsCalendarModalOpen(true)}
            onOpenManual={() => setIsManualModalOpen(true)}
            enrolledActivityIds={myEnrolledIds}
          />
        )}

        {activeTab === 'convocatorias' && (
          <div style={{ padding: '2rem 0' }}>
            <AnnouncementsSection announcements={announcements} />
          </div>
        )}

        {activeTab === 'horarios' && (
          <div style={{ padding: '3rem 0' }}>
            <div className="container">
              <div style={{ marginBottom: '2rem' }}>
                <h1 style={{ fontSize: '2rem', fontWeight: 800 }}>Horario Oficial de Lenguas Extranjeras (CELEX)</h1>
                <p style={{ color: 'var(--text-secondary)' }}>
                  Consulta los salones en el Edificio CELEX, laboratorios de cómputo y horarios para el semestre 2026-2 en la UPIICSA.
                </p>
              </div>
              <WeeklyScheduleView
                activities={activities}
                onSelectActivity={(act) => setSelectedActivity(act)}
              />
            </div>
          </div>
        )}

        {activeTab === 'alumno' && session.isAuthenticated && session.user?.rol === 'ALUMNO' && (
          <StudentDashboard
            session={session}
            activities={activities}
            enrollments={enrollments}
            onViewActivityDetails={(act) => setSelectedActivity(act)}
            onRefreshData={refreshData}
            onOpenPreRegister={() => handleStartPreRegister()}
            onOpenSaes={() => handleNavigation('saes')}
            initialTab={studentDashboardInitialTab}
            onTabChange={(tab) => {
              setStudentDashboardInitialTab(tab as any);
              handleNavigation('alumno', tab.toLowerCase());
            }}
          />
        )}

        {activeTab === 'saes' && session.isAuthenticated && session.user?.rol === 'ALUMNO' && (
          <SaesPortalView
            session={session}
            enrollments={enrollments}
            students={students}
            onBackToSisae={() => handleNavigation('portales', 'inicio')}
            onSelectCourseDetails={(courseId) => {
              const act = activities.find(a => a.id === courseId);
              if (act) setSelectedActivity(act);
            }}
          />
        )}

        {activeTab === 'calendario' && (
          <CalendarPage
            onBack={() => handleNavigation('inicio')}
            onOpenPreRegister={() => handleStartPreRegister()}
          />
        )}

        {activeTab === 'admin' && session.isAuthenticated && (session.user?.rol === 'ADMINISTRATIVO' || session.user?.rol === 'ADMIN') && (
          <AdminDashboard
            activities={activities}
            teachers={teachers}
            students={students}
            enrollments={enrollments}
            announcements={announcements}
            onRefreshData={refreshData}
            onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
          />
        )}

        {(activeTab === 'portales' || activeTab === 'docente' || activeTab === 'administrativo' || activeTab === 'coordinador') && session.isAuthenticated && session.user && (
          <UnifiedPortalsView
            session={session}
            activities={activities}
            teachers={teachers}
            students={students}
            enrollments={enrollments}
            announcements={announcements}
            requests={requests}
            onRefreshData={refreshData}
            onOpenPreRegister={(course) => handleStartPreRegister(course)}
            onOpenSaes={() => handleNavigation('saes')}
            onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
            onLogout={() => handleLogout('MANUAL')}
            initialStudentTab={portalInitialSubTab as any}
            initialDocenteTab={docenteInitialSubTab as any}
            initialAdminTab={adminInitialSubTab as any}
            initialCoordTab={coordInitialSubTab as any}
            onSubTabChange={handleSubTabChange}
          />
        )}
      </main>

      {/* Pie de Página Institucional */}
      <Footer
        onOpenPrivacy={() => setIsPrivacyModalOpen(true)}
        onOpenManual={() => setIsManualModalOpen(true)}
        onOpenCalendar={() => setIsCalendarModalOpen(true)}
        onOpenLayerInspector={() => setIsLayerInspectorOpen(true)}
      />

      {/* MODAL DE ADVERTENCIA DE INACTIVIDAD DE SESIÓN (10 MINUTOS) */}
      <SessionInactivityModal
        isOpen={inactivityModalOpen}
        remainingSeconds={inactivityRemainingSeconds}
        onExtend={() => {
          authService.extendSession();
          setInactivityModalOpen(false);
        }}
        onLogout={() => handleLogout('MANUAL')}
      />

      {/* MODAL DE CALENDARIO ESCOLAR OFICIAL */}
      <AcademicCalendarModal
        isOpen={isCalendarModalOpen}
        onClose={() => setIsCalendarModalOpen(false)}
      />

      {/* MODAL DE MANUAL DE USUARIO Y GUÍA DE TRÁMITES */}
      <UserManualModal
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
      />

      {/* MODAL DE AVISO DE PRIVACIDAD INTEGRAL IPN */}
      <PrivacyPolicyModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
      />

      {/* MODAL DE AUTENTICACIÓN CONTEXTUAL POR PORTAL Y REGISTRO EXCLUSIVO DE ALUMNOS */}
      <AuthModal
        isOpen={isAuthModalOpen}
        initialPortalContext={authModalContext}
        onClose={() => {
          setIsAuthModalOpen(false);
          setAuthModalContext(null);
        }}
        onSuccess={() => {
          const sess = authService.getSession();
          if (sess.isAuthenticated && sess.user?.rol) {
            const dest = getDefaultPortalDestinationForRole(sess.user.rol);
            handleNavigation(dest.tab, dest.subTab);
          }
        }}
      />

      {/* MODAL DE PRE-REGISTRO EN LÍNEA (4 PASOS CON VALIDACIÓN BANCARIA) */}
      <PreRegistrationModal
        isOpen={isPreRegisterModalOpen}
        onClose={() => {
          setIsPreRegisterModalOpen(false);
          setPreRegisterCourse(null);
        }}
        preSelectedCourse={preRegisterCourse}
        courses={preRegistrationCourses}
        session={session}
        onSuccess={() => {
          refreshData();
          if (session.isAuthenticated) {
            handleNavigation('portales', 'solicitudes');
          }
        }}
      />

      {/* MODAL DE DETALLES DEL CURSO DE IDIOMA */}
      <ActivityDetailModal
        activity={selectedActivity}
        session={session}
        isEnrolled={selectedActivity ? myEnrolledIds.includes(selectedActivity.id) : false}
        onClose={() => setSelectedActivity(null)}
        onStartPreRegister={(course) => handleStartPreRegister(course)}
        onOpenAuth={() => {
          setSelectedActivity(null);
          openAuthModal('alumno');
        }}
      />

      {/* MODAL DE FICHA OFICIAL CON CÓDIGO QR */}
      <EnrollmentReceiptModal
        enrollment={receiptEnrollment}
        onClose={() => setReceiptEnrollment(null)}
      />

      {/* MODAL INSPECTOR DE ARQUITECTURA SISAE Y ESTÁNDARES UDI */}
      <LayerInspectorModal
        isOpen={isLayerInspectorOpen}
        onClose={() => setIsLayerInspectorOpen(false)}
      />
    </div>
  );
}
