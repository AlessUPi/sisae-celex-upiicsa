import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const isolatedEnvDir = path.resolve(rootDir, 'src/tests/env');

export default defineConfig({
  define: {
    __SISAE_IS_BUILD_COMMAND__: JSON.stringify(false),
  },
  // RB3-11: Directorio de entorno dedicado y vacío (impide cargar .env/.env.local reales de raíz)
  envDir: isolatedEnvDir,
  // Defensa en profundidad adicional sobre prefijos de entorno
  envPrefix: '__SISAE_TEST_ENV_DISABLED__',
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
    setupFiles: ['./src/tests/setup/testIsolationSetup.ts'],
    isolate: true,
    unstubEnvs: true,
    restoreMocks: true,
    clearMocks: true,
  },
});
