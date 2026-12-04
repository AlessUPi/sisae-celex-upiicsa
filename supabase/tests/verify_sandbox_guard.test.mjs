// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN (FASE 17.4.2.2-A.3 — VF-01..VF-07, VF-11)
// PRUEBAS UNITARIAS AISLADAS DE LA GUARDIA (15 BASE + ESCENARIOS OBLIGATORIOS 1..13, 24, 25)
// NOTA: Uso exclusivo de mocks de infraestructura; NO sustituye pruebas SQL reales.
// ============================================================================

import assert from 'node:assert/strict';
import path from 'node:path';
import {
  verifySandboxGuard,
  parseJsonc,
  EXPECTED_FIREWALL_RULE,
  POST_M02_TABLES_10
} from './verify_sandbox_guard.mjs';

const BASE_DIR = 'C:\\Mock\\SISAE-Sandbox';
const GOOD_CONTAINER_ID = '94cbd9608ee1ea4f571395e5cf2021c565957ff36fe41ed266963a9608cb30c7';
const GOOD_CREATED_AT = '2026-12-02T05:58:21.356782055Z';
const FIXED_NOW_MS = Date.parse('2026-12-02T02:30:00-06:00');
const ALL_10_TABLES_CSV = POST_M02_TABLES_10.join(',');

function makeValidEvidence(overrides = {}) {
  return {
    schemaVersion: '2.0.0',
    projectId: 'SISAE-Sandbox',
    recordedAt: '2026-12-02T02:05:00-06:00',
    executedAt: '2026-12-02',
    maxAgeHours: 168,
    containerName: 'supabase_db_SISAE-Sandbox',
    containerId: GOOD_CONTAINER_ID,
    containerCreatedAt: GOOD_CREATED_AT,
    firewallRule: {
      ...EXPECTED_FIREWALL_RULE,
      portFilterVerifiedElevated: true
    },
    localPositiveControl: {
      tcpTestSucceeded: true
    },
    externalChecks: {
      ipv4_54321: { checkType: 'IPV4', method: 'HTTP_BROWSER', result: 'TIMEOUT', status: 'TIMED_OUT_VERIFIED' },
      ipv4_54322_tcp: { checkType: 'IPV4', method: 'TCP_DIRECT', result: 'TIMEOUT', status: 'TIMED_OUT_VERIFIED' },
      ipv4_54323: { checkType: 'IPV4', method: 'HTTP_BROWSER', result: 'TIMEOUT', status: 'TIMED_OUT_VERIFIED' },
      ipv4_54324: { checkType: 'IPV4', method: 'HTTP_BROWSER', result: 'TIMEOUT', status: 'TIMED_OUT_VERIFIED' },
      ipv6_54321_54324: {
        checkType: 'IPV6',
        method: 'TCP_DIRECT_IPV6_DOTNET_TCPCLIENT',
        attemptsTotal: 8,
        connectionsEstablished: 0,
        timedOutCount: 8,
        result: 'TIMEOUT',
        status: 'TIMED_OUT_VERIFIED'
      }
    },
    ...overrides
  };
}

function makeDeps(overrides = {}) {
  const evidencePath = path.join(BASE_DIR, 'sandbox_sql', 'isolation_evidence.json');
  const files = {
    [BASE_DIR]: true,
    [path.join(BASE_DIR, 'supabase', 'config.jsonc')]: `{
      // Comentario de prueba
      "project_id": "SISAE-Sandbox",
      /* bloque */
      "db": { "port": 54322, },
    }`,
    [evidencePath]: JSON.stringify(makeValidEvidence()),
    ...(overrides.files || {})
  };

  const fsMock = {
    existsSync: (p) => Boolean(files[p]),
    readFileSync: (p) => {
      if (typeof files[p] !== 'string') throw new Error(`ENOENT: ${p}`);
      return files[p];
    }
  };

  const execMock = overrides.exec || ((cmd, args) => {
    if (cmd === 'docker' && args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
    if (cmd === 'docker' && args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
    if (cmd === 'docker' && args.includes('inspect')) {
      return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|running|healthy|SISAE-Sandbox|SISAE-Sandbox|${GOOD_CREATED_AT}`;
    }
    if (cmd === 'docker' && args.includes('exec')) {
      return `postgres|postgres|170012|10|${ALL_10_TABLES_CSV}|10|SISAE_LOCAL_SANDBOX_ONLY_V1|4`;
    }
    throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
  });

  const liveFirewall = overrides.liveFirewall !== undefined
    ? overrides.liveFirewall
    : { ok: true, rule: { ...EXPECTED_FIREWALL_RULE } };

  return {
    fs: fsMock,
    exec: execMock,
    env: overrides.env || {},
    liveFirewall,
    nowMs: overrides.nowMs ?? FIXED_NOW_MS
  };
}

const EVIDENCE_PATH = path.join(BASE_DIR, 'sandbox_sql', 'isolation_evidence.json');

// ======================== 15 PRUEBAS BASE CONSERVADAS ========================

// Base 1. Directorio inexistente
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({ files: { [BASE_DIR]: false } })),
  /SANDBOX_DIR_MISSING/
);

// Base 2. Proyecto incorrecto
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    files: { [path.join(BASE_DIR, 'supabase', 'config.jsonc')]: '{"project_id": "OTRO-PROYECTO"}' }
  })),
  /PROJECT_ID_MISMATCH/
);

// Base 3. Identificador esperado únicamente dentro de un comentario JSONC
const parsedCommentTrick = parseJsonc('{ /* "project_id": "SISAE-Sandbox" */ "project_id": "REAL-OTHER" }');
assert.equal(parsedCommentTrick.project_id, 'REAL-OTHER');
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    files: {
      [path.join(BASE_DIR, 'supabase', 'config.jsonc')]: '// "project_id": "SISAE-Sandbox"\n{ "project_id": "PROD-REMOTE" }'
    }
  })),
  /PROJECT_ID_MISMATCH/
);

// Base 4. Proyecto vinculado remotamente (.temp/project-ref)
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    files: { [path.join(BASE_DIR, 'supabase', '.temp', 'project-ref')]: 'ggfososkxgadtzomitxb' }
  })),
  /REMOTE_LINK_DETECTED/
);

// Base 5. Configuración de conexión remota (env)
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    env: { SUPABASE_DB_URL: 'postgresql://postgres:x@db.example.supabase.co:5432/postgres' }
  })),
  /REMOTE_OR_UNSAFE_ENV/
);

// Base 6. Contexto Docker remoto
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'remote-prod';
      if (args[0] === 'context' && args[1] === 'inspect') return 'tcp://198.51.100.10:2376';
      return '';
    }
  })),
  /REMOTE_OR_AMBIGUOUS_DOCKER_CONTEXT/
);

// Base 7. Contenedor incorrecto
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_OTRO|running|healthy|OTRO|OTRO|${GOOD_CREATED_AT}`;
      return '';
    }
  })),
  /CONTAINER_NAME_MISMATCH/
);

// Base 8. Contenedor detenido
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|exited|unhealthy|SISAE-Sandbox|SISAE-Sandbox|${GOOD_CREATED_AT}`;
      return '';
    }
  })),
  /CONTAINER_NOT_HEALTHY/
);

// Base 9. Instancia PostgreSQL incompatible
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|running|healthy|SISAE-Sandbox|SISAE-Sandbox|${GOOD_CREATED_AT}`;
      if (args.includes('exec')) return `prod_db|postgres|130001|10|${ALL_10_TABLES_CSV}|10|NO_MARKER|4`;
      return '';
    }
  })),
  /PG_INSTANCE_INCOMPATIBLE/
);

// Base 10. Marcador de sandbox incorrecto en etapa POST_MIGRATION
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR, expectedStage: 'POST_MIGRATION' }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|running|healthy|SISAE-Sandbox|SISAE-Sandbox|${GOOD_CREATED_AT}`;
      if (args.includes('exec')) return `postgres|postgres|170012|10|${ALL_10_TABLES_CSV}|10|WRONG_MARKER|4`;
      return '';
    }
  })),
  /SANDBOX_MARKER_INVALID/
);

// Base 11. Esquema incompatible con la etapa
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR, expectedStage: 'EMPTY_PUBLIC' }, makeDeps()),
  /SCHEMA_STAGE_MISMATCH/
);

// Base 12. Aislamiento parcial en modo DIAGNOSTIC -> permitido (solo lectura), reporta PARTIAL
const partialEvidence = JSON.stringify(makeValidEvidence({
  externalChecks: {
    ...makeValidEvidence().externalChecks,
    ipv4_54322_tcp: { checkType: 'IPV4', status: 'PENDING' }
  }
}));
const diagPartial = verifySandboxGuard(
  { sandboxDir: BASE_DIR, mode: 'DIAGNOSTIC', expectedStage: 'POST_MIGRATION' },
  makeDeps({ files: { [EVIDENCE_PATH]: partialEvidence } })
);
assert.equal(diagPartial.localTargetVerified, true);
assert.equal(diagPartial.networkIsolationStatus, 'PARTIAL');
assert.equal(diagPartial.executionPermitted, false);

// Base 13. Aislamiento parcial en modo EXECUTION -> BLOQUEADO
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: partialEvidence } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// Base 14 (= Obligatoria 24). Ausencia de autorización en modo EXECUTION -> BLOQUEADO
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: false, expectedStage: 'POST_MIGRATION' },
    makeDeps()
  ),
  /EXECUTION_NOT_AUTHORIZED/
);

// Base 15. Entorno correcto simulado en modo EXECUTION con autorización -> PERMITIDO
const execOk = verifySandboxGuard(
  { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
  makeDeps()
);
assert.equal(execOk.localTargetVerified, true);
assert.equal(execOk.networkIsolationStatus, 'VERIFIED');
assert.equal(execOk.executionPermitted, true);
assert.equal(execOk.liveFirewallVerified, true);

// ======================== ESCENARIOS OBLIGATORIOS A.3 (1..13, 25) ========================

// A.3 #1. Evidencia sin containerId
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ containerId: '' })) } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #2. Identificador provisional (PENDING_DYNAMIC_BIND_ON_EXECUTION)
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ containerId: 'PENDING_DYNAMIC_BIND_ON_EXECUTION' })) } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #3. Identificador diferente
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ containerId: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' })) } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #4. Fecha inválida (y fecha futura)
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ recordedAt: 'no-es-una-fecha' })) } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({ files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ recordedAt: '2026-12-03T12:00:00-06:00' })) } })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #5. Evidencia caducada (> maxAgeHours)
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      files: { [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({ recordedAt: '2026-11-01T00:00:00-06:00', maxAgeHours: 168 })) }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #6. Firewall deshabilitado (tanto en evidencia como en lectura viva)
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      liveFirewall: { ok: true, rule: { ...EXPECTED_FIREWALL_RULE, enabled: false } }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);
const fwQueryFail = verifySandboxGuard(
  { sandboxDir: BASE_DIR, mode: 'DIAGNOSTIC', expectedStage: 'POST_MIGRATION' },
  makeDeps({ liveFirewall: { ok: false, error: 'Access denied' } })
);
assert.equal(fwQueryFail.liveFirewallVerified, false);
assert.equal(fwQueryFail.networkIsolationStatus, 'NOT_VERIFIED');

// A.3 #7. Filtros de firewall incompatibles
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      liveFirewall: { ok: true, rule: { ...EXPECTED_FIREWALL_RULE, localPort: '54321-54323' } }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      files: {
        [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({
          firewallRule: { ...EXPECTED_FIREWALL_RULE, portFilterVerifiedElevated: false }
        }))
      }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #8. Estado IPv6 utilizado incorrectamente en IPv4 (y rechazo de IPV6_UNROUTABLE_VERIFIED en IPv6)
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      files: {
        [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({
          externalChecks: {
            ...makeValidEvidence().externalChecks,
            ipv4_54322_tcp: { checkType: 'IPV4', status: 'IPV6_UNROUTABLE_VERIFIED' }
          }
        }))
      }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION' },
    makeDeps({
      files: {
        [EVIDENCE_PATH]: JSON.stringify(makeValidEvidence({
          externalChecks: {
            ...makeValidEvidence().externalChecks,
            ipv6_54321_54324: { checkType: 'IPV6', status: 'IPV6_UNROUTABLE_VERIFIED' }
          }
        }))
      }
    })
  ),
  /ISOLATION_NOT_VERIFIED_FOR_EXECUTION/
);

// A.3 #9. Contexto Docker ambiguo (endpoint vacío)
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'default';
      if (args[0] === 'context' && args[1] === 'inspect') return '';
      return '';
    }
  })),
  /REMOTE_OR_AMBIGUOUS_DOCKER_CONTEXT/
);

// A.3 #10. Etiqueta de proyecto incorrecta (o ausente)
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|running|healthy||SISAE-Sandbox|${GOOD_CREATED_AT}`;
      return '';
    }
  })),
  /CONTAINER_LABEL_MISMATCH/
);

// A.3 #11. Usuario PostgreSQL inesperado
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR }, makeDeps({
    exec: (cmd, args) => {
      if (args[0] === 'context' && args[1] === 'show') return 'desktop-linux';
      if (args[0] === 'context' && args[1] === 'inspect') return 'npipe:////./pipe/dockerDesktopLinuxEngine';
      if (args.includes('inspect')) return `${GOOD_CONTAINER_ID}|/supabase_db_SISAE-Sandbox|running|healthy|SISAE-Sandbox|SISAE-Sandbox|${GOOD_CREATED_AT}`;
      if (args.includes('exec')) return `postgres|rogue_admin|170012|10|${ALL_10_TABLES_CSV}|10|SISAE_LOCAL_SANDBOX_ONLY_V1|4`;
      return '';
    }
  })),
  /PG_INSTANCE_INCOMPATIBLE/
);

// A.3 #12. Etapa desconocida
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR, expectedStage: 'ETAPA_INVENTADA' }, makeDeps()),
  /UNKNOWN_STAGE/
);

// A.3 #13. ANY en modo EXECUTION -> BLOQUEADO
assert.throws(
  () => verifySandboxGuard({ sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'ANY' }, makeDeps()),
  /STAGE_ANY_FORBIDDEN_IN_EXECUTION/
);

// A.3 #25. Intento de override rechazado en guardia
assert.throws(
  () => verifySandboxGuard(
    { sandboxDir: BASE_DIR, mode: 'EXECUTION', authorized: true, expectedStage: 'POST_MIGRATION', allowPartialIsolationOverride: true },
    makeDeps()
  ),
  /OVERRIDE_FORBIDDEN/
);

console.log('ALL 29 SANDBOX GUARD UNIT TESTS PASSED (15 BASE + 14 A.3 SCENARIOS)');
