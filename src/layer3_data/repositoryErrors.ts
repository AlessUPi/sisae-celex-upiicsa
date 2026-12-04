// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: ERRORES DE INTEGRIDAD Y AISLAMIENTO DE REPOSITORIOS LOCALES
// ============================================================================
// Separado en módulo propio para evitar dependencias circulares entre
// `dbRepository.ts` y `languageCatalogRepository.ts`.
// ============================================================================

export class ModeBlockedRepositoryError extends Error {
  public readonly code = 'REPOSITORY_BLOCKED_BY_AUTH_MODE';
  public readonly operation: string;
  public readonly currentMode: string;

  constructor(operation: string, currentMode: string | null) {
    const modeLabel = currentMode ?? 'CONFIG_ERROR';
    super(
      `Operación bloqueada (${operation}): el repositorio local heredado no está autorizado en modalidad ${modeLabel} (dependencia Bloques C/D).`
    );
    this.name = 'ModeBlockedRepositoryError';
    this.operation = operation;
    this.currentMode = modeLabel;
  }
}

export class InactiveLanguageRequestError extends Error {
  public readonly code = 'LANGUAGE_INACTIVE';
  public readonly languageName: string;

  constructor(languageName: string) {
    super(
      `Operación bloqueada: el idioma "${languageName}" se encuentra inactivo o no existe en el catálogo CELEX; no se permiten nuevas solicitudes de prerregistro.`
    );
    this.name = 'InactiveLanguageRequestError';
    this.languageName = languageName;
  }
}

export class InactiveCourseRequestError extends Error {
  public readonly code = 'COURSE_INACTIVE';
  public readonly courseName: string;

  constructor(courseName: string) {
    super(
      `Operación bloqueada: el curso "${courseName}" no se encuentra activo para nuevas solicitudes de prerregistro.`
    );
    this.name = 'InactiveCourseRequestError';
    this.courseName = courseName;
  }
}
