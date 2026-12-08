// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: TIPOS DE PESTAÑAS Y UTILIDADES PURAS DEL PORTAL DE COORDINACIÓN (FASE E)
// ============================================================================

export type CoordinationPortalTab =
  | 'inicio'
  | 'perfil'
  | 'usuarios'
  | 'catalogos'
  | 'idiomas'
  | 'docentes'
  | 'grupos'
  | 'asignaciones'
  | 'horarios'
  | 'empalmes'
  | 'alumnos'
  | 'asistencias'
  | 'evaluaciones'
  | 'anuncios'
  | 'reportes'
  | 'notificaciones'
  | 'ayuda';

export const COORDINATION_TABS: readonly CoordinationPortalTab[] = [
  'inicio',
  'perfil',
  'usuarios',
  'catalogos',
  'idiomas',
  'docentes',
  'grupos',
  'asignaciones',
  'horarios',
  'empalmes',
  'alumnos',
  'asistencias',
  'evaluaciones',
  'anuncios',
  'reportes',
  'notificaciones',
  'ayuda',
] as const;

export function isCoordinationTab(value: unknown): value is CoordinationPortalTab {
  return (
    typeof value === 'string' &&
    (COORDINATION_TABS as readonly string[]).includes(value)
  );
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
