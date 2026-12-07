import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const projectRoot = resolve(__dirname, '../../..');

function readSql(relativePath: string): string {
  return readFileSync(resolve(projectRoot, relativePath), 'utf8');
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '');
}

describe('Fase P1.1 — Seguridad, no destructividad y compatibilidad de migraciones SQL', () => {
  const diagSql = readSql('supabase/p1_1_manual/00_p1_1_extended_diagnostic_readonly.sql');
  const mig03bSql = readSql('supabase/migrations/20261205_phaseP1_1_03b_revoke_anon_prereg_hardening.sql');
  const mig04Sql = readSql('supabase/migrations/20261205_phaseP1_1_04_identity_profiles_and_admin_guard.sql');
  const mig05Sql = readSql('supabase/migrations/20261205_phaseP1_1_05_catalogs_and_operational_rls.sql');
  const bindAdminSql = readSql('supabase/p1_1_manual/01_bind_existing_admin_celex.sql');
  const postVerifySql = readSql('supabase/p1_1_manual/02_p1_1_post_migration_verify_readonly.sql');
  const verifyMig04Sql = readSql('supabase/p1_1_manual/04_p1_1_verify_mig04_readonly.sql');
  const verifyMig05Sql = readSql('supabase/p1_1_manual/05_p1_1_verify_mig05_readonly.sql');
  const rollbackMig05Sql = readSql('supabase/p1_1_manual/95_p1_1_rollback_mig05_nondestructive.sql');
  const transferTemplateSql = readSql('supabase/p1_1_manual/06_p1_1_controlled_demo_catalog_transfer_template.sql');
  const rollbackSql = readSql('supabase/p1_1_manual/99_p1_1_rollback_additive_only.sql');

  it('[P1.1-01] Scripts de diagnóstico y verificación post-migración son estrictamente de solo lectura y sin fuga de PII/secretos', () => {
    const mutationPattern = /\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|DROP\s+TABLE|TRUNCATE\s+|ALTER\s+TABLE|CREATE\s+TABLE|GRANT\s+|REVOKE\s+)\b/i;
    const cleanDiag = stripSqlComments(diagSql);
    expect(cleanDiag).not.toMatch(mutationPattern);
    expect(stripSqlComments(postVerifySql)).not.toMatch(mutationPattern);

    // Salida consolidada JSON + correcciones P1.1
    expect(cleanDiag).toContain('pg_catalog.jsonb_pretty(');
    expect(cleanDiag).toContain('c.relrowsecurity');
    expect(cleanDiag).toContain('c.relforcerowsecurity');
    expect(cleanDiag).not.toMatch(/\bforcerowsecurity\b/);
    expect(cleanDiag).toContain('pg_catalog.has_table_privilege(');
    expect(cleanDiag).toContain('pg_catalog.has_column_privilege(');
    expect(cleanDiag).toContain("VALUES ('public'), ('anon'), ('authenticated')");
    expect(cleanDiag).toContain('COALESCE(u.banned_until > NOW(), FALSE)');
    expect(cleanDiag).toContain('REDACTED_SENSITIVE_COLUMN');
    expect(cleanDiag).toContain('NO certifica por sí mismo');
    expect(cleanDiag).not.toContain('i.folio');
    expect(cleanDiag).not.toMatch(/SELECT\s+boleta\b/i);
    expect(cleanDiag).not.toMatch(/SELECT\s+UPPER\(rfc\)/i);
    expect(cleanDiag).toContain('auth.users');
    expect(cleanDiag).toContain('storage.buckets');
    expect(cleanDiag).toContain('pg_event_trigger');
    expect(postVerifySql).toContain("a.attname = 'password_hash'");
    expect(postVerifySql).toContain("pg_catalog.has_function_privilege('public'");
    expect(postVerifySql).not.toContain("has_function_privilege('PUBLIC'");
  });

  it('[P1.1-02] Migraciones 04 y 05 no ejecutan DROP TABLE, TRUNCATE ni eliminaciones masivas', () => {
    for (const sql of [mig04Sql, mig05Sql]) {
      const executableSql = stripSqlComments(sql);
      expect(executableSql).not.toMatch(/\bDROP\s+TABLE\b/i);
      expect(executableSql).not.toMatch(/\bTRUNCATE\b/i);
      expect(executableSql).not.toMatch(/\bDELETE\s+FROM\b/i);
      expect(executableSql).not.toMatch(/\bservice_role\b/i);
      expect(executableSql).not.toMatch(/admin123|alumno123|docente123|ventanilla123/i);
    }
  });

  it('[P1.1-03] Toda tabla nueva en Migraciones 04 y 05 habilita RLS y revoca privilegios de PUBLIC, anon y authenticated', () => {
    const expectedNewTables = [
      { sql: mig04Sql, table: 'public.celex_staff_profiles' },
      { sql: mig05Sql, table: 'public.idiomas_celex' },
      { sql: mig05Sql, table: 'public.carreras_celex' },
      { sql: mig05Sql, table: 'public.asistencias_celex' },
      { sql: mig05Sql, table: 'public.notificaciones_celex' },
      { sql: mig05Sql, table: 'public.anuncios_celex' },
    ];

    for (const { sql, table } of expectedNewTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON ${table} FROM PUBLIC, anon, authenticated;`);
    }
  });

  it('[P1.1-04] Todas las funciones SECURITY DEFINER fijan search_path seguro y revocan EXECUTE a PUBLIC y anon', () => {
    const definerBlocks = mig04Sql.split(/CREATE OR REPLACE FUNCTION\s+/i).slice(1);
    expect(definerBlocks.length).toBeGreaterThanOrEqual(7);

    for (const block of definerBlocks) {
      expect(block).toContain('SECURITY DEFINER');
      expect(block).toContain('SET search_path = pg_catalog, public, pg_temp');
      expect(block).toMatch(/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated;/i);
    }
  });

  it('[P1.1-05] password_hash se revoca explícitamente, el último ADMIN está protegido con lock concurrente + FOR UPDATE y el autorregistro solo permite ALUMNO', () => {
    expect(mig04Sql).toContain('REVOKE ALL (password_hash) ON public.alumnos_celex FROM PUBLIC, anon, authenticated;');
    expect(mig04Sql).toContain('CREATE TRIGGER trg_guard_last_active_admin');
    expect(mig04Sql).toContain("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::guard_last_active_admin'))");
    expect(mig04Sql).toContain('FOR UPDATE OF r');
    expect(mig04Sql).toContain('COALESCE(u.banned_until > NOW(), FALSE) = FALSE');
    expect(mig04Sql).toContain('no se puede eliminar la última cuenta ADMIN activa');
    expect(mig04Sql).toContain('CREATE OR REPLACE FUNCTION public.complete_own_student_registration');
    expect(mig04Sql).toContain("'ALUMNO'");
    expect(mig04Sql).toContain('Ya existe un expediente registrado con esa boleta, RFC o correo electrónico.');
    expect(mig04Sql).toContain('La cuenta autenticada ya cuenta con un perfil asignado en SISAE CELEX.');
  });

  it('[P1.1-09] OBS-04-01 y OBS-04-03: update_own_staff_contact rechaza explícitamente v_role IS NULL e identidad valida banned_until', () => {
    const clean04 = stripSqlComments(mig04Sql);
    expect(clean04).toMatch(/IF\s+v_uid\s+IS\s+NULL[\s\S]*?OR\s+v_role\s+IS\s+NULL[\s\S]*?OR\s+v_role\s+NOT\s+IN\s*\('ADMIN',\s*'COORDINADOR',\s*'ADMINISTRATIVO'\)/i);
    expect(clean04).toContain('CREATE OR REPLACE FUNCTION public.current_user_role()');
    expect(clean04).toContain('CREATE OR REPLACE FUNCTION public.current_authenticated_student_id()');
    expect(clean04).toContain('CREATE OR REPLACE FUNCTION public.current_authenticated_teacher_id()');
    expect(clean04).not.toMatch(/CREATE\s+TRIGGER[\s\S]*ON\s+auth\.users/i);
  });

  it('[P1.1-10] OBS-04-02: verificación posterior de Migración 04 es solo lectura y audita las 11 tablas exactas (support_messages y support_status_history)', () => {
    const mutationPattern = /\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|DROP\s+TABLE|TRUNCATE\s+|ALTER\s+TABLE|CREATE\s+TABLE|GRANT\s+|REVOKE\s+)\b/i;
    const cleanVerify04 = stripSqlComments(verifyMig04Sql);
    expect(cleanVerify04).not.toMatch(mutationPattern);
    expect(cleanVerify04).toContain("'support_tickets'");
    expect(cleanVerify04).toContain("'support_messages'");
    expect(cleanVerify04).toContain("'support_status_history'");
    expect(cleanVerify04).not.toContain('support_ticket_messages');
    expect(cleanVerify04).not.toContain('support_ticket_attachments');
    expect(cleanVerify04).toContain('pg_catalog.has_table_privilege(');
    expect(cleanVerify04).toContain('pg_catalog.has_column_privilege(');
    expect(cleanVerify04).toContain("pg_catalog.has_function_privilege('public'");
    expect(cleanVerify04).not.toContain("has_function_privilege('PUBLIC'");
  });

  it('[P1.1-06] Vinculación de administrador reutiliza admin.celex@ipn.mx existente sin duplicar ni exponer contraseñas', () => {
    expect(bindAdminSql).toContain("LOWER(u.email) = 'admin.celex@ipn.mx'");
    expect(bindAdminSql).toContain('email_confirmed_at');
    expect(bindAdminSql).toContain('banned_until');
    expect(bindAdminSql).toContain("role = 'ADMIN'");
    expect(bindAdminSql).toContain('ON CONFLICT (auth_user_id) DO UPDATE');
    expect(bindAdminSql).not.toMatch(/INSERT\s+INTO\s+auth\.users/i);
    expect(bindAdminSql).not.toMatch(/DELETE\s+FROM\s+auth\.users/i);
    expect(bindAdminSql).not.toMatch(/encrypted_password|password\s*=/i);
  });

  it('[P1.1-07] El script de reversión selectiva jamás elimina las 6 tablas académicas originales', () => {
    const coreTables = [
      'alumnos_celex',
      'profesores_celex',
      'cursos_idiomas_celex',
      'solicitudes_preregistro',
      'inscripciones_acreditadas',
      'bitacora_auditoria_udi',
    ];
    for (const t of coreTables) {
      expect(rollbackSql).not.toMatch(new RegExp(`DROP\\s+TABLE[\\s\\S]*\\b${t}\\b`, 'i'));
    }
  });

  it('[P1.1-08] Paso correctivo 03b revoca EXECUTE a PUBLIC y anon en submit_preregistration_atomic sin alterar datos ni rls_auto_enable', () => {
    const clean03b = stripSqlComments(mig03bSql);
    expect(clean03b).toContain('REVOKE EXECUTE ON FUNCTION public.submit_preregistration_atomic(');
    expect(clean03b).toContain('FROM PUBLIC, anon;');
    expect(clean03b).toContain('TO authenticated;');
    expect(clean03b).toContain("pg_catalog.has_function_privilege('public', v_oid, 'EXECUTE')");
    expect(clean03b).toContain("pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')");
    expect(clean03b).not.toMatch(/\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM|UPDATE\s+public\.|rls_auto_enable)\b/i);
  });

  it('[P1.1-11] Todas las funciones SECURITY DEFINER de Migración 05 fijan search_path seguro y revocan EXECUTE a PUBLIC y anon', () => {
    const fnBlocks = mig05Sql.split(/CREATE OR REPLACE FUNCTION\s+/i).slice(1);
    expect(fnBlocks.length).toBeGreaterThanOrEqual(7);

    const definerBlocks = fnBlocks.filter((b) => /SECURITY DEFINER/i.test(b));
    expect(definerBlocks.length).toBeGreaterThanOrEqual(6);

    for (const block of definerBlocks) {
      expect(block).toContain('SET search_path = pg_catalog, public, pg_temp');
      expect(block).toMatch(/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated;/i);
    }
  });

  it('[P1.1-12] Migración 05 protege idiomas inactivos con FOR SHARE, restringe carreras a ADMIN, exige rol activo en notificaciones y concilia 6 idiomas y 6 carreras', () => {
    const clean05 = stripSqlComments(mig05Sql);
    expect(clean05).toContain('CREATE TRIGGER trg_enforce_active_language_on_prereg');
    expect(clean05).toContain('BEFORE INSERT ON public.solicitudes_preregistro');
    expect(clean05).toContain('FOR SHARE;');
    expect(clean05).toContain('CREATE TRIGGER trg_enforce_course_integrity_and_active_language');
    expect(clean05).toContain("CREATE POLICY p_carreras_admin_insert\n  ON public.carreras_celex FOR INSERT TO authenticated\n  WITH CHECK (public.current_user_role() = 'ADMIN');");
    expect(clean05).toContain("CREATE POLICY p_carreras_admin_update\n  ON public.carreras_celex FOR UPDATE TO authenticated\n  USING (public.current_user_role() = 'ADMIN')\n  WITH CHECK (public.current_user_role() = 'ADMIN');");
    expect(clean05).toContain('public._teacher_owns_active_enrollment(');
    expect(clean05).toContain('destinatario_auth_user_id = auth.uid()\n    AND public.current_user_role() IS NOT NULL');
    expect(clean05).toContain("('lang-en', 'Inglés'");
    expect(clean05).toContain("('lang-ja', 'Japonés'");
    expect(clean05).toContain("('car-lci', 'LCI'");
    expect(clean05).toContain("('car-lai', 'LAI'");
    expect(clean05).not.toContain('inscripciones_acreditadas DROP');
    expect(clean05).not.toMatch(/GRANT\s+DELETE\b/i);
  });

  it('[P1.1-13] Verificación posterior de Migración 05 es solo lectura y audita las 16 tablas efectivas, MT/FN y columnas sensibles', () => {
    const mutationPattern = /\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|DROP\s+TABLE|TRUNCATE\s+|ALTER\s+TABLE|CREATE\s+TABLE|GRANT\s+|REVOKE\s+)\b/i;
    const cleanVerify05 = stripSqlComments(verifyMig05Sql);
    expect(cleanVerify05).not.toMatch(mutationPattern);
    expect(cleanVerify05).toContain("'support_messages'");
    expect(cleanVerify05).toContain("'support_status_history'");
    expect(cleanVerify05).toContain("'idiomas_celex'");
    expect(cleanVerify05).toContain("'carreras_celex'");
    expect(cleanVerify05).toContain("'asistencias_celex'");
    expect(cleanVerify05).toContain("'notificaciones_celex'");
    expect(cleanVerify05).toContain("'anuncios_celex'");
    expect(cleanVerify05).toContain("'eval_record_mode'");
    expect(cleanVerify05).toContain("pg_catalog.has_function_privilege('public'");
    expect(cleanVerify05).not.toContain("has_function_privilege('PUBLIC'");
  });

  it('[P1.1-14] OBS-M05-01: cursos_idiomas_celex vincula idiomas por FK estable idioma_id y renombra sin interbloqueo vía rename_language_atomic', () => {
    const clean05 = stripSqlComments(mig05Sql);
    expect(clean05).toContain('ADD COLUMN IF NOT EXISTS idioma_id VARCHAR(50)');
    expect(clean05).toContain('ADD CONSTRAINT fk_cursos_idiomas_celex_idioma_id');
    expect(clean05).toContain('FOREIGN KEY (idioma_id) REFERENCES public.idiomas_celex(id) ON DELETE RESTRICT');
    expect(clean05).toContain('ALTER COLUMN idioma_id SET NOT NULL');
    expect(clean05).toContain('CREATE TRIGGER trg_idiomas_celex_guard_direct_rename');
    expect(clean05).toContain('CREATE OR REPLACE FUNCTION public.rename_language_atomic(');
    expect(clean05).toContain('WHERE ic.id = v_course_idioma_id');
    expect(clean05).toContain('WHERE ic.id = cursos_idiomas_celex.idioma_id');
  });

  it('[P1.1-15] OBS-M05-02: cupo_ocupado está revocado de INSERT y UPDATE para authenticated y forzado a 0 al crear cursos', () => {
    const clean05 = stripSqlComments(mig05Sql);
    expect(clean05).toContain('ALTER COLUMN cupo_ocupado SET DEFAULT 0');
    expect(clean05).toContain('REVOKE INSERT (cupo_ocupado), UPDATE (cupo_ocupado) ON public.cursos_idiomas_celex FROM PUBLIC, anon, authenticated;');
    expect(clean05).not.toMatch(/GRANT\s+INSERT\s*\([^)]*\bcupo_ocupado\b[^)]*\)\s*ON\s+public\.cursos_idiomas_celex/i);
    expect(clean05).not.toMatch(/GRANT\s+UPDATE\s*\([^)]*\bcupo_ocupado\b[^)]*\)\s*ON\s+public\.cursos_idiomas_celex/i);
    expect(clean05).toContain('todo curso nuevo debe iniciar con cupo_ocupado = 0');
    expect(verifyMig05Sql).toContain("'cursos_idiomas_celex.cupo_ocupado_insert'");
  });

  it('[P1.1-16] OBS-M05-03: p_asistencias_teacher_update reutiliza _teacher_owns_active_enrollment en USING y WITH CHECK', () => {
    const clean05 = stripSqlComments(mig05Sql);
    const updatePolicyMatch = clean05.match(/CREATE POLICY p_asistencias_teacher_update[\s\S]*?;/i);
    expect(updatePolicyMatch).not.toBeNull();
    const policySql = updatePolicyMatch![0];
    const occurrences = policySql.match(/_teacher_owns_active_enrollment\(asistencias_celex\.curso_id,\s*asistencias_celex\.inscripcion_id\)/g) ?? [];
    expect(occurrences.length).toBe(2);
  });

  it('[P1.1-17] OBS-M05-04: reversión no destructiva de Migración 05 carece de DROP TABLE/TRUNCATE/DELETE, revoca columnas y restaura complete_own_student_registration', () => {
    const cleanRb05 = stripSqlComments(rollbackMig05Sql);
    expect(cleanRb05).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(cleanRb05).not.toMatch(/\bTRUNCATE\b/i);
    expect(cleanRb05).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(cleanRb05).toContain('REVOKE ALL ON public.cursos_idiomas_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('REVOKE ALL ON public.idiomas_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('REVOKE ALL ON public.carreras_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('REVOKE ALL ON public.asistencias_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('REVOKE ALL ON public.notificaciones_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('REVOKE ALL ON public.anuncios_celex FROM PUBLIC, anon, authenticated;');
    expect(cleanRb05).toContain('CREATE OR REPLACE FUNCTION public.complete_own_student_registration(');
    expect(cleanRb05).toContain('REVOKE ALL (password_hash) ON public.alumnos_celex FROM PUBLIC, anon, authenticated;');
  });

  it('[P1.1-18] OBS-M05-05: plantilla de conciliación DEMO_ISOLATED es opt-in, idempotente, no reactiva inactivos ni importa credenciales', () => {
    const cleanTpl = stripSqlComments(transferTemplateSql);
    expect(cleanTpl).toContain('ON CONFLICT DO NOTHING');
    expect(cleanTpl).toContain('AND NOT EXISTS (');
    expect(cleanTpl).not.toMatch(/\bDO\s+UPDATE\b/i);
    expect(cleanTpl).not.toMatch(/password_hash|encrypted_password|admin123|alumno123|docente123|ventanilla123/i);
  });

  it('[P1.1-19] Guarda de cupo_ocupado es SECURITY INVOKER efectiva y rename_language_atomic adquiere locks en orden acíclico (cursos -> idiomas)', () => {
    const clean05 = stripSqlComments(mig05Sql);

    // _guard_course_occupancy_direct_write debe ser SECURITY INVOKER para que current_user sea efectivo
    const invokerGuardMatch = clean05.match(/CREATE OR REPLACE FUNCTION public\._guard_course_occupancy_direct_write\(\)[\s\S]*?\$\$;/i);
    expect(invokerGuardMatch).not.toBeNull();
    expect(invokerGuardMatch![0]).toContain('SECURITY INVOKER');
    expect(invokerGuardMatch![0]).not.toContain('SECURITY DEFINER');
    expect(invokerGuardMatch![0]).toContain("current_user IN ('anon', 'authenticated')");

    // Ninguna función SECURITY DEFINER debe contener comparación inefectiva current_user = 'authenticated'
    const definerBlocks = clean05.split(/CREATE OR REPLACE FUNCTION\s+/i).slice(1).filter((b) => /SECURITY DEFINER/i.test(b));
    for (const block of definerBlocks) {
      expect(block).not.toMatch(/current_user\s*(=|IN)\s*(\(|')[^;]*authenticated/i);
    }

    // rename_language_atomic debe serializar cursos_idiomas_celex ANTES de idiomas_celex y exigir READ COMMITTED
    const renameFnMatch = clean05.match(/CREATE OR REPLACE FUNCTION public\.rename_language_atomic\([\s\S]*?\$\$;/i);
    expect(renameFnMatch).not.toBeNull();
    const renameBody = renameFnMatch![0];
    const idxLockCourses = renameBody.indexOf('LOCK TABLE public.cursos_idiomas_celex IN EXCLUSIVE MODE;');
    const idxLockLang = renameBody.indexOf('FROM public.idiomas_celex ic');
    expect(idxLockCourses).toBeGreaterThan(-1);
    expect(idxLockLang).toBeGreaterThan(idxLockCourses);
    expect(renameBody).toContain("current_setting('transaction_isolation') <> 'read committed'");
    expect(clean05).not.toContain('CREATE TRIGGER trg_idiomas_celex_sync_course_name');
  });
});
