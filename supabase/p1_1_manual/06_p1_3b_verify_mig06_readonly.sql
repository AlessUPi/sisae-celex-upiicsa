-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- CONSULTA DE VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 06 (FASE P1.3B.1)
-- ============================================================================
-- No realiza ninguna escritura ni modificación. Lista para copiar y pegar en
-- Supabase SQL Editor después de ejecutar la Migración 06 definitiva.
-- ============================================================================

-- 1. Verificar tablas nuevas, RLS habilitado y cero exposición a PUBLIC/anon/authenticated
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  pg_catalog.has_table_privilege('public', c.oid, 'SELECT') AS public_select,
  pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
  pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
  pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT') AS auth_insert,
  pg_catalog.has_table_privilege('authenticated', c.oid, 'UPDATE') AS auth_update,
  pg_catalog.has_table_privilege('authenticated', c.oid, 'DELETE') AS auth_delete
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('admin_operation_idempotency', 'admin_auth_reconciliation_queue')
ORDER BY c.relname;

-- 2. Verificar que TODAS las tablas en public tienen RLS habilitado (18/18)
SELECT
  COUNT(*) AS total_public_tables,
  COUNT(*) FILTER (WHERE c.relrowsecurity = TRUE) AS rls_enabled_tables
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p');

-- 3. Verificar SECURITY DEFINER, search_path y privilegios exactos de las funciones de Migración 06
SELECT
  p.proname AS function_name,
  p.prosecdef AS is_security_definer,
  pg_catalog.array_to_string(p.proconfig, ', ') AS config_settings,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_is_current_jwt_session_valid',
    '_assert_active_admin_actor',
    'admin_record_user_audit_event',
    'admin_claim_idempotency_key',
    'admin_complete_idempotency_key',
    'admin_enqueue_auth_reconciliation',
    'admin_resolve_auth_reconciliation',
    'admin_create_user_profile_atomic',
    'admin_update_user_profile_atomic',
    'admin_set_user_active_atomic',
    'admin_mark_password_reset_atomic'
  )
ORDER BY p.proname;

-- 4. Verificar columna session_invalidated_at (sin SELECT para authenticated) y cero exposición de password_hash
SELECT
  'celex_user_roles.session_invalidated_at' AS sensitive_column,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'celex_user_roles' AND column_name = 'session_invalidated_at'
  ) AS column_exists,
  pg_catalog.has_column_privilege('authenticated', 'public.celex_user_roles', 'session_invalidated_at', 'SELECT') AS auth_can_select
UNION ALL
SELECT
  'alumnos_celex.password_hash' AS sensitive_column,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'alumnos_celex' AND column_name = 'password_hash'
  ) AS column_exists,
  pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', 'password_hash', 'SELECT') AS auth_can_select;

-- 5. Confirmar integridad del trigger trg_guard_last_active_admin y conteos de registros originales
SELECT
  t.tgname AS trigger_name,
  t.tgenabled AS trigger_enabled
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'celex_user_roles'
  AND t.tgname = 'trg_guard_last_active_admin'
  AND NOT t.tgisinternal;

SELECT 'alumnos_celex' AS tabla, COUNT(*) AS registros FROM public.alumnos_celex
UNION ALL SELECT 'profesores_celex', COUNT(*) FROM public.profesores_celex
UNION ALL SELECT 'cursos_idiomas_celex', COUNT(*) FROM public.cursos_idiomas_celex
UNION ALL SELECT 'solicitudes_preregistro', COUNT(*) FROM public.solicitudes_preregistro
UNION ALL SELECT 'inscripciones_acreditadas', COUNT(*) FROM public.inscripciones_acreditadas
UNION ALL SELECT 'bitacora_auditoria_udi', COUNT(*) FROM public.bitacora_auditoria_udi
UNION ALL SELECT 'celex_user_roles', COUNT(*) FROM public.celex_user_roles
UNION ALL SELECT 'celex_staff_profiles', COUNT(*) FROM public.celex_staff_profiles;
