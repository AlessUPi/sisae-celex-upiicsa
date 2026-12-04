// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PUNTO DE ACCESO LAZY AL CLIENTE SUPABASE (FASE 17.4.2.2-B.3.4)
// ============================================================================
// - Eliminados los endpoints remotos y llaves codificadas en el código fuente.
// - Eliminada la instanciación automática al importar el módulo.
// - Toda obtención de cliente pasa obligatoriamente por AuthClientFactory.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AuthClientFactory,
  authClientFactory,
  type CreateEpochClientOptions,
} from './auth/authClientFactory';

export interface LazySupabaseClientOptions extends CreateEpochClientOptions {
  readonly factory?: AuthClientFactory;
}

export function getLazySupabaseClient(
  options?: LazySupabaseClientOptions
): SupabaseClient | null {
  const targetFactory = options?.factory ?? authClientFactory;
  return targetFactory.getOrCreateClient(options);
}
