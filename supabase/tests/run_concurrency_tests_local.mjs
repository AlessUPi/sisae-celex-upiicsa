// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN (FASE 17.4.2.2-A.4.4.4 — BLOQUES F04 Y F05)
// ARNÉS DE CONCURRENCIA REAL CON BARRERA VERIFICABLE, SQLSTATE EXACTO,
// VERIFICACIÓN PERSISTIDA Y LIMPIEZA ACOTADA SIN BORRADOS AMPLIOS
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { verifySandboxGuard, EXPECTED_PG_DATABASE, EXPECTED_PG_USER } from './verify_sandbox_guard.mjs';
import {
  cancelScopedPostgresSessions,
  captureSandboxStateSnapshot,
  validateRunId,
  buildApplicationName,
  validateApplicationName,
  readFileWithRawSha256,
  resolveMigration03Path,
  validateAppliedMigrationEvidence
} from './run_security_tests_local.mjs';

const execFileAsync = promisify(execFile);
const SHA256_HEX_PATTERN = /^[0-9A-F]{64}$/;

/**
 * Analiza estrictamente líneas __RESULT__:{...} (CON-F03).
 * Falla explícitamente ante JSON inválido; nunca ignora datos corruptos.
 */
export function parseStructuredPsqlOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results = [];
  for (const line of lines) {
    if (line.startsWith('__RESULT__:')) {
      const jsonStr = line.slice('__RESULT__:'.length);
      try {
        const parsed = JSON.parse(jsonStr);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('El resultado estructurado debe ser un objeto JSON.');
        }
        results.push(parsed);
      } catch (err) {
        throw new Error(`[INVALID_STRUCTURED_JSON] ${err.message} (raw=${jsonStr.slice(0, 120)})`);
      }
    }
  }
  return results;
}

/**
 * Extrae el SQLSTATE exacto de 5 caracteres desde la salida verbose de PostgreSQL (CON-F02).
 */
export function extractSqlState(stderr = '') {
  const text = String(stderr || '');
  const m = text.match(/\b(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/);
  return m ? m[1] : null;
}

export function classifySessionFailure(sessionRes) {
  const stderr = String(sessionRes?.stderr || '');
  const sqlState = sessionRes?.sqlState ?? extractSqlState(stderr);
  const timedOut = Boolean(
    sessionRes?.timedOut ||
    sqlState === '57014' ||
    /statement timeout|lock timeout|ETIMEDOUT/i.test(stderr)
  );
  const connectionError = Boolean(
    /connection refused|could not connect|terminating connection|server closed the connection/i.test(stderr)
  );
  const syntaxError = Boolean(sqlState === '42601' || /syntax error/i.test(stderr));
  return { sqlState, timedOut, connectionError, syntaxError };
}

export function hasCommitMarker(stdout = '') {
  return String(stdout || '').split(/\r?\n/).map((l) => l.trim()).includes('COMMIT');
}

/**
 * Valida cardinalidad exacta, tipos, campos obligatorios, propietario y COMMIT (CON-F03).
 */
export function validateStructuredSessionResult(sessionRes, {
  expectedCount = 1,
  requireCommit = true,
  requiredFields = [],
  fieldTypes = {},
  expectedOwner = null
} = {}) {
  if (!sessionRes || sessionRes.ok !== true) {
    throw new Error(`[SESSION_FAILED] Sesión falló: ${String(sessionRes?.stderr || 'sin detalle')}`);
  }
  if (requireCommit && !hasCommitMarker(sessionRes.stdout)) {
    throw new Error('[TRANSACTION_COMMIT_MISSING] La sesión exitosa no reportó COMMIT en stdout.');
  }
  const results = Array.isArray(sessionRes.results) ? sessionRes.results : [];
  if (results.length !== expectedCount) {
    throw new Error(`[RESULT_CARDINALITY_MISMATCH] Se esperaban ${expectedCount} resultados estructurados, obtenidos ${results.length}.`);
  }
  const first = results[0];
  for (const field of requiredFields) {
    if (first[field] === undefined || first[field] === null || first[field] === '') {
      throw new Error(`[MISSING_REQUIRED_FIELD] Campo obligatorio ausente o nulo: ${field}`);
    }
  }
  for (const [field, expectedType] of Object.entries(fieldTypes)) {
    if (expectedType === 'integer') {
      if (typeof first[field] !== 'number' || !Number.isInteger(first[field])) {
        throw new Error(`[INVALID_FIELD_TYPE] Campo '${field}' debe ser entero, recibido: ${typeof first[field]} (${String(first[field])})`);
      }
    } else if (typeof first[field] !== expectedType) {
      throw new Error(`[INVALID_FIELD_TYPE] Campo '${field}' debe ser ${expectedType}, recibido: ${typeof first[field]}`);
    }
  }
  if (expectedOwner !== null && first.student_id !== expectedOwner) {
    throw new Error(`[OWNER_MISMATCH] Propietario esperado '${expectedOwner}', recibido '${String(first.student_id)}'.`);
  }
  return first;
}

async function defaultExecPsqlSession(dockerContextName, containerId, applicationName, sql, timeoutMs = 15_000) {
  const validApp = validateApplicationName(applicationName);
  const fullSql = [
    '\\set VERBOSITY verbose',
    `SET application_name = '${validApp}';`,
    "SET statement_timeout = '10s';",
    "SET lock_timeout = '5s';",
    sql
  ].join('\n');

  try {
    const sessionPromise = execFileAsync(
      'docker',
      [
        '--context', dockerContextName,
        'exec', '-i', containerId,
        'psql', '-h', '127.0.0.1', '-p', '5432', '-U', EXPECTED_PG_USER, '-d', EXPECTED_PG_DATABASE,
        '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A'
      ],
      { encoding: 'utf8', timeout: timeoutMs }
    );
    sessionPromise.child.stdin.on('error', (err) => {
  sessionPromise.child.kill();
});
sessionPromise.child.stdin.end(fullSql);
const { stdout, stderr } = await sessionPromise;
const results = parseStructuredPsqlOutput(stdout);
    return { ok: true, timedOut: false, sqlState: null, results, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const stdout = String(err.stdout || '').trim();
    const stderr = String(err.stderr || err.message || '').trim();
    let results = [];
    try {
      results = parseStructuredPsqlOutput(stdout);
    } catch {
      results = [];
    }
    const sqlState = extractSqlState(stderr);
    return {
      ok: false,
      timedOut: Boolean(err.killed || err.code === 'ETIMEDOUT' || sqlState === '57014'),
      sqlState,
      results,
      stdout,
      stderr
    };
  }
}

/**
 * Coordina dos trabajadores concurrentes mediante barrera verificable en pg_locks (CON-F01).
 * No confía en tiempos fijos ni en dos PID distintos sin demostrar que ambos esperaron en la barrera.
 */
export async function runCoordinatedBarrierPair({
  execSession,
  dockerContextName,
  containerId,
  barrierApp,
  worker1App,
  worker2App,
  barrierKey,
  sql1,
  sql2
}) {
  // Sesión coordinadora: adquiere pg_advisory_lock, espera a que AMBOS workers aparezcan
  // esperando en pg_locks (granted = FALSE) con application_name exacto, y luego libera.
  const coordinatorSql = `
    DO $$
    DECLARE
      v_acquired BOOLEAN := FALSE;
      v_wait_pids INT[] := ARRAY[]::INT[];
      v_deadline TIMESTAMPTZ := clock_timestamp() + INTERVAL '6 seconds';
      v_payload TEXT;
    BEGIN
      v_acquired := pg_catalog.pg_try_advisory_lock(${barrierKey});
      IF v_acquired IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'BARRIER_LOCK_NOT_ACQUIRED' USING ERRCODE = 'P0001';
      END IF;

      LOOP
        PERFORM pg_catalog.pg_stat_clear_snapshot();
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT a.pid ORDER BY a.pid), ARRAY[]::INT[])
          INTO v_wait_pids
        FROM pg_catalog.pg_locks l
        JOIN pg_catalog.pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory'
          AND l.granted = FALSE
          AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
          AND l.classid = 0::oid
          AND l.objid = ${barrierKey}::oid
          AND l.objsubid = 1
          AND l.mode = 'ShareLock'
          AND a.application_name IN ('${worker1App}', '${worker2App}');

        EXIT WHEN COALESCE(pg_catalog.array_length(v_wait_pids, 1), 0) = 2;
        IF clock_timestamp() >= v_deadline THEN
          PERFORM pg_catalog.pg_advisory_unlock(${barrierKey});
          RAISE EXCEPTION 'BARRIER_WAITERS_TIMEOUT (waiters=%)', COALESCE(pg_catalog.array_length(v_wait_pids, 1), 0) USING ERRCODE = 'P0001';
        END IF;
        PERFORM pg_catalog.pg_sleep(0.05);
      END LOOP;

      IF pg_catalog.pg_advisory_unlock(${barrierKey}) IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'BARRIER_UNLOCK_FAILED';
      END IF;
      v_payload := pg_catalog.jsonb_build_object(
        'coordinatorPid', pg_catalog.pg_backend_pid(),
        'coordinatorAcquired', TRUE,
        'bothReachedBarrier', TRUE,
        'waitingPids', to_jsonb(v_wait_pids),
        'coordinatorReleased', TRUE
      )::TEXT;
      RAISE NOTICE '__BARRIER__:%', v_payload;
    END;
    $$;
    SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
      'coordinatorPid', pg_catalog.pg_backend_pid(),
      'coordinatorDone', TRUE
    )::TEXT;
  `;

  const wrapWorker = (body) => `
    SELECT pg_catalog.pg_advisory_lock_shared(${barrierKey});
    SELECT pg_catalog.pg_advisory_unlock_shared(${barrierKey});
    ${body}
  `;

  // Start coordinator first; observe its exact granted lock before launching workers.
  const coordinatorPromise = Promise.resolve().then(() =>
    execSession(dockerContextName, containerId, barrierApp, coordinatorSql, 15_000)
  ).then(result => ({ result }), error => ({ error }));
  let coordinatorFinished = false;
  void coordinatorPromise.then(() => { coordinatorFinished = true; });
  const deadline = Date.now() + 4_000;
  let ready = false;
  try {
    while (!coordinatorFinished && Date.now() < deadline) {
      const probe = await execSession(dockerContextName, containerId, barrierApp, `
        SELECT '__RESULT__:' || jsonb_build_object('holders', COUNT(*))::TEXT
        FROM pg_catalog.pg_locks l
        JOIN pg_catalog.pg_stat_activity a ON a.pid = l.pid
        WHERE l.locktype = 'advisory' AND l.granted
          AND l.mode = 'ExclusiveLock' AND l.objsubid = 1
          AND l.classid = 0::oid AND l.objid = ${barrierKey}::oid
          AND l.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
          AND a.application_name = '${barrierApp}';
      `, 2_000);
      const evidence = validateStructuredSessionResult(probe, {
        requireCommit: false, requiredFields: ['holders'], fieldTypes: { holders: 'integer' }
      });
      if (evidence.holders === 1 && !coordinatorFinished) { ready = true; break; }
      if (evidence.holders !== 0) throw new Error('[BARRIER_HOLDER_INVALID]');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!ready) throw new Error('[BARRIER_READINESS_NOT_VERIFIED]');
  } catch (error) {
    await coordinatorPromise;
    throw error;
  }
  const settled = await Promise.allSettled([
    coordinatorPromise,
    Promise.resolve().then(() => execSession(dockerContextName, containerId, worker1App, wrapWorker(sql1), 15_000)),
    Promise.resolve().then(() => execSession(dockerContextName, containerId, worker2App, wrapWorker(sql2), 15_000))
  ]);
  for (const entry of settled) if (entry.status === 'rejected') throw entry.reason;
  const coordinatorOutcome = settled[0].value;
  if (coordinatorOutcome.error) throw coordinatorOutcome.error;
  const coordRes = coordinatorOutcome.result;
  const w1 = settled[1].value;
  const w2 = settled[2].value;

  if (!coordRes || coordRes.ok !== true) {
    throw new Error(`[BARRIER_COORDINATOR_FAILED] Coordinador de barrera falló: ${String(coordRes?.stderr || 'sin detalle')}`);
  }

  // Extraer evidencia verificada del coordinador (ya sea por __RESULT__ o NOTICE __BARRIER__:)
  let barrierEvidence = null;
  const barNotice = String(coordRes.stderr || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l.includes('__BARRIER__:'));
  if (barNotice) {
    const idx = barNotice.indexOf('__BARRIER__:');
    barrierEvidence = JSON.parse(barNotice.slice(idx + '__BARRIER__:'.length));
  } else if (Array.isArray(coordRes.results) && coordRes.results.length > 0 && coordRes.results[0].coordinatorAcquired !== undefined) {
    barrierEvidence = coordRes.results[0];
  }

  if (
    !barrierEvidence ||
    barrierEvidence.coordinatorAcquired !== true ||
    barrierEvidence.bothReachedBarrier !== true ||
    barrierEvidence.coordinatorReleased !== true ||
    !Array.isArray(barrierEvidence.waitingPids) ||
    barrierEvidence.waitingPids.length !== 2 ||
    !Number.isInteger(barrierEvidence.waitingPids[0]) ||
    !Number.isInteger(barrierEvidence.waitingPids[1]) ||
    barrierEvidence.waitingPids[0] === barrierEvidence.waitingPids[1]
  ) {
    throw new Error(`[CONCURRENCY_OVERLAP_NOT_PROVEN] Evidencia de barrera incompleta o sin solapamiento verificable: ${JSON.stringify(barrierEvidence)}`);
  }

  return { barrierEvidence, w1, w2 };
}

export async function runConcurrencySuite(options = {}, deps = {}) {
  if (options.allowPartialIsolationOverride !== undefined) {
    throw new Error('[OVERRIDE_FORBIDDEN] allowPartialIsolationOverride está prohibido y fue eliminado (VF-11).');
  }

  const authorized = options.authorized === true;
  const guardImpl = deps.verifySandboxGuard || verifySandboxGuard;
  const spawnImpl = deps.spawnSync || spawnSync;
  const execSession = deps.execSession || defaultExecPsqlSession;
  const fsImpl = deps.fs || fs;

  // Validar runId y derivar los 6 application_name únicos (<= 63 bytes cada uno: CON-F08)
  const runId = options.runId !== undefined
    ? validateRunId(options.runId)
    : validateRunId(`run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);

  const appNames = Object.freeze({
    setup: buildApplicationName('sisae_c_st', runId),
    barrier: buildApplicationName('sisae_c_br', runId),
    worker1: buildApplicationName('sisae_c_w1', runId),
    worker2: buildApplicationName('sisae_c_w2', runId),
    verify: buildApplicationName('sisae_c_vr', runId),
    cleanup: buildApplicationName('sisae_c_cl', runId)
  });

  // 1. Guardia obligatoria en modo EXECUTION
  const guard = guardImpl({
    mode: 'EXECUTION',
    authorized,
    expectedStage: 'POST_MIGRATION',
    sandboxDir: options.sandboxDir
  });

  if (!guard || guard.executionPermitted !== true) {
    const detail = Array.isArray(guard?.pendingIsolationChecks) && guard.pendingIsolationChecks.length > 0
      ? guard.pendingIsolationChecks.join('; ')
      : `networkIsolationStatus=${String(guard?.networkIsolationStatus || 'UNKNOWN')}`;
    throw new Error(`[GUARD_BLOCKED_EXECUTION] La guardia impidió la ejecución concurrente (${detail}).`);
  }

  // 2. Exigir huellas esperadas y evidencia de migración 03 aplicada ANTES de iniciar (EX-F07)
  const expectedHashes = options.expectedHashes;
  const expConcSha = typeof expectedHashes?.concurrencyRunnerSha256 === 'string' ? expectedHashes.concurrencyRunnerSha256.toUpperCase() : '';
  const expM03Sha = typeof expectedHashes?.migration03Sha256 === 'string' ? expectedHashes.migration03Sha256.toUpperCase() : '';
  if (!SHA256_HEX_PATTERN.test(expConcSha) || !SHA256_HEX_PATTERN.test(expM03Sha)) {
    throw new Error('[EXPECTED_HASHES_MISSING] Se requieren expectedHashes.concurrencyRunnerSha256 y expectedHashes.migration03Sha256 válidos antes de ejecutar.');
  }
  const appliedMigCheck = validateAppliedMigrationEvidence(options.appliedMigrationEvidence, expM03Sha, guard.containerId);
  if (!appliedMigCheck.ok) {
    throw new Error(`[APPLIED_MIGRATION_EVIDENCE_MISSING] ${appliedMigCheck.issues.join(' ')}`);
  }

  const selfPath = options.runnerPath || fileURLToPath(import.meta.url);
  const migration03Path = options.migration03Path || resolveMigration03Path(import.meta.url);
  const fileSha256 = readFileWithRawSha256(selfPath, fsImpl).sha256;
  const migration03FileSha256 = readFileWithRawSha256(migration03Path, fsImpl).sha256;

  if (fileSha256 !== expConcSha) {
    throw new Error(`[HASH_MISMATCH_BEFORE_EXECUTION] Runner de concurrencia (${fileSha256}) difiere de expectedHashes.concurrencyRunnerSha256 (${expConcSha}).`);
  }
  if (migration03FileSha256 !== expM03Sha) {
    throw new Error(`[HASH_MISMATCH_BEFORE_EXECUTION] Migración 03 en disco (${migration03FileSha256}) difiere de expectedHashes.migration03Sha256 (${expM03Sha}).`);
  }

  const dockerContextName = guard.dockerContext?.name || 'desktop-linux';
  const containerId = guard.containerId;
  const uidA = options.uidA || crypto.randomUUID();
  const uidB = options.uidB || crypto.randomUUID();
  const stuA = `alu_${runId}_a`;
  const stuB = `alu_${runId}_b`;
  const suffix6A = String(parseInt(crypto.createHash('sha256').update(`${runId}a`).digest('hex').slice(0, 6), 16) % 1000000).padStart(6, '0');
  const suffix6B = String(parseInt(crypto.createHash('sha256').update(`${runId}b`).digest('hex').slice(0, 6), 16) % 1000000).padStart(6, '0');
  const boletaA = `2098${suffix6A}`;
  const boletaB = `2097${suffix6B}`;
  const rfcA = 'CRNA010101A01';
  const rfcB = 'CRNB010101B02';
  const barrierKey = 100000 + (parseInt(crypto.createHash('sha256').update(runId).digest('hex').slice(0, 6), 16) % 1000000000);

  // 3. Instantánea inicial obligatoria (CON-F04)
  const preSnapshot = captureSandboxStateSnapshot(dockerContextName, containerId, spawnImpl);
  if (!preSnapshot.ok) {
    throw new Error(`[PRE_SNAPSHOT_FAILED] No fue posible capturar instantánea previa de concurrencia: ${preSnapshot.error}`);
  }

  // 4. Comprobar que ningún identificador de esta ejecución esté ocupado (CON-F04)
  const occRes = await execSession(dockerContextName, containerId, appNames.setup, `
    SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
    SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
      'occupiedStudents', (SELECT COUNT(*) FROM public.alumnos_celex WHERE id IN ('${stuA}', '${stuB}') OR boleta IN ('${boletaA}', '${boletaB}')),
      'occupiedUsers', (SELECT COUNT(*) FROM auth.users WHERE id IN ('${uidA}', '${uidB}')),
      'occupiedRoles', (SELECT COUNT(*) FROM public.celex_user_roles WHERE auth_user_id IN ('${uidA}', '${uidB}')),
      'occupiedTickets', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id IN ('${stuA}', '${stuB}')),
      'occupiedPreregs', (SELECT COUNT(*) FROM public.solicitudes_preregistro WHERE alumno_id IN ('${stuA}', '${stuB}')),
      'preExistingAuditCount', (SELECT COUNT(*) FROM public.bitacora_auditoria_udi WHERE usuario IN ('${stuA}', '${stuB}'))
    )::TEXT;
  `, 10_000);
  const occ = validateStructuredSessionResult(occRes, {
    expectedCount: 1,
    requireCommit: false,
    requiredFields: ['occupiedStudents', 'occupiedUsers', 'occupiedRoles', 'occupiedTickets', 'occupiedPreregs', 'preExistingAuditCount'],
    fieldTypes: {
      occupiedStudents: 'integer',
      occupiedUsers: 'integer',
      occupiedRoles: 'integer',
      occupiedTickets: 'integer',
      occupiedPreregs: 'integer',
      preExistingAuditCount: 'integer'
    }
  });
  const totalOccupied = occ.occupiedStudents + occ.occupiedUsers + occ.occupiedRoles + occ.occupiedTickets + occ.occupiedPreregs + occ.preExistingAuditCount;
  if (totalOccupied > 0) {
    throw new Error(`[RUN_IDENTIFIERS_ALREADY_OCCUPIED] Identificadores de ejecución ya existen en el sandbox (${JSON.stringify(occ)}). Abortado sin modificar registros.`);
  }

  const summary = {
    runId,
    batchId: typeof options.batchId === 'string' && options.batchId.trim() ? options.batchId.trim() : null,
    targetContainerId: containerId,
    dockerContext: dockerContextName,
    fileSha256,
    migration03FileSha256,
    appliedMigrationEvidence: options.appliedMigrationEvidence,
    applicationNames: appNames,
    provenance: { studentIds: [stuA, stuB], authUserIds: [uidA, uidB], boletas: [boletaA, boletaB] },
    preSnapshot: { ok: preSnapshot.ok, digest: preSnapshot.digest },
    postSnapshot: { ok: false, digest: null },
    stateUnchanged: false,
    scenarios: {},
    satisfiedDelegatedCriteria: [],
    concurrencySuitePassed: false,
    cleanupVerified: false,
    postCleanupCounts: null,
    sessionCleanup: null,
    cleanupSessionCheck: null,
    errors: []
  };

  let setupAttempted = false;

  try {
    // 5. Provisionar identidades sintéticas temporales asociadas estrictamente a runId
    setupAttempted = true;
    const setupRes = await execSession(dockerContextName, containerId, appNames.setup, `
      BEGIN;
      INSERT INTO auth.users (id, email) VALUES
        ('${uidA}', 'conc.${runId}.a@example.invalid'),
        ('${uidB}', 'conc.${runId}.b@example.invalid');
      INSERT INTO public.alumnos_celex (id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono, carrera, semestre, turno, password_hash) VALUES
        ('${stuA}', '${boletaA}', '${rfcA}', 'INTERNO_IPN', 'Conc A ${runId}', 'conc.${runId}.a@example.invalid', '5511000001', 'Ingeniería en Informática', 5, 'Matutino', 'syn'),
        ('${stuB}', '${boletaB}', '${rfcB}', 'INTERNO_IPN', 'Conc B ${runId}', 'conc.${runId}.b@example.invalid', '5511000002', 'Ingeniería en Informática', 5, 'Vespertino', 'syn');
      INSERT INTO public.celex_user_roles (auth_user_id, role, student_id, is_active) VALUES
        ('${uidA}', 'ALUMNO', '${stuA}', TRUE),
        ('${uidB}', 'ALUMNO', '${stuB}', TRUE);
      SELECT '__RESULT__:' || pg_catalog.jsonb_build_object('setup', TRUE, 'studentA', '${stuA}', 'studentB', '${stuB}')::TEXT;
      COMMIT;
    `);
    validateStructuredSessionResult(setupRes, {
      expectedCount: 1,
      requireCommit: true,
      requiredFields: ['setup', 'studentA', 'studentB'],
      fieldTypes: { setup: 'boolean', studentA: 'string', studentB: 'string' }
    });

    // ---- ESCENARIO 1: Misma clave de idempotencia y mismo contenido (Criterios #32, #34) ----
    const idemSame = `idem_${runId}_same`;
    const pair1 = await runCoordinatedBarrierPair({
      execSession, dockerContextName, containerId,
      barrierApp: appNames.barrier, worker1App: appNames.worker1, worker2App: appNames.worker2,
      barrierKey: barrierKey + 1,
      sql1: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio, 'student_id', student_id)::TEXT
        FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Conc mismo ${runId}','Descripción concurrente válida para escenario 1.','${idemSame}',NULL,NULL); COMMIT;`,
      sql2: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio, 'student_id', student_id)::TEXT
        FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Conc mismo ${runId}','Descripción concurrente válida para escenario 1.','${idemSame}',NULL,NULL); COMMIT;`
    });
    const r1a = validateStructuredSessionResult(pair1.w1, {
      requiredFields: ['pid', 'id', 'folio', 'student_id'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string', student_id: 'string' },
      expectedOwner: stuA
    });
    const r1b = validateStructuredSessionResult(pair1.w2, {
      requiredFields: ['pid', 'id', 'folio', 'student_id'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string', student_id: 'string' },
      expectedOwner: stuA
    });
    if (r1a.id !== r1b.id || r1a.folio !== r1b.folio || r1a.pid === r1b.pid) {
      throw new Error(`[SCENARIO_1_MISMATCH] Se esperaba mismo id/folio desde 2 PIDs distintos: ${JSON.stringify([r1a, r1b])}`);
    }
    const p1CheckRes = await execSession(dockerContextName, containerId, appNames.verify, `
      SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
      SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
        'tickets', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id = '${stuA}' AND idempotency_key = '${idemSame}'),
        'messages', (SELECT COUNT(*) FROM public.support_messages WHERE ticket_id = '${r1a.id}'),
        'history', (SELECT COUNT(*) FROM public.support_status_history WHERE ticket_id = '${r1a.id}')
      )::TEXT;
    `);
    const p1 = validateStructuredSessionResult(p1CheckRes, {
      requireCommit: false,
      requiredFields: ['tickets', 'messages', 'history'],
      fieldTypes: { tickets: 'integer', messages: 'integer', history: 'integer' }
    });
    if (p1.tickets !== 1 || p1.messages !== 1 || p1.history !== 1) {
      throw new Error(`[SCENARIO_1_PERSISTED_DUPLICATES] Estado persistido inválido: ${JSON.stringify(p1)}`);
    }
    summary.scenarios.sameIdemSamePayload = {
      status: 'PASS',
      overlapVerified: true,
      barrierEvidence: pair1.barrierEvidence,
      pids: [r1a.pid, r1b.pid],
      id: r1a.id,
      folio: r1a.folio,
      persistedVerified: true,
      persistedCheck: p1
    };

    // ---- ESCENARIO 2: Misma clave con contenido diferente (Criterios #33, #34; SQLSTATE 23505) ----
    const idemConf = `idem_${runId}_conf`;
    const pair2 = await runCoordinatedBarrierPair({
      execSession, dockerContextName, containerId,
      barrierApp: appNames.barrier, worker1App: appNames.worker1, worker2App: appNames.worker2,
      barrierKey: barrierKey + 2,
      sql1: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio, 'student_id', student_id)::TEXT
        FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Asunto A ${runId}','Descripción A suficientemente larga para prueba.','${idemConf}',NULL,NULL); COMMIT;`,
      sql2: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio, 'student_id', student_id)::TEXT
        FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Asunto B ${runId}','Descripción B suficientemente larga para prueba.','${idemConf}',NULL,NULL); COMMIT;`
    });
    const winners2 = [pair2.w1, pair2.w2].filter((r) => r.ok);
    const losers2 = [pair2.w1, pair2.w2].filter((r) => !r.ok);
    if (winners2.length !== 1 || losers2.length !== 1) {
      throw new Error(`[SCENARIO_2_OUTCOME_INVALID] Esperado 1 éxito y 1 rechazo, obtenido ok=${winners2.length}, fail=${losers2.length}`);
    }
    const win2 = validateStructuredSessionResult(winners2[0], {
      requiredFields: ['pid', 'id', 'folio', 'student_id'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string', student_id: 'string' },
      expectedOwner: stuA
    });
    const fail2 = classifySessionFailure(losers2[0]);
    if (fail2.timedOut || fail2.connectionError || fail2.syntaxError || fail2.sqlState !== '23505') {
      throw new Error(`[SCENARIO_2_WRONG_REJECTION] Rechazo inválido (timeout/error inesperado en vez de SQLSTATE 23505): ${JSON.stringify(fail2)}`);
    }
    const p2CheckRes = await execSession(dockerContextName, containerId, appNames.verify, `
      SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
      SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
        'tickets', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id = '${stuA}' AND idempotency_key = '${idemConf}'),
        'messages', (SELECT COUNT(*) FROM public.support_messages WHERE ticket_id = '${win2.id}'),
        'history', (SELECT COUNT(*) FROM public.support_status_history WHERE ticket_id = '${win2.id}')
      )::TEXT;
    `);
    const p2 = validateStructuredSessionResult(p2CheckRes, {
      requireCommit: false,
      requiredFields: ['tickets', 'messages', 'history'],
      fieldTypes: { tickets: 'integer', messages: 'integer', history: 'integer' }
    });
    if (p2.tickets !== 1 || p2.messages !== 1 || p2.history !== 1) {
      throw new Error(`[SCENARIO_2_PERSISTED_DUPLICATES] Estado persistido inválido: ${JSON.stringify(p2)}`);
    }
    summary.scenarios.sameIdemDifferentPayload = {
      status: 'PASS',
      overlapVerified: true,
      barrierEvidence: pair2.barrierEvidence,
      expectedSqlState: '23505',
      observedSqlState: fail2.sqlState,
      rejectionTimedOut: false,
      winnerId: win2.id,
      persistedVerified: true,
      persistedCheck: p2
    };

    // ---- ESCENARIO 3: Misma clave utilizada por propietarios diferentes ----
    const idemShared = `idem_${runId}_shared`;
    const pair3 = await runCoordinatedBarrierPair({
      execSession, dockerContextName, containerId,
      barrierApp: appNames.barrier, worker1App: appNames.worker1, worker2App: appNames.worker2,
      barrierKey: barrierKey + 3,
      sql1: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'student_id', student_id, 'folio', folio)::TEXT
        FROM public.create_support_ticket_atomic('OTROS','Dueño A ${runId}','Descripción válida dueño A con clave compartida.','${idemShared}',NULL,NULL); COMMIT;`,
      sql2: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidB}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'student_id', student_id, 'folio', folio)::TEXT
        FROM public.create_support_ticket_atomic('OTROS','Dueño B ${runId}','Descripción válida dueño B con clave compartida.','${idemShared}',NULL,NULL); COMMIT;`
    });
    const r3a = validateStructuredSessionResult(pair3.w1, {
      requiredFields: ['pid', 'id', 'folio', 'student_id'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string', student_id: 'string' },
      expectedOwner: stuA
    });
    const r3b = validateStructuredSessionResult(pair3.w2, {
      requiredFields: ['pid', 'id', 'folio', 'student_id'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string', student_id: 'string' },
      expectedOwner: stuB
    });
    if (r3a.folio === r3b.folio || r3a.id === r3b.id) {
      throw new Error('[SCENARIO_3_COLLISION] Los dos propietarios deben obtener tickets y folios distintos.');
    }
    const p3CheckRes = await execSession(dockerContextName, containerId, appNames.verify, `
      SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
      SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
        'ticketsA', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id = '${stuA}' AND idempotency_key = '${idemShared}'),
        'ticketsB', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id = '${stuB}' AND idempotency_key = '${idemShared}')
      )::TEXT;
    `);
    const p3 = validateStructuredSessionResult(p3CheckRes, {
      requireCommit: false,
      requiredFields: ['ticketsA', 'ticketsB'],
      fieldTypes: { ticketsA: 'integer', ticketsB: 'integer' }
    });
    if (p3.ticketsA !== 1 || p3.ticketsB !== 1) {
      throw new Error(`[SCENARIO_3_PERSISTED_MISMATCH] Estado persistido inválido: ${JSON.stringify(p3)}`);
    }
    summary.scenarios.sameIdemDifferentOwners = {
      status: 'PASS',
      overlapVerified: true,
      barrierEvidence: pair3.barrierEvidence,
      folios: [r3a.folio, r3b.folio],
      persistedVerified: true,
      persistedCheck: p3
    };

    // ---- ESCENARIO 4: Prerregistro duplicado (CON-F07: usa boletaA y rfcA reales del alumno autenticado) ----
    const pair4 = await runCoordinatedBarrierPair({
      execSession, dockerContextName, containerId,
      barrierApp: appNames.barrier, worker1App: appNames.worker1, worker2App: appNames.worker2,
      barrierKey: barrierKey + 4,
      sql1: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio)::TEXT
        FROM public.submit_preregistration_atomic('Conc A ${runId}','INTERNO_IPN','${boletaA}','${rfcA}',NULL,'conc.${runId}.a@example.invalid','5511000001','Ingeniería en Informática','cur-syn-ing-1',NULL,'REF-${runId}-1',NULL,NULL); COMMIT;`,
      sql2: `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','${uidA}',true);
        SELECT '__RESULT__:' || json_build_object('pid', pg_backend_pid(), 'id', id, 'folio', folio)::TEXT
        FROM public.submit_preregistration_atomic('Conc A ${runId}','INTERNO_IPN','${boletaA}','${rfcA}',NULL,'conc.${runId}.a@example.invalid','5511000001','Ingeniería en Informática','cur-syn-ing-1',NULL,'REF-${runId}-2',NULL,NULL); COMMIT;`
    });
    const winners4 = [pair4.w1, pair4.w2].filter((r) => r.ok);
    const losers4 = [pair4.w1, pair4.w2].filter((r) => !r.ok);
    if (winners4.length !== 1 || losers4.length !== 1) {
      throw new Error(`[SCENARIO_4_OUTCOME_INVALID] Esperado 1 éxito y 1 rechazo, obtenido ok=${winners4.length}, fail=${losers4.length}`);
    }
    const win4 = validateStructuredSessionResult(winners4[0], {
      requiredFields: ['pid', 'id', 'folio'],
      fieldTypes: { pid: 'integer', id: 'string', folio: 'string' }
    });
    const fail4 = classifySessionFailure(losers4[0]);
    if (fail4.timedOut || fail4.connectionError || fail4.syntaxError || fail4.sqlState !== '23505') {
      throw new Error(`[SCENARIO_4_WRONG_REJECTION] Rechazo inválido (esperado SQLSTATE 23505): ${JSON.stringify(fail4)}`);
    }
    const p4CheckRes = await execSession(dockerContextName, containerId, appNames.verify, `
      SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
      SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
        'activeRequests', (SELECT COUNT(*) FROM public.solicitudes_preregistro WHERE alumno_id = '${stuA}' AND curso_id = 'cur-syn-ing-1'),
        'matchedIdentity', (SELECT COUNT(*) FROM public.solicitudes_preregistro WHERE id = '${win4.id}' AND alumno_id = '${stuA}' AND identificador = '${boletaA}' AND rfc = '${rfcA}')
      )::TEXT;
    `);
    const p4 = validateStructuredSessionResult(p4CheckRes, {
      requireCommit: false,
      requiredFields: ['activeRequests', 'matchedIdentity'],
      fieldTypes: { activeRequests: 'integer', matchedIdentity: 'integer' }
    });
    if (p4.activeRequests !== 1 || p4.matchedIdentity !== 1) {
      throw new Error(`[SCENARIO_4_PERSISTED_MISMATCH] Estado persistido inválido: ${JSON.stringify(p4)}`);
    }
    summary.scenarios.duplicatePreregistration = {
      status: 'PASS',
      overlapVerified: true,
      barrierEvidence: pair4.barrierEvidence,
      expectedSqlState: '23505',
      observedSqlState: fail4.sqlState,
      rejectionTimedOut: false,
      persistedVerified: true,
      persistedCheck: p4
    };

    // Escenario 6: Último cupo -> BLOQUEADO POR DEPENDENCIA (sin reglas nuevas de reserva)
    summary.scenarios.lastSlotEnrollmentConfirmation = {
      status: 'BLOCKED_BY_DEPENDENCY',
      reason: 'El prerregistro no reserva cupo; la confirmación de inscripción pertenece a una fase posterior del portal administrativo.'
    };

    summary.satisfiedDelegatedCriteria = ['34'];
  } catch (err) {
    summary.errors.push(err.message || String(err));
  } finally {
    // CON-F05 / CON-F08: Cerrar y verificar 0 sesiones de setup/barrier/workers/verify ANTES de eliminar registros
    try {
      summary.sessionCleanup = cancelScopedPostgresSessions(
        dockerContextName,
        containerId,
        [appNames.setup, appNames.barrier, appNames.worker1, appNames.worker2, appNames.verify],
        spawnImpl,
        { terminate: true }
      );
    } catch (sessErr) {
      summary.sessionCleanup = { ok: false, remainingSessions: null, error: sessErr.message };
      summary.errors.push(`SESSION_CLEANUP_FAILED: ${sessErr.message}`);
    }

    // Limpieza estrictamente acotada a registros creados por esta ejecución (solo si no hubo sesiones vivas y se intentó setup)
    if (setupAttempted && summary.sessionCleanup?.ok === true) {
      try {
        const cleanRes = await execSession(dockerContextName, containerId, appNames.cleanup, `
          BEGIN;
          DELETE FROM public.support_tickets WHERE student_id IN ('${stuA}', '${stuB}');
          DELETE FROM public.solicitudes_preregistro WHERE alumno_id IN ('${stuA}', '${stuB}');
          DELETE FROM public.celex_user_roles WHERE auth_user_id IN ('${uidA}', '${uidB}');
          DELETE FROM public.alumnos_celex WHERE id IN ('${stuA}', '${stuB}');
          DELETE FROM auth.users WHERE id IN ('${uidA}', '${uidB}');
          DELETE FROM public.bitacora_auditoria_udi WHERE usuario IN ('${stuA}', '${stuB}');
          SELECT '__RESULT__:' || pg_catalog.jsonb_build_object(
            'tickets', (SELECT COUNT(*) FROM public.support_tickets WHERE student_id IN ('${stuA}', '${stuB}')),
            'messages', (SELECT COUNT(*) FROM public.support_messages WHERE author_id IN ('${stuA}', '${stuB}')),
            'history', (SELECT COUNT(*) FROM public.support_status_history WHERE changed_by IN ('${stuA}', '${stuB}')),
            'preregistrations', (SELECT COUNT(*) FROM public.solicitudes_preregistro WHERE alumno_id IN ('${stuA}', '${stuB}')),
            'roles', (SELECT COUNT(*) FROM public.celex_user_roles WHERE auth_user_id IN ('${uidA}', '${uidB}')),
            'students', (SELECT COUNT(*) FROM public.alumnos_celex WHERE id IN ('${stuA}', '${stuB}')),
            'authUsers', (SELECT COUNT(*) FROM auth.users WHERE id IN ('${uidA}', '${uidB}')),
            'auditLogs', (SELECT COUNT(*) FROM public.bitacora_auditoria_udi WHERE usuario IN ('${stuA}', '${stuB}'))
          )::TEXT;
          COMMIT;
        `);
        const counts = validateStructuredSessionResult(cleanRes, {
          expectedCount: 1,
          requireCommit: true,
          requiredFields: ['tickets', 'messages', 'history', 'preregistrations', 'roles', 'students', 'authUsers', 'auditLogs'],
          fieldTypes: {
            tickets: 'integer',
            messages: 'integer',
            history: 'integer',
            preregistrations: 'integer',
            roles: 'integer',
            students: 'integer',
            authUsers: 'integer',
            auditLogs: 'integer'
          }
        });
        summary.postCleanupCounts = counts;
        const residuals = Object.entries(counts).filter(([, v]) => v !== 0);
        if (residuals.length > 0) {
          summary.errors.push(`CLEANUP_RESIDUALS_FOUND: ${JSON.stringify(Object.fromEntries(residuals))}`);
        }
      } catch (cleanErr) {
        summary.errors.push(`CLEANUP_FAILED: ${cleanErr.message}`);
      }
    }

    // Verificar 0 sesiones residuales de la sesión de limpieza también (CON-F08)
    try {
      summary.cleanupSessionCheck = cancelScopedPostgresSessions(
        dockerContextName,
        containerId,
        appNames.cleanup,
        spawnImpl,
        { terminate: false }
      );
      if (!summary.cleanupSessionCheck.ok) {
        summary.errors.push(`CLEANUP_SESSION_REMAINING: ${summary.cleanupSessionCheck.error}`);
      }
    } catch (clSessErr) {
      summary.cleanupSessionCheck = { ok: false, remainingSessions: null, error: clSessErr.message };
      summary.errors.push(`CLEANUP_SESSION_CHECK_FAILED: ${clSessErr.message}`);
    }

    // Instantánea posterior y comparación exacta contra preSnapshot (CON-F06)
    try {
      const postSnap = captureSandboxStateSnapshot(dockerContextName, containerId, spawnImpl);
      summary.postSnapshot = { ok: postSnap.ok, digest: postSnap.digest, error: postSnap.error };
      summary.stateUnchanged = Boolean(preSnapshot.ok && postSnap.ok && preSnapshot.digest === postSnap.digest);
      if (!postSnap.ok) {
        summary.errors.push(`POST_SNAPSHOT_FAILED: ${postSnap.error}`);
      } else if (!summary.stateUnchanged) {
        summary.errors.push(`UNEXPECTED_PERSISTED_MUTATION: pre=${preSnapshot.digest} post=${postSnap.digest}`);
      }
    } catch (snapErr) {
      summary.errors.push(`POST_SNAPSHOT_EXCEPTION: ${snapErr.message}`);
    }

    const zeroResiduals =
      summary.postCleanupCounts !== null &&
      Object.values(summary.postCleanupCounts).every((v) => v === 0);

    summary.cleanupVerified = Boolean(
      zeroResiduals &&
      summary.sessionCleanup?.ok === true &&
      summary.cleanupSessionCheck?.ok === true &&
      summary.stateUnchanged === true
    );
  }

  summary.concurrencySuitePassed = Boolean(
    summary.errors.length === 0 &&
    summary.cleanupVerified === true &&
    summary.satisfiedDelegatedCriteria.includes('34') &&
    summary.scenarios.sameIdemSamePayload?.status === 'PASS' &&
    summary.scenarios.sameIdemDifferentPayload?.status === 'PASS' &&
    summary.scenarios.sameIdemDifferentOwners?.status === 'PASS' &&
    summary.scenarios.duplicatePreregistration?.status === 'PASS'
  );

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--allow-partial-isolation-override')) {
    console.error('[OVERRIDE_FORBIDDEN] --allow-partial-isolation-override está prohibido y fue eliminado (VF-11).');
    process.exit(1);
  }
  const authorized = process.argv.includes('--authorized') || process.argv.includes('--authorized=YES');
  const batchId = process.argv.find((a) => a.startsWith('--batch-id='))?.split('=')[1];
  const runId = process.argv.find((a) => a.startsWith('--run-id='))?.split('=')[1];
  const expConcSha = process.argv.find((a) => a.startsWith('--expected-conc-sha256='))?.split('=')[1];
  const expM03Sha = process.argv.find((a) => a.startsWith('--expected-m03-sha256='))?.split('=')[1];
  const appliedPath = process.argv.find((a) => a.startsWith('--applied-migration-evidence='))?.split('=')[1];
  const appliedMigrationEvidence = appliedPath ? JSON.parse(fs.readFileSync(appliedPath, 'utf8')) : undefined;

  void runConcurrencySuite({
    authorized,
    batchId,
    runId,
    expectedHashes: { concurrencyRunnerSha256: expConcSha, migration03Sha256: expM03Sha },
    appliedMigrationEvidence
  })
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
      if (!res.concurrencySuitePassed) process.exit(1);
    })
    .catch((err) => {
      console.error(err.message || err);
      process.exit(1);
    });
}
