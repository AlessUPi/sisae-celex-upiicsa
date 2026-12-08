// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS CENTRALIZADAS DE PROTECCIÓN FUNCIONAL DE RUTAS Y PORTALES
// (P0 — TRAMO A, ENTORNO DEMO_ISOLATED)
// ============================================================================
// ADVERTENCIA DE ALCANCE:
//   Las guardas de navegación en cliente protegen la interfaz contra accesos
//   accidentales o evasión superficial de rutas, pero NO sustituyen las
//   políticas RLS ni la autorización del lado del servidor en PostgreSQL/Supabase.
// ============================================================================

import type { AuthSession, UserRole } from '../types';

export type PortalCardRole = 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR';

export const PUBLIC_TABS: ReadonlySet<string> = new Set([
  'inicio',
  'convocatorias',
  'horarios',
  'calendario',
]);

export const PRIVATE_TABS: ReadonlySet<string> = new Set([
  'portales',
  'alumno',
  'docente',
  'administrativo',
  'coordinador',
  'admin',
  'saes',
]);

export interface PortalDestination {
  tab: string;
  subTab?: string;
}

export interface RouteAccessDecision {
  allowed: boolean;
  reason?: 'UNAUTHENTICATED' | 'FORBIDDEN_ROLE' | 'UNKNOWN_TAB';
  redirectTab?: string;
  redirectSubTab?: string;
}

/**
 * Resuelve el portal inicial autorizado según el rol de la sesión autenticada.
 * Aclara la separación de roles sin crear un quinto portal independiente:
 * - ADMINISTRATIVO -> Portal Administrativo (ventanilla y control escolar)
 * - COORDINADOR / ADMIN -> Portal de Coordinación (gestión académica / gobernanza)
 */
export function getDefaultPortalDestinationForRole(role: UserRole): PortalDestination {
  switch (role) {
    case 'ALUMNO':
      return { tab: 'portales', subTab: 'inicio' };
    case 'DOCENTE':
      return { tab: 'portales', subTab: 'docente/inicio' };
    case 'ADMINISTRATIVO':
      return { tab: 'portales', subTab: 'admin/inicio' };
    case 'COORDINADOR':
    case 'ADMIN':
      return { tab: 'portales', subTab: 'coord/inicio' };
    default:
      return { tab: 'inicio' };
  }
}

/**
 * Convierte un rol de sesión en el portal que debe mostrarse en UnifiedPortalsView.
 * Nunca permite que un prop externo (como defaultRole) sustituya el rol real.
 */
export function resolvePortalRoleFromSession(session: AuthSession): PortalCardRole | null {
  if (!session.isAuthenticated || !session.user?.rol) {
    return null;
  }
  const role = session.user.rol;
  if (role === 'ALUMNO') return 'ALUMNO';
  if (role === 'DOCENTE') return 'DOCENTE';
  if (role === 'ADMINISTRATIVO') return 'ADMINISTRATIVO';
  if (role === 'COORDINADOR' || role === 'ADMIN') return 'COORDINADOR';
  return null;
}

/**
 * Autorización estricta por tarjeta de portal en PortalsSection.
 * Elimina privilegios cruzados (p. ej. Coordinador entrando a Administrativo o
 * roles no-alumno entrando al Portal del Alumno).
 */
export function canRoleAccessPortalCard(
  userRole: UserRole | undefined,
  targetRole: PortalCardRole
): boolean {
  if (!userRole) return false;
  switch (targetRole) {
    case 'ALUMNO':
      return userRole === 'ALUMNO';
    case 'DOCENTE':
      return userRole === 'DOCENTE';
    case 'ADMINISTRATIVO':
      return userRole === 'ADMINISTRATIVO';
    case 'COORDINADOR':
      return userRole === 'COORDINADOR' || userRole === 'ADMIN';
    default:
      return false;
  }
}

/**
 * Evalúa si la sesión actual está autorizada a navegar o renderizar (tab, subTab).
 */
export function evaluateRouteAccess(
  session: AuthSession,
  tab: string,
  subTab?: string
): RouteAccessDecision {
  const cleanTab = (tab || 'inicio').trim().toLowerCase();
  const cleanSub = (subTab || '').trim().toLowerCase();

  if (PUBLIC_TABS.has(cleanTab)) {
    return { allowed: true };
  }

  if (!PRIVATE_TABS.has(cleanTab)) {
    return { allowed: false, reason: 'UNKNOWN_TAB', redirectTab: 'inicio' };
  }

  if (!session.isAuthenticated || !session.user?.rol) {
    return {
      allowed: false,
      reason: 'UNAUTHENTICATED',
      redirectTab: 'inicio',
    };
  }

  const role = session.user.rol;
  const fallbackDest = getDefaultPortalDestinationForRole(role);

  if (cleanTab === 'alumno' || cleanTab === 'saes') {
    if (role !== 'ALUMNO') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    if (cleanSub === 'constancias' || cleanSub.startsWith('constancias/')) {
      return {
        allowed: false,
        reason: 'UNKNOWN_TAB',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    return { allowed: true };
  }

  if (cleanTab === 'docente') {
    if (role !== 'DOCENTE') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    return { allowed: true };
  }

  if (cleanTab === 'administrativo') {
    if (role !== 'ADMINISTRATIVO') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    return { allowed: true };
  }

  if (cleanTab === 'coordinador') {
    if (role !== 'COORDINADOR' && role !== 'ADMIN') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    return { allowed: true };
  }

  if (cleanTab === 'admin') {
    if (role !== 'ADMINISTRATIVO' && role !== 'ADMIN') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    return { allowed: true };
  }

  // tab === 'portales'
  if (cleanSub) {
    if (cleanSub === 'docente' || cleanSub.startsWith('docente/')) {
      if (role !== 'DOCENTE') {
        return {
          allowed: false,
          reason: 'FORBIDDEN_ROLE',
          redirectTab: fallbackDest.tab,
          redirectSubTab: fallbackDest.subTab,
        };
      }
      return { allowed: true };
    }
    if (cleanSub === 'admin' || cleanSub.startsWith('admin/')) {
      if (role !== 'ADMINISTRATIVO') {
        return {
          allowed: false,
          reason: 'FORBIDDEN_ROLE',
          redirectTab: fallbackDest.tab,
          redirectSubTab: fallbackDest.subTab,
        };
      }
      if (cleanSub === 'admin/constancias' || cleanSub.startsWith('admin/constancias/')) {
        return {
          allowed: false,
          reason: 'UNKNOWN_TAB',
          redirectTab: fallbackDest.tab,
          redirectSubTab: fallbackDest.subTab,
        };
      }
      return { allowed: true };
    }
    if (
      cleanSub === 'coord/usuarios' ||
      cleanSub.startsWith('coord/usuarios/') ||
      cleanSub === 'coord/catalogos' ||
      cleanSub.startsWith('coord/catalogos/')
    ) {
      if (role !== 'ADMIN') {
        return {
          allowed: false,
          reason: 'FORBIDDEN_ROLE',
          redirectTab: fallbackDest.tab,
          redirectSubTab: fallbackDest.subTab,
        };
      }
      return { allowed: true };
    }
    if (cleanSub === 'coord' || cleanSub.startsWith('coord/')) {
      if (role !== 'COORDINADOR' && role !== 'ADMIN') {
        return {
          allowed: false,
          reason: 'FORBIDDEN_ROLE',
          redirectTab: fallbackDest.tab,
          redirectSubTab: fallbackDest.subTab,
        };
      }
      return { allowed: true };
    }
    // Sub-pestañas del portal alumno (inicio, perfil, oferta, prerregistro, etc.)
    if (role !== 'ALUMNO') {
      return {
        allowed: false,
        reason: 'FORBIDDEN_ROLE',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
    // Ruta retirada definitivamente del alcance en Fase P1.5A (Constancias)
    if (cleanSub === 'constancias' || cleanSub.startsWith('constancias/')) {
      return {
        allowed: false,
        reason: 'UNKNOWN_TAB',
        redirectTab: fallbackDest.tab,
        redirectSubTab: fallbackDest.subTab,
      };
    }
  }

  return { allowed: true };
}

// ============================================================================
// CAPTURA Y RESOLUCIÓN DE NAVEGACIÓN POST-HIDRATACIÓN (FASE P1.3 — INC-004)
// ============================================================================
// Regla de seguridad:
//   El hash de URL y el estado guardado en localStorage (`NAV_STORAGE_KEY`)
//   son únicamente una INTENCIÓN DE NAVEGACIÓN; jamás constituyen autorización.
//   La decisión final siempre pasa por `evaluateRouteAccess(session, ...)` una
//   vez verificada la sesión real por el servidor.
// ============================================================================

export interface NavigationIntent {
  readonly tab: string;
  readonly subTab?: string;
  readonly docenteSubTab?: string;
  readonly adminSubTab?: string;
  readonly coordSubTab?: string;
  readonly studentDashboardTab?: string;
  readonly source: 'hash' | 'storage' | 'default';
}

export interface ResolvedNavigationState {
  readonly tab: string;
  readonly subTab?: string;
  readonly docenteSubTab?: string;
  readonly adminSubTab?: string;
  readonly coordSubTab?: string;
  readonly studentDashboardTab?: string;
  readonly canonicalHash: string;
  readonly shouldClearStoredNav: boolean;
  readonly shouldPromptAuth: boolean;
  readonly accessDecision: RouteAccessDecision;
}

function asCleanSegment(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.trim().toLowerCase();
  return clean.length > 0 ? clean : undefined;
}

function asCleanRawString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.trim();
  return clean.length > 0 ? clean : undefined;
}

/**
 * Captura de forma pura la intención de navegación (hash -> storage -> inicio)
 * sin borrar `localStorage` ni modificar `window.history` antes de hidratar
 * la sesión remota.
 */
export function captureNavigationIntent(
  hashRaw: string,
  storedNavRaw: string | null
): NavigationIntent {
  const hash = (hashRaw || '').trim().toLowerCase().replace(/^#/, '');
  if (hash) {
    const parts = hash.split('/').filter(Boolean);
    const main = parts[0] || 'inicio';
    if (
      main === 'portales' &&
      (parts[1] === 'docente' || parts[1] === 'admin' || parts[1] === 'coord')
    ) {
      return {
        tab: 'portales',
        docenteSubTab: parts[1] === 'docente' ? parts[2] || 'inicio' : undefined,
        adminSubTab: parts[1] === 'admin' ? parts[2] || 'inicio' : undefined,
        coordSubTab: parts[1] === 'coord' ? parts[2] || 'inicio' : undefined,
        source: 'hash',
      };
    }
    if (main === 'docente') {
      return {
        tab: 'docente',
        docenteSubTab: parts[1],
        source: 'hash',
      };
    }
    if (main === 'alumno') {
      return {
        tab: 'alumno',
        subTab: parts[1],
        studentDashboardTab: parts[1] ? parts[1].toUpperCase() : undefined,
        source: 'hash',
      };
    }
    return {
      tab: main,
      subTab: parts[1],
      source: 'hash',
    };
  }

  if (storedNavRaw) {
    try {
      const parsed = JSON.parse(storedNavRaw) as Record<string, unknown> | null;
      const tab = asCleanSegment(parsed?.tab);
      if (tab) {
        return {
          tab,
          subTab: asCleanSegment(parsed?.subTab),
          docenteSubTab: asCleanSegment(parsed?.docenteSubTab),
          adminSubTab: asCleanSegment(parsed?.adminSubTab),
          coordSubTab: asCleanSegment(parsed?.coordSubTab),
          studentDashboardTab: asCleanRawString(parsed?.studentDashboardTab),
          source: 'storage',
        };
      }
    } catch {
      // JSON corrupto o ilegible: degradar con seguridad a 'inicio'
    }
  }

  return {
    tab: 'inicio',
    source: 'default',
  };
}

function extractEffectiveSubFromIntent(intent: NavigationIntent): string | undefined {
  if (intent.tab === 'portales') {
    if (intent.docenteSubTab) return `docente/${intent.docenteSubTab}`;
    if (intent.adminSubTab) return `admin/${intent.adminSubTab}`;
    if (intent.coordSubTab) return `coord/${intent.coordSubTab}`;
    return intent.subTab;
  }
  if (intent.tab === 'docente') {
    return intent.docenteSubTab;
  }
  return intent.subTab;
}

function buildDestinationState(
  tab: string,
  effectiveSub?: string,
  studentDashboardTab?: string
): Pick<
  ResolvedNavigationState,
  'tab' | 'subTab' | 'docenteSubTab' | 'adminSubTab' | 'coordSubTab' | 'studentDashboardTab' | 'canonicalHash'
> {
  const cleanTab = (tab || 'inicio').trim().toLowerCase();
  const cleanSub = (effectiveSub || '').trim().toLowerCase() || undefined;

  if (cleanTab === 'inicio') {
    return { tab: 'inicio', canonicalHash: '' };
  }

  if (cleanTab === 'portales') {
    if (!cleanSub) {
      return { tab: 'portales', canonicalHash: '#portales' };
    }
    if (cleanSub === 'docente' || cleanSub.startsWith('docente/')) {
      const section = cleanSub.split('/')[1] || 'inicio';
      return {
        tab: 'portales',
        docenteSubTab: section,
        canonicalHash: `#portales/docente/${section}`,
      };
    }
    if (cleanSub === 'admin' || cleanSub.startsWith('admin/')) {
      const section = cleanSub.split('/')[1] || 'inicio';
      return {
        tab: 'portales',
        adminSubTab: section,
        canonicalHash: `#portales/admin/${section}`,
      };
    }
    if (cleanSub === 'coord' || cleanSub.startsWith('coord/')) {
      const section = cleanSub.split('/')[1] || 'inicio';
      return {
        tab: 'portales',
        coordSubTab: section,
        canonicalHash: `#portales/coord/${section}`,
      };
    }
    return {
      tab: 'portales',
      subTab: cleanSub,
      canonicalHash: `#portales/${cleanSub}`,
    };
  }

  if (cleanTab === 'docente') {
    return {
      tab: 'docente',
      docenteSubTab: cleanSub,
      canonicalHash: cleanSub ? `#docente/${cleanSub}` : '#docente',
    };
  }

  return {
    tab: cleanTab,
    subTab: cleanSub,
    studentDashboardTab: cleanTab === 'alumno' ? studentDashboardTab : undefined,
    canonicalHash: cleanSub ? `#${cleanTab}/${cleanSub}` : `#${cleanTab}`,
  };
}

/**
 * Resuelve la ruta final después de hidratar y verificar la sesión real.
 * - Si la sesión autoriza la intención capturada, restaura el portal/apartado exacto.
 * - Si la intención pertenece a otro rol (`FORBIDDEN_ROLE`), redirige al portal del rol real.
 * - Si no hay sesión (`UNAUTHENTICATED`), redirige a `inicio` y marca limpieza de storage privado.
 */
export function resolvePostHydrationNavigation(
  session: AuthSession,
  intent: NavigationIntent
): ResolvedNavigationState {
  const effectiveSub = extractEffectiveSubFromIntent(intent);
  const accessDecision = evaluateRouteAccess(session, intent.tab, effectiveSub);

  if (accessDecision.allowed) {
    let resolvedSub = effectiveSub;
    if (intent.tab === 'portales' && !resolvedSub && session.user?.rol) {
      resolvedSub = getDefaultPortalDestinationForRole(session.user.rol).subTab;
    }
    const destination = buildDestinationState(
      intent.tab,
      resolvedSub,
      intent.studentDashboardTab
    );
    return {
      ...destination,
      shouldClearStoredNav: false,
      shouldPromptAuth: false,
      accessDecision,
    };
  }

  if (accessDecision.reason === 'FORBIDDEN_ROLE') {
    const redirTab = accessDecision.redirectTab || 'inicio';
    const destination = buildDestinationState(redirTab, accessDecision.redirectSubTab);
    return {
      ...destination,
      shouldClearStoredNav: false,
      shouldPromptAuth: false,
      accessDecision,
    };
  }

  if (accessDecision.reason === 'UNAUTHENTICATED') {
    return {
      tab: 'inicio',
      canonicalHash: '',
      shouldClearStoredNav: intent.source === 'storage',
      shouldPromptAuth: intent.source === 'hash' && PRIVATE_TABS.has(intent.tab),
      accessDecision,
    };
  }

  if (accessDecision.reason === 'UNKNOWN_TAB' && accessDecision.redirectTab === 'portales') {
    const destination = buildDestinationState(
      accessDecision.redirectTab,
      accessDecision.redirectSubTab
    );
    return {
      ...destination,
      shouldClearStoredNav: false,
      shouldPromptAuth: false,
      accessDecision,
    };
  }

  return {
    tab: 'inicio',
    canonicalHash: '',
    shouldClearStoredNav: intent.source === 'storage',
    shouldPromptAuth: false,
    accessDecision,
  };
}
