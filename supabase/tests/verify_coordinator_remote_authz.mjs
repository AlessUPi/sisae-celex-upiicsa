// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// VERIFICADOR INTERACTIVO DE AUTORIZACIÓN DIRECTA DEL SERVIDOR (FASE P1.3B)
// ============================================================================
// - Valida en vivo contra `functions/v1/admin-user-management` que una cuenta
//   COORDINADOR con JWT válido sea rechazada con HTTP 403 (FORBIDDEN_ROLE) en
//   todas las operaciones administrativas y ante manipulación de payload.
// - Seguridad:
//   * Solo usa VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY desde .env.local.
//   * JAMÁS solicita ni utiliza service_role keys.
//   * JAMÁS imprime contraseñas, JWTs ni encabezados Authorization.
//   * Aborta de inmediato si la cuenta autenticada NO tiene rol COORDINADOR
//     (garantía anti-mutación accidental si se ingresara una cuenta ADMIN).
//   * Todos los payloads apuntan a UUID sintético inexistente / @example.invalid.
//   * Nota: Los rechazos 403 de un COORDINADOR autenticado registran legítimamente
//     eventos `USER_PRIVILEGE_ACTION_DENIED` en `bitacora_auditoria_udi` sin
//     modificar usuarios, roles ni perfiles.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const ENV_LOCAL_PATH = path.join(PROJECT_ROOT, '.env.local');

const DUMMY_UUID = '00000000-0000-4000-8000-000000000099';
const ORIGIN_HEADER = 'https://sisae-celex.vercel.app';

function readEnvLocal() {
  const vars = {};
  if (!fs.existsSync(ENV_LOCAL_PATH)) return vars;
  const lines = fs.readFileSync(ENV_LOCAL_PATH, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    vars[key] = val;
  }
  return vars;
}

function promptVisible(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

function promptHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      // Compatible con entrada UTF-8 entubada desde PowerShell Read-Host -AsSecureString
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
      });
      process.stdin.on('end', () => {
        const lines = buf.split(/\r?\n/);
        resolve((lines[0] ?? '').trim());
      });
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let password = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(password);
        return;
      }
      if (ch === '\u0003') {
        stdin.setRawMode(false);
        process.exit(130);
      }
      if (ch === '\u0008' || ch === '\u007f') {
        password = password.slice(0, -1);
        return;
      }
      password += ch;
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const env = readEnvLocal();
  const supabaseUrl = env.VITE_SUPABASE_URL || 'https://ggfososkxgadtzomitxb.supabase.co';
  const anonKey = env.VITE_SUPABASE_ANON_KEY || '';
  if (!anonKey) {
    console.error('ERROR: VITE_SUPABASE_ANON_KEY no encontrada en .env.local.');
    process.exit(1);
  }

  let coordEmail = process.argv[2]?.trim() || '';
  if (!coordEmail) {
    coordEmail = await promptVisible('Correo de la cuenta COORDINADOR de prueba: ');
  }
  const coordPassword = await promptHidden('Contraseña de la cuenta COORDINADOR (oculta): ');
  if (!coordEmail || !coordPassword) {
    console.error('ERROR: Se requieren correo y contraseña de COORDINADOR.');
    process.exit(1);
  }

  const client = createClient(supabaseUrl, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const { data: signInData, error: signInErr } = await client.auth.signInWithPassword({
    email: coordEmail,
    password: coordPassword,
  });

  if (signInErr || !signInData.session?.access_token || !signInData.user?.id) {
    console.error('ERROR: No fue posible autenticar la cuenta COORDINADOR.');
    process.exit(1);
  }

  const accessToken = signInData.session.access_token;
  const selfUid = signInData.user.id;

  try {
    // Salvaguarda anti-mutación: confirmar que el rol real es COORDINADOR (NUNCA ADMIN)
    const { data: ctxRows, error: ctxErr } = await client.rpc('get_my_authenticated_context');
    const ctx = Array.isArray(ctxRows) ? ctxRows[0] : ctxRows;
    if (ctxErr || !ctx || ctx.role !== 'COORDINADOR' || ctx.is_active !== true) {
      console.error(
        `ABORTADO POR SEGURIDAD: La cuenta autenticada tiene rol=${ctx?.role ?? 'DESCONOCIDO'} (activo=${String(ctx?.is_active)}). Esta prueba solo se ejecuta con una cuenta COORDINADOR activa.`
      );
      process.exit(2);
    }

    const endpoint = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/admin-user-management`;
    const cases = [
      { id: 'R-AUTHZ-01', name: 'LIST_USERS (consulta)', body: { action: 'LIST_USERS', payload: {} } },
      {
        id: 'R-AUTHZ-02',
        name: 'CREATE_USER (creación sintética)',
        body: {
          action: 'CREATE_USER',
          payload: {
            rol: 'COORDINADOR',
            nombre: 'Prueba No Autorizada',
            correo: 'no.autorizado@example.invalid',
            password: 'SyntheticTestPass#2026',
            confirmPassword: 'SyntheticTestPass#2026',
          },
        },
      },
      {
        id: 'R-AUTHZ-03',
        name: 'UPDATE_USER (edición UUID sintético)',
        body: {
          action: 'UPDATE_USER',
          payload: {
            targetAuthUserId: DUMMY_UUID,
            nombre: 'Intento Edición',
            correo: 'no.autorizado@example.invalid',
          },
        },
      },
      {
        id: 'R-AUTHZ-04',
        name: 'RESET_USER_PASSWORD (restablecimiento UUID sintético)',
        body: {
          action: 'RESET_USER_PASSWORD',
          payload: {
            targetAuthUserId: DUMMY_UUID,
            mode: 'ADMIN_SET_PASSWORD',
            newPassword: 'SyntheticResetPass#2026',
            confirmPassword: 'SyntheticResetPass#2026',
          },
        },
      },
      {
        id: 'R-AUTHZ-05',
        name: 'SET_USER_ACTIVE=false (inactivación UUID sintético)',
        body: {
          action: 'SET_USER_ACTIVE',
          payload: { targetAuthUserId: DUMMY_UUID, isActive: false, reason: 'authz_test' },
        },
      },
      {
        id: 'R-AUTHZ-06',
        name: 'SET_USER_ACTIVE=true (reactivación UUID sintético)',
        body: {
          action: 'SET_USER_ACTIVE',
          payload: { targetAuthUserId: DUMMY_UUID, isActive: true, reason: 'authz_test' },
        },
      },
      {
        id: 'R-AUTHZ-07',
        name: 'RECONCILE_PENDING_AUTH (reconciliación UUID sintético)',
        body: {
          action: 'RECONCILE_PENDING_AUTH',
          payload: { reconciliationId: DUMMY_UUID },
        },
      },
      {
        id: 'R-AUTHZ-08',
        name: 'Escalación payload: CREATE_USER rol ADMIN + flags falsos',
        body: {
          action: 'CREATE_USER',
          actorRole: 'ADMIN',
          role: 'ADMIN',
          isAdmin: true,
          bypassAuth: true,
          payload: {
            actorRole: 'ADMIN',
            rol: 'ADMIN',
            nombre: 'Escalación Bloqueada',
            correo: 'escalacion.admin@example.invalid',
            password: 'SyntheticEscPass#2026',
            confirmPassword: 'SyntheticEscPass#2026',
          },
        },
      },
      {
        id: 'R-AUTHZ-09',
        name: 'Escalación payload: auto-promoción UPDATE_USER a ADMIN',
        body: {
          action: 'UPDATE_USER',
          actorRole: 'ADMIN',
          isAdmin: true,
          payload: {
            targetAuthUserId: selfUid,
            nombre: 'Auto Promoción',
            correo: coordEmail,
            rol: 'ADMIN',
            nextRole: 'ADMIN',
          },
        },
      },
    ];

    let allPassed = true;
    const summary = [];
    for (const c of cases) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN_HEADER,
          apikey: anonKey,
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(c.body),
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      const code = typeof json?.code === 'string' ? json.code : 'UNKNOWN';
      const passed = res.status === 403 && code === 'FORBIDDEN_ROLE';
      if (!passed) allPassed = false;
      summary.push({ id: c.id, case: c.name, httpStatus: res.status, code, passed });
    }

    console.log('REMOTE_COORDINADOR_DIRECT_AUTHZ_RESULTS:');
    console.log(JSON.stringify(summary, null, 2));
    if (!allPassed) {
      process.exit(1);
    }
  } finally {
    await client.auth.signOut().catch(() => undefined);
  }
}

main().catch(() => {
  console.error('ERROR: Fallo controlado durante la verificación remota.');
  process.exit(1);
});
