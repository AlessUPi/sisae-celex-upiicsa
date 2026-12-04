// ============================================================================
// PRUEBAS UNITARIAS DE PARSERS, EJECUTORES Y CONSOLIDACIÓN (FASE 17.4.2.2-A.4.4.4 — F07)
// - Conserva escenarios A.3 (#14-#25) y C08 (#1-#17).
// - Incorpora los 28 escenarios obligatorios de F07 (UT-F01..UT-F06 + F01..F06).
// - Mocks específicos por operación que validan llamadas realmente ejecutadas.
// - Conteo real de escenarios y aserciones (sin inflar cifras).
// - NO ejecuta PostgreSQL ni constituye prueba real de seguridad.
// ============================================================================

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  parseStructuredPsqlOutput,
  validateStructuredSessionResult,
  runConcurrencySuite
} from './run_concurrency_tests_local.mjs';
import {
  parseSecurityTestOutput,
  runSecuritySuiteLocal,
  resolveSqlPath,
  consolidateBlockAResults,
  cancelScopedPostgresSessions,
  captureSandboxStateSnapshot,
  validateRunId,
  validateApplicationName,
  REQUIRED_M03_REGRESSIONS,
  REQUIRED_EXTRA_TESTS
} from './run_security_tests_local.mjs';
import { runPrepareAndMigrateLocal } from './run_sandbox_prepare_and_migrate_local.mjs';

let scenarioCount = 0;
let assertionCount = 0;

function check(fn) {
  fn();
  assertionCount += 1;
}

async function runScenario(name, fn) {
  scenarioCount += 1;
  try {
    await fn();
  } catch (err) {
    err.message = `[ESCENARIO #${scenarioCount}: ${name}] ${err.message}`;
    throw err;
  }
}

const MOCK_CONTAINER_ID = '94cbd9608ee1ea4f571395e5cf2021c565957ff36fe41ed266963a9608cb30c7';
const MOCK_SQL_BYTES = Buffer.from('BEGIN;\nSELECT 1;\nROLLBACK;\n', 'utf8');
const MOCK_M03_BYTES = Buffer.from('-- migration 03\nBEGIN; COMMIT;\n', 'utf8');
const MOCK_CONC_BYTES = Buffer.from('// concurrency runner\n', 'utf8');
const MOCK_SQL_SHA = crypto.createHash('sha256').update(MOCK_SQL_BYTES).digest('hex').toUpperCase();
const MOCK_M03_SHA = crypto.createHash('sha256').update(MOCK_M03_BYTES).digest('hex').toUpperCase();
const MOCK_CONC_SHA = crypto.createHash('sha256').update(MOCK_CONC_BYTES).digest('hex').toUpperCase();

const VALID_APPLIED_MIGRATION_EVIDENCE = Object.freeze({
  applied: true,
  migration03Sha256: MOCK_M03_SHA,
  targetContainerId: MOCK_CONTAINER_ID,
  appliedAt: '2026-12-02T12:00:00-06:00'
});

const VALID_EXPECTED_HASHES = Object.freeze({
  migration03Sha256: MOCK_M03_SHA,
  securitySqlSha256: MOCK_SQL_SHA,
  concurrencyRunnerSha256: MOCK_CONC_SHA
});

const MD5_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MD5_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const MD5_C = 'cccccccccccccccccccccccccccccccc';
const MD5_D = 'dddddddddddddddddddddddddddddddd';
const MD5_MUT = '99999999999999999999999999999999';

const SNAPSHOT_OBJ_INITIAL = {
  auth_users: { count: 0, hash: 'EMPTY' },
  celex_user_roles: { count: 0, hash: 'EMPTY' },
  alumnos_celex: { count: 4, hash: MD5_A },
  profesores_celex: { count: 3, hash: MD5_B },
  cursos_idiomas_celex: { count: 6, hash: MD5_C },
  solicitudes_preregistro: { count: 0, hash: 'EMPTY' },
  inscripciones_acreditadas: { count: 0, hash: 'EMPTY' },
  bitacora_auditoria_udi: { count: 1, hash: MD5_D },
  support_tickets: { count: 0, hash: 'EMPTY' },
  support_messages: { count: 0, hash: 'EMPTY' },
  support_status_history: { count: 0, hash: 'EMPTY' }
};

const SNAPSHOT_JSON_INITIAL = JSON.stringify(SNAPSHOT_OBJ_INITIAL);
const SNAPSHOT_JSON_MUTATED = JSON.stringify({
  ...SNAPSHOT_OBJ_INITIAL,
  alumnos_celex: { count: 4, hash: MD5_MUT }
});

function buildFullValidNoticeStderr({ omitRegressions = [], omitExtras = [], extraLines = [] } = {}) {
  const omitRegSet = new Set(omitRegressions);
  const omitExtraSet = new Set(omitExtras);
  const lines = [];
  for (let i = 1; i <= 48; i += 1) {
    const id = String(i).padStart(2, '0');
    if (i === 34) lines.push('psql:<stdin>:600: NOTICE:  DELEGATED #34 (validado en concurrencia)');
    else lines.push(`psql:<stdin>:${i * 10}: NOTICE:  PASS #${id}`);
  }
  for (const extraId of REQUIRED_EXTRA_TESTS) {
    if (!omitExtraSet.has(extraId)) lines.push(`psql:<stdin>:700: NOTICE:  PASS ${extraId}`);
  }
  for (const regId of REQUIRED_M03_REGRESSIONS) {
    if (!omitRegSet.has(regId)) lines.push(`psql:<stdin>:800: NOTICE:  PASS ${regId}`);
  }
  for (const l of extraLines) lines.push(l);
  return lines.join('\n');
}

function makeMockGuardPass() {
  return ({ authorized }) => {
    if (!authorized) throw new Error('[EXECUTION_NOT_AUTHORIZED] Autorización expresa requerida.');
    return {
      mode: 'EXECUTION',
      expectedStage: 'POST_MIGRATION',
      localTargetVerified: true,
      dockerContext: { name: 'desktop-linux', endpoint: 'npipe:////./pipe/dockerDesktopLinuxEngine' },
      containerId: MOCK_CONTAINER_ID,
      networkIsolationStatus: 'VERIFIED',
      pendingIsolationChecks: [],
      executionPermitted: true
    };
  };
}

function makeMockFs() {
  return {
    readFileSync: (p) => {
      const s = String(p);
      if (s.includes('03_rls_least_privilege_activation.sql')) return MOCK_M03_BYTES;
      if (s.includes('run_concurrency_tests_local.mjs')) return MOCK_CONC_BYTES;
      return MOCK_SQL_BYTES;
    }
  };
}

function makeOperationSpecificSpawn({
  preSnap = { status: 0, stdout: `__SNAPSHOT__:${SNAPSHOT_JSON_INITIAL}\n`, stderr: '' },
  postSnap = { status: 0, stdout: `__SNAPSHOT__:${SNAPSHOT_JSON_INITIAL}\n`, stderr: '' },
  suiteRes = { status: 0, signal: null, error: null, stdout: 'SET\nSET\nSET\nBEGIN\nROLLBACK\n', stderr: buildFullValidNoticeStderr() },
  suiteThrows = null,
  sessionRes = { status: 0, stdout: '__REMAINING_SESSIONS__:0\n', stderr: '' },
  cleanupSessionRes = null
} = {}) {
  const calls = [];
  let snapCount = 0;
  let sessionCount = 0;

  const spawnSync = (cmd, args, opts = {}) => {
    assert.equal(cmd, 'docker', `Comando inesperado: ${cmd}`);
    const joined = args.join(' ');
    if (joined.includes('__SNAPSHOT__:')) {
      snapCount += 1;
      const op = snapCount === 1 ? 'preSnapshot' : 'postSnapshot';
      calls.push({ op, args });
      return { signal: null, error: null, ...(snapCount === 1 ? preSnap : postSnap) };
    }
    if (joined.includes('pg_stat_activity')) {
      sessionCount += 1;
      const isCleanupCheck = joined.includes('_cl_');
      calls.push({ op: isCleanupCheck ? 'cleanupSessionCheck' : 'sessionCheck', terminated: joined.includes('pg_terminate_backend'), args });
      const chosen = (isCleanupCheck && cleanupSessionRes) ? cleanupSessionRes : sessionRes;
      return { signal: null, error: null, ...chosen };
    }
    if (typeof opts.input === 'string' && opts.input.includes('SET application_name =')) {
      calls.push({ op: 'sqlSuite', args, input: opts.input });
      if (suiteThrows) throw suiteThrows;
      return suiteRes;
    }
    throw new Error(`Invocación docker/psql no esperada en mock: ${joined}`);
  };

  return { spawnSync, calls };
}

/**
 * Fábrica de mock específico por operación para el ejecutor de concurrencia (F04/F05/F07).
 */
function makeConcurrencyExecMock(runId, overrides = {}) {
  const stuA = `alu_${runId}_a`;
  const stuB = `alu_${runId}_b`;
  const calls = [];
  let barrierCall = 0;
  let worker1Call = 0;
  let worker2Call = 0;

  const execSession = async (ctx, cid, appName, sql) => {
    assert.equal(ctx, 'desktop-linux');
    assert.equal(cid, MOCK_CONTAINER_ID);
    calls.push({ appName, sqlSnippet: sql.slice(0, 90) });

    // 1. Pre-check de ocupación
    if (sql.includes('occupiedStudents')) {
      const occ = overrides.occupancy || {
        occupiedStudents: 0, occupiedUsers: 0, occupiedRoles: 0,
        occupiedTickets: 0, occupiedPreregs: 0, preExistingAuditCount: 0
      };
      return { ok: true, results: [occ], stdout: `__RESULT__:${JSON.stringify(occ)}\n`, stderr: '' };
    }

    // 2. Setup
    if (sql.includes('INSERT INTO auth.users')) {
      if (overrides.setupFail) {
        return { ok: false, timedOut: false, sqlState: '23505', results: [], stdout: '', stderr: 'ERROR:  23505: duplicate key' };
      }
      const res = { setup: true, studentA: stuA, studentB: stuB };
      return { ok: true, results: [res], stdout: `BEGIN\n__RESULT__:${JSON.stringify(res)}\nCOMMIT\n`, stderr: '' };
    }

    // 3. Coordinador de barrera
    if (appName.includes('_br_')) {
      barrierCall += 1;
      if (overrides.onBarrier) return overrides.onBarrier(barrierCall);
      const ev = { coordinatorPid: 500 + barrierCall, coordinatorAcquired: true, bothReachedBarrier: true, waitingPids: [1000 + barrierCall * 2, 1001 + barrierCall * 2], coordinatorReleased: true };
      return {
        ok: true,
        results: [{ coordinatorPid: ev.coordinatorPid, coordinatorDone: true }],
        stdout: 'DO\n__RESULT__:{"coordinatorDone":true}\n',
        stderr: `NOTICE:  __BARRIER__:${JSON.stringify(ev)}\n`
      };
    }

    // 4. Workers (escenarios 1..4)
    if (appName.includes('_w1_')) {
      worker1Call += 1;
      if (overrides.onWorker1) return overrides.onWorker1(worker1Call, stuA, stuB);
      if (worker1Call === 1) {
        const o = { pid: 1002, id: 'sop_c1', folio: 'SISAE-SOP-2026-100001', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      if (worker1Call === 2) {
        const o = { pid: 1004, id: 'sop_c2', folio: 'SISAE-SOP-2026-100002', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      if (worker1Call === 3) {
        const o = { pid: 1006, id: 'sop_c3a', folio: 'SISAE-SOP-2026-100003', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      const o = { pid: 1008, id: 'req_c4', folio: 'SISAE-CELEX-2026-ABC234' };
      return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
    }

    if (appName.includes('_w2_')) {
      worker2Call += 1;
      if (overrides.onWorker2) return overrides.onWorker2(worker2Call, stuA, stuB);
      if (worker2Call === 1) {
        const o = { pid: 1003, id: 'sop_c1', folio: 'SISAE-SOP-2026-100001', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      if (worker2Call === 2) {
        return { ok: false, timedOut: false, sqlState: '23505', results: [], stdout: '', stderr: 'ERROR:  23505: Conflicto de idempotencia' };
      }
      if (worker2Call === 3) {
        const o = { pid: 1007, id: 'sop_c3b', folio: 'SISAE-SOP-2026-100004', student_id: stuB };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      return { ok: false, timedOut: false, sqlState: '23505', results: [], stdout: '', stderr: 'ERROR:  23505: Ya existe una solicitud activa' };
    }

    // 5. Verificaciones persistidas (appNames.verify)
    if (appName.includes('_vr_')) {
      if (sql.includes('ticketsA')) {
        const o = overrides.persist3 || { ticketsA: 1, ticketsB: 1 };
        return { ok: true, results: [o], stdout: `__RESULT__:${JSON.stringify(o)}\n`, stderr: '' };
      }
      if (sql.includes('activeRequests')) {
        const o = overrides.persist4 || { activeRequests: 1, matchedIdentity: 1 };
        return { ok: true, results: [o], stdout: `__RESULT__:${JSON.stringify(o)}\n`, stderr: '' };
      }
      if (sql.includes('idem_') && sql.includes('_same')) {
        const o = overrides.persist1 || { tickets: 1, messages: 1, history: 1 };
        return { ok: true, results: [o], stdout: `__RESULT__:${JSON.stringify(o)}\n`, stderr: '' };
      }
      const o = overrides.persist2 || { tickets: 1, messages: 1, history: 1 };
      return { ok: true, results: [o], stdout: `__RESULT__:${JSON.stringify(o)}\n`, stderr: '' };
    }

    // 6. Limpieza (appNames.cleanup)
    if (appName.includes('_cl_')) {
      const counts = overrides.cleanupCounts || {
        tickets: 0, messages: 0, history: 0, preregistrations: 0,
        roles: 0, students: 0, authUsers: 0, auditLogs: 0
      };
      return { ok: true, results: [counts], stdout: `BEGIN\n__RESULT__:${JSON.stringify(counts)}\nCOMMIT\n`, stderr: '' };
    }

    throw new Error(`Sesión inesperada en mock de concurrencia: ${appName}`);
  };

  return { execSession, calls };
}

// ======================= BLOQUE A: PARSER CONCURRENCIA Y VALIDACIONES F04 =======================

await runScenario('F07-01 JSON concurrente inválido', () => {
  check(() => assert.throws(() => parseStructuredPsqlOutput('__RESULT__:{bad json'), /INVALID_STRUCTURED_JSON/));
  check(() => assert.throws(() => parseStructuredPsqlOutput('__RESULT__:[1,2,3]'), /INVALID_STRUCTURED_JSON/));
});

await runScenario('F07-02 Campos obligatorios ausentes o nulos', () => {
  const res = { ok: true, stdout: 'BEGIN\nCOMMIT\n', results: [{ pid: 101, id: null, folio: 'F-1' }] };
  check(() => assert.throws(
    () => validateStructuredSessionResult(res, { requiredFields: ['pid', 'id', 'folio'] }),
    /MISSING_REQUIRED_FIELD.*id/
  ));
});

await runScenario('F07-03 Tipos incorrectos en resultado estructurado', () => {
  const res = { ok: true, stdout: 'BEGIN\nCOMMIT\n', results: [{ pid: '101', id: 'sop_1', folio: 'F-1' }] };
  check(() => assert.throws(
    () => validateStructuredSessionResult(res, { requiredFields: ['pid'], fieldTypes: { pid: 'integer' } }),
    /INVALID_FIELD_TYPE.*pid/
  ));
});

await runScenario('F07-04 Resultados duplicados o cardinalidad incorrecta', () => {
  const res = { ok: true, stdout: 'BEGIN\nCOMMIT\n', results: [{ pid: 1 }, { pid: 2 }] };
  check(() => assert.throws(
    () => validateStructuredSessionResult(res, { expectedCount: 1 }),
    /RESULT_CARDINALITY_MISMATCH/
  ));
});

// ======================= BLOQUE B: PARSER SECUENCIAL, SESIONES E INSTANTÁNEAS F03 =======================

await runScenario('F07-05 BEGIN y ROLLBACK en orden incorrecto', () => {
  const r = parseSecurityTestOutput('ROLLBACK\nBEGIN\n', buildFullValidNoticeStderr(), 0);
  check(() => assert.equal(r.rollbackObserved, false));
  check(() => assert.equal(r.sequentialSuitePassed, false));
});

await runScenario('F07-06 BEGIN o ROLLBACK duplicados', () => {
  const dupBegin = parseSecurityTestOutput('BEGIN\nBEGIN\nROLLBACK\n', buildFullValidNoticeStderr(), 0);
  const dupRoll = parseSecurityTestOutput('BEGIN\nROLLBACK\nROLLBACK\n', buildFullValidNoticeStderr(), 0);
  check(() => assert.equal(dupBegin.rollbackObserved, false));
  check(() => assert.equal(dupRoll.rollbackObserved, false));
  check(() => assert.equal(dupBegin.sequentialSuitePassed, false));
  check(() => assert.equal(dupRoll.sequentialSuitePassed, false));
});

await runScenario('F07-07 Mensajes PASS/DELEGATED malformados rechazados', () => {
  const r1 = parseSecurityTestOutput('BEGIN\nROLLBACK\n', buildFullValidNoticeStderr({ extraLines: ['NOTICE:  PASS #1'] }), 0);
  const r2 = parseSecurityTestOutput('BEGIN\nROLLBACK\n', buildFullValidNoticeStderr({ extraLines: ['NOTICE:  PASS #01 basura_extra'] }), 0);
  const r3 = parseSecurityTestOutput('BEGIN\nROLLBACK\n', buildFullValidNoticeStderr({ extraLines: ['NOTICE:  PASS M03-R1'] }), 0);
  check(() => assert.ok(r1.anomalies.some((a) => a.includes('MALFORMED_RESULT_LINE'))));
  check(() => assert.ok(r2.anomalies.some((a) => a.includes('MALFORMED_RESULT_LINE'))));
  check(() => assert.ok(r3.anomalies.some((a) => a.includes('MALFORMED_RESULT_LINE'))));
  check(() => assert.equal(r1.sequentialSuitePassed, false));
});

await runScenario('F07-08 Marcadores de sesiones ausentes, duplicados o inválidos (sin fallback numérico)', () => {
  const missingMarker = cancelScopedPostgresSessions('desktop-linux', MOCK_CONTAINER_ID, 'sisae_sec_t1', () => ({ status: 0, stdout: '0\n', stderr: '' }));
  const dupMarker = cancelScopedPostgresSessions('desktop-linux', MOCK_CONTAINER_ID, 'sisae_sec_t1', () => ({ status: 0, stdout: '__REMAINING_SESSIONS__:0\n__REMAINING_SESSIONS__:0\n', stderr: '' }));
  const negMarker = cancelScopedPostgresSessions('desktop-linux', MOCK_CONTAINER_ID, 'sisae_sec_t1', () => ({ status: 0, stdout: '__REMAINING_SESSIONS__:-1\n', stderr: '' }));
  check(() => assert.equal(missingMarker.ok, false));
  check(() => assert.equal(dupMarker.ok, false));
  check(() => assert.equal(negMarker.ok, false));
});

await runScenario('F07-09 Instantáneas incompletas (faltan tablas o hash inválido)', () => {
  const incompleteObj = { ...SNAPSHOT_OBJ_INITIAL };
  delete incompleteObj.support_status_history;
  const rMissing = captureSandboxStateSnapshot('desktop-linux', MOCK_CONTAINER_ID, () => ({
    status: 0, stdout: `__SNAPSHOT__:${JSON.stringify(incompleteObj)}\n`, stderr: ''
  }));
  const badHashObj = { ...SNAPSHOT_OBJ_INITIAL, alumnos_celex: { count: 4, hash: 'not-md5' } };
  const rBadHash = captureSandboxStateSnapshot('desktop-linux', MOCK_CONTAINER_ID, () => ({
    status: 0, stdout: `__SNAPSHOT__:${JSON.stringify(badHashObj)}\n`, stderr: ''
  }));
  check(() => assert.equal(rMissing.ok, false));
  check(() => assert.ok(rMissing.error.includes('SNAPSHOT_TABLES_MISMATCH')));
  check(() => assert.equal(rBadHash.ok, false));
  check(() => assert.ok(rBadHash.error.includes('SNAPSHOT_HASH_INVALID')));
});

await runScenario('F07-10 Excepciones inesperadas durante ejecución ejecutan finally (sesiones + postSnapshot)', () => {
  const excMock = makeOperationSpecificSpawn({ suiteThrows: new Error('DOCKER_PIPE_CRASH') });
  const res = runSecuritySuiteLocal(
    {
      authorized: true, batchId: 'BATCH_01', runId: 'sec_exc_01', sqlPath: 'C:\\Mock\\suite.sql',
      expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE
    },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: excMock.spawnSync }
  );
  check(() => assert.equal(res.sequentialSuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('DOCKER_PIPE_CRASH'))));
  check(() => assert.deepEqual(excMock.calls.map((c) => c.op), ['preSnapshot', 'sqlSuite', 'sessionCheck', 'postSnapshot']));
  check(() => assert.equal(excMock.calls[2].terminated, true));
});

await runScenario('F07-11 Huellas obligatorias o evidencia de migración aplicada ausentes antes de ejecutar', async () => {
  const spyMock = makeOperationSpecificSpawn();
  check(() => assert.throws(
    () => runSecuritySuiteLocal(
      { authorized: true, batchId: 'BATCH_01', runId: 'sec_nohash' },
      { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: spyMock.spawnSync }
    ),
    /EXPECTED_HASHES_MISSING/
  ));
  check(() => assert.throws(
    () => runSecuritySuiteLocal(
      { authorized: true, batchId: 'BATCH_01', runId: 'sec_noev', expectedHashes: VALID_EXPECTED_HASHES },
      { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: spyMock.spawnSync }
    ),
    /APPLIED_MIGRATION_EVIDENCE_MISSING/
  ));
  check(() => assert.equal(spyMock.calls.length, 0, 'No debe ejecutar ningún SQL si faltan huellas o evidencia de migración'));
  await assert.rejects(
    () => runConcurrencySuite(
      { authorized: true, batchId: 'BATCH_01', runId: 'run_nohash' },
      { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: spyMock.spawnSync }
    ),
    /EXPECTED_HASHES_MISSING/
  );
  assertionCount += 1;
});

// ======================= BLOQUE C: CONCURRENCIA REAL Y LIMPIEZA SEGURA F04/F05 =======================

await runScenario('F07-12 Barrera no adquirida falla el escenario', async () => {
  const runId = 'run_f12';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onBarrier: () => ({ ok: false, results: [], stdout: '', stderr: 'ERROR:  P0001: BARRIER_LOCK_NOT_ACQUIRED' })
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('BARRIER_COORDINATOR_FAILED'))));
});

await runScenario('F07-13 Llegada tardía de una sesión (BARRIER_WAITERS_TIMEOUT)', async () => {
  const runId = 'run_f13';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onBarrier: () => ({ ok: false, results: [], stdout: '', stderr: 'ERROR:  P0001: BARRIER_WAITERS_TIMEOUT (waiters=1)' })
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('BARRIER_WAITERS_TIMEOUT'))));
});

await runScenario('F07-14 Ausencia de solapamiento verificable (waitingPids duplicado o bothReachedBarrier=false)', async () => {
  const runId = 'run_f14';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onBarrier: () => ({
      ok: true, results: [], stdout: 'DO\n',
      stderr: 'NOTICE:  __BARRIER__:{"coordinatorAcquired":true,"bothReachedBarrier":false,"waitingPids":[100,100],"coordinatorReleased":true}\n'
    })
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('CONCURRENCY_OVERLAP_NOT_PROVEN'))));
});

await runScenario('F07-15 Fallo de la sesión coordinadora aborta concurrencia', async () => {
  const runId = 'run_f15';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onBarrier: () => ({ ok: false, results: [], stdout: '', stderr: 'FATAL: connection closed' })
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('BARRIER_COORDINATOR_FAILED'))));
});

await runScenario('F07-16 SQLSTATE incorrecto en escenario negativo (42501 en vez de 23505)', async () => {
  const runId = 'run_f16';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onWorker2: (call, stuA) => {
      if (call === 1) {
        const o = { pid: 1003, id: 'sop_c1', folio: 'SISAE-SOP-2026-100001', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      return { ok: false, timedOut: false, sqlState: '42501', results: [], stdout: '', stderr: 'ERROR:  42501: permission denied' };
    }
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('SCENARIO_2_WRONG_REJECTION'))));
});

await runScenario('F07-17 Timeout presentado como rechazo funcional nunca aprueba', async () => {
  const runId = 'run_f17';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onWorker2: (call, stuA) => {
      if (call === 1) {
        const o = { pid: 1003, id: 'sop_c1', folio: 'SISAE-SOP-2026-100001', student_id: stuA };
        return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
      }
      return { ok: false, timedOut: true, sqlState: '57014', results: [], stdout: '', stderr: 'ERROR:  57014: canceling statement due to statement timeout' };
    }
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('SCENARIO_2_WRONG_REJECTION'))));
});

await runScenario('F07-18 Duplicados persistidos detectados antes de limpiar', async () => {
  const runId = 'run_f18';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, { persist1: { tickets: 2, messages: 2, history: 2 } });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('SCENARIO_1_PERSISTED_DUPLICATES'))));
});

await runScenario('F07-19 Propietario incorrecto en resultado de trabajador', async () => {
  const runId = 'run_f19';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    onWorker1: () => {
      const o = { pid: 1002, id: 'sop_c1', folio: 'SISAE-SOP-2026-100001', student_id: 'alu_AJENO' };
      return { ok: true, results: [o], stdout: `BEGIN\n__RESULT__:${JSON.stringify(o)}\nCOMMIT\n`, stderr: '' };
    }
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('OWNER_MISMATCH'))));
});

await runScenario('F07-20 y F07-22 Identificador ocupado / protección de registros preexistentes aborta sin DELETE', async () => {
  const runId = 'run_f20';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    occupancy: { occupiedStudents: 1, occupiedUsers: 0, occupiedRoles: 0, occupiedTickets: 0, occupiedPreregs: 0, preExistingAuditCount: 1 }
  });
  await assert.rejects(
    () => runConcurrencySuite(
      { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
      { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
    ),
    /RUN_IDENTIFIERS_ALREADY_OCCUPIED/
  );
  assertionCount += 1;
  check(() => assert.equal(cm.calls.some((c) => c.appName.includes('_cl_')), false, 'No debe ejecutar DELETE sobre registros preexistentes'));
});

await runScenario('F07-21 Fallo parcial de preparación ejecuta cierre de sesiones, limpieza acotada y postSnapshot', async () => {
  const runId = 'run_f21';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, { setupFail: true });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.concurrencySuitePassed, false));
  check(() => assert.equal(res.cleanupVerified, true));
  check(() => assert.ok(cm.calls.some((c) => c.appName.includes('_cl_'))));
});

await runScenario('F07-23 Sesiones residuales de limpieza invalidan cleanupVerified', async () => {
  const runId = 'run_f23';
  const sp = makeOperationSpecificSpawn({
    cleanupSessionRes: { status: 0, stdout: '__REMAINING_SESSIONS__:1\n', stderr: '' }
  });
  const cm = makeConcurrencyExecMock(runId);
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.cleanupSessionCheck.ok, false));
  check(() => assert.equal(res.cleanupVerified, false));
  check(() => assert.equal(res.concurrencySuitePassed, false));
});

await runScenario('F07-24 Registros residuales en tablas distintas de tickets/alumnos (roles y auditLogs)', async () => {
  const runId = 'run_f24';
  const sp = makeOperationSpecificSpawn();
  const cm = makeConcurrencyExecMock(runId, {
    cleanupCounts: { tickets: 0, messages: 0, history: 0, preregistrations: 0, roles: 1, students: 0, authUsers: 0, auditLogs: 1 }
  });
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.cleanupVerified, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('CLEANUP_RESIDUALS_FOUND'))));
});

await runScenario('F07-25 Cambios persistidos no autorizados en concurrencia detectados por postSnapshot', async () => {
  const runId = 'run_f25';
  const sp = makeOperationSpecificSpawn({ postSnap: { status: 0, stdout: `__SNAPSHOT__:${SNAPSHOT_JSON_MUTATED}\n`, stderr: '' } });
  const cm = makeConcurrencyExecMock(runId);
  const res = await runConcurrencySuite(
    { authorized: true, batchId: 'BATCH_01', runId, expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE },
    { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: sp.spawnSync, execSession: cm.execSession }
  );
  check(() => assert.equal(res.stateUnchanged, false));
  check(() => assert.equal(res.cleanupVerified, false));
  check(() => assert.ok(res.errors.some((e) => e.includes('UNEXPECTED_PERSISTED_MUTATION'))));
});

// ======================= BLOQUE D: EXTRA AUSENTE + CONSOLIDACIÓN F06 =======================

await runScenario('F07-26 Prueba EXTRA obligatoria ausente rechazada en parser', () => {
  const r = parseSecurityTestOutput('BEGIN\nROLLBACK\n', buildFullValidNoticeStderr({ omitExtras: ['EXTRA-C08-ATOMIC-ROLLBACK'] }), 0);
  check(() => assert.equal(r.sequentialSuitePassed, false));
  check(() => assert.ok(r.rejectionReasons.some((x) => x.includes('EXTRA-C08-ATOMIC-ROLLBACK'))));
});

// Ejecutar ambos ejecutores simulados exitosamente para probar F07-27 y F07-28 con objetos producidos realmente por los ejecutores
const okSecSpawn = makeOperationSpecificSpawn();
const realSimSecRes = runSecuritySuiteLocal(
  {
    authorized: true, batchId: 'BATCH_FINAL_01', runId: 'sec_ok_01', sqlPath: 'C:\\Mock\\suite.sql',
    expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE
  },
  { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: okSecSpawn.spawnSync }
);

const okConcSpawn = makeOperationSpecificSpawn();
const okConcExec = makeConcurrencyExecMock('run_ok_01');
const realSimConcRes = await runConcurrencySuite(
  {
    authorized: true, batchId: 'BATCH_FINAL_01', runId: 'run_ok_01',
    expectedHashes: VALID_EXPECTED_HASHES, appliedMigrationEvidence: VALID_APPLIED_MIGRATION_EVIDENCE
  },
  { verifySandboxGuard: makeMockGuardPass(), fs: makeMockFs(), spawnSync: okConcSpawn.spawnSync, execSession: okConcExec.execSession }
);

await runScenario('F07-27 Consolidación con indicadores globales positivos pero evidencia individual incompleta', () => {
  // Caso A: Falta evidencia de barrera aunque concurrencySuitePassed=true y satisfiedDelegatedCriteria=['34']
  const fakeNoBarrier = {
    ...realSimConcRes,
    scenarios: {
      ...realSimConcRes.scenarios,
      sameIdemSamePayload: { ...realSimConcRes.scenarios.sameIdemSamePayload, overlapVerified: false }
    }
  };
  const cA = consolidateBlockAResults(realSimSecRes, fakeNoBarrier, VALID_EXPECTED_HASHES);
  check(() => assert.equal(cA.blockAFullyApproved, false));
  check(() => assert.ok(cA.reasons.some((r) => r.includes('barrera/solapamiento'))));

  // Caso B: Falta 1 prueba EXTRA obligatoria aunque sequentialSuitePassed=true
  const fakeMissingExtra = {
    ...realSimSecRes,
    extras: realSimSecRes.extras.filter((e) => e.id !== 'EXTRA-C03-RANGE')
  };
  const cB = consolidateBlockAResults(fakeMissingExtra, realSimConcRes, VALID_EXPECTED_HASHES);
  check(() => assert.equal(cB.blockAFullyApproved, false));
  check(() => assert.ok(cB.reasons.some((r) => r.includes('EXTRA-C03-RANGE'))));

  // Caso C: Falta evidencia de migración aplicada
  const fakeNoApplied = {
    ...realSimSecRes,
    executionMetadata: { ...realSimSecRes.executionMetadata, appliedMigrationEvidence: null }
  };
  const cC = consolidateBlockAResults(fakeNoApplied, realSimConcRes, VALID_EXPECTED_HASHES);
  check(() => assert.equal(cC.blockAFullyApproved, false));
  check(() => assert.ok(cC.reasons.some((r) => r.includes('migración aplicada'))));
});

await runScenario('F07-28 Consolidación válida con evidencia completa de ambos ejecutores', () => {
  check(() => assert.equal(realSimSecRes.sequentialSuitePassed, true));
  check(() => assert.equal(realSimConcRes.concurrencySuitePassed, true));
  const cons = consolidateBlockAResults(realSimSecRes, realSimConcRes, VALID_EXPECTED_HASHES);
  check(() => assert.equal(cons.blockAFullyApproved, true, `Rechazada inesperadamente: ${cons.reasons.join('; ')}`));
  check(() => assert.equal(cons.approvedTotal, 48));
  check(() => assert.equal(cons.regressionsApproved, 7));
  check(() => assert.equal(cons.extrasApproved, REQUIRED_EXTRA_TESTS.length));
  check(() => assert.deepEqual(cons.delegatedPending, []));
  check(() => assert.deepEqual(cons.reasons, []));
});

// ======================= BLOQUE E: REGRESIONES CONSERVADAS A.3 / C08 =======================

await runScenario('Conservadas: rutas especiales, IDs inválidos, env heredada, overrides y prep runner', async () => {
  const spPath = resolveSqlPath('file:///C:/Users/Test%20User/Proyecto%20%231%20%28CELEX%29/supabase/tests/run_security_tests_local.mjs');
  check(() => assert.ok(spPath.includes('Test User') && spPath.includes('Proyecto #1 (CELEX)') && path.basename(spPath) === 'phase_17_4_2_2_A_security_tests.sql'));
  check(() => assert.throws(() => validateRunId("bad'; DROP TABLE"), /INVALID_RUN_ID/));
  check(() => assert.throws(() => validateApplicationName('sisae_' + 'x'.repeat(60)), /INVALID_APPLICATION_NAME/));
  check(() => assert.throws(() => runSecuritySuiteLocal({ authorized: true, allowPartialIsolationOverride: true }), /OVERRIDE_FORBIDDEN/));
  await assert.rejects(() => runConcurrencySuite({ authorized: true, allowPartialIsolationOverride: true }), /OVERRIDE_FORBIDDEN/);
  assertionCount += 1;

  const prevEnv = process.env.SISAE_SANDBOX_AUTHORIZED;
  try {
    process.env.SISAE_SANDBOX_AUTHORIZED = 'YES';
    check(() => assert.throws(() => runSecuritySuiteLocal({ runId: 'sec_env1' }, { verifySandboxGuard: makeMockGuardPass() }), /EXECUTION_NOT_AUTHORIZED/));
    await assert.rejects(() => runConcurrencySuite({ runId: 'run_env1' }, { verifySandboxGuard: makeMockGuardPass() }), /EXECUTION_NOT_AUTHORIZED/);
    assertionCount += 1;
  } finally {
    if (prevEnv === undefined) delete process.env.SISAE_SANDBOX_AUTHORIZED;
    else process.env.SISAE_SANDBOX_AUTHORIZED = prevEnv;
  }

  const prepStages = [];
  const prepOk = runPrepareAndMigrateLocal(
    { authorized: true, step: 'base-schema', sandboxDir: 'C:\\Mock\\SISAE-Sandbox' },
    {
      verifySandboxGuard: ({ mode, expectedStage }) => {
        prepStages.push(`${mode}:${expectedStage}`);
        return {
          mode, expectedStage,
          dockerContext: { name: 'desktop-linux', endpoint: 'npipe:////./pipe/dockerDesktopLinuxEngine' },
          containerId: MOCK_CONTAINER_ID,
          pgIdentity: { publicTableCount: expectedStage === 'EMPTY_PUBLIC' ? 0 : 6 },
          networkIsolationStatus: 'VERIFIED',
          executionPermitted: mode === 'EXECUTION'
        };
      },
      fs: { readFileSync: () => 'BEGIN; COMMIT;' },
      spawnSync: () => ({ status: 0, signal: null, error: null, stdout: '', stderr: '' })
    }
  );
  check(() => assert.equal(prepOk.ok, true));
  check(() => assert.deepEqual(prepStages, ['EXECUTION:EMPTY_PUBLIC', 'DIAGNOSTIC:BASE_SCHEMA_EMPTY_DATA']));
});

console.log(`ALL ${scenarioCount} SCENARIOS (${assertionCount} ASSERTIONS) IN RUNNER/CONCURRENCY/CONSOLIDATION UNIT TESTS PASSED`);
