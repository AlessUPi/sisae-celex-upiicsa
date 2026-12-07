import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { assertSafeViteEnvBeforeBuild } from './src/layer2_business/auth/preBuildEnvValidator.ts';

/**
 * Plugin previo a compilación (RB3-01 / R1-A06):
 * Inspecciona las variables VITE_* efectivas y la coherencia de NODE_ENV ANTES
 * de emitir cualquier artefacto en dist/:
 * - Exige modo explícito válido (`DEMO_ISOLATED` o `SUPABASE_AUTH`) en todo build.
 * - Rechaza llaves privilegiadas identificables o destinos fuera de allowlist.
 * - Nunca imprime valores de variables de entorno ni modifica archivos .env reales.
 */
function sisaePreBuildSecurityGuard(): Plugin {
  return {
    name: 'sisae-prebuild-security-guard',
    configResolved(config) {
      if (config.command !== 'build') {
        return;
      }
      const envDir = config.envDir === false ? false : config.envDir || config.root;
      const loadedViteEnv = envDir === false ? {} : loadEnv(config.mode, envDir, 'VITE_');
      const processViteEnv: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (k.startsWith('VITE_')) {
          processViteEnv[k] = v;
        }
      }
      assertSafeViteEnvBeforeBuild(
        { ...loadedViteEnv, ...processViteEnv },
        {
          nodeEnv: process.env.NODE_ENV,
          vercelEnv: process.env.VERCEL_ENV,
        }
      );
    },
  };
}

// https://vite.dev/config/
// Fase 17.4.2.2-B.3 / B.3-R1:
// - Inyecta __SISAE_IS_BUILD_COMMAND__ para distinguir vite serve vs vite build (RB2-01).
// - Valida variables VITE_* antes de compilar para impedir llaves privilegiadas (RB3-01).
// - Restringe dev y preview estrictamente a loopback 127.0.0.1 (sin host:true ni allowedHosts:true).
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [react(), sisaePreBuildSecurityGuard()],
  define: {
    __SISAE_IS_BUILD_COMMAND__: JSON.stringify(command === 'build'),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
}));
