// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// AISLAMIENTO TEMPRANO Y DETERMINISTA DE VITEST (FASE B.3-R1 / B.3-R2 — RB3-11, R1-A07)
// ============================================================================
// Orden estricto de bootstrap (SIN importaciones estáticas de módulos de la aplicación):
//   1. Instala primero los bloqueos globales de red (`globalThis.fetch` y `globalThis.WebSocket`).
//   2. Aísla y depura variables `VITE_*` heredadas del proceso padre sin tocar archivos `.env`.
//   3. Aísla `globalThis.localStorage` con un almacenamiento efímero en memoria por prueba.
//   4. Carga de forma diferida (`await import(...)`) únicamente los módulos de reset en `afterEach`.
//   5. Reinstala explícitamente los bloqueos de red, entorno y almacenamiento DESPUÉS de
//      `vi.restoreAllMocks()` para impedir que la restauración de mocks reexponga transportes reales.
// ============================================================================

import { beforeEach, afterEach, vi } from 'vitest';

const ISOLATION_BOOTSTRAP_ORDER: string[] = [];

function createBlockedFetch(): typeof fetch {
  return (async () => {
    throw new Error('TEST_NETWORK_BLOCKED: fetch real bloqueado en pruebas unitarias aisladas.');
  }) as unknown as typeof fetch;
}

class BlockedTestWebSocket {
  constructor() {
    throw new Error('TEST_NETWORK_BLOCKED: WebSocket real bloqueado en pruebas unitarias aisladas.');
  }
}

function createIsolatedMemoryStorage(): Storage {
  const backing = new Map<string, string>();
  return {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    getItem: (key: string) => (backing.has(key) ? backing.get(key)! : null),
    key: (index: number) => Array.from(backing.keys())[index] ?? null,
    removeItem: (key: string) => {
      backing.delete(key);
    },
    setItem: (key: string, value: string) => {
      backing.set(key, String(value));
    },
  };
}

function installNetworkGuards(): void {
  Object.defineProperty(globalThis, 'fetch', {
    value: createBlockedFetch(),
    configurable: true,
    writable: true,
  });

  Object.defineProperty(globalThis, 'WebSocket', {
    value: BlockedTestWebSocket,
    configurable: true,
    writable: true,
  });
}

function stripProcessViteEnv(): number {
  let stripped = 0;
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('VITE_')) {
      delete process.env[key];
      stripped += 1;
    }
  }
  return stripped;
}

function installIsolatedStorage(): void {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createIsolatedMemoryStorage(),
    configurable: true,
    writable: true,
  });
}

// --- PASO 1: Bloqueo de red ANTES de cualquier importación de código de la aplicación ---
installNetworkGuards();
ISOLATION_BOOTSTRAP_ORDER.push('network_guards_installed');

// --- PASO 2: Aislamiento de variables de entorno VITE_* ---
const STRIPPED_AT_BOOTSTRAP = stripProcessViteEnv();
ISOLATION_BOOTSTRAP_ORDER.push('env_isolated');

// --- PASO 3: Aislamiento de almacenamiento global ---
installIsolatedStorage();
ISOLATION_BOOTSTRAP_ORDER.push('storage_isolated');

export function isNetworkGuardActive(): boolean {
  return (
    globalThis.WebSocket === (BlockedTestWebSocket as unknown as typeof WebSocket) &&
    typeof globalThis.fetch === 'function'
  );
}

beforeEach(() => {
  stripProcessViteEnv();
  installNetworkGuards();
  installIsolatedStorage();
});

afterEach(async () => {
  // Carga diferida del módulo de configuración únicamente durante limpieza posterior a cada prueba.
  // OBS-R3-01: AuthClientFactory no expone API de reinicio; cada prueba utiliza instancias independientes.
  const authModeConfigMod = await import('../../layer2_business/authModeConfig');

  authModeConfigMod.setAuthConfigInputOverrideForTests(null);
  authModeConfigMod.setAuthModeOverrideForTests(null);

  // Restaurar mocks y REINSTALAR inmediatamente las guardias para que ningún restoreAllMocks
  // pueda reexponer temporalmente fetch/WebSocket nativos de Node.
  vi.restoreAllMocks();
  installNetworkGuards();
  stripProcessViteEnv();
  installIsolatedStorage();
});

export const TEST_ISOLATION_ACTIVE = true;
export const BOOTSTRAP_INSTALLED_BEFORE_APP_MODULES = true;
export const BOOTSTRAP_SEQUENCE: readonly string[] = Object.freeze([...ISOLATION_BOOTSTRAP_ORDER]);
export const STRIPPED_INHERITED_VITE_KEYS_COUNT = STRIPPED_AT_BOOTSTRAP;
