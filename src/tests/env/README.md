# Directorio Aislado de Entorno para Vitest (`envDir`)

Este directorio se mantiene intencionalmente sin archivos `.env` reales para que
`vitest.config.ts` (`envDir: './src/tests/env'`) nunca cargue archivos `.env` o
`.env.local` de la raíz del proyecto durante las pruebas unitarias (RB3-11).
