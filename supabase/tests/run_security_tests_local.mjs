/**
 * SISAE – Módulo CELEX UPIICSA IPN (Fase 17.4.2.2-A.4.4.4 — Bloques F03 y F06)
 * Ejecutor secuencial estricto y consolidador integral sin falsos positivos.
 *
 * - Exige autorización expresa, expectedHashes obligatorios y evidencia de migración 03
 *   efectivamente aplicada ANTES de iniciar cualquier prueba SQL (EX-F07).
 * - Valida exactamente 1 BEGIN y 1 ROLLBACK en orden, sin COMMIT (EX-F01).
 * - Valida mensajes PASS/DELEGATED/FALLO con anclaje estricto rechazando malformados (EX-F02).
 * - Exige exactamente 1 marcador __REMAINING_SESSIONS__ entero no negativo sin fallback (EX-F03).
 * - Valida estrictamente la estructura de las 11 tablas en instantáneas + atributos no sensibles
 *   de auth.users (EX-F04).
 * - Garantiza comprobación posterior y cierre de sesiones en try/finally (EX-F06).
 * - Consolidación integral verifica cada evidencia individual sin confiar en indicadores globales (EX-F05/F06).
 */

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifySandboxGuard, EXPECTED_PG_DATABASE, EXPECTED_PG_USER } from './verify_sandbox_guard.mjs';

export const DELEGATED_CONCURRENCY_CRITERIA = Object.freeze(new Set([34]));

export const REQUIRED_M03_REGRESSIONS = Object.freeze([
  'M03-R01',
  'M03-R02',
  'M03-R03',
  'M03-R04',
  'M03-R05',
  'M03-R06',
  'M03-R07'
]);

export const REQUIRED_EXTRA_TESTS = Object.freeze([
  'EXTRA-C03-RANGE',
  'EXTRA-C05-LEGACY-AUDIT',
  'EXTRA-C07-PUBLIC-PREREG',
  'EXTRA-C02-DOCENTE-POS',
  'EXTRA-C07-EXISTING-ENROLL',
  'EXTRA-C08-IDEM-OWNER',
  'EXTRA-C02-COORD',
  'EXTRA-C02-ADMINISTRATIVO',
  'EXTRA-C02-ADMIN',
  'EXTRA-C08-REPLY-FOREIGN',
  'EXTRA-C08-ATOMIC-ROLLBACK'
]);

export const EXPECTED_SNAPSHOT_TABLES = Object.freeze([
  'auth_users',
  'celex_user_roles',
  'alumnos_celex',
  'profesores_celex',
  'cursos_idiomas_celex',
  'solicitudes_preregistro',
  'inscripciones_acreditadas',
  'bitacora_auditoria_udi',
  'support_tickets',
  'support_messages',
  'support_status_history'
]);

export const REQUIRED_CONCURRENCY_SCENARIOS = Object.freeze([
  'sameIdemSamePayload',
  'sameIdemDifferentPayload',
  'sameIdemDifferentOwners',
  'duplicatePreregistration'
]);

const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{4,35}$/;
const APP_NAME_PATTERN = /^[A-Za-z0-9_-]{1,63}$/;
const CONTAINER_ID_PATTERN = /^[0-9a-f]{12,64}$/i;
const SHA256_HEX_PATTERN = /^[0-9A-F]{64}$/;
const MD5_HEX_PATTERN = /^[0-9a-f]{32}$/i;

export function resolveSqlPath(metaUrl = import.meta.url, filename = 'phase_17_4_2_2_A_security_tests.sql') {
  const dir = path.dirname(fileURLToPath(metaUrl));
  return path.resolve(dir, filename);
}

export function resolveMigration03Path(metaUrl = import.meta.url) {
  const dir = path.dirname(fileURLToPath(metaUrl));
  return path.resolve(dir, '..', 'migrations', '20261201_phase17_4_2_03_rls_least_privilege_activation.sql');
}

export function validateRunId(runId) {
  if (typeof runId !== 'string' || !RUN_ID_PATTERN.test(runId)) {
    throw new Error(`[INVALID_RUN_ID] runId inválido (debe cumplir ${RUN_ID_PATTERN}): '${String(runId)}'`);
  }
  return runId;
}

export function validateApplicationName(appName) {
  if (typeof appName !== 'string' || Buffer.byteLength(appName, 'utf8') > 63 || !APP_NAME_PATTERN.test(appName)) {
    throw new Error(
      `[INVALID_APPLICATION_NAME] application_name inválido o excede límite PostgreSQL de 63 bytes: '${String(appName)}'`
    );
  }
  return appName;
}

export function buildApplicationName(prefix, runId) {
  validateRunId(runId);
  return validateApplicationName(`${prefix}_${runId}`);
}

export function readFileWithRawSha256(filePath, fsImpl = fs) {
  const raw = fsImpl.readFileSync(filePath);
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
  return { buffer: buf, text: buf.toString('utf8'), sha256 };
}

/**
 * Valida estrictamente evidencia de migración 03 aplicada (distinta de la huella del archivo en disco: EX-F07).
 */
export function validateAppliedMigrationEvidence(evidence, expectedMigration03Sha256, expectedContainerId) {
  const issues = [];
  if (!evidence || typeof evidence !== 'object') {
    return { ok: false, issues: ['appliedMigrationEvidence ausente (evidencia de migración 03 aplicada requerida).'] };
  }
  if (evidence.applied !== true) {
    issues.push('appliedMigrationEvidence.applied debe ser true.');
  }
  const evHash = typeof evidence.migration03Sha256 === 'string' ? evidence.migration03Sha256.toUpperCase() : '';
  if (!SHA256_HEX_PATTERN.test(evHash)) {
    issues.push('appliedMigrationEvidence.migration03Sha256 inválido o ausente.');
  } else if (expectedMigration03Sha256 && evHash !== expectedMigration03Sha256.toUpperCase()) {
    issues.push('appliedMigrationEvidence.migration03Sha256 no coincide con la huella esperada de migración 03.');
  }
  if (!CONTAINER_ID_PATTERN.test(String(evidence.targetContainerId || ''))) {
    issues.push('appliedMigrationEvidence.targetContainerId inválido o ausente.');
  } else if (expectedContainerId && evidence.targetContainerId !== expectedContainerId) {
    issues.push('appliedMigrationEvidence.targetContainerId no coincide con el contenedor verificado.');
  }
  if (typeof evidence.appliedAt !== 'string' || !Number.isFinite(Date.parse(evidence.appliedAt))) {
    issues.push('appliedMigrationEvidence.appliedAt inválido o ausente.');
  }
  return { ok: issues.length === 0, issues };
}

/**
 * Valida la estructura exacta de una instantánea del sandbox (11 tablas obligatorias: EX-F04).
 */
export function validateSnapshotStructure(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return { ok: false, error: 'SNAPSHOT_NOT_OBJECT' };
  }
  const keys = Object.keys(state);
  const missing = EXPECTED_SNAPSHOT_TABLES.filter((t) => !Object.prototype.hasOwnProperty.call(state, t));
  const extra = keys.filter((k) => !EXPECTED_SNAPSHOT_TABLES.includes(k));
  if (missing.length > 0 || extra.length > 0) {
    return { ok: false, error: `SNAPSHOT_TABLES_MISMATCH (missing=[${missing.join(',')}], extra=[${extra.join(',')}])` };
  }
  for (const tbl of EXPECTED_SNAPSHOT_TABLES) {
    const entry = state[tbl];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, error: `SNAPSHOT_ENTRY_INVALID (${tbl})` };
    }
    if (typeof entry.count !== 'number' || !Number.isInteger(entry.count) || entry.count < 0) {
      return { ok: false, error: `SNAPSHOT_COUNT_INVALID (${tbl}: ${String(entry.count)})` };
    }
    if (typeof entry.hash !== 'string' || (entry.hash !== 'EMPTY' && !MD5_HEX_PATTERN.test(entry.hash))) {
      return { ok: false, error: `SNAPSHOT_HASH_INVALID (${tbl}: ${String(entry.hash)})` };
    }
  }
  return { ok: true, error: null };
}

/**
 * Analizador estricto de salida SQL (EX-F01, EX-F02, C05).
 */
export function parseSecurityTestOutput(stdout = '', stderr = '', exitCode = 0, processMeta = {}) {
  const stdoutText = String(stdout || '');
  const stderrText = String(stderr || '');
  const stdoutLines = stdoutText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const combinedLines = `${stdoutText}\n${stderrText}`.split(/\r?\n/);

  const criteria = {};
  const seenCriteria = {};
  for (let i = 1; i <= 48; i += 1) {
    const key = String(i).padStart(2, '0');
    criteria[key] = 'NO_EJECUTADO';
    seenCriteria[key] = [];
  }

  const regressions = {};
  const seenRegressions = {};
  for (const regId of REQUIRED_M03_REGRESSIONS) {
    regressions[regId] = 'NO_EJECUTADO';
    seenRegressions[regId] = [];
  }

  const extrasMap = {};
  const seenExtras = {};
  for (const extraId of REQUIRED_EXTRA_TESTS) {
    extrasMap[extraId] = 'NO_EJECUTADO';
    seenExtras[extraId] = [];
  }

  const errors = [];
  const anomalies = [];
  const rejectionReasons = [];

  if (processMeta.timedOut || processMeta.errorCode === 'ETIMEDOUT') {
    errors.push('PROCESS_TIMEOUT: Tiempo máximo del proceso cliente agotado.');
  } else if (processMeta.errorMessage) {
    errors.push(`PROCESS_ERROR: ${processMeta.errorMessage}`);
  }
  if (processMeta.signal) {
    errors.push(`PROCESS_SIGNAL: Proceso terminado por señal ${processMeta.signal}.`);
  }

  // EX-F01: Exactamente 1 BEGIN y 1 ROLLBACK, en orden correcto (BEGIN antes de ROLLBACK), sin COMMIT
  const beginIndices = [];
  const rollbackIndices = [];
  let commitCount = 0;
  stdoutLines.forEach((l, idx) => {
    if (l === 'BEGIN') beginIndices.push(idx);
    else if (l === 'ROLLBACK') rollbackIndices.push(idx);
    else if (l === 'COMMIT') commitCount += 1;
  });

  const rollbackObserved =
    beginIndices.length === 1 &&
    rollbackIndices.length === 1 &&
    commitCount === 0 &&
    beginIndices[0] < rollbackIndices[0];

  // EX-F02: Patrones completamente anclados
  const PSQL_PREFIX = '(?:psql(?::[^\\s]+)?\\s*:\\s*)?';
  const RE_NOTICE_PASS_CRIT = new RegExp(`^${PSQL_PREFIX}NOTICE:\\s+PASS #(\\d{2})$`);
  const RE_NOTICE_DELEGATED = new RegExp(`^${PSQL_PREFIX}NOTICE:\\s+DELEGATED #(\\d{2})(?:\\s+\\([^)]+\\))?$`);
  const RE_NOTICE_PASS_REG = new RegExp(`^${PSQL_PREFIX}NOTICE:\\s+PASS (M03-R\\d{2})$`);
  const RE_NOTICE_PASS_EXTRA = new RegExp(`^${PSQL_PREFIX}NOTICE:\\s+PASS (EXTRA-[A-Z0-9_-]+)$`);
  const RE_NOTICE_ANY_RESULT = new RegExp(`^${PSQL_PREFIX}NOTICE:\\s+(?:PASS|DELEGATED|FALLO)\\b`);

  const RE_ERR_FAIL_CRIT = new RegExp(`^${PSQL_PREFIX}(?:ERROR|FATAL):\\s+FALLO #(\\d{2})(?:$|\\s|\\(|:)`);
  const RE_ERR_FAIL_REG = new RegExp(`^${PSQL_PREFIX}(?:ERROR|FATAL):\\s+FALLO (M03-R\\d{2})(?:$|\\s|\\(|:)`);
  const RE_ERR_FAIL_EXTRA = new RegExp(`^${PSQL_PREFIX}(?:ERROR|FATAL):\\s+FALLO (EXTRA-[A-Z0-9_-]+)(?:$|\\s|\\(|:)`);
  const RE_ERR_GENERIC = /^(?:psql(?::[^\s]+)?:\s*)?(?:ERROR|FATAL|PANIC):|^psql:\s+error:/i;

  for (const rawLine of combinedLines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. PASS #<2 dígitos exactos>
    const passCrit = line.match(RE_NOTICE_PASS_CRIT);
    if (passCrit) {
      const id = passCrit[1];
      const idNum = Number(id);
      if (idNum < 1 || idNum > 48 || !(id in criteria)) {
        anomalies.push(`UNKNOWN_CRITERION_ID: PASS #${id}`);
        continue;
      }
      if (seenCriteria[id].includes('APROBADO')) {
        anomalies.push(`DUPLICATE_CRITERION_RESULT: PASS #${id}`);
      }
      if (seenCriteria[id].includes('FALLIDO') || seenCriteria[id].includes('DELEGADO_A_CONCURRENCIA')) {
        anomalies.push(`CONTRADICTORY_CRITERION_RESULT: PASS #${id} tras ${seenCriteria[id].join(',')}`);
        seenCriteria[id].push('APROBADO');
        continue;
      }
      seenCriteria[id].push('APROBADO');
      criteria[id] = 'APROBADO';
      continue;
    }

    // 2. DELEGATED #<2 dígitos exactos>
    const delCrit = line.match(RE_NOTICE_DELEGATED);
    if (delCrit) {
      const id = delCrit[1];
      const idNum = Number(id);
      if (idNum < 1 || idNum > 48 || !(id in criteria)) {
        anomalies.push(`UNKNOWN_CRITERION_ID: DELEGATED #${id}`);
        continue;
      }
      if (!DELEGATED_CONCURRENCY_CRITERIA.has(idNum)) {
        anomalies.push(`UNAUTHORIZED_DELEGATION: #${id} no está autorizado para delegación`);
        continue;
      }
      if (seenCriteria[id].includes('DELEGADO_A_CONCURRENCIA')) {
        anomalies.push(`DUPLICATE_CRITERION_RESULT: DELEGATED #${id}`);
      }
      if (seenCriteria[id].includes('FALLIDO') || seenCriteria[id].includes('APROBADO')) {
        anomalies.push(`CONTRADICTORY_CRITERION_RESULT: DELEGATED #${id} tras ${seenCriteria[id].join(',')}`);
        seenCriteria[id].push('DELEGADO_A_CONCURRENCIA');
        continue;
      }
      seenCriteria[id].push('DELEGADO_A_CONCURRENCIA');
      criteria[id] = 'DELEGADO_A_CONCURRENCIA';
      continue;
    }

    // 3. PASS M03-R<2 dígitos exactos>
    const passReg = line.match(RE_NOTICE_PASS_REG);
    if (passReg) {
      const regId = passReg[1];
      if (!(regId in regressions)) {
        anomalies.push(`UNKNOWN_REGRESSION_ID: PASS ${regId}`);
        continue;
      }
      if (seenRegressions[regId].includes('APROBADO')) {
        anomalies.push(`DUPLICATE_REGRESSION_RESULT: PASS ${regId}`);
      }
      if (seenRegressions[regId].includes('FALLIDO')) {
        anomalies.push(`CONTRADICTORY_REGRESSION_RESULT: PASS ${regId} tras FALLIDO`);
        seenRegressions[regId].push('APROBADO');
        continue;
      }
      seenRegressions[regId].push('APROBADO');
      regressions[regId] = 'APROBADO';
      continue;
    }

    // 4. PASS EXTRA-*
    const passExtra = line.match(RE_NOTICE_PASS_EXTRA);
    if (passExtra) {
      const extraId = passExtra[1];
      if (!seenExtras[extraId]) seenExtras[extraId] = [];
      if (seenExtras[extraId].includes('APROBADO')) {
        anomalies.push(`DUPLICATE_EXTRA_TEST: ${extraId}`);
      } else if (seenExtras[extraId].includes('FALLIDO')) {
        anomalies.push(`CONTRADICTORY_EXTRA_TEST: PASS ${extraId} tras FALLIDO`);
        seenExtras[extraId].push('APROBADO');
      } else {
        seenExtras[extraId].push('APROBADO');
        extrasMap[extraId] = 'APROBADO';
      }
      continue;
    }

    // EX-F02: Cualquier NOTICE con PASS/DELEGATED/FALLO que no cumpla los formatos estrictos -> MALFORMED
    if (RE_NOTICE_ANY_RESULT.test(line)) {
      anomalies.push(`MALFORMED_RESULT_LINE: ${line}`);
      continue;
    }

    // 5. ERROR: FALLO #<2 dígitos>
    const failCrit = line.match(RE_ERR_FAIL_CRIT);
    if (failCrit) {
      const id = failCrit[1];
      const idNum = Number(id);
      if (idNum < 1 || idNum > 48 || !(id in criteria)) {
        anomalies.push(`UNKNOWN_CRITERION_ID: FALLO #${id}`);
      } else {
        if (seenCriteria[id].includes('FALLIDO')) {
          anomalies.push(`DUPLICATE_CRITERION_RESULT: FALLO #${id}`);
        }
        if (seenCriteria[id].includes('APROBADO') || seenCriteria[id].includes('DELEGADO_A_CONCURRENCIA')) {
          anomalies.push(`CONTRADICTORY_CRITERION_RESULT: FALLO #${id} tras ${seenCriteria[id].join(',')}`);
        }
        seenCriteria[id].push('FALLIDO');
        criteria[id] = 'FALLIDO';
      }
      errors.push(line);
      continue;
    }

    // 6. ERROR: FALLO M03-R<2 dígitos>
    const failReg = line.match(RE_ERR_FAIL_REG);
    if (failReg) {
      const regId = failReg[1];
      if (!(regId in regressions)) {
        anomalies.push(`UNKNOWN_REGRESSION_ID: FALLO ${regId}`);
      } else {
        if (seenRegressions[regId].includes('FALLIDO')) {
          anomalies.push(`DUPLICATE_REGRESSION_RESULT: FALLO ${regId}`);
        }
        if (seenRegressions[regId].includes('APROBADO')) {
          anomalies.push(`CONTRADICTORY_REGRESSION_RESULT: FALLO ${regId} tras APROBADO`);
        }
        seenRegressions[regId].push('FALLIDO');
        regressions[regId] = 'FALLIDO';
      }
      errors.push(line);
      continue;
    }

    // 7. ERROR: FALLO EXTRA-*
    const failExtra = line.match(RE_ERR_FAIL_EXTRA);
    if (failExtra) {
      const extraId = failExtra[1];
      if (!seenExtras[extraId]) seenExtras[extraId] = [];
      if (seenExtras[extraId].includes('APROBADO')) {
        anomalies.push(`CONTRADICTORY_EXTRA_TEST: FALLO ${extraId} tras APROBADO`);
      }
      seenExtras[extraId].push('FALLIDO');
      extrasMap[extraId] = 'FALLIDO';
      errors.push(line);
      continue;
    }

    // 8. Otros errores PostgreSQL/psql (incluyendo FALLO malformado)
    if (RE_ERR_GENERIC.test(line)) {
      if (/\bFALLO\b/.test(line)) {
        anomalies.push(`MALFORMED_FAILURE_LINE: ${line}`);
      }
      errors.push(line);
    }
  }

  const delegatedCriteriaPending = [];
  const summary = {
    aprobados: 0,
    fallidos: 0,
    delegadosConcurrencia: 0,
    noEjecutados: 0,
    totalCriterios: 48,
    regresionesAprobadas: 0,
    regresionesFallidas: 0,
    regresionesNoEjecutadas: 0,
    totalRegresionesObligatorias: REQUIRED_M03_REGRESSIONS.length,
    extrasObligatoriosAprobados: 0,
    extrasObligatoriosPendientes: 0,
    totalExtrasObligatorios: REQUIRED_EXTRA_TESTS.length
  };

  for (const [id, status] of Object.entries(criteria)) {
    if (status === 'APROBADO') summary.aprobados += 1;
    else if (status === 'FALLIDO') summary.fallidos += 1;
    else if (status === 'DELEGADO_A_CONCURRENCIA') {
      summary.delegadosConcurrencia += 1;
      delegatedCriteriaPending.push(id);
    } else {
      summary.noEjecutados += 1;
    }
  }

  for (const regId of REQUIRED_M03_REGRESSIONS) {
    const st = regressions[regId];
    if (st === 'APROBADO') summary.regresionesAprobadas += 1;
    else if (st === 'FALLIDO') summary.regresionesFallidas += 1;
    else summary.regresionesNoEjecutadas += 1;
  }

  for (const extraId of REQUIRED_EXTRA_TESTS) {
    if (extrasMap[extraId] === 'APROBADO') summary.extrasObligatoriosAprobados += 1;
    else summary.extrasObligatoriosPendientes += 1;
  }

  const expectedDelegatedCount = DELEGATED_CONCURRENCY_CRITERIA.size;
  const expectedSequentialCount = 48 - expectedDelegatedCount;

  if (exitCode !== 0) rejectionReasons.push(`EXIT_CODE_NONZERO (${exitCode})`);
  if (processMeta.timedOut || processMeta.errorCode === 'ETIMEDOUT') rejectionReasons.push('PROCESS_TIMEOUT');
  if (processMeta.signal) rejectionReasons.push(`PROCESS_SIGNAL (${processMeta.signal})`);
  if (errors.length > 0) rejectionReasons.push(`POSTGRES_ERRORS (${errors.length})`);
  if (anomalies.length > 0) rejectionReasons.push(`PARSER_ANOMALIES (${anomalies.join('; ')})`);
  if (
    summary.aprobados !== expectedSequentialCount ||
    summary.delegadosConcurrencia !== expectedDelegatedCount ||
    summary.fallidos > 0 ||
    summary.noEjecutados > 0
  ) {
    rejectionReasons.push(
      `ORIGINAL_CRITERIA_INCOMPLETE (aprobados=${summary.aprobados}/${expectedSequentialCount}, delegados=${summary.delegadosConcurrencia}, fallidos=${summary.fallidos}, noEjecutados=${summary.noEjecutados})`
    );
  }
  if (
    summary.regresionesAprobadas !== REQUIRED_M03_REGRESSIONS.length ||
    summary.regresionesFallidas > 0 ||
    summary.regresionesNoEjecutadas > 0
  ) {
    rejectionReasons.push(
      `REGRESSIONS_INCOMPLETE (aprobadas=${summary.regresionesAprobadas}/${REQUIRED_M03_REGRESSIONS.length}, fallidas=${summary.regresionesFallidas}, noEjecutadas=${summary.regresionesNoEjecutadas})`
    );
  }
  if (summary.extrasObligatoriosPendientes > 0) {
    const missingExtras = REQUIRED_EXTRA_TESTS.filter((id) => extrasMap[id] !== 'APROBADO');
    rejectionReasons.push(`REQUIRED_EXTRAS_INCOMPLETE (${missingExtras.join(', ')})`);
  }
  if (!rollbackObserved) {
    rejectionReasons.push(
      `ROLLBACK_NOT_OBSERVED (beginCount=${beginIndices.length}, rollbackCount=${rollbackIndices.length}, commitCount=${commitCount})`
    );
  }

  const extras = Object.entries(extrasMap).map(([id, status]) => ({ id, status }));
  const sequentialSuitePassed = rejectionReasons.length === 0;
  const blockAFullyApproved = false;

  return {
    exitCode,
    signal: processMeta.signal || null,
    timedOut: Boolean(processMeta.timedOut),
    rollbackObserved,
    transactionBoundaries: {
      beginCount: beginIndices.length,
      rollbackCount: rollbackIndices.length,
      commitCount,
      ordered: beginIndices.length === 1 && rollbackIndices.length === 1 && beginIndices[0] < rollbackIndices[0]
    },
    sequentialSuitePassed,
    delegatedCriteriaPending,
    concurrencySuitePassed: null,
    blockAFullyApproved,
    summary,
    criteria,
    regressions,
    extras,
    anomalies,
    errors,
    rejectionReasons
  };
}

/**
 * Instantánea determinista de solo lectura de las 11 tablas esperadas (EX-F04).
 * En auth.users hashea atributos relevantes NO sensibles (sin encrypted_password ni tokens).
 */
export function captureSandboxStateSnapshot(dockerContextName, containerId, spawnImpl = spawnSync) {
  const sql = [
    'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;',
    "SELECT '__SNAPSHOT__:' || pg_catalog.jsonb_build_object(",
    "  'auth_users', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(pg_catalog.jsonb_build_object('id', id, 'email', email, 'aud', aud, 'role', role, 'created_at', created_at, 'updated_at', updated_at, 'deleted_at', deleted_at, 'banned_until', banned_until)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM auth.users),",
    "  'celex_user_roles', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY auth_user_id)), 'EMPTY')) FROM public.celex_user_roles t),",
    "  'alumnos_celex', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.alumnos_celex t),",
    "  'profesores_celex', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.profesores_celex t),",
    "  'cursos_idiomas_celex', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.cursos_idiomas_celex t),",
    "  'solicitudes_preregistro', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.solicitudes_preregistro t),",
    "  'inscripciones_acreditadas', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.inscripciones_acreditadas t),",
    "  'bitacora_auditoria_udi', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.bitacora_auditoria_udi t),",
    "  'support_tickets', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.support_tickets t),",
    "  'support_messages', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.support_messages t),",
    "  'support_status_history', (SELECT pg_catalog.jsonb_build_object('count', COUNT(*), 'hash', COALESCE(pg_catalog.md5(pg_catalog.string_agg(row_to_json(t)::TEXT, '|' ORDER BY id)), 'EMPTY')) FROM public.support_status_history t)",
    ')::TEXT;'
  ].join(' ');

  let res;
  try {
    res = spawnImpl(
      'docker',
      [
        '--context', dockerContextName,
        'exec', containerId,
        'psql', '-h', '127.0.0.1', '-p', '5432', '-U', EXPECTED_PG_USER, '-d', EXPECTED_PG_DATABASE,
        '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql
      ],
      { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (err) {
    return { ok: false, digest: null, state: null, error: `SNAPSHOT_SPAWN_EXCEPTION: ${err.message}` };
  }

  if (res.status !== 0 || res.error) {
    return { ok: false, digest: null, state: null, error: String(res.stderr || res.error?.message || 'SNAPSHOT_FAILED').trim() };
  }

  const snapLines = String(res.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('__SNAPSHOT__:'));
  if (snapLines.length !== 1) {
    return { ok: false, digest: null, state: null, error: `SNAPSHOT_MARKER_COUNT_INVALID (${snapLines.length})` };
  }

  try {
    const jsonPayload = snapLines[0].slice('__SNAPSHOT__:'.length);
    const state = JSON.parse(jsonPayload);
    const validation = validateSnapshotStructure(state);
    if (!validation.ok) {
      return { ok: false, digest: null, state: null, error: validation.error };
    }
    const canonical = JSON.stringify(
      EXPECTED_SNAPSHOT_TABLES.reduce((acc, k) => {
        acc[k] = { count: state[k].count, hash: state[k].hash };
        return acc;
      }, {})
    );
    const digest = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').toUpperCase();
    return { ok: true, digest, state, error: null };
  } catch (err) {
    return { ok: false, digest: null, state: null, error: `SNAPSHOT_PARSE_ERROR: ${err.message}` };
  }
}

/**
 * Comprueba (y opcionalmente cancela) sesiones de uno o varios application_name exactos (EX-F03).
 * Exige EXACTAMENTE 1 marcador __REMAINING_SESSIONS__:<entero no negativo>; sin fallback numérico.
 */
export function cancelScopedPostgresSessions(
  dockerContextName,
  containerId,
  applicationNames,
  spawnImpl = spawnSync,
  { terminate = true } = {}
) {
  const namesList = Array.isArray(applicationNames) ? applicationNames : [applicationNames];
  if (namesList.length === 0) {
    throw new Error('[INVALID_APPLICATION_NAME] Se requiere al menos un application_name válido.');
  }
  const validated = namesList.map((n) => validateApplicationName(n));
  const inClause = validated.map((n) => `'${n}'`).join(', ');

  const statements = [];
  if (terminate) {
    statements.push(
      `SELECT pg_catalog.pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE application_name IN (${inClause}) AND pid <> pg_catalog.pg_backend_pid();`
    );
  }
  statements.push(
    `SELECT '__REMAINING_SESSIONS__:' || COUNT(*)::TEXT FROM pg_catalog.pg_stat_activity WHERE application_name IN (${inClause}) AND pid <> pg_catalog.pg_backend_pid();`
  );

  let res;
  try {
    res = spawnImpl(
      'docker',
      [
        '--context', dockerContextName,
        'exec', containerId,
        'psql', '-h', '127.0.0.1', '-p', '5432', '-U', EXPECTED_PG_USER, '-d', EXPECTED_PG_DATABASE,
        '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', statements.join(' ')
      ],
      { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (err) {
    return {
      ok: false,
      remainingSessions: null,
      error: `SESSION_CHECK_EXCEPTION: ${err.message}`,
      stderr: ''
    };
  }

  const rawLines = String(res.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const markerLines = rawLines.filter((l) => l.startsWith('__REMAINING_SESSIONS__:'));
  if (res.status !== 0 || res.error) {
    return {
      ok: false,
      remainingSessions: null,
      error: `SESSION_CHECK_COMMAND_FAILED (status=${res.status})`,
      stderr: String(res.stderr || res.error?.message || '').trim()
    };
  }
  if (markerLines.length !== 1) {
    return {
      ok: false,
      remainingSessions: null,
      error: `SESSION_MARKER_COUNT_INVALID (${markerLines.length})`,
      stderr: String(res.stderr || '').trim()
    };
  }

  const m = markerLines[0].match(/^__REMAINING_SESSIONS__:(\d+)$/);
  if (!m) {
    return {
      ok: false,
      remainingSessions: null,
      error: `SESSION_MARKER_VALUE_INVALID (${markerLines[0]})`,
      stderr: String(res.stderr || '').trim()
    };
  }

  const remaining = Number(m[1]);
  return {
    ok: Number.isInteger(remaining) && remaining === 0,
    remainingSessions: remaining,
    checkedApplicationNames: validated,
    error: remaining === 0 ? null : `ACTIVE_SESSIONS_REMAINING (${remaining})`,
    stderr: String(res.stderr || '').trim()
  };
}

/**
 * Consolidación integral sin falsos positivos (Bloque F06: EX-F05, UT-F01, UT-F06).
 * Nunca confía únicamente en indicadores booleanos generales; verifica cada evidencia individual.
 */
export function consolidateBlockAResults(securityResult, concurrencyResult, expectedHashes) {
  const reasons = [];

  if (!securityResult || typeof securityResult !== 'object' || !concurrencyResult || typeof concurrencyResult !== 'object') {
    return {
      blockAFullyApproved: false,
      approvedTotal: 0,
      regressionsApproved: 0,
      extrasApproved: 0,
      delegatedPending: ['34'],
      reasons: ['Faltan resultados de suite secuencial o concurrente.']
    };
  }

  // 1. Identidad del contenedor
  if (!CONTAINER_ID_PATTERN.test(String(securityResult.targetContainerId || ''))) {
    reasons.push('targetContainerId inválido o ausente en suite secuencial.');
  }
  if (!CONTAINER_ID_PATTERN.test(String(concurrencyResult.targetContainerId || ''))) {
    reasons.push('targetContainerId inválido o ausente en suite concurrente.');
  }
  if (securityResult.targetContainerId !== concurrencyResult.targetContainerId) {
    reasons.push('Los resultados pertenecen a contenedores distintos.');
  }

  // 2. batchId y runId obligatorios
  const secBatch = typeof securityResult.executionMetadata?.batchId === 'string' ? securityResult.executionMetadata.batchId.trim() : '';
  const concBatch = typeof concurrencyResult.batchId === 'string' ? concurrencyResult.batchId.trim() : '';
  if (secBatch.length < 3) reasons.push('batchId ausente o inválido en suite secuencial.');
  if (concBatch.length < 3) reasons.push('batchId ausente o inválido en suite concurrente.');
  if (secBatch && concBatch && secBatch !== concBatch) {
    reasons.push(`batchId discrepante entre secuencial ('${secBatch}') y concurrente ('${concBatch}').`);
  }
  if (!RUN_ID_PATTERN.test(String(securityResult.executionMetadata?.runId || ''))) {
    reasons.push('runId inválido o ausente en suite secuencial.');
  }
  if (!RUN_ID_PATTERN.test(String(concurrencyResult.runId || ''))) {
    reasons.push('runId inválido o ausente en suite concurrente.');
  }

  // 3. Huellas esperadas y evidencia de migración 03 efectivamente aplicada
  if (!expectedHashes || typeof expectedHashes !== 'object') {
    reasons.push('expectedHashes es obligatorio para consolidación.');
  } else {
    const requiredHashChecks = [
      ['migration03Sha256', securityResult.executionMetadata?.migration03FileSha256, 'Archivo Migración 03 (secuencial)'],
      ['migration03Sha256', concurrencyResult.migration03FileSha256, 'Archivo Migración 03 (concurrente)'],
      ['securitySqlSha256', securityResult.executionMetadata?.sqlFileSha256, 'Suite SQL de seguridad'],
      ['concurrencyRunnerSha256', concurrencyResult.fileSha256, 'Ejecutor de concurrencia']
    ];
    for (const [key, actualVal, label] of requiredHashChecks) {
      const expectedVal = typeof expectedHashes[key] === 'string' ? expectedHashes[key].toUpperCase() : '';
      if (!SHA256_HEX_PATTERN.test(expectedVal)) {
        reasons.push(`Huella esperada obligatoria ausente o inválida: ${key}`);
      } else if (actualVal !== expectedVal) {
        reasons.push(`Huella SHA-256 discrepante para ${label} (${key}).`);
      }
    }

    const secMigCheck = validateAppliedMigrationEvidence(
      securityResult.executionMetadata?.appliedMigrationEvidence,
      expectedHashes.migration03Sha256,
      securityResult.targetContainerId
    );
    if (!secMigCheck.ok) {
      reasons.push(`Evidencia de migración aplicada inválida en secuencial: ${secMigCheck.issues.join(' ')}`);
    }
    const concMigCheck = validateAppliedMigrationEvidence(
      concurrencyResult.appliedMigrationEvidence,
      expectedHashes.migration03Sha256,
      concurrencyResult.targetContainerId
    );
    if (!concMigCheck.ok) {
      reasons.push(`Evidencia de migración aplicada inválida en concurrencia: ${concMigCheck.issues.join(' ')}`);
    }
  }

  // 4. Evidencia secuencial individual (NO confiar solo en sequentialSuitePassed / cleanupVerified)
  if (securityResult.exitCode !== 0 || securityResult.timedOut === true || securityResult.signal !== null) {
    reasons.push('Proceso secuencial no finalizó limpiamente con código 0.');
  }
  if (securityResult.sequentialSuitePassed !== true) {
    reasons.push('La suite secuencial no reportó sequentialSuitePassed=true.');
  }
  if (securityResult.rollbackObserved !== true || securityResult.transactionBoundaries?.ordered !== true) {
    reasons.push('Evidencia de transacción BEGIN...ROLLBACK ordenada ausente o inválida en secuencial.');
  }
  if (
    securityResult.preSnapshot?.ok !== true ||
    securityResult.postSnapshot?.ok !== true ||
    !SHA256_HEX_PATTERN.test(String(securityResult.preSnapshot?.digest || '')) ||
    securityResult.preSnapshot.digest !== securityResult.postSnapshot.digest ||
    securityResult.stateUnchanged !== true ||
    securityResult.cleanupVerified !== true
  ) {
    reasons.push('Conservación de estado inicial o limpieza secuencial no demostrada mediante instantáneas válidas.');
  }
  if (securityResult.sessionCleanup?.ok !== true || securityResult.sessionCleanup?.remainingSessions !== 0) {
    reasons.push('Sesiones residuales o verificación de sesiones incompleta en suite secuencial.');
  }
  if (!Array.isArray(securityResult.errors) || securityResult.errors.length > 0) {
    reasons.push('Existen errores registrados en la suite secuencial.');
  }
  if (!Array.isArray(securityResult.anomalies) || securityResult.anomalies.length > 0) {
    reasons.push('Existen anomalías registradas en la suite secuencial.');
  }
  if (Array.isArray(securityResult.rejectionReasons) && securityResult.rejectionReasons.length > 0) {
    reasons.push(`Suite secuencial conserva motivos de rechazo: ${securityResult.rejectionReasons.join(', ')}`);
  }

  // 5. Evidencia individual de los 48 criterios originales
  const criteriaMap = securityResult.criteria || {};
  let origApproved = 0;
  for (let i = 1; i <= 48; i += 1) {
    const id = String(i).padStart(2, '0');
    const st = criteriaMap[id];
    if (DELEGATED_CONCURRENCY_CRITERIA.has(i)) {
      if (st !== 'DELEGADO_A_CONCURRENCIA') {
        reasons.push(`Criterio delegado #${id} no tiene estado DELEGADO_A_CONCURRENCIA (estado=${String(st)}).`);
      }
    } else if (st === 'APROBADO') {
      origApproved += 1;
    } else {
      reasons.push(`Criterio original #${id} no aprobado individualmente (estado=${String(st)}).`);
    }
  }

  // 6. Evidencia individual de las 7 regresiones obligatorias
  const regMap = securityResult.regressions || {};
  let regApproved = 0;
  for (const regId of REQUIRED_M03_REGRESSIONS) {
    if (regMap[regId] === 'APROBADO') regApproved += 1;
    else reasons.push(`Regresión obligatoria ${regId} no aprobada individualmente (estado=${String(regMap[regId])}).`);
  }

  // 7. Evidencia individual de las 11 pruebas EXTRA obligatorias (F06)
  const extrasById = new Map(
    (Array.isArray(securityResult.extras) ? securityResult.extras : []).map((e) => [e?.id, e?.status])
  );
  let extrasApproved = 0;
  for (const extraId of REQUIRED_EXTRA_TESTS) {
    if (extrasById.get(extraId) === 'APROBADO') extrasApproved += 1;
    else reasons.push(`Prueba EXTRA obligatoria ausente o no aprobada: ${extraId}`);
  }

  // 8. Evidencia individual de los escenarios concurrentes requeridos, solapamiento, SQLSTATE y persistencia (F06)
  if (concurrencyResult.concurrencySuitePassed !== true) {
    reasons.push('La suite de concurrencia no fue superada.');
  }
  if (Array.isArray(concurrencyResult.errors) && concurrencyResult.errors.length > 0) {
    reasons.push('Existen errores registrados en la suite de concurrencia.');
  }
  const scenarios = concurrencyResult.scenarios || {};
  for (const scName of REQUIRED_CONCURRENCY_SCENARIOS) {
    const sc = scenarios[scName];
    if (!sc || sc.status !== 'PASS') {
      reasons.push(`Escenario concurrente obligatorio '${scName}' ausente o no aprobado.`);
      continue;
    }
    const bar = sc.barrierEvidence;
    if (
      sc.overlapVerified !== true ||
      !bar ||
      bar.coordinatorAcquired !== true ||
      bar.bothReachedBarrier !== true ||
      bar.coordinatorReleased !== true ||
      !Array.isArray(bar.waitingPids) ||
      bar.waitingPids.length !== 2 ||
      bar.waitingPids[0] === bar.waitingPids[1]
    ) {
      reasons.push(`Escenario concurrente '${scName}' carece de evidencia verificable de barrera/solapamiento.`);
    }
    if (sc.persistedVerified !== true || !sc.persistedCheck) {
      reasons.push(`Escenario concurrente '${scName}' carece de verificación de estado persistido.`);
    }
    if (scName === 'sameIdemDifferentPayload' || scName === 'duplicatePreregistration') {
      if (sc.expectedSqlState !== '23505' || sc.observedSqlState !== '23505' || sc.rejectionTimedOut === true) {
        reasons.push(`Escenario negativo '${scName}' no demostró rechazo funcional exacto SQLSTATE 23505.`);
      }
    }
  }

  // Último cupo permanece documentado como dependencia (nunca contado como ejecutado/aprobado)
  const lastSlot = scenarios.lastSlotEnrollmentConfirmation;
  if (!lastSlot || lastSlot.status !== 'BLOCKED_BY_DEPENDENCY') {
    reasons.push('lastSlotEnrollmentConfirmation debe documentarse explícitamente como BLOCKED_BY_DEPENDENCY.');
  }

  // 9. Limpieza concurrente, instantáneas y sesiones residuales
  if (
    concurrencyResult.preSnapshot?.ok !== true ||
    concurrencyResult.postSnapshot?.ok !== true ||
    !SHA256_HEX_PATTERN.test(String(concurrencyResult.preSnapshot?.digest || '')) ||
    concurrencyResult.preSnapshot.digest !== concurrencyResult.postSnapshot.digest ||
    concurrencyResult.stateUnchanged !== true ||
    concurrencyResult.cleanupVerified !== true
  ) {
    reasons.push('Conservación de estado inicial o limpieza concurrente no demostrada mediante instantáneas válidas.');
  }
  const postClean = concurrencyResult.postCleanupCounts;
  const requiredCleanKeys = ['tickets', 'messages', 'history', 'preregistrations', 'roles', 'students', 'authUsers', 'auditLogs'];
  if (!postClean || requiredCleanKeys.some((k) => postClean[k] !== 0)) {
    reasons.push('Verificación post-limpieza concurrente incompleta o con residuos en alguna de las 8 tablas.');
  }
  if (concurrencyResult.sessionCleanup?.ok !== true || concurrencyResult.sessionCleanup?.remainingSessions !== 0) {
    reasons.push('Sesiones residuales o cierre incompleto en suite concurrente.');
  }
  if (concurrencyResult.cleanupSessionCheck?.ok !== true || concurrencyResult.cleanupSessionCheck?.remainingSessions !== 0) {
    reasons.push('Sesiones residuales de limpieza no verificadas en suite concurrente.');
  }

  const c34Proven =
    scenarios.sameIdemSamePayload?.status === 'PASS' &&
    scenarios.sameIdemSamePayload?.overlapVerified === true &&
    scenarios.sameIdemSamePayload?.persistedVerified === true &&
    scenarios.sameIdemDifferentPayload?.status === 'PASS' &&
    scenarios.sameIdemDifferentPayload?.overlapVerified === true &&
    scenarios.sameIdemDifferentPayload?.persistedVerified === true &&
    Array.isArray(concurrencyResult.satisfiedDelegatedCriteria) &&
    concurrencyResult.satisfiedDelegatedCriteria.includes('34');

  const stillPending = c34Proven ? [] : ['34'];
  if (!c34Proven) {
    reasons.push('Criterio #34 no cuenta con evidencia concurrente completa (solapamiento + persistencia + SQLSTATE).');
  }

  const blockAFullyApproved = reasons.length === 0;
  return {
    blockAFullyApproved,
    approvedTotal: blockAFullyApproved ? 48 : origApproved,
    regressionsApproved: regApproved,
    extrasApproved,
    delegatedPending: stillPending,
    documentedDependencies: ['lastSlotEnrollmentConfirmation (BLOCKED_BY_DEPENDENCY)'],
    reasons
  };
}

export function runSecuritySuiteLocal(options = {}, deps = {}) {
  if (options.allowPartialIsolationOverride !== undefined) {
    throw new Error('[OVERRIDE_FORBIDDEN] allowPartialIsolationOverride está prohibido y fue eliminado (VF-11).');
  }

  const authorized = options.authorized === true;
  const guardImpl = deps.verifySandboxGuard || verifySandboxGuard;
  const spawnImpl = deps.spawnSync || spawnSync;
  const fsImpl = deps.fs || fs;
  const processTimeoutMs = Number.isFinite(options.processTimeoutMs) ? options.processTimeoutMs : 60_000;

  const runId = options.runId !== undefined
    ? validateRunId(options.runId)
    : validateRunId(`sec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
  const applicationName = buildApplicationName('sisae_sec', runId);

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
    throw new Error(`[GUARD_BLOCKED_EXECUTION] La guardia impidió la ejecución (${detail}).`);
  }

  // EX-F07: Exigir huellas esperadas y evidencia de migración aplicada ANTES de iniciar cualquier prueba SQL
  const expectedHashes = options.expectedHashes;
  const expSqlSha = typeof expectedHashes?.securitySqlSha256 === 'string' ? expectedHashes.securitySqlSha256.toUpperCase() : '';
  const expM03Sha = typeof expectedHashes?.migration03Sha256 === 'string' ? expectedHashes.migration03Sha256.toUpperCase() : '';
  if (!SHA256_HEX_PATTERN.test(expSqlSha) || !SHA256_HEX_PATTERN.test(expM03Sha)) {
    throw new Error('[EXPECTED_HASHES_MISSING] Se requieren expectedHashes.securitySqlSha256 y expectedHashes.migration03Sha256 válidos antes de ejecutar.');
  }

  const appliedMigValidation = validateAppliedMigrationEvidence(
    options.appliedMigrationEvidence,
    expM03Sha,
    guard.containerId
  );
  if (!appliedMigValidation.ok) {
    throw new Error(`[APPLIED_MIGRATION_EVIDENCE_MISSING] ${appliedMigValidation.issues.join(' ')}`);
  }

  const dockerContextName = guard.dockerContext?.name || 'desktop-linux';
  const sqlPath = options.sqlPath || resolveSqlPath(import.meta.url, 'phase_17_4_2_2_A_security_tests.sql');
  const migration03Path = options.migration03Path || resolveMigration03Path(import.meta.url);

  const sqlFile = readFileWithRawSha256(sqlPath, fsImpl);
  const migration03File = readFileWithRawSha256(migration03Path, fsImpl);

  if (sqlFile.sha256 !== expSqlSha) {
    throw new Error(`[HASH_MISMATCH_BEFORE_EXECUTION] Suite SQL en disco (${sqlFile.sha256}) difiere de expectedHashes.securitySqlSha256 (${expSqlSha}).`);
  }
  if (migration03File.sha256 !== expM03Sha) {
    throw new Error(`[HASH_MISMATCH_BEFORE_EXECUTION] Migración 03 en disco (${migration03File.sha256}) difiere de expectedHashes.migration03Sha256 (${expM03Sha}).`);
  }

  // Instantánea previa obligatoria (11 tablas)
  const preSnapshot = captureSandboxStateSnapshot(dockerContextName, guard.containerId, spawnImpl);
  if (!preSnapshot.ok) {
    throw new Error(`[PRE_SNAPSHOT_FAILED] No fue posible capturar el estado previo del sandbox: ${preSnapshot.error}`);
  }

  const wrappedSql = [
    `SET application_name = '${applicationName}';`,
    "SET statement_timeout = '30s';",
    "SET lock_timeout = '5s';",
    sqlFile.text
  ].join('\n');

  let spawnRes = null;
  let unexpectedExecError = null;
  let sessionCleanup = { ok: false, remainingSessions: null, error: 'NOT_EXECUTED' };
  let postSnapshot = { ok: false, digest: null, state: null, error: 'NOT_EXECUTED' };

  // EX-F06: try/finally garantiza verificación de sesiones y postSnapshot incluso ante excepciones inesperadas
  try {
    spawnRes = spawnImpl(
      'docker',
      [
        '--context', dockerContextName,
        'exec', '-i', guard.containerId,
        'psql', '-h', '127.0.0.1', '-p', '5432', '-U', EXPECTED_PG_USER, '-d', EXPECTED_PG_DATABASE,
        '-X', '-v', 'ON_ERROR_STOP=1'
      ],
      {
        input: wrappedSql,
        encoding: 'utf8',
        timeout: processTimeoutMs,
        stdio: ['pipe', 'pipe', 'pipe']
      }
    );
  } catch (err) {
    unexpectedExecError = err;
  } finally {
    const timedOutLocal = spawnRes?.error?.code === 'ETIMEDOUT';
    const exitLocal = typeof spawnRes?.status === 'number' ? spawnRes.status : 1;
    const shouldTerminate = Boolean(unexpectedExecError) || timedOutLocal || Boolean(spawnRes?.signal) || exitLocal !== 0;

    try {
      sessionCleanup = cancelScopedPostgresSessions(
        dockerContextName,
        guard.containerId,
        applicationName,
        spawnImpl,
        { terminate: shouldTerminate }
      );
    } catch (cleanErr) {
      sessionCleanup = { ok: false, remainingSessions: null, error: `SESSION_CLEANUP_THREW: ${cleanErr.message}` };
    }

    try {
      postSnapshot = captureSandboxStateSnapshot(dockerContextName, guard.containerId, spawnImpl);
    } catch (snapErr) {
      postSnapshot = { ok: false, digest: null, state: null, error: `POST_SNAPSHOT_THREW: ${snapErr.message}` };
    }
  }

  const timedOut = spawnRes?.error?.code === 'ETIMEDOUT';
  const exitCode = unexpectedExecError ? 1 : (typeof spawnRes?.status === 'number' ? spawnRes.status : 1);
  const stdout = String(spawnRes?.stdout || '');
  const stderr = String(spawnRes?.stderr || '');

  const parsed = parseSecurityTestOutput(stdout, stderr, exitCode, {
    timedOut,
    signal: spawnRes?.signal || null,
    errorCode: spawnRes?.error?.code || null,
    errorMessage: unexpectedExecError ? unexpectedExecError.message : (spawnRes?.error?.message || null)
  });

  const stateUnchanged = Boolean(preSnapshot.ok && postSnapshot.ok && preSnapshot.digest === postSnapshot.digest);

  if (!sessionCleanup.ok) {
    parsed.errors.push(`ACTIVE_TEST_SESSIONS_REMAINING: ${sessionCleanup.error || JSON.stringify(sessionCleanup)}`);
    parsed.rejectionReasons.push('ACTIVE_TEST_SESSIONS_REMAINING');
  }
  if (!postSnapshot.ok) {
    parsed.errors.push(`POST_SNAPSHOT_FAILED: ${postSnapshot.error}`);
    parsed.rejectionReasons.push('POST_SNAPSHOT_FAILED');
  } else if (!stateUnchanged) {
    parsed.errors.push(`UNEXPECTED_PERSISTED_MUTATION: pre=${preSnapshot.digest} post=${postSnapshot.digest}`);
    parsed.rejectionReasons.push('UNEXPECTED_PERSISTED_MUTATION');
  }

  const cleanupVerified =
    parsed.rollbackObserved === true &&
    sessionCleanup.ok === true &&
    sessionCleanup.remainingSessions === 0 &&
    stateUnchanged === true;

  if (!cleanupVerified) {
    parsed.sequentialSuitePassed = false;
  }

  return {
    targetContainerId: guard.containerId,
    dockerContext: dockerContextName,
    networkIsolationStatus: guard.networkIsolationStatus,
    executionMetadata: {
      runId,
      batchId: typeof options.batchId === 'string' && options.batchId.trim() ? options.batchId.trim() : null,
      timestamp: new Date().toISOString(),
      sqlFilePath: sqlPath,
      sqlFileSha256: sqlFile.sha256,
      migration03Path,
      migration03FileSha256: migration03File.sha256,
      appliedMigrationEvidence: options.appliedMigrationEvidence,
      applicationName
    },
    preSnapshot: { ok: preSnapshot.ok, digest: preSnapshot.digest },
    postSnapshot: { ok: postSnapshot.ok, digest: postSnapshot.digest },
    stateUnchanged,
    sessionCleanup,
    cleanupVerified,
    ...parsed
  };
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  if (process.argv.includes('--allow-partial-isolation-override')) {
    console.error('[OVERRIDE_FORBIDDEN] --allow-partial-isolation-override está prohibido y fue eliminado (VF-11).');
    process.exit(1);
  }
  try {
    const batchArg = process.argv.find((a) => a.startsWith('--batch-id='))?.split('=')[1];
    const runIdArg = process.argv.find((a) => a.startsWith('--run-id='))?.split('=')[1];
    const expSqlSha = process.argv.find((a) => a.startsWith('--expected-sql-sha256='))?.split('=')[1];
    const expM03Sha = process.argv.find((a) => a.startsWith('--expected-m03-sha256='))?.split('=')[1];
    const appliedEvidencePath = process.argv.find((a) => a.startsWith('--applied-migration-evidence='))?.split('=')[1];
    const appliedMigrationEvidence = appliedEvidencePath
      ? JSON.parse(fs.readFileSync(appliedEvidencePath, 'utf8'))
      : undefined;

    const result = runSecuritySuiteLocal({
      authorized: process.argv.includes('--authorized') || process.argv.includes('--authorized=YES'),
      batchId: batchArg,
      runId: runIdArg,
      expectedHashes: { securitySqlSha256: expSqlSha, migration03Sha256: expM03Sha },
      appliedMigrationEvidence
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.sequentialSuitePassed) {
      console.error('SUITE SQL SECUENCIAL NO SUPERADA:', result.rejectionReasons.join(' | '));
      process.exit(1);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
