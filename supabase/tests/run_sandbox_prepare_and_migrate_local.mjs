/**
 * SISAE – Módulo CELEX UPIICSA IPN (Fase 17.4.2.2-A.3 — Sección 6)
 * Ejecutor controlado para la aplicación ordenada de:
 *   1. base-schema   (EMPTY_PUBLIC -> 00_base_schema_sanitized.sql)
 *   2. synthetic-seed (BASE_SCHEMA_EMPTY_DATA -> 00b_synthetic_seed.sql)
 *   3. migration-01  (PRE_MIGRATION_SEEDED -> 20261201_phase17_4_2_01_identity_roles_and_rls_prep.sql)
 *   4. migration-02  (POST_MIGRATION_01 -> 20261201_phase17_4_2_02_support_tickets_hardened.sql)
 *   5. migration-03  (POST_MIGRATION_02 -> 20261201_phase17_4_2_03_rls_least_privilege_activation.sql)
 *
 * - Exige autorización expresa y verifica la guardia en modo EXECUTION antes de CADA paso.
 * - Usa el contexto Docker y containerId exactos verificados por la guardia.
 * - Sin overrides de aislamiento (VF-11) y sin reinicios destructivos automáticos ante fallo.
 */

import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  verifySandboxGuard,
  DEFAULT_SANDBOX_DIR,
  EXPECTED_PG_DATABASE,
  EXPECTED_PG_USER
} from './verify_sandbox_guard.mjs';
import { cancelScopedPostgresSessions } from './run_security_tests_local.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(THIS_DIR, '..', 'migrations');

export function buildPreparationSteps(sandboxDir = DEFAULT_SANDBOX_DIR) {
  const sandboxSqlDir = path.join(sandboxDir, 'sandbox_sql');
  return [
    {
      id: 'base-schema',
      expectedPreStage: 'EMPTY_PUBLIC',
      expectedPostStage: 'BASE_SCHEMA_EMPTY_DATA',
      sqlPath: path.join(sandboxSqlDir, '00_base_schema_sanitized.sql')
    },
    {
      id: 'synthetic-seed',
      expectedPreStage: 'BASE_SCHEMA_EMPTY_DATA',
      expectedPostStage: 'PRE_MIGRATION_SEEDED',
      sqlPath: path.join(sandboxSqlDir, '00b_synthetic_seed.sql')
    },
    {
      id: 'migration-01',
      expectedPreStage: 'PRE_MIGRATION_SEEDED',
      expectedPostStage: 'POST_MIGRATION_01',
      sqlPath: path.join(MIGRATIONS_DIR, '20261201_phase17_4_2_01_identity_roles_and_rls_prep.sql')
    },
    {
      id: 'migration-02',
      expectedPreStage: 'POST_MIGRATION_01',
      expectedPostStage: 'POST_MIGRATION_02',
      sqlPath: path.join(MIGRATIONS_DIR, '20261201_phase17_4_2_02_support_tickets_hardened.sql')
    },
    {
      id: 'migration-03',
      expectedPreStage: 'POST_MIGRATION_02',
      expectedPostStage: 'POST_MIGRATION',
      sqlPath: path.join(MIGRATIONS_DIR, '20261201_phase17_4_2_03_rls_least_privilege_activation.sql')
    }
  ];
}

export function runPrepareAndMigrateLocal(options = {}, deps = {}) {
  // VF-11: Sin overrides
  if (options.allowPartialIsolationOverride !== undefined) {
    throw new Error('[OVERRIDE_FORBIDDEN] allowPartialIsolationOverride está prohibido y fue eliminado (VF-11).');
  }

  const authorized = options.authorized === true || process.env.SISAE_SANDBOX_AUTHORIZED === 'YES';
  const sandboxDir = options.sandboxDir || DEFAULT_SANDBOX_DIR;
  const requestedStep = options.step || 'all';
  const guardImpl = deps.verifySandboxGuard || verifySandboxGuard;
  const spawnImpl = deps.spawnSync || spawnSync;
  const fsImpl = deps.fs || fs;
  const processTimeoutMs = Number.isFinite(options.processTimeoutMs) ? options.processTimeoutMs : 60_000;

  const allSteps = buildPreparationSteps(sandboxDir);
  const selectedSteps = requestedStep === 'all'
    ? allSteps
    : allSteps.filter((s) => s.id === requestedStep);

  if (selectedSteps.length === 0) {
    throw new Error(`[UNKNOWN_PREP_STEP] Paso desconocido: '${requestedStep}'. Válidos: all, ${allSteps.map((s) => s.id).join(', ')}`);
  }

  const results = [];

  for (const step of selectedSteps) {
    // Verificar guardia en modo EXECUTION con la precondición exacta del paso
    const guard = guardImpl({
      mode: 'EXECUTION',
      authorized,
      expectedStage: step.expectedPreStage,
      sandboxDir
    });

    if (!guard || guard.executionPermitted !== true) {
      const detail = Array.isArray(guard?.pendingIsolationChecks) && guard.pendingIsolationChecks.length > 0
        ? guard.pendingIsolationChecks.join('; ')
        : `networkIsolationStatus=${String(guard?.networkIsolationStatus || 'UNKNOWN')}`;
      throw new Error(`[GUARD_BLOCKED_EXECUTION] Paso '${step.id}' bloqueado por la guardia (${detail}).`);
    }

    const sqlContent = fsImpl.readFileSync(step.sqlPath, 'utf8');
    const sqlSha256 = crypto.createHash('sha256').update(sqlContent, 'utf8').digest('hex').toUpperCase();
    const dockerContextName = guard.dockerContext?.name || 'desktop-linux';
    const applicationName = `sisae_prep_${step.id}_${Date.now()}`;

    const wrappedSql = [
      `SET application_name = '${applicationName}';`,
      "SET statement_timeout = '30s';",
      "SET lock_timeout = '5s';",
      sqlContent
    ].join('\n');

    const spawnRes = spawnImpl(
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

    const timedOut = spawnRes.error?.code === 'ETIMEDOUT';
    const exitCode = typeof spawnRes.status === 'number' ? spawnRes.status : 1;

    if (timedOut || spawnRes.signal || exitCode !== 0) {
      const sessionCleanup = cancelScopedPostgresSessions(dockerContextName, guard.containerId, applicationName, spawnImpl);
      throw new Error(
        `[PREP_STEP_FAILED:${step.id}] exitCode=${exitCode} timedOut=${timedOut} signal=${String(spawnRes.signal || 'none')} ` +
        `sessionCleanupOk=${sessionCleanup.ok} stderr=${String(spawnRes.stderr || spawnRes.error?.message || '').trim()}`
      );
    }

    // Verificar post-condición mediante guardia en modo DIAGNOSTIC (solo lectura)
    const postGuard = guardImpl({
      mode: 'DIAGNOSTIC',
      expectedStage: step.expectedPostStage,
      sandboxDir
    });

    results.push({
      step: step.id,
      sqlPath: step.sqlPath,
      sqlSha256,
      targetContainerId: guard.containerId,
      dockerContext: dockerContextName,
      exitCode,
      postStageVerified: postGuard.expectedStage,
      publicTableCount: postGuard.pgIdentity?.publicTableCount ?? null
    });
  }

  return {
    ok: true,
    stepsExecuted: results.length,
    results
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
    const stepArg = process.argv.find((a) => a.startsWith('--step='))?.split('=')[1] || 'all';
    const authorized = process.argv.includes('--authorized') || process.argv.includes('--authorized=YES');
    const output = runPrepareAndMigrateLocal({ step: stepArg, authorized });
    console.log(JSON.stringify(output, null, 2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
