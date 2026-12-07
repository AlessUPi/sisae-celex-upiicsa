-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 06B (MÍNIMO PRIVILEGIO service_role)
-- ============================================================================
-- No realiza ninguna escritura. Lista para ejecutar en Supabase SQL Editor
-- después de aplicar Migración 06B.
-- ============================================================================

-- 1. Matriz de privilegios de `service_role` en tablas P1.3B
SELECT
  c.relname AS table_name,
  pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') AS sr_select,
  pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') AS sr_insert,
  pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') AS sr_update,
  pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') AS sr_delete,
  pg_catalog.has_table_privilege('service_role', c.oid, 'TRUNCATE') AS sr_truncate,
  pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'admin_auth_reconciliation_queue',
    'admin_operation_idempotency',
    'celex_user_roles',
    'celex_staff_profiles',
    'profesores_celex',
    'alumnos_celex',
    'bitacora_auditoria_udi',
    'idiomas_celex',
    'carreras_celex'
  )
ORDER BY c.relname;

-- 2. Confirmar exclusión de `alumnos_celex.password_hash` incluso para `service_role`
SELECT
  'alumnos_celex.password_hash' AS sensitive_column,
  pg_catalog.has_column_privilege('service_role', 'public.alumnos_celex', 'password_hash', 'SELECT') AS sr_can_select,
  pg_catalog.has_column_privilege('service_role', 'public.alumnos_celex', 'password_hash', 'UPDATE') AS sr_can_update,
  pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', 'password_hash', 'SELECT') AS auth_can_select,
  pg_catalog.has_column_privilege('service_role', 'public.alumnos_celex', 'correo', 'SELECT') AS sr_can_select_correo;

-- 3. Confirmar permisos de funciones de Migración 06 (9 RPCs para service_role; 2 helpers internos revocados)
SELECT
  p.proname AS function_name,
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
