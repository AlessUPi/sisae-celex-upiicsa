import { useState, useEffect, useMemo, useRef } from 'react';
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
import { RemotePreRegistrationModal } from './layer1_presentation/components/RemotePreRegistrationModal';
import { EnrollmentReceiptModal } from './layer1_presentation/components/EnrollmentReceiptModal';
import { LayerInspectorModal } from './layer1_presentation/components/LayerInspectorModal';
import { AcademicCalendarModal } from './layer1_presentation/components/AcademicCalendarModal';
import { UserManualModal } from './layer1_presentation/components/UserManualModal';
import { PrivacyPolicyModal } from './layer1_presentation/components/PrivacyPolicyModal';
import { SessionInactivityModal } from './layer1_presentation/components/SessionInactivityModal';
import { AnnouncementsSection } from './layer1_presentation/components/AnnouncementsSection';
import { WeeklyScheduleView } from './layer1_presentation/components/WeeklyScheduleView';

import { authService, NAV_STORAGE_KEY } from './layer2_business/authService';
import { authSessionCoordinator } from './layer2_business/auth/authSessionCoordinator';
import {
  getResolvedAuthConfiguration,
  isDemoIsolatedMode,
  isSupabaseAuthMode,
} from './layer2_business/authModeConfig';
import type { AuthError } from './layer2_business/auth/authContracts';
import { activityService } from './layer2_business/activityService';
import { announcementService } from './layer2_business/announcementService';
import { enrollmentService } from './layer2_business/enrollmentService';
import { remoteAcademicService } from './layer2_business/remoteAcademicService';
import { remoteAnnouncementService } from './layer2_business/remoteAnnouncementService';
import { remoteCatalogService } from './layer2_business/remoteCatalogService';
import {
  computeAvailableSlotsWithReservations,
  remotePreregistrationService,
} from './layer2_business/remotePreregistrationService';
import {
  captureNavigationIntent,
  evaluateRouteAccess,
  getDefaultPortalDestinationForRole,
  PRIVATE_TABS,
  resolvePostHydrationNavigation,
  type NavigationIntent,
  type ResolvedNavigationState,
} from './layer2_business/routeAuthorizationRules';
import {
  inferAuthPortalContextFromRoute,
  type AuthPortalContext,
} from './layer2_business/portalAuthContext';
import { dbRepository } from './layer3_data/dbRepository';
import type {
  AcademicLanguage,
  AuthSession,
  CelexCourse,
  Enrollment,
  Announcement,
  Teacher,
  Student,
  PreRegistrationRequest,
} from './types';

// Para rutas `portales/coord/*` compartidas entre COORDINADOR y ADMIN (p. ej.
// `coord/reportes` o `coord/inicio`), cuando no hay sesión activa conviene abrir
// el selector de portales (`null`) en lugar de preseleccionar únicamente
// `coordinacion` (que rechaza a ADMIN). Las rutas exclusivas de ADMIN
// (`coord/usuarios`, `coord/catalogos`) sí abren el contexto `administrativo`.
function resolveModalContextForUnauthenticatedRoute(
  tab: string,
  sub?: string
): AuthPortalContext | null {
  const cleanTab = (tab || '').trim().toLowerCase();
  const cleanSub = (sub || '').trim().toLowerCase();
  if (cleanTab === 'portales' && (cleanSub === 'coord' || cleanSub.startsWith('coord/'))) {
    if (
      cleanSub === 'coord/usuarios' ||
      cleanSub.startsWith('coord/usuarios/') ||
      cleanSub === 'coord/catalogos' ||
      cleanSub.startsWith('coord/catalogos/')
    ) {
      return 'administrativo';
    }
    return null;
  }
  return inferAuthPortalContextFromRoute(tab, sub);
}

// Captura la intención inicial de navegación (hash -> storage -> inicio) sin
// borrar `NAV_STORAGE_KEY` ni asumir autorización antes de hidratar la sesión.
function readInitialNavigationIntent(): NavigationIntent {
  try {
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const stored = typeof window !== 'undefined' ? localStorage.getItem(NAV_STORAGE_KEY) : null;
    return captureNavigationIntent(hash, stored);
  } catch {
    return { tab: 'inicio', source: 'default' };
  }
}

// En modo DEMO_ISOLATED la sesión está disponible de forma síncrona; en
// SUPABASE_AUTH se mantiene fail-closed hasta que concluya hydrateOnAppMount().
function getInitialResolvedNavState(
  intent: NavigationIntent,
  deferPrivateUntilHydration: boolean
): ResolvedNavigationState {
  if (deferPrivateUntilHydration) {
    if (!PRIVATE_TABS.has(intent.tab)) {
      return resolvePostHydrationNavigation(
        { user: null, authMode: 'SUPABASE_AUTH', isAuthenticated: false },
        intent
      );
    }
    return {
      tab: 'inicio',
      canonicalHash: '',
      shouldClearStoredNav: false,
      shouldPromptAuth: false,
      accessDecision: { allowed: false, reason: 'UNAUTHENTICATED', redirectTab: 'inicio' },
    };
  }

  const curSession = authSessionCoordinator.getSession();
  const resolved = resolvePostHydrationNavigation(curSession, intent);
  if (resolved.shouldClearStoredNav) {
    try {
      localStorage.removeItem(NAV_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return resolved;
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

  const [session, setSession] = useState<AuthSession>(authSessionCoordinator.getSession());
  const remoteModeActive = isSupabaseAuthMode();
  const [isHydratingAuth, setIsHydratingAuth] = useState<boolean>(() => remoteModeActive);
  const isHydratingAuthRef = useRef<boolean>(remoteModeActive);
  const [initialNavIntent] = useState<NavigationIntent>(() => readInitialNavigationIntent());
  const initialNavIntentRef = useRef<NavigationIntent>(initialNavIntent);

  // Estado de Navegación Persistente (en SUPABASE_AUTH espera hidratación antes de resolver rutas privadas)
  const initialNav = useMemo(
    () => getInitialResolvedNavState(initialNavIntent, remoteModeActive),
    [initialNavIntent, remoteModeActive]
  );
  const [activeTab, setActiveTabState] = useState<string>(initialNav.tab);
  const [portalInitialSubTab, setPortalInitialSubTab] = useState<string | undefined>(initialNav.subTab);
  const [docenteInitialSubTab, setDocenteInitialSubTab] = useState<string | undefined>(initialNav.docenteSubTab);
  const [adminInitialSubTab, setAdminInitialSubTab] = useState<string | undefined>(initialNav.adminSubTab);
  const [coordInitialSubTab, setCoordInitialSubTab] = useState<string | undefined>(initialNav.coordSubTab);
  const [studentDashboardInitialTab, setStudentDashboardInitialTab] = useState<any>(initialNav.studentDashboardTab);

  // Estados de control de inactividad institucional (10 min / aviso 2 min)
  const [inactivityModalOpen, setInactivityModalOpen] = useState(false);
  const [inactivityRemainingSeconds, setInactivityRemainingSeconds] = useState(120);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(() =>
    isDemoIsolatedMode() ? authService.getExpiredNotice() : null
  );

  // Datos reactivos de Capa 3 (Repositorio local exclusivamente en DEMO_ISOLATED)
  const [activities, setActivities] = useState<CelexCourse[]>(() =>
    remoteModeActive ? [] : activityService.getAllActivities()
  );
  const [teachers, setTeachers] = useState<Teacher[]>(() =>
    remoteModeActive ? [] : dbRepository.getTeachers()
  );
  const [students, setStudents] = useState<Student[]>(() =>
    remoteModeActive ? [] : dbRepository.getStudents()
  );
  const [enrollments, setEnrollments] = useState<Enrollment[]>(() =>
    remoteModeActive ? [] : dbRepository.getEnrollments()
  );
  const [announcements, setAnnouncements] = useState<Announcement[]>(() =>
    remoteModeActive ? [] : announcementService.getAllAnnouncements()
  );
  const [requests, setRequests] = useState<PreRegistrationRequest[]>(() =>
    remoteModeActive ? [] : dbRepository.getRequests()
  );
  const [catalogVersion, setCatalogVersion] = useState<number>(0);

  // Fase P1.4A — Oferta académica pública e idiomas activos desde Supabase (SUPABASE_AUTH)
  const [remotePublicActivities, setRemotePublicActivities] = useState<CelexCourse[]>([]);
  const [remoteActiveLanguages, setRemoteActiveLanguages] = useState<AcademicLanguage[]>([]);
  const [remoteOfferLoading, setRemoteOfferLoading] = useState<boolean>(() => remoteModeActive);
  const [remoteOfferError, setRemoteOfferError] = useState<string | null>(null);
  const [remoteOfferReloadTick, setRemoteOfferReloadTick] = useState<number>(0);
  const remoteOfferRequestSeqRef = useRef<number>(0);

  // Fase P1.4A.1 — Cartelera pública de convocatorias desde Supabase (sin fallback local)
  const [remotePublicAnnouncements, setRemotePublicAnnouncements] = useState<Announcement[]>([]);
  const [remoteAnnouncementsLoading, setRemoteAnnouncementsLoading] = useState<boolean>(() => remoteModeActive);
  const [remoteAnnouncementsError, setRemoteAnnouncementsError] = useState<string | null>(null);
  const [remoteAnnouncementsReloadTick, setRemoteAnnouncementsReloadTick] = useState<number>(0);
  const remoteAnnouncementsRequestSeqRef = useRef<number>(0);
  const remoteAnnouncementsLastRevalidatedAtRef = useRef<number>(0);

  // Fase P1.4B — Estado de cursos inscritos / con solicitud activa del alumno remoto y avisos fuera del modal
  const [remoteStudentEnrolledIds, setRemoteStudentEnrolledIds] = useState<string[]>([]);
  const [remoteStudentActiveReqCourseIds, setRemoteStudentActiveReqCourseIds] = useState<string[]>([]);
  const [remoteRolePreregNotice, setRemoteRolePreregNotice] = useState<string | null>(null);
  const [remotePreregBanner, setRemotePreregBanner] = useState<{
    readonly tone: 'success' | 'warning';
    readonly text: string;
    readonly showGoToRequests?: boolean;
  } | null>(null);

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
    if (isHydratingAuthRef.current && PRIVATE_TABS.has((tab || '').trim().toLowerCase())) {
      return;
    }
    const curSession = authSessionCoordinator.getSession();
    const access = evaluateRouteAccess(curSession, tab, sub);

    let effectiveTab = tab;
    let effectiveSub = sub;

    if (!access.allowed) {
      if (access.reason === 'UNAUTHENTICATED') {
        effectiveTab = 'inicio';
        effectiveSub = undefined;
        openAuthModal(resolveModalContextForUnauthenticatedRoute(tab, sub));
      } else {
        effectiveTab = access.redirectTab || 'inicio';
        effectiveSub = access.redirectSubTab;
      }
    } else if (effectiveTab === 'portales' && !effectiveSub && curSession.user?.rol) {
      effectiveSub = getDefaultPortalDestinationForRole(curSession.user.rol).subTab;
    }

    setActiveTabState(effectiveTab);
    let nextPortalSubTab: string | undefined = effectiveTab === 'portales' ? portalInitialSubTab : undefined;
    let nextDocenteSubTab: string | undefined = effectiveTab === 'docente' ? docenteInitialSubTab : undefined;
    let nextAdminSubTab: string | undefined = undefined;
    let nextCoordSubTab: string | undefined = undefined;

    if (effectiveSub) {
      if (!effectiveSub.includes('/')) {
        if (effectiveTab === 'docente') {
          nextDocenteSubTab = effectiveSub;
          setDocenteInitialSubTab(effectiveSub);
          setPortalInitialSubTab(undefined);
          setAdminInitialSubTab(undefined);
          setCoordInitialSubTab(undefined);
        } else {
          nextPortalSubTab = effectiveSub;
          setPortalInitialSubTab(effectiveSub);
          setDocenteInitialSubTab(undefined);
          setAdminInitialSubTab(undefined);
          setCoordInitialSubTab(undefined);
        }
      } else if (effectiveSub.startsWith('docente/')) {
        nextDocenteSubTab = effectiveSub.split('/')[1];
        nextPortalSubTab = undefined;
        setDocenteInitialSubTab(nextDocenteSubTab);
        setPortalInitialSubTab(undefined);
        setAdminInitialSubTab(undefined);
        setCoordInitialSubTab(undefined);
      } else if (effectiveSub.startsWith('admin/')) {
        nextAdminSubTab = effectiveSub.split('/')[1];
        nextPortalSubTab = undefined;
        setAdminInitialSubTab(nextAdminSubTab);
        setPortalInitialSubTab(undefined);
        setDocenteInitialSubTab(undefined);
        setCoordInitialSubTab(undefined);
      } else if (effectiveSub.startsWith('coord/')) {
        nextCoordSubTab = effectiveSub.split('/')[1];
        nextPortalSubTab = undefined;
        setCoordInitialSubTab(nextCoordSubTab);
        setPortalInitialSubTab(undefined);
        setDocenteInitialSubTab(undefined);
        setAdminInitialSubTab(undefined);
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
    } else if (role === 'COORDINADOR' || role === 'ADMIN') {
      setCoordInitialSubTab(subTab);
      handleNavigation('portales', `coord/${subTab}`);
    }
  };

  // Cierre de sesión seguro: invalida memoria, storage y bloquea historial (botón Atrás)
  const handleLogout = (reason: 'MANUAL' | 'INACTIVITY' | 'UNAUTHORIZED' = 'MANUAL') => {
    void authSessionCoordinator.logout(reason);
    setActiveTabState('inicio');
    setPortalInitialSubTab(undefined);
    setDocenteInitialSubTab(undefined);
    setAdminInitialSubTab(undefined);
    setCoordInitialSubTab(undefined);
    setStudentDashboardInitialTab(undefined);
    setInactivityModalOpen(false);
    // Limpieza inmediata de estado privado y avisos de la sesión saliente (INC-PROD-001)
    setRemoteStudentEnrolledIds([]);
    setRemoteStudentActiveReqCourseIds([]);
    setRemoteRolePreregNotice(null);
    setRemotePreregBanner(null);
    setIsPreRegisterModalOpen(false);
    setPreRegisterCourse(null);
    setReceiptEnrollment(null);

    try {
      localStorage.removeItem(NAV_STORAGE_KEY);
    } catch {
      // ignore
    }

    window.history.replaceState(null, '', window.location.pathname);
    if (reason === 'INACTIVITY') {
      const timeoutMin = authSessionCoordinator.getInactivityConfig().timeoutMinutes;
      setSessionExpiredNotice(`Tu sesión institucional ha finalizado automáticamente tras ${timeoutMin} minutos de inactividad.`);
    }
  };

  // Protección de rutas: impide el acceso a portales y paneles privados sin sesión activa
  // (en SUPABASE_AUTH espera a que finalice la hidratación inicial para evitar borrar la ruta tras F5)
  useEffect(() => {
    if (isHydratingAuth) return;
    const protectedTabs = ['alumno', 'portales', 'admin', 'docente', 'administrativo', 'coordinador', 'saes'];
    if (protectedTabs.includes(activeTab) && !session.isAuthenticated) {
      setActiveTabState('inicio');
      window.history.replaceState(null, '', window.location.pathname);
      openAuthModal(null);
    }
  }, [activeTab, session.isAuthenticated, isHydratingAuth]);

  // Temporizador de inactividad institucional (10 minutos) con preaviso visual (2 minutos)
  useEffect(() => {
    if (!session.isAuthenticated) {
      setInactivityModalOpen(false);
      return;
    }

    const onUserInteraction = () => {
      authSessionCoordinator.recordActivity();
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach(evt => window.addEventListener(evt, onUserInteraction, { passive: true }));

    // Verificación regular por segundo del estado de inactividad
    const intervalId = setInterval(() => {
      const status = authSessionCoordinator.getSessionTimeRemaining();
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
    let cancelled = false;
    const unsubAuth = authSessionCoordinator.subscribe(setSession);
    if (isSupabaseAuthMode()) {
      isHydratingAuthRef.current = true;
      setIsHydratingAuth(true);
      void authSessionCoordinator
        .hydrateOnAppMount()
        .then((hydrated) => {
          if (cancelled) return;
          const intent = initialNavIntentRef.current ?? { tab: 'inicio', source: 'default' };
          const resolved = resolvePostHydrationNavigation(hydrated, intent);

          // Confirmación atómica de sesión, ruta autorizada y fin de hidratación en el mismo lote
          isHydratingAuthRef.current = false;
          setSession(hydrated);
          setActiveTabState(resolved.tab);
          setPortalInitialSubTab(resolved.subTab);
          setDocenteInitialSubTab(resolved.docenteSubTab);
          setAdminInitialSubTab(resolved.adminSubTab);
          setCoordInitialSubTab(resolved.coordSubTab);
          setStudentDashboardInitialTab(resolved.studentDashboardTab);
          setIsHydratingAuth(false);

          window.history.replaceState(null, '', resolved.canonicalHash || window.location.pathname);

          try {
            if (resolved.shouldClearStoredNav) {
              localStorage.removeItem(NAV_STORAGE_KEY);
            } else if (hydrated.isAuthenticated) {
              localStorage.setItem(
                NAV_STORAGE_KEY,
                JSON.stringify({
                  tab: resolved.tab,
                  subTab: resolved.subTab,
                  docenteSubTab: resolved.docenteSubTab,
                  adminSubTab: resolved.adminSubTab,
                  coordSubTab: resolved.coordSubTab,
                  studentDashboardTab: resolved.studentDashboardTab,
                  updatedAt: Date.now(),
                })
              );
            }
          } catch {
            // ignore
          }

          if (resolved.shouldPromptAuth) {
            const subForModal = intent.coordSubTab
              ? `coord/${intent.coordSubTab}`
              : intent.adminSubTab
              ? `admin/${intent.adminSubTab}`
              : intent.docenteSubTab
              ? `docente/${intent.docenteSubTab}`
              : intent.subTab;
            openAuthModal(resolveModalContextForUnauthenticatedRoute(intent.tab, subForModal));
          }
        })
        .catch(() => {
          if (cancelled) return;
          isHydratingAuthRef.current = false;
          setActiveTabState('inicio');
          setIsHydratingAuth(false);
          window.history.replaceState(null, '', window.location.pathname);
        });
    }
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
      if (isHydratingAuthRef.current) return;
      const curSession = authSessionCoordinator.getSession();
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
            openAuthModal(resolveModalContextForUnauthenticatedRoute(main, subFull));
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
      cancelled = true;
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

  // Fase P1.4A / INC-PROD-001: Carga y suscripción reactiva de oferta académica pública desde Supabase.
  // Desacoplada de session.isAuthenticated para evitar recargas redundantes y cancelaciones durante SIGNING_OUT;
  // utiliza secuencia monotónica + AbortController local para descartar respuestas obsoletas sin ocultar errores reales.
  useEffect(() => {
    if (!remoteModeActive) return;
    const requestSeq = ++remoteOfferRequestSeqRef.current;
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    setRemoteOfferLoading(true);
    setRemoteOfferError(null);

    void remoteAcademicService
      .listPublicOffer({ signal: controller?.signal })
      .then((res) => {
        if (cancelled || requestSeq !== remoteOfferRequestSeqRef.current) return;
        if (!res.ok) {
          if (res.code === 'CANCELLED') return;
          setRemoteOfferError(res.error || 'No fue posible consultar la oferta académica en Supabase.');
          setRemotePublicActivities([]);
          setRemoteActiveLanguages([]);
        } else {
          setRemotePublicActivities(res.data.courses);
          setRemoteActiveLanguages(res.data.activeLanguages);
          setRemoteOfferError(null);
        }
      })
      .catch((err) => {
        if (cancelled || requestSeq !== remoteOfferRequestSeqRef.current) return;
        if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
          return;
        }
        setRemoteOfferError(
          err instanceof Error ? err.message : 'Error al consultar la oferta académica en Supabase.'
        );
        setRemotePublicActivities([]);
        setRemoteActiveLanguages([]);
      })
      .finally(() => {
        if (!cancelled && requestSeq === remoteOfferRequestSeqRef.current) {
          setRemoteOfferLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [remoteModeActive, remoteOfferReloadTick]);

  // Fase P1.4A.1 / INC-PROD-001: Consulta remota de convocatorias oficiales (diferencia carga, vacío y error sin fallback).
  // Desacoplada de session.isAuthenticated con protección monotónica contra respuestas obsoletas.
  useEffect(() => {
    if (!remoteModeActive) return;
    const requestSeq = ++remoteAnnouncementsRequestSeqRef.current;
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    setRemoteAnnouncementsLoading(true);
    setRemoteAnnouncementsError(null);

    void remoteAnnouncementService
      .listPublicAnnouncements({ signal: controller?.signal })
      .then((res) => {
        if (cancelled || requestSeq !== remoteAnnouncementsRequestSeqRef.current) return;
        if (!res.ok) {
          if (res.code === 'CANCELLED') return;
          setRemoteAnnouncementsError(
            res.error || 'No fue posible consultar las convocatorias oficiales en Supabase.'
          );
          setRemotePublicAnnouncements([]);
        } else {
          remoteAnnouncementsLastRevalidatedAtRef.current = Date.now();
          setRemotePublicAnnouncements(res.data);
          setRemoteAnnouncementsError(null);
        }
      })
      .catch((err) => {
        if (cancelled || requestSeq !== remoteAnnouncementsRequestSeqRef.current) return;
        if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
          return;
        }
        setRemoteAnnouncementsError(
          err instanceof Error ? err.message : 'Error de conexión al consultar las convocatorias oficiales.'
        );
        setRemotePublicAnnouncements([]);
      })
      .finally(() => {
        if (!cancelled && requestSeq === remoteAnnouncementsRequestSeqRef.current) {
          setRemoteAnnouncementsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [remoteModeActive, remoteAnnouncementsReloadTick]);

  useEffect(() => {
    if (!remoteModeActive) return;
    const triggerReload = () => setRemoteOfferReloadTick((t) => t + 1);
    const triggerAnnouncementsReload = () => setRemoteAnnouncementsReloadTick((t) => t + 1);
    const unsubAcademic = remoteAcademicService.subscribeAcademicChanges(triggerReload);
    const unsubCatalog = remoteCatalogService.subscribeCatalogChanges(triggerReload);
    const unsubPrereg = remotePreregistrationService.subscribeChanges(triggerReload);
    const unsubAnnouncements = remoteAnnouncementService.subscribeAnnouncementChanges(
      triggerAnnouncementsReload
    );

    // Revalidación controlada al recuperar foco/visibilidad (mínimo 60 s entre consultas)
    // para propagar cambios publicados desde otros dispositivos sin polling agresivo.
    const maybeRevalidateAnnouncements = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - remoteAnnouncementsLastRevalidatedAtRef.current < 60_000) return;
      remoteAnnouncementsLastRevalidatedAtRef.current = now;
      setRemoteAnnouncementsReloadTick((t) => t + 1);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', maybeRevalidateAnnouncements);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', maybeRevalidateAnnouncements);
    }

    return () => {
      unsubAcademic();
      unsubCatalog();
      unsubPrereg();
      unsubAnnouncements();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', maybeRevalidateAnnouncements);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', maybeRevalidateAnnouncements);
      }
    };
  }, [remoteModeActive]);

  useEffect(() => {
    if (
      !remoteModeActive ||
      !session.isAuthenticated ||
      session.authMode !== 'SUPABASE_AUTH' ||
      session.user?.rol !== 'ALUMNO'
    ) {
      setRemoteStudentEnrolledIds([]);
      setRemoteStudentActiveReqCourseIds([]);
      return;
    }
    let cancelled = false;
    void remotePreregistrationService.loadStudentPortalData(session).then((res) => {
      if (cancelled || !res.ok) return;
      setRemoteStudentEnrolledIds(
        res.data.enrollments.filter((e) => e.estado !== 'CANCELADO').map((e) => e.actividadId)
      );
      setRemoteStudentActiveReqCourseIds(
        res.data.requests
          .filter((r) => ['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA'].includes(r.estado))
          .map((r) => r.cursoId)
      );
    });
    return () => {
      cancelled = true;
    };
  }, [remoteModeActive, remoteOfferReloadTick, session]);

  const refreshData = () => {
    if (remoteModeActive) {
      setRemoteOfferReloadTick((t) => t + 1);
      setRemoteAnnouncementsReloadTick((t) => t + 1);
      return;
    }
    setActivities(activityService.getAllActivities());
    setTeachers(dbRepository.getTeachers());
    setStudents(dbRepository.getStudents());
    setEnrollments(dbRepository.getEnrollments());
    setAnnouncements(announcementService.getAllAnnouncements());
    setRequests(dbRepository.getRequests());
  };

  // Fuente única de cursos elegibles para nuevos prerregistros (solo DEMO_ISOLATED)
  const preRegistrationCourses = useMemo(() => {
    if (remoteModeActive) return [];
    void activities;
    void catalogVersion;
    return enrollmentService.getAvailablePreRegistrationCourses();
  }, [remoteModeActive, activities, catalogVersion]);

  // Manejo de Pre-registro directo desde catálogo o ficha de curso (INC-P1.4B-004: prevención anticipada)
  const handleStartPreRegister = (course?: CelexCourse) => {
    setSelectedActivity(null);
    setRemoteRolePreregNotice(null);
    setRemotePreregBanner(null);
    if (remoteModeActive) {
      if (!session.isAuthenticated || !session.user) {
        openAuthModal('alumno');
        return;
      }
      if (session.user.rol !== 'ALUMNO') {
        setRemoteRolePreregNotice(
          `El prerregistro en línea es exclusivo para cuentas con rol ALUMNO. Tu sesión institucional (${session.user.rol}) permanece activa sin cambios.`
        );
        return;
      }
      if (course) {
        if (remoteStudentEnrolledIds.includes(course.id)) {
          setRemotePreregBanner({
            tone: 'warning',
            text: `Ya cuentas con una inscripción activa en ${course.nombre} (${course.codigoGrupo || course.subnivel}). Consulta tu expediente en Mis solicitudes.`,
            showGoToRequests: true,
          });
          return;
        }
        if (remoteStudentActiveReqCourseIds.includes(course.id)) {
          setRemotePreregBanner({
            tone: 'warning',
            text: `Ya tienes una solicitud activa en trámite para ${course.nombre} (${course.codigoGrupo || course.subnivel}). Consulta su seguimiento en Mis solicitudes.`,
            showGoToRequests: true,
          });
          return;
        }
      } else {
        const activeLangSet = new Set(
          remoteActiveLanguages.filter((l) => l.activo).map((l) => l.nombre.trim().toLowerCase())
        );
        const remainingEligible = remotePublicActivities.filter((c) => {
          if (!c.activa) return false;
          if (activeLangSet.size > 0 && !activeLangSet.has(c.idioma.trim().toLowerCase())) return false;
          if (remoteStudentEnrolledIds.includes(c.id)) return false;
          if (remoteStudentActiveReqCourseIds.includes(c.id)) return false;
          return computeAvailableSlotsWithReservations(c) > 0;
        });
        if (remotePublicActivities.length > 0 && remainingEligible.length === 0) {
          setRemotePreregBanner({
            tone: 'warning',
            text: 'No hay grupos adicionales disponibles para nueva solicitud: los grupos abiertos ya tienen una solicitud activa o inscripción en tu cuenta.',
            showGoToRequests: true,
          });
          return;
        }
      }
      setPreRegisterCourse(course ?? null);
      setIsPreRegisterModalOpen(true);
      return;
    }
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
    if (session.user.rol === 'DOCENTE') {
      setDocenteInitialSubTab('perfil');
      handleNavigation('portales', 'docente/perfil');
      return;
    }
    if (session.user.rol === 'ADMINISTRATIVO') {
      setAdminInitialSubTab('perfil');
      handleNavigation('portales', 'admin/perfil');
      return;
    }
    if (session.user.rol === 'COORDINADOR' || session.user.rol === 'ADMIN') {
      setCoordInitialSubTab('perfil');
      handleNavigation('portales', 'coord/perfil');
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
              if (isDemoIsolatedMode()) {
                authService.clearExpiredNotice();
              }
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

      {/* Aviso externo de éxito con folio o prevención anticipada de duplicados (INC-P1.4B-001 / INC-P1.4B-004) */}
      {remotePreregBanner && (
        <div
          role="status"
          data-testid={remotePreregBanner.tone === 'success' ? 'remote-prereg-global-success' : 'remote-prereg-global-warning'}
          style={{
            backgroundColor:
              remotePreregBanner.tone === 'success' ? 'var(--color-success-bg)' : 'var(--color-warning-bg)',
            borderBottom: `1px solid ${
              remotePreregBanner.tone === 'success' ? 'var(--color-success)' : 'var(--color-warning)'
            }`,
            color: 'var(--text-main)',
            padding: '0.7rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            fontSize: '0.86rem',
            fontWeight: 600,
            zIndex: 50,
          }}
        >
          <span>{remotePreregBanner.text}</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem' }}>
            {remotePreregBanner.showGoToRequests && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setRemotePreregBanner(null);
                  setPortalInitialSubTab('solicitudes');
                  handleNavigation('portales', 'solicitudes');
                }}
              >
                Ir a Mis solicitudes
              </button>
            )}
            <button
              type="button"
              onClick={() => setRemotePreregBanner(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 700 }}
              aria-label="Cerrar notificación de prerregistro"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Aviso no destructivo cuando otro rol institucional intenta abrir el prerregistro de alumnos */}
      {remoteRolePreregNotice && (
        <div
          role="status"
          data-testid="remote-role-prereg-notice"
          style={{
            backgroundColor: 'var(--color-warning-bg)',
            borderBottom: '1px solid var(--color-warning)',
            color: 'var(--text-main)',
            padding: '0.65rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            fontSize: '0.85rem',
            fontWeight: 600,
            zIndex: 50,
          }}
        >
          <span>{remoteRolePreregNotice}</span>
          <button
            type="button"
            onClick={() => setRemoteRolePreregNotice(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: 700 }}
            aria-label="Cerrar aviso de prerregistro"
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
        title="Consultar convocatorias oficiales y fechas del periodo escolar"
      >
        <span>Consulta las convocatorias y fechas del periodo escolar vigente</span>
        <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>↓</span>
      </div>

      {/* Contenido Principal según la pestaña activa */}
      <main style={{ flexGrow: 1 }}>
        {isHydratingAuth && PRIVATE_TABS.has(initialNavIntent.tab) ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="auth-hydration-guard"
            style={{
              minHeight: '55vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '2.5rem 1rem',
            }}
          >
            <div
              style={{
                maxWidth: '460px',
                width: '100%',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                padding: '1.75rem',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--header-sub-guinda)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                SISAE · CELEX UPIICSA
              </div>
              <h2 style={{ margin: '0.45rem 0 0.5rem', fontSize: '1.1rem', color: 'var(--header-title-color)' }}>
                Verificando sesión institucional…
              </h2>
              <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Validando identidad y rol autorizado mediante Supabase Auth antes de restaurar tu portal.
              </p>
            </div>
          </div>
        ) : (
          <>
        {isSupabaseAuthMode() && session.isAuthenticated && session.user && activeTab !== 'inicio' && (
          <div
            role="status"
            style={{
              backgroundColor: 'var(--bg-alt)',
              borderBottom: '1px solid var(--border-color)',
              padding: '0.6rem 1rem',
              fontSize: '0.82rem',
              color: 'var(--text-secondary)',
              textAlign: 'center',
            }}
          >
            Sesión remota autenticada mediante <strong>Supabase Auth</strong> (rol verificado:{' '}
            <strong>{session.user.rol}</strong>). Los módulos operativos sin persistencia remota aún se muestran como pendientes de integración; no se simulan operaciones académicas locales en este modo.
          </div>
        )}
        {activeTab === 'inicio' && (
          <HomePage
            session={session}
            activities={remoteModeActive ? remotePublicActivities : activities}
            announcements={remoteModeActive ? remotePublicAnnouncements : announcements}
            totalRequests={remoteModeActive ? 0 : requests.length}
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
            enrolledActivityIds={remoteModeActive ? remoteStudentEnrolledIds : myEnrolledIds}
            activeRequestActivityIds={remoteModeActive ? remoteStudentActiveReqCourseIds : []}
            onGoToRequests={
              remoteModeActive
                ? () => {
                    setPortalInitialSubTab('solicitudes');
                    handleNavigation('portales', 'solicitudes');
                  }
                : undefined
            }
            remoteActiveLanguages={remoteModeActive ? remoteActiveLanguages : undefined}
            isRemoteMode={remoteModeActive}
            remoteOfferLoading={remoteModeActive ? remoteOfferLoading : false}
            remoteOfferError={remoteModeActive ? remoteOfferError : null}
            onRetryRemoteOffer={remoteModeActive ? () => setRemoteOfferReloadTick((t) => t + 1) : undefined}
            announcementsLoading={remoteModeActive ? remoteAnnouncementsLoading : false}
            announcementsError={remoteModeActive ? remoteAnnouncementsError : null}
            onRetryAnnouncements={remoteModeActive ? () => setRemoteAnnouncementsReloadTick((t) => t + 1) : undefined}
          />
        )}

        {activeTab === 'convocatorias' && (
          <div style={{ padding: '2rem 0' }}>
            <AnnouncementsSection
              announcements={remoteModeActive ? remotePublicAnnouncements : announcements}
              loading={remoteModeActive ? remoteAnnouncementsLoading : false}
              error={remoteModeActive ? remoteAnnouncementsError : null}
              onRetry={remoteModeActive ? () => setRemoteAnnouncementsReloadTick((t) => t + 1) : undefined}
              isRemoteMode={remoteModeActive}
            />
          </div>
        )}

        {activeTab === 'horarios' && (
          <div style={{ padding: '3rem 0' }}>
            <div className="container">
              <div style={{ marginBottom: '2rem' }}>
                <h1 style={{ fontSize: '2rem', fontWeight: 800 }}>Horario Oficial de Lenguas Extranjeras (CELEX)</h1>
                <p style={{ color: 'var(--text-secondary)' }}>
                  Consulta los salones en el Edificio CELEX, laboratorios de cómputo y horarios oficiales publicados en la UPIICSA.
                </p>
              </div>
              <WeeklyScheduleView
                activities={remoteModeActive ? remotePublicActivities : activities}
                onSelectActivity={(act) => setSelectedActivity(act)}
                remoteActiveLanguages={remoteModeActive ? remoteActiveLanguages : undefined}
                isRemoteMode={remoteModeActive}
                remoteLoading={remoteModeActive ? remoteOfferLoading : false}
                remoteError={remoteModeActive ? remoteOfferError : null}
                onRetryRemote={remoteModeActive ? () => setRemoteOfferReloadTick((t) => t + 1) : undefined}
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
            isRemoteMode={remoteModeActive}
          />
        )}

        {activeTab === 'admin' && session.isAuthenticated && (session.user?.rol === 'ADMINISTRATIVO' || session.user?.rol === 'ADMIN') && (
          <AdminDashboard
            session={session}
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
          </>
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
          authSessionCoordinator.extendSession();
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
          const sess = authSessionCoordinator.getSession();
          if (sess.isAuthenticated && sess.user?.rol) {
            const dest = getDefaultPortalDestinationForRole(sess.user.rol);
            handleNavigation(dest.tab, dest.subTab);
          }
        }}
      />

      {/* MODAL DE PRE-REGISTRO EN LÍNEA (DEMO_ISOLATED vs SUPABASE_AUTH P1.4B) */}
      {remoteModeActive ? (
        <RemotePreRegistrationModal
          isOpen={isPreRegisterModalOpen}
          onClose={() => {
            setIsPreRegisterModalOpen(false);
            setPreRegisterCourse(null);
          }}
          session={session}
          courses={remotePublicActivities}
          activeLanguages={remoteActiveLanguages}
          preSelectedCourse={preRegisterCourse}
          enrolledCourseIds={remoteStudentEnrolledIds}
          activeRequestCourseIds={remoteStudentActiveReqCourseIds}
          onSuccess={(result) => {
            setRemotePreregBanner({
              tone: 'success',
              text: `Prerregistro registrado correctamente con folio ${result.folio} (${result.cursoNombre}). Estado inicial: En revisión.`,
              showGoToRequests: true,
            });
            refreshData();
          }}
          onGoToRequests={() => {
            setPortalInitialSubTab('solicitudes');
            handleNavigation('portales', 'solicitudes');
          }}
        />
      ) : (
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
      )}

      {/* MODAL DE DETALLES DEL CURSO DE IDIOMA */}
      <ActivityDetailModal
        activity={selectedActivity}
        session={session}
        isEnrolled={
          selectedActivity
            ? (remoteModeActive ? remoteStudentEnrolledIds : myEnrolledIds).includes(selectedActivity.id)
            : false
        }
        hasActiveRequest={
          selectedActivity && remoteModeActive
            ? remoteStudentActiveReqCourseIds.includes(selectedActivity.id)
            : false
        }
        onViewActiveRequest={
          remoteModeActive
            ? () => {
                setSelectedActivity(null);
                setPortalInitialSubTab('solicitudes');
                handleNavigation('portales', 'solicitudes');
              }
            : undefined
        }
        onClose={() => setSelectedActivity(null)}
        onStartPreRegister={(course) => handleStartPreRegister(course)}
        onOpenAuth={() => {
          setSelectedActivity(null);
          openAuthModal('alumno');
        }}
        languagesCatalog={remoteModeActive ? remoteActiveLanguages : undefined}
        isRemoteMode={remoteModeActive}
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
