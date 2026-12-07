-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 07 (INC-P1.3B-005)
-- ============================================================================
-- Confirma:
--   1. Exactamente 1 firma activa (cero sobrecargas antiguas) para cada RPC.
--   2. SECURITY DEFINER, search_path y privilegios exactos (preservando 06B).
--   3. Integridad de registros previos y privilegios 06B en tablas P1.3B.
-- ============================================================================

-- 1. Conteo de sobrecargas por función (debe ser exactamente 1 para las 3)
SELECT
  p.proname AS function_name,
  COUNT(*) AS overload_count,
  pg_catalog.string_agg(pg_catalog.pg_get_function_identity_arguments(p.oid), ' || ') AS signatures
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'complete_own_student_registration',
    'admin_create_user_profile_atomic',
    'admin_update_user_profile_atomic'
  )
GROUP BY p.proname
ORDER BY p.proname;

-- 2. Privilegios efectivos y SECURITY DEFINER de las 3 RPCs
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
    'complete_own_student_registration',
    'admin_create_user_profile_atomic',
    'admin_update_user_profile_atomic'
  )
ORDER BY p.proname;

-- 3. Confirmar preservación de privilegios de mínimo privilegio de Migración 06B
SELECT
  c.relname AS table_name,
  pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') AS sr_select,
  pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') AS sr_insert,
  pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') AS sr_update,
  pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') AS sr_delete
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'admin_auth_reconciliation_queue',
    'admin_operation_idempotency',
    'celex_user_roles',
    'alumnos_celex',
    'bitacora_auditoria_udi'
  )
ORDER BY c.relname;
