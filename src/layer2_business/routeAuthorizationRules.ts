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
  }

  return { allowed: true };
}
