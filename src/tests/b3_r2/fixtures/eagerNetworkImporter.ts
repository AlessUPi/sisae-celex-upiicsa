// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// FIXTURE SINTÉTICO PARA REGRESIÓN R1-A07 (IMPORTACIÓN CON INTENTO DE RED)
// ============================================================================
// Al evaluarse este módulo durante `import(...)`, intenta invocar `globalThis.fetch`
// contra un destino sintético. Gracias al bootstrap temprano de testIsolationSetup.ts,
// debe ser interceptado con TEST_NETWORK_BLOCKED sin iniciar ninguna conexión real.
// ============================================================================

export const EAGER_FETCH_OUTCOME: {
  attemptedAtImport: boolean;
  blockedMessage: string | null;
} = {
  attemptedAtImport: true,
  blockedMessage: null,
};

export const EAGER_FETCH_PROMISE: Promise<string> = globalThis
  .fetch('http://127.0.0.1:54321/auth/v1/health')
  .then(() => {
    EAGER_FETCH_OUTCOME.blockedMessage = 'UNEXPECTED_SUCCESS';
    return 'UNEXPECTED_SUCCESS';
  })
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    EAGER_FETCH_OUTCOME.blockedMessage = msg;
    return msg;
  });
