-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 08 (FASE P1.3C)
-- ============================================================================

-- 1. Triggers activos en idiomas_celex y carreras_celex
SELECT
  c.relname AS table_name,
  t.tgname AS trigger_name,
  p.proname AS function_name,
  p.prosecdef AS is_security_definer
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE n.nspname = 'public'
  AND NOT t.tgisinternal
  AND c.relname IN ('idiomas_celex', 'carreras_celex')
ORDER BY c.relname, t.tgname;

-- 2. Privilegios de columnas, ausencia de DELETE y bloqueo de ejecución de triggers
SELECT
  'idiomas_celex.codigo_update_auth' AS check_name,
  pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'codigo', 'UPDATE') AS allowed
UNION ALL
SELECT
  'idiomas_celex.nombre_update_auth',
  pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'nombre', 'UPDATE')
UNION ALL
SELECT
  'idiomas_celex.descripcion_update_auth',
  pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'descripcion', 'UPDATE')
UNION ALL
SELECT
  'idiomas_celex.activo_update_auth',
  pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'activo', 'UPDATE')
UNION ALL
SELECT
  'idiomas_celex.delete_auth',
  pg_catalog.has_table_privilege('authenticated', 'public.idiomas_celex', 'DELETE')
UNION ALL
SELECT
  'carreras_celex.delete_auth',
  pg_catalog.has_table_privilege('authenticated', 'public.carreras_celex', 'DELETE')
UNION ALL
SELECT
  'audit_trigger_idiomas_exec_public',
  pg_catalog.has_function_privilege('public', 'public._audit_idiomas_celex_changes()', 'EXECUTE')
UNION ALL
SELECT
  'audit_trigger_idiomas_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._audit_idiomas_celex_changes()', 'EXECUTE')
UNION ALL
SELECT
  'audit_trigger_carreras_exec_public',
  pg_catalog.has_function_privilege('public', 'public._audit_carreras_celex_changes()', 'EXECUTE')
UNION ALL
SELECT
  'audit_trigger_carreras_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._audit_carreras_celex_changes()', 'EXECUTE')
UNION ALL
SELECT
  'guard_career_rename_exec_public',
  pg_catalog.has_function_privilege('public', 'public._guard_career_rename_when_referenced()', 'EXECUTE')
UNION ALL
SELECT
  'guard_career_rename_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._guard_career_rename_when_referenced()', 'EXECUTE')
ORDER BY check_name;

-- 3. Políticas RLS vigentes en idiomas_celex y carreras_celex
SELECT
  tablename,
  policyname,
  cmd,
  roles
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('idiomas_celex', 'carreras_celex')
ORDER BY tablename, policyname;
