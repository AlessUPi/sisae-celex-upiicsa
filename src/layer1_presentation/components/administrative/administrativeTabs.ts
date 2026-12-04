// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: DEFINICIÓN DE LOS 15 MÓDULOS DEL PORTAL ADMINISTRATIVO (FASES F.3/F.4)
// ============================================================================

export type AdministrativePortalTab =
  | 'inicio'
  | 'perfil'
  | 'solicitudes'
  | 'documentos'
  | 'comprobantes'
  | 'inscripciones'
  | 'alumnos'
  | 'oferta'
  | 'expedientes'
  | 'constancias'
  | 'soporte'
  | 'reportes'
  | 'historial'
  | 'notificaciones'
  | 'ayuda';

export interface AdministrativeModuleMeta {
  readonly id: AdministrativePortalTab;
  readonly order: number;
  readonly label: string;
  readonly shortLabel: string;
  readonly implemented: boolean;
  readonly plannedPhase: string;
  readonly institutionalDependency?: boolean;
  readonly description: string;
}

export const ADMINISTRATIVE_MODULES: readonly AdministrativeModuleMeta[] = [
  {
    id: 'inicio',
    order: 1,
    label: 'Inicio',
    shortLabel: 'Inicio',
    implemented: true,
    plannedPhase: 'F.3',
    description: 'Tablero administrativo con indicadores reales, solicitudes recientes y actividad reciente.',
  },
  {
    id: 'perfil',
    order: 2,
    label: 'Mi perfil',
    shortLabel: 'Mi perfil',
    implemented: true,
    plannedPhase: 'F.3',
    description: 'Consulta de identidad y sesión del personal administrativo autenticado.',
  },
  {
    id: 'solicitudes',
    order: 3,
    label: 'Solicitudes de prerregistro',
    shortLabel: 'Solicitudes',
    implemented: true,
    plannedPhase: 'F.4',
    description: 'Bandeja centralizada de solicitudes con búsqueda, filtros, detalle y transiciones F.2.',
  },
  {
    id: 'documentos',
    order: 4,
    label: 'Validación documental',
    shortLabel: 'Documentos',
    implemented: true,
    plannedPhase: 'F.4',
    description: 'Revisión demostrativa de metadatos documentales locales y solicitudes de corrección.',
  },
  {
    id: 'comprobantes',
    order: 5,
    label: 'Validación de comprobantes',
    shortLabel: 'Comprobantes',
    implemented: true,
    plannedPhase: 'F.4',
    description: 'Bandeja administrativa demostrativa de comprobantes (sin conciliación bancaria).',
  },
  {
    id: 'inscripciones',
    order: 6,
    label: 'Inscripciones',
    shortLabel: 'Inscripciones',
    implemented: true,
    plannedPhase: 'F.3',
    description: 'Confirmación explícita de inscripciones, regularización documental previa, asignación académica y control de cupos.',
  },
  {
    id: 'alumnos',
    order: 7,
    label: 'Alumnos',
    shortLabel: 'Alumnos',
    implemented: true,
    plannedPhase: 'F.4',
    description: 'Gestión del ciclo de vida de alumnos: directorio, altas administrativas, edición controlada, bajas, reactivaciones, bajas académicas y expediente consolidado.',
  },
  {
    id: 'oferta',
    order: 8,
    label: 'Oferta y disponibilidad',
    shortLabel: 'Oferta',
    implemented: false,
    plannedPhase: 'F.8 / E-R2',
    description: 'Consulta administrativa de grupos vigentes, cupos y catálogos académicos.',
  },
  {
    id: 'expedientes',
    order: 9,
    label: 'Expedientes administrativos',
    shortLabel: 'Expedientes',
    implemented: false,
    plannedPhase: 'F.5',
    description: 'Consulta consolidada por alumno de solicitudes, inscripciones y documentos.',
  },
  {
    id: 'constancias',
    order: 10,
    label: 'Constancias',
    shortLabel: 'Constancias',
    implemented: false,
    plannedPhase: 'P2 (Dependencia institucional)',
    institutionalDependency: true,
    description: 'La emisión de constancias oficiales requiere formatos, sellos, firmas y folios institucionales certificados aún pendientes de autorización.',
  },
  {
    id: 'soporte',
    order: 11,
    label: 'Atención y soporte',
    shortLabel: 'Tickets',
    implemented: false,
    plannedPhase: 'F.9',
    description: 'Atención administrativa local de reportes y tickets de soporte del alumnado.',
  },
  {
    id: 'reportes',
    order: 12,
    label: 'Reportes administrativos',
    shortLabel: 'Reportes',
    implemented: false,
    plannedPhase: 'F.10',
    description: 'Reportes operativos de solicitudes, inscripciones, ocupación y bajas.',
  },
  {
    id: 'historial',
    order: 13,
    label: 'Historial operativo',
    shortLabel: 'Historial',
    implemented: false,
    plannedPhase: 'F.11',
    description: 'Bitácora administrativa unificada y filtros de trazabilidad local.',
  },
  {
    id: 'notificaciones',
    order: 14,
    label: 'Notificaciones',
    shortLabel: 'Notificaciones',
    implemented: false,
    plannedPhase: 'F.12',
    description: 'Centro de notificaciones persistentes para personal administrativo.',
  },
  {
    id: 'ayuda',
    order: 15,
    label: 'Ayuda y soporte',
    shortLabel: 'Ayuda',
    implemented: false,
    plannedPhase: 'F.12',
    description: 'Guías operativas y canales de soporte interno para el personal administrativo.',
  },
] as const;

export const ADMINISTRATIVE_TABS: readonly AdministrativePortalTab[] =
  ADMINISTRATIVE_MODULES.map((m) => m.id);

export function isAdministrativeTab(value: unknown): value is AdministrativePortalTab {
  return (
    typeof value === 'string' &&
    (ADMINISTRATIVE_TABS as readonly string[]).includes(value)
  );
}

export function getAdministrativeModuleMeta(
  tab: AdministrativePortalTab
): AdministrativeModuleMeta {
  return (
    ADMINISTRATIVE_MODULES.find((m) => m.id === tab) || ADMINISTRATIVE_MODULES[0]
  );
}
