// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN (FASE 17.4.2.2-A.3 — VF-01 A VF-07, VF-11, VF-14)
// GUARDIA AUTOMÁTICA DE SANDBOX (MODOS DIAGNOSTIC Y EXECUTION)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

export const DEFAULT_SANDBOX_DIR = 'C:\\Users\\Aless\\SISAE-Sandbox';
export const EXPECTED_PROJECT_ID = 'SISAE-Sandbox';
export const EXPECTED_CONTAINER = 'supabase_db_SISAE-Sandbox';
export const EXPECTED_MARKER = 'SISAE_LOCAL_SANDBOX_ONLY_V1';
export const EXPECTED_PG_DATABASE = 'postgres';
export const EXPECTED_PG_USER = 'postgres';

export const EXPECTED_FIREWALL_RULE = Object.freeze({
  id: '{8f90e15e-bbaa-4351-b355-dc683ae168b8}',
  displayName: 'SISAE-Sandbox Block Inbound 54321-54324',
  enabled: true,
  direction: 'Inbound',
  action: 'Block',
  profile: 'Any',
  protocol: 'TCP',
  localPort: '54321-54324',
  remotePort: 'Any',
  localAddress: 'Any',
  remoteAddress: 'Any'
});

export const BASE_TABLES_6 = Object.freeze([
  'alumnos_celex',
  'bitacora_auditoria_udi',
  'cursos_idiomas_celex',
  'inscripciones_acreditadas',
  'profesores_celex',
  'solicitudes_preregistro'
]);

export const POST_M01_TABLES_7 = Object.freeze([
  ...BASE_TABLES_6,
  'celex_user_roles'
].sort());

export const POST_M02_TABLES_10 = Object.freeze([
  ...POST_M01_TABLES_7,
  'support_messages',
  'support_status_history',
  'support_tickets'
].sort());

/**
 * Lista cerrada de etapas reconocidas (VF-07).
 * ANY solo está permitido en DIAGNOSTIC; prohibido en EXECUTION.
 */
export const VALID_STAGES = Object.freeze([
  'ANY',
  'EMPTY_PUBLIC',
  'BASE_SCHEMA_EMPTY_DATA',
  'PRE_MIGRATION_SEEDED',
  'POST_MIGRATION_01',
  'POST_MIGRATION_02',
  'POST_MIGRATION'
]);

const PLACEHOLDER_CONTAINER_IDS = new Set([
  'PENDING_DYNAMIC_BIND_ON_EXECUTION',
  'PENDING',
  'UNKNOWN',
  'TBD',
  'N/A'
]);

const ALLOWED_IPV4_PASS_STATUSES = new Set([
  'TIMED_OUT_VERIFIED',
  'CONNECTION_REFUSED_VERIFIED',
  'BLOCKED_VERIFIED'
]);

const ALLOWED_IPV6_PASS_STATUSES = new Set([
  'TIMED_OUT_VERIFIED',
  'CONNECTION_REFUSED_VERIFIED'
]);

const EXPOSED_OR_FAILED_STATUSES = new Set([
  'FAILED',
  'EXPOSED',
  'CONNECTED'
]);

const ALLOWED_RESULTS = new Set([
  'TIMEOUT',
  'CONNECTION_REFUSED',
  'NETWORK_UNREACHABLE',
  'CONNECTED',
  'PENDING'
]);

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const DEFAULT_MAX_AGE_HOURS = 168;
const HARD_MAX_AGE_HOURS = 720;

/**
 * Analizador JSONC real (C06): elimina comentarios // y /* ... * / fuera de cadenas
 * y comas finales antes de JSON.parse(), impidiendo falsos positivos por comentarios.
 */
export function parseJsonc(raw) {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    out += ch;
  }

  const cleaned = out.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(cleaned);
}

function isValidDockerContainerId(id) {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed || PLACEHOLDER_CONTAINER_IDS.has(trimmed.toUpperCase())) return false;
  return /^[0-9a-f]{12,64}$/i.test(trimmed);
}

function validateFirewallFields(ruleObj, labelPrefix = 'firewallRule') {
  const issues = [];
  if (!ruleObj || typeof ruleObj !== 'object') {
    return [`${labelPrefix} ausente o inválido`];
  }
  if (ruleObj.id !== EXPECTED_FIREWALL_RULE.id) {
    issues.push(`${labelPrefix}.id incompatible (${String(ruleObj.id)})`);
  }
  if (ruleObj.displayName !== EXPECTED_FIREWALL_RULE.displayName) {
    issues.push(`${labelPrefix}.displayName incompatible (${String(ruleObj.displayName)})`);
  }
  if (ruleObj.enabled !== true) {
    issues.push(`${labelPrefix}.enabled debe ser true (${String(ruleObj.enabled)})`);
  }
  if (ruleObj.direction !== EXPECTED_FIREWALL_RULE.direction) {
    issues.push(`${labelPrefix}.direction debe ser Inbound (${String(ruleObj.direction)})`);
  }
  if (ruleObj.action !== EXPECTED_FIREWALL_RULE.action) {
    issues.push(`${labelPrefix}.action debe ser Block (${String(ruleObj.action)})`);
  }
  if (ruleObj.profile !== EXPECTED_FIREWALL_RULE.profile) {
    issues.push(`${labelPrefix}.profile debe ser Any (${String(ruleObj.profile)})`);
  }
  if (ruleObj.protocol !== EXPECTED_FIREWALL_RULE.protocol) {
    issues.push(`${labelPrefix}.protocol debe ser TCP (${String(ruleObj.protocol)})`);
  }
  if (ruleObj.localPort !== EXPECTED_FIREWALL_RULE.localPort) {
    issues.push(`${labelPrefix}.localPort debe ser 54321-54324 (${String(ruleObj.localPort)})`);
  }
  if (ruleObj.remotePort !== EXPECTED_FIREWALL_RULE.remotePort) {
    issues.push(`${labelPrefix}.remotePort debe ser Any (${String(ruleObj.remotePort)})`);
  }
  if (ruleObj.localAddress !== EXPECTED_FIREWALL_RULE.localAddress) {
    issues.push(`${labelPrefix}.localAddress debe ser Any (${String(ruleObj.localAddress)})`);
  }
  if (ruleObj.remoteAddress !== EXPECTED_FIREWALL_RULE.remoteAddress) {
    issues.push(`${labelPrefix}.remoteAddress debe ser Any (${String(ruleObj.remoteAddress)})`);
  }
  return issues;
}

/**
 * Evalúa dinámicamente el estado de aislamiento (VF-01, VF-02, VF-03, VF-04).
 */
export function evaluateIsolationEvidence(evidenceObj, runtimeContext = {}) {
  const currentContainerId = typeof runtimeContext === 'string'
    ? runtimeContext
    : runtimeContext.containerId;
  const currentContainerCreatedAt = typeof runtimeContext === 'object' ? runtimeContext.containerCreatedAt : undefined;
  const liveFirewall = typeof runtimeContext === 'object' ? runtimeContext.liveFirewall : undefined;
  const nowMs = typeof runtimeContext === 'object' && Number.isFinite(runtimeContext.nowMs)
    ? runtimeContext.nowMs
    : Date.now();

  if (!evidenceObj || typeof evidenceObj !== 'object') {
    return { status: 'NOT_VERIFIED', pending: ['isolation_evidence.json ausente o inválido'] };
  }

  if (evidenceObj.projectId !== EXPECTED_PROJECT_ID) {
    return { status: 'FAILED', pending: ['projectId en isolation_evidence.json no coincide'] };
  }

  // VF-01: Vinculación estricta a containerId real, válido y coincidente
  if (!isValidDockerContainerId(evidenceObj.containerId)) {
    return {
      status: 'NOT_VERIFIED',
      pending: [`containerId en evidencia inválido o provisional: ${String(evidenceObj.containerId || '(vacío)')}`]
    };
  }
  if (!currentContainerId || !isValidDockerContainerId(currentContainerId)) {
    return { status: 'NOT_VERIFIED', pending: ['containerId del contenedor activo no verificado'] };
  }
  if (evidenceObj.containerId !== currentContainerId) {
    return {
      status: 'NOT_VERIFIED',
      pending: ['El containerId activo difiere de la evidencia registrada (evidencia invalidada)']
    };
  }
  if (
    evidenceObj.containerCreatedAt &&
    currentContainerCreatedAt &&
    evidenceObj.containerCreatedAt !== currentContainerCreatedAt
  ) {
    return {
      status: 'NOT_VERIFIED',
      pending: ['containerCreatedAt cambió respecto a la evidencia registrada (evidencia invalidada)']
    };
  }

  // VF-02: Vigencia de recordedAt y executedAt
  if (typeof evidenceObj.recordedAt !== 'string' || !evidenceObj.recordedAt.trim()) {
    return { status: 'NOT_VERIFIED', pending: ['recordedAt ausente en isolation_evidence.json'] };
  }
  const recordedMs = Date.parse(evidenceObj.recordedAt);
  if (!Number.isFinite(recordedMs)) {
    return { status: 'NOT_VERIFIED', pending: [`recordedAt inválido: ${evidenceObj.recordedAt}`] };
  }
  if (recordedMs > nowMs + MAX_CLOCK_SKEW_MS) {
    return { status: 'NOT_VERIFIED', pending: [`recordedAt está en el futuro: ${evidenceObj.recordedAt}`] };
  }
  const maxAgeHours = Number.isFinite(evidenceObj.maxAgeHours) && evidenceObj.maxAgeHours > 0
    ? Math.min(evidenceObj.maxAgeHours, HARD_MAX_AGE_HOURS)
    : DEFAULT_MAX_AGE_HOURS;
  if (nowMs - recordedMs > maxAgeHours * 3600 * 1000) {
    return {
      status: 'NOT_VERIFIED',
      pending: [`Evidencia caducada (antigüedad superior a ${maxAgeHours} horas desde ${evidenceObj.recordedAt})`]
    };
  }
  if (evidenceObj.executedAt !== undefined) {
    if (typeof evidenceObj.executedAt !== 'string' || !Number.isFinite(Date.parse(evidenceObj.executedAt))) {
      return { status: 'NOT_VERIFIED', pending: [`executedAt inválido: ${String(evidenceObj.executedAt)}`] };
    }
    const execMs = Date.parse(evidenceObj.executedAt);
    if (execMs > nowMs + 24 * 3600 * 1000) {
      return { status: 'NOT_VERIFIED', pending: [`executedAt en el futuro: ${evidenceObj.executedAt}`] };
    }
  }

  // VF-03: Validación exhaustiva del firewall (evidencia + estado efectivo vivo)
  const pending = [];
  const fwEvidenceIssues = validateFirewallFields(evidenceObj.firewallRule, 'firewallRule');
  if (evidenceObj.firewallRule?.portFilterVerifiedElevated !== true) {
    fwEvidenceIssues.push('firewallRule.portFilterVerifiedElevated debe ser true');
  }
  if (fwEvidenceIssues.length > 0) {
    return { status: 'FAILED', pending: fwEvidenceIssues };
  }

  if (liveFirewall !== undefined) {
    if (!liveFirewall || liveFirewall.ok !== true) {
      return {
        status: 'NOT_VERIFIED',
        pending: [`Firewall vivo no verificado: ${liveFirewall?.error || 'consulta fallida'}`]
      };
    }
    const liveIssues = validateFirewallFields(liveFirewall.rule, 'liveFirewall');
    if (liveIssues.length > 0) {
      return { status: 'FAILED', pending: liveIssues };
    }
  }

  // Control positivo local obligatorio
  if (evidenceObj.localPositiveControl?.tcpTestSucceeded !== true) {
    pending.push('localPositiveControl (127.0.0.1:54322)');
  }

  // VF-04: Validación estricta de estados permitidos según tipo (IPv4 vs IPv6)
  const checks = evidenceObj.externalChecks || {};
  const ipv4Keys = ['ipv4_54321', 'ipv4_54322_tcp', 'ipv4_54323', 'ipv4_54324'];
  let verifiedCount = 0;

  for (const k of ipv4Keys) {
    const entry = checks[k];
    if (!entry || typeof entry !== 'object' || entry.status === 'PENDING') {
      pending.push(k);
      continue;
    }
    if (entry.status === 'IPV6_UNROUTABLE_VERIFIED' || String(entry.status).includes('IPV6')) {
      return {
        status: 'FAILED',
        pending: [`Estado IPv6 inválido aplicado en comprobación IPv4 (${k}: ${entry.status})`]
      };
    }
    if (EXPOSED_OR_FAILED_STATUSES.has(entry.status) || entry.result === 'CONNECTED') {
      return { status: 'FAILED', pending: [`Exposición o fallo detectado en ${k}`] };
    }
    if (entry.result && !ALLOWED_RESULTS.has(entry.result)) {
      return { status: 'FAILED', pending: [`Resultado desconocido en ${k}: ${entry.result}`] };
    }
    if (entry.result === 'NETWORK_UNREACHABLE') {
      pending.push(`${k} (red inaccesible, no concluyente)`);
      continue;
    }
    if (k === 'ipv4_54322_tcp' && entry.method === 'HTTP_BROWSER') {
      return { status: 'FAILED', pending: ['ipv4_54322_tcp no puede validarse mediante navegador HTTP'] };
    }
    if (ALLOWED_IPV4_PASS_STATUSES.has(entry.status)) {
      verifiedCount += 1;
    } else {
      pending.push(`${k} (estado no reconocido: ${String(entry.status)})`);
    }
  }

  // Comprobación IPv6
  const v6 = checks.ipv6_54321_54324;
  if (!v6 || typeof v6 !== 'object' || v6.status === 'PENDING') {
    pending.push('ipv6_54321_54324');
  } else if (EXPOSED_OR_FAILED_STATUSES.has(v6.status) || v6.result === 'CONNECTED' || (Number.isFinite(v6.connectionsEstablished) && v6.connectionsEstablished > 0)) {
    return { status: 'FAILED', pending: ['Exposición IPv6 detectada en ipv6_54321_54324'] };
  } else if (v6.status === 'IPV6_UNROUTABLE_VERIFIED') {
    // VF-04: En este entorno existe IPv6 global; no aceptar ausencia de IPv6 automáticamente
    return {
      status: 'FAILED',
      pending: ['IPV6_UNROUTABLE_VERIFIED rechazado: el entorno posee direcciones IPv6 globales y requiere pruebas TCP IPv6']
    };
  } else if (v6.result === 'NETWORK_UNREACHABLE') {
    pending.push('ipv6_54321_54324 (red inaccesible, no concluyente)');
  } else if (ALLOWED_IPV6_PASS_STATUSES.has(v6.status)) {
    const attemptsOk = Number.isFinite(v6.attemptsTotal) && v6.attemptsTotal >= 8 && v6.connectionsEstablished === 0;
    const timeoutsOk = v6.status !== 'TIMED_OUT_VERIFIED' || (Number.isFinite(v6.timedOutCount) && v6.timedOutCount === v6.attemptsTotal);
    if (!attemptsOk || !timeoutsOk) {
      pending.push('ipv6_54321_54324 (conteo de intentos/timeouts incompleto)');
    } else {
      verifiedCount += 1;
    }
  } else {
    pending.push(`ipv6_54321_54324 (estado no reconocido: ${String(v6.status)})`);
  }

  const totalRequired = ipv4Keys.length + 1;
  if (pending.length === 0 && verifiedCount === totalRequired) {
    return { status: 'VERIFIED', pending: [] };
  }
  if (verifiedCount > 0) {
    return { status: 'PARTIAL', pending };
  }
  return { status: 'NOT_VERIFIED', pending };
}

function defaultExec(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function inspectLiveFirewallReadOnly(execImpl) {
  const psScript = [
    "$r = Get-NetFirewallRule -DisplayName 'SISAE-Sandbox Block Inbound 54321-54324' -ErrorAction Stop;",
    '$pf = $r | Get-NetFirewallPortFilter -ErrorAction Stop;',
    '$af = $r | Get-NetFirewallAddressFilter -ErrorAction Stop;',
    '[PSCustomObject]@{',
    '  id = [string]$r.Name;',
    '  displayName = [string]$r.DisplayName;',
    '  enabled = ($r.Enabled.ToString() -eq "True");',
    '  direction = $r.Direction.ToString();',
    '  action = $r.Action.ToString();',
    '  profile = $r.Profile.ToString();',
    '  protocol = [string]$pf.Protocol;',
    '  localPort = [string]($pf.LocalPort -join ",");',
    '  remotePort = [string]($pf.RemotePort -join ",");',
    '  localAddress = [string]($af.LocalAddress -join ",");',
    '  remoteAddress = [string]($af.RemoteAddress -join ",")',
    '} | ConvertTo-Json -Compress'
  ].join(' ');

  try {
    const raw = execImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    const parsed = JSON.parse(raw);
    return { ok: true, rule: parsed };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

function sameSortedStringArray(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const sorted = [...actual].sort();
  for (let i = 0; i < expected.length; i += 1) {
    if (sorted[i] !== expected[i]) return false;
  }
  return true;
}

function isRecognizedLocalDockerEndpoint(endpoint) {
  if (typeof endpoint !== 'string') return false;
  const trimmed = endpoint.trim();
  if (!trimmed) return false; // VF-05: rechazar endpoints vacíos o ambiguos
  return (
    /^npipe:\/\/\/\/\.\/pipe\/docker/i.test(trimmed) ||
    /^unix:\/\/\/[^\s]+docker[^\s]*\.sock$/i.test(trimmed)
  );
}

export function verifySandboxGuard(options = {}, deps = {}) {
  // VF-11: Prohibir explícitamente cualquier intento de override de aislamiento
  if (options.allowPartialIsolationOverride !== undefined) {
    throw new Error('[OVERRIDE_FORBIDDEN] allowPartialIsolationOverride está prohibido y fue eliminado (VF-11).');
  }

  const mode = options.mode === 'EXECUTION' ? 'EXECUTION' : 'DIAGNOSTIC';
  const authorized = options.authorized === true;
  const expectedStage = options.expectedStage ?? (mode === 'DIAGNOSTIC' ? 'ANY' : '');
  const sandboxDir = options.sandboxDir || DEFAULT_SANDBOX_DIR;
  const env = deps.env || process.env;
  const fsImpl = deps.fs || fs;
  const execImpl = deps.exec || defaultExec;
  const nowMs = Number.isFinite(deps.nowMs) ? deps.nowMs : Date.now();

  const checks = [];

  const fail = (code, message) => {
    const err = new Error(`[${code}] ${message}`);
    err.code = code;
    throw err;
  };

  // VF-07: Validar lista cerrada de etapas; prohibir ANY en EXECUTION
  if (!VALID_STAGES.includes(expectedStage)) {
    fail('UNKNOWN_STAGE', `Etapa desconocida o no especificada: '${String(expectedStage)}'. Etapas válidas: ${VALID_STAGES.join(', ')}`);
  }
  if (mode === 'EXECUTION' && expectedStage === 'ANY') {
    fail('STAGE_ANY_FORBIDDEN_IN_EXECUTION', 'La etapa ANY está prohibida en modo EXECUTION (VF-07).');
  }
  checks.push({ check: 'stage_valid', ok: true, detail: expectedStage });

  // 1. Directorio sandbox
  if (!fsImpl.existsSync(sandboxDir)) {
    fail('SANDBOX_DIR_MISSING', `No existe el directorio sandbox: ${sandboxDir}`);
  }
  checks.push({ check: 'sandbox_dir', ok: true, detail: sandboxDir });

  // 2. config.jsonc parseado como JSONC real
  const configPath = path.join(sandboxDir, 'supabase', 'config.jsonc');
  if (!fsImpl.existsSync(configPath)) {
    fail('CONFIG_MISSING', `No existe ${configPath}`);
  }
  let parsedConfig;
  try {
    parsedConfig = parseJsonc(fsImpl.readFileSync(configPath, 'utf8'));
  } catch (err) {
    fail('CONFIG_PARSE_ERROR', `Error al analizar config.jsonc: ${err.message}`);
  }
  if (!parsedConfig || parsedConfig.project_id !== EXPECTED_PROJECT_ID) {
    fail('PROJECT_ID_MISMATCH', `project_id efectivo inválido: ${String(parsedConfig?.project_id)}`);
  }
  checks.push({ check: 'config_jsonc_project_id', ok: true, detail: parsedConfig.project_id });

  // 3. Ausencia de vínculo remoto (.temp/project-ref)
  const projectRefPath = path.join(sandboxDir, 'supabase', '.temp', 'project-ref');
  if (fsImpl.existsSync(projectRefPath)) {
    fail('REMOTE_LINK_DETECTED', 'Se detectó supabase/.temp/project-ref (vínculo remoto activo).');
  }
  checks.push({ check: 'no_remote_project_ref', ok: true, detail: 'Sin project-ref' });

  // 4. Variables peligrosas de PostgreSQL, Supabase y Docker
  const sensitiveEnvKeys = [
    'SUPABASE_DB_URL', 'SUPABASE_PROJECT_REF', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_URL',
    'DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'DOCKER_HOST'
  ];
  for (const key of sensitiveEnvKeys) {
    const val = String(env[key] || '').trim();
    if (!val) continue;
    if (key === 'DOCKER_HOST' && isRecognizedLocalDockerEndpoint(val)) {
      continue;
    }
    if (key === 'PGHOST' && (val === '127.0.0.1' || val === 'localhost')) {
      continue;
    }
    fail('REMOTE_OR_UNSAFE_ENV', `Variable de entorno potencialmente remota/insegura detectada: ${key}`);
  }
  checks.push({ check: 'env_sanitized', ok: true, detail: 'Sin variables remotas' });

  // 5. VF-05: Contexto efectivo de Docker y endpoint local reconocido (nunca vacío ni ambiguo)
  let dockerContextName;
  let dockerEndpoint;
  try {
    dockerContextName = execImpl('docker', ['context', 'show']);
    dockerEndpoint = execImpl('docker', ['context', 'inspect', dockerContextName, '--format', '{{.Endpoints.docker.Host}}']);
  } catch (err) {
    fail('DOCKER_CONTEXT_ERROR', `No fue posible verificar el contexto de Docker: ${err.message}`);
  }
  if (!dockerContextName || !isRecognizedLocalDockerEndpoint(dockerEndpoint)) {
    fail('REMOTE_OR_AMBIGUOUS_DOCKER_CONTEXT', `Contexto Docker remoto, vacío o ambiguo (${String(dockerContextName)} -> '${String(dockerEndpoint)}').`);
  }
  checks.push({ check: 'docker_context', ok: true, detail: `${dockerContextName} (${dockerEndpoint})` });

  // 6. VF-05: Inspección del contenedor exacto usando el contexto verificado
  let containerInfo;
  try {
    const rawInspect = execImpl('docker', [
      '--context', dockerContextName,
      'inspect',
      '--format',
      '{{.Id}}|{{.Name}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{index .Config.Labels "com.supabase.cli.project"}}|{{index .Config.Labels "com.docker.compose.project"}}|{{.Created}}',
      EXPECTED_CONTAINER
    ]);
    const [id, name, status, health, supabaseLabel, composeLabel, createdAt] = rawInspect.split('|');
    containerInfo = { id, name, status, health, supabaseLabel, composeLabel, createdAt };
  } catch (err) {
    fail('CONTAINER_INSPECT_FAILED', `No se pudo inspeccionar ${EXPECTED_CONTAINER}: ${err.message}`);
  }

  if (!isValidDockerContainerId(containerInfo.id)) {
    fail('CONTAINER_ID_INVALID', `ID de contenedor inválido: ${String(containerInfo.id)}`);
  }
  if (containerInfo.name !== `/${EXPECTED_CONTAINER}`) {
    fail('CONTAINER_NAME_MISMATCH', `Nombre de contenedor inesperado: ${containerInfo.name}`);
  }
  if (containerInfo.status !== 'running' || containerInfo.health !== 'healthy') {
    fail('CONTAINER_NOT_HEALTHY', `Contenedor no operativo: status=${containerInfo.status}, health=${containerInfo.health}`);
  }
  if (containerInfo.supabaseLabel !== EXPECTED_PROJECT_ID) {
    fail('CONTAINER_LABEL_MISMATCH', `Etiqueta obligatoria com.supabase.cli.project inválida o ausente: '${String(containerInfo.supabaseLabel)}'`);
  }
  if (containerInfo.composeLabel && containerInfo.composeLabel !== EXPECTED_PROJECT_ID) {
    fail('CONTAINER_LABEL_MISMATCH', `Etiqueta com.docker.compose.project incompatible: '${containerInfo.composeLabel}'`);
  }
  checks.push({
    check: 'docker_container',
    ok: true,
    detail: `${containerInfo.name} (${containerInfo.id.slice(0, 12)}, label=${containerInfo.supabaseLabel})`
  });

  // 7. VF-06: Identidad y estado estructural de PostgreSQL con parámetros explícitos y solo lectura
  const parsePgLine = (rawOut) => {
    const dataLine = String(rawOut || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
    const parts = dataLine.split('|');
    if (parts.length < 7) {
      throw new Error(`Salida inesperada de PostgreSQL: '${dataLine}'`);
    }
    const [dbName, dbUser, versionRaw, tableCountRaw, tablesCsv, rlsEnabledCountRaw, markerToken, alunosCountRaw] = parts;
    const versionNum = Number(versionRaw);
    const publicTableCount = Number(tableCountRaw);
    const rlsEnabledCount = Number(rlsEnabledCountRaw);
    const publicTables = tablesCsv ? tablesCsv.split(',').filter(Boolean).sort() : [];
    const alumnosCount = alunosCountRaw !== undefined && alunosCountRaw !== '' ? Number(alunosCountRaw) : null;
    return { dbName, dbUser, versionNum, publicTableCount, publicTables, rlsEnabledCount, markerToken, alumnosCount };
  };

  let pgIdentity;
  const pgArgsBase = [
    '--context', dockerContextName,
    'exec', containerInfo.id,
    'psql', '-h', '127.0.0.1', '-p', '5432', '-U', EXPECTED_PG_USER, '-d', EXPECTED_PG_DATABASE,
    '-X', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c'
  ];

  try {
    const pgSqlWithMeta = [
      "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;",
      "SELECT current_database() || '|' || current_user || '|' || current_setting('server_version_num') || '|' ||",
      "(SELECT COUNT(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public')::TEXT || '|' ||",
      "COALESCE((SELECT string_agg(tablename, ',' ORDER BY tablename) FROM pg_catalog.pg_tables WHERE schemaname = 'public'), '') || '|' ||",
      "(SELECT COUNT(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND rowsecurity = TRUE)::TEXT || '|' ||",
      "COALESCE((SELECT marker_token FROM sandbox_meta.environment_marker WHERE singleton = TRUE LIMIT 1), 'NO_MARKER') || '|' ||",
      "COALESCE((SELECT CASE WHEN to_regclass('public.alumnos_celex') IS NOT NULL THEN (SELECT COUNT(*)::TEXT FROM public.alumnos_celex) ELSE '' END), '');"
    ].join(' ');
    pgIdentity = parsePgLine(execImpl('docker', [...pgArgsBase, pgSqlWithMeta]));
  } catch {
    try {
      const pgSqlFallback = [
        "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;",
        "SELECT current_database() || '|' || current_user || '|' || current_setting('server_version_num') || '|' ||",
        "(SELECT COUNT(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public')::TEXT || '|' ||",
        "COALESCE((SELECT string_agg(tablename, ',' ORDER BY tablename) FROM pg_catalog.pg_tables WHERE schemaname = 'public'), '') || '|' ||",
        "(SELECT COUNT(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND rowsecurity = TRUE)::TEXT || '|NO_MARKER|';"
      ].join(' ');
      pgIdentity = parsePgLine(execImpl('docker', [...pgArgsBase, pgSqlFallback]));
    } catch (innerErr) {
      fail('PG_READONLY_CHECK_FAILED', `Falló la verificación de solo lectura en PostgreSQL: ${innerErr.message}`);
    }
  }

  if (
    pgIdentity.dbName !== EXPECTED_PG_DATABASE ||
    pgIdentity.dbUser !== EXPECTED_PG_USER ||
    !Number.isFinite(pgIdentity.versionNum) ||
    pgIdentity.versionNum < 150000 ||
    !Number.isFinite(pgIdentity.publicTableCount) ||
    pgIdentity.publicTableCount < 0 ||
    !Number.isFinite(pgIdentity.rlsEnabledCount)
  ) {
    fail('PG_INSTANCE_INCOMPATIBLE', `Instancia o usuario PostgreSQL incompatible: ${JSON.stringify(pgIdentity)}`);
  }

  // Validación estructural exacta por etapa (VF-06 & VF-07)
  if (expectedStage === 'EMPTY_PUBLIC') {
    if (pgIdentity.publicTableCount !== 0 || pgIdentity.publicTables.length !== 0) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaba esquema public vacío (0 tablas), encontradas: ${pgIdentity.publicTableCount}`);
    }
  } else if (expectedStage === 'BASE_SCHEMA_EMPTY_DATA') {
    if (pgIdentity.markerToken !== EXPECTED_MARKER) {
      fail('SANDBOX_MARKER_INVALID', `Marcador de sandbox inválido o ausente: ${pgIdentity.markerToken}`);
    }
    if (!sameSortedStringArray(pgIdentity.publicTables, BASE_TABLES_6)) {
      fail('SCHEMA_STAGE_MISMATCH', `Tablas exactas esperadas (6 base) no coinciden: [${pgIdentity.publicTables.join(', ')}]`);
    }
    if (pgIdentity.alumnosCount !== 0) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaban tablas base vacías antes de semilla (alumnos_celex=${pgIdentity.alumnosCount}).`);
    }
  } else if (expectedStage === 'PRE_MIGRATION_SEEDED') {
    if (pgIdentity.markerToken !== EXPECTED_MARKER) {
      fail('SANDBOX_MARKER_INVALID', `Marcador de sandbox inválido o ausente: ${pgIdentity.markerToken}`);
    }
    if (!sameSortedStringArray(pgIdentity.publicTables, BASE_TABLES_6)) {
      fail('SCHEMA_STAGE_MISMATCH', `Tablas exactas esperadas (6 base) no coinciden: [${pgIdentity.publicTables.join(', ')}]`);
    }
    if (!Number.isFinite(pgIdentity.alumnosCount) || pgIdentity.alumnosCount <= 0) {
      fail('SCHEMA_STAGE_MISMATCH', 'Se esperaba semilla sintética cargada (alumnos_celex > 0).');
    }
  } else if (expectedStage === 'POST_MIGRATION_01') {
    if (pgIdentity.markerToken !== EXPECTED_MARKER) {
      fail('SANDBOX_MARKER_INVALID', `Marcador de sandbox inválido o ausente: ${pgIdentity.markerToken}`);
    }
    if (!sameSortedStringArray(pgIdentity.publicTables, POST_M01_TABLES_7)) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaban las 7 tablas post-migración 01, encontradas: [${pgIdentity.publicTables.join(', ')}]`);
    }
  } else if (expectedStage === 'POST_MIGRATION_02') {
    if (pgIdentity.markerToken !== EXPECTED_MARKER) {
      fail('SANDBOX_MARKER_INVALID', `Marcador de sandbox inválido o ausente: ${pgIdentity.markerToken}`);
    }
    if (!sameSortedStringArray(pgIdentity.publicTables, POST_M02_TABLES_10)) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaban las 10 tablas post-migración 02, encontradas: [${pgIdentity.publicTables.join(', ')}]`);
    }
  } else if (expectedStage === 'POST_MIGRATION') {
    if (pgIdentity.markerToken !== EXPECTED_MARKER) {
      fail('SANDBOX_MARKER_INVALID', `Marcador de sandbox inválido o ausente: ${pgIdentity.markerToken}`);
    }
    if (!sameSortedStringArray(pgIdentity.publicTables, POST_M02_TABLES_10)) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaban exactamente las 10 tablas requeridas en POST_MIGRATION, encontradas: [${pgIdentity.publicTables.join(', ')}]`);
    }
    if (pgIdentity.rlsEnabledCount < 10) {
      fail('SCHEMA_STAGE_MISMATCH', `Se esperaba RLS habilitado en las 10 tablas en POST_MIGRATION, encontradas con RLS: ${pgIdentity.rlsEnabledCount}`);
    }
  }
  checks.push({ check: 'pg_readonly_identity', ok: true, detail: pgIdentity });

  // 8. VF-03: Inspección viva de solo lectura de la regla de Windows Firewall
  const liveFirewall = deps.liveFirewall !== undefined
    ? deps.liveFirewall
    : inspectLiveFirewallReadOnly(execImpl);
  checks.push({
    check: 'live_firewall_readonly',
    ok: liveFirewall.ok === true && validateFirewallFields(liveFirewall.rule, 'liveFirewall').length === 0,
    detail: liveFirewall.ok ? liveFirewall.rule : { error: liveFirewall.error }
  });

  // 9. Evaluación dinámica de isolation_evidence.json (VF-01..VF-04)
  const evidencePath = path.join(sandboxDir, 'sandbox_sql', 'isolation_evidence.json');
  let evidenceObj = null;
  if (fsImpl.existsSync(evidencePath)) {
    try {
      evidenceObj = JSON.parse(fsImpl.readFileSync(evidencePath, 'utf8'));
    } catch {
      evidenceObj = null;
    }
  }
  const isolation = evaluateIsolationEvidence(evidenceObj, {
    containerId: containerInfo.id,
    containerCreatedAt: containerInfo.createdAt,
    liveFirewall,
    nowMs
  });
  checks.push({ check: 'network_isolation_evidence', ok: isolation.status === 'VERIFIED', detail: isolation });

  // 10. Reglas estrictas de modo EXECUTION (sin overrides posibles)
  if (mode === 'EXECUTION') {
    if (!authorized) {
      fail('EXECUTION_NOT_AUTHORIZED', 'El modo EXECUTION requiere autorización explícita (authorized=true).');
    }
    if (isolation.status !== 'VERIFIED') {
      fail(
        'ISOLATION_NOT_VERIFIED_FOR_EXECUTION',
        `Bloqueado en modo EXECUTION: estado de aislamiento es ${isolation.status} (pendientes/causas: ${isolation.pending.join('; ')}).`
      );
    }
  }

  return {
    mode,
    expectedStage,
    localTargetVerified: true,
    dockerContext: {
      name: dockerContextName,
      endpoint: dockerEndpoint
    },
    containerId: containerInfo.id,
    containerCreatedAt: containerInfo.createdAt,
    pgIdentity,
    liveFirewallVerified: liveFirewall.ok === true && validateFirewallFields(liveFirewall.rule, 'liveFirewall').length === 0,
    networkIsolationStatus: isolation.status,
    pendingIsolationChecks: isolation.pending,
    executionPermitted: mode === 'EXECUTION' && authorized && isolation.status === 'VERIFIED',
    checks
  };
}

// Detección segura de ejecución directa compatible con Windows/ESM
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--allow-partial-isolation-override')) {
    console.error('[OVERRIDE_FORBIDDEN] --allow-partial-isolation-override está prohibido y fue eliminado (VF-11).');
    process.exit(1);
  }
  const modeArg = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'DIAGNOSTIC';
  const authorizedArg = process.argv.includes('--authorized') || process.argv.includes('--authorized=YES');
  const stageArg = process.argv.find((a) => a.startsWith('--stage='))?.split('=')[1] || (modeArg === 'DIAGNOSTIC' ? 'ANY' : '');
  try {
    const result = verifySandboxGuard({ mode: modeArg, authorized: authorizedArg, expectedStage: stageArg });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
