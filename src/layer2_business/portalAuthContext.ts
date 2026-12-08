// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: CONTEXTO DE AUTENTICACIÓN POR PORTAL Y MATRIZ DE ROLES PERMITIDOS
// (P0 — TRAMO A.3, ENTORNO DEMO_ISOLATED)
// ============================================================================
// REGLA DE SEGURIDAD:
//   El contexto de portal únicamente delimita qué roles reales pueden iniciar
//   sesión desde ese acceso. Jamás asigna ni modifica el rol del usuario.
// ============================================================================

import type { UserRole } from '../types';

export type AuthPortalContext =
  | 'alumno'
  | 'docente'
  | 'coordinacion'
  | 'administrativo';

export interface AuthPortalContextConfig {
  id: AuthPortalContext;
  title: string;
  subtitle: string;
  selectorDescription: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  identifierInputType: 'text' | 'email';
  submitLabel: string;
  allowPublicRegistration: boolean;
  allowedRoles: readonly UserRole[];
}

export const AUTH_PORTAL_CONTEXTS: readonly AuthPortalContext[] = [
  'alumno',
  'docente',
  'coordinacion',
  'administrativo',
] as const;

export const AUTH_PORTAL_CONFIG: Readonly<Record<AuthPortalContext, AuthPortalContextConfig>> = {
  alumno: {
    id: 'alumno',
    title: 'Portal del alumno',
    subtitle: 'Acceso para estudiantes IPN y aspirantes externos',
    selectorDescription: 'Inscripciones, horarios, calificaciones, historial académico y registro nuevo.',
    identifierLabel: 'Correo electrónico, Boleta IPN o RFC *',
    identifierPlaceholder: 'Ingresa tu correo electrónico, boleta o RFC',
    identifierInputType: 'text',
    submitLabel: 'Iniciar sesión',
    allowPublicRegistration: true,
    allowedRoles: ['ALUMNO'],
  },
  docente: {
    id: 'docente',
    title: 'Portal docente',
    subtitle: 'Acceso exclusivo para personal docente CELEX',
    selectorDescription: 'Grupos asignados, asistencias, evaluaciones y seguimiento académico.',
    identifierLabel: 'Correo electrónico institucional *',
    identifierPlaceholder: 'docente@ipn.mx',
    identifierInputType: 'email',
    submitLabel: 'Iniciar sesión',
    allowPublicRegistration: false,
    allowedRoles: ['DOCENTE'],
  },
  coordinacion: {
    id: 'coordinacion',
    title: 'Portal de coordinación',
    subtitle: 'Acceso exclusivo para coordinación académica CELEX',
    selectorDescription: 'Planeación académica, docentes, grupos, horarios y supervisión.',
    identifierLabel: 'Correo electrónico institucional *',
    identifierPlaceholder: 'coordinacion@ipn.mx',
    identifierInputType: 'email',
    submitLabel: 'Iniciar sesión',
    allowPublicRegistration: false,
    allowedRoles: ['COORDINADOR'],
  },
  administrativo: {
    id: 'administrativo',
    title: 'Portal administrativo',
    subtitle: 'Acceso para control escolar, ventanilla y administración CELEX',
    selectorDescription: 'Prerregistros, validación documental, pagos, expedientes y administración.',
    identifierLabel: 'Correo electrónico institucional *',
    identifierPlaceholder: 'ventanilla.celex@ipn.mx',
    identifierInputType: 'email',
    submitLabel: 'Iniciar sesión',
    allowPublicRegistration: false,
    allowedRoles: ['ADMINISTRATIVO', 'ADMIN'],
  },
};

export function isValidAuthPortalContext(value: unknown): value is AuthPortalContext {
  return (
    typeof value === 'string' &&
    (AUTH_PORTAL_CONTEXTS as readonly string[]).includes(value)
  );
}

export function isRoleAllowedForAuthContext(
  role: UserRole | undefined,
  context: AuthPortalContext
): boolean {
  if (!role || !isValidAuthPortalContext(context)) {
    return false;
  }
  return AUTH_PORTAL_CONFIG[context].allowedRoles.includes(role);
}

export function getAuthPortalConfig(context: AuthPortalContext): AuthPortalContextConfig {
  return AUTH_PORTAL_CONFIG[context];
}

export function mapPortalCardRoleToAuthContext(
  cardRole: 'ALUMNO' | 'DOCENTE' | 'COORDINADOR' | 'ADMINISTRATIVO'
): AuthPortalContext {
  switch (cardRole) {
    case 'ALUMNO':
      return 'alumno';
    case 'DOCENTE':
      return 'docente';
    case 'COORDINADOR':
      return 'coordinacion';
    case 'ADMINISTRATIVO':
      return 'administrativo';
  }
}

export function inferAuthPortalContextFromRoute(
  tab: string,
  subTab?: string
): AuthPortalContext | null {
  const cleanTab = (tab || '').trim().toLowerCase();
  const cleanSub = (subTab || '').trim().toLowerCase();

  if (cleanTab === 'alumno' || cleanTab === 'saes') return 'alumno';
  if (cleanTab === 'docente') return 'docente';
  if (cleanTab === 'coordinador') return 'coordinacion';
  if (cleanTab === 'administrativo' || cleanTab === 'admin') return 'administrativo';

  if (cleanTab === 'portales' && cleanSub) {
    if (cleanSub === 'docente' || cleanSub.startsWith('docente/')) return 'docente';
    if (
      cleanSub === 'coord/usuarios' ||
      cleanSub.startsWith('coord/usuarios/') ||
      cleanSub === 'coord/catalogos' ||
      cleanSub.startsWith('coord/catalogos/')
    ) {
      return 'administrativo';
    }
    if (cleanSub === 'coord' || cleanSub.startsWith('coord/')) return 'coordinacion';
    if (cleanSub === 'admin' || cleanSub.startsWith('admin/')) return 'administrativo';
    return 'alumno';
  }

  return null;
}
