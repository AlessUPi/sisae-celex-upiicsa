// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// HELPER EXCLUSIVO DE PRUEBAS AUTOMATIZADAS — CREDENCIALES INDIVIDUALES LOCALES
// ============================================================================
// Utilizado exclusivamente por suites Vitest en entorno DEMO_ISOLATED aislado.
// Nunca se importa ni empaqueta en el código de la aplicación.
// Cada identificador recibe una contraseña individual única (>= 12 caracteres,
// no común) persistida únicamente como hash SHA-256 con sal en localStorage en memoria.
// ============================================================================

import { authService } from '../../layer2_business/authService';
import { sha256Hex128 } from '../../layer2_business/auth/sha256';

type LocalAuthLike = Pick<
  typeof authService,
  'hasLocalCredential' | 'configureLocalCredential' | 'login'
>;

export function deriveUniqueTestPassword(identifier: string): string {
  const digest = sha256Hex128(`sisae-vitest-only|${identifier.trim().toLowerCase()}`).slice(0, 10);
  return `Tst#${digest}!9x`;
}

export function loginWithIndividualTestCredential(
  identifier: string,
  service: LocalAuthLike = authService
): ReturnType<typeof authService.login> {
  const pwd = deriveUniqueTestPassword(identifier);
  if (!service.hasLocalCredential(identifier)) {
    const setup = service.configureLocalCredential(identifier, pwd, pwd);
    if (!setup.success) {
      return { success: false, message: setup.message };
    }
  }
  return service.login(identifier, pwd);
}
