-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 09 (FASE P1.4A — OBS-M09-01..04)
-- ============================================================================

-- 1. Triggers activos en cursos_idiomas_celex (orden alfabético de ejecución)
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
  AND c.relname = 'cursos_idiomas_celex'
ORDER BY t.tgname;

-- 2. Índice único estructural (idioma_id + subnivel + semestre_periodo) y tabla técnica de serialización
SELECT
  i.indexname AS object_name,
  i.tablename AS target_table
FROM pg_catalog.pg_indexes i
WHERE i.schemaname = 'public'
  AND i.indexname = 'uq_cursos_idiomas_celex_idioma_codigo_periodo'
ORDER BY i.indexname;

-- 3. Invariantes de privilegios (cupo_ocupado, DELETE, PII docente, helpers y tabla de locks)
SELECT
  'cursos.cupo_ocupado_insert_auth' AS check_name,
  pg_catalog.has_column_privilege('authenticated', 'public.cursos_idiomas_celex', 'cupo_ocupado', 'INSERT') AS allowed
UNION ALL
SELECT
  'cursos.cupo_ocupado_update_auth',
  pg_catalog.has_column_privilege('authenticated', 'public.cursos_idiomas_celex', 'cupo_ocupado', 'UPDATE')
UNION ALL
SELECT
  'cursos.delete_auth',
  pg_catalog.has_table_privilege('authenticated', 'public.cursos_idiomas_celex', 'DELETE')
UNION ALL
SELECT
  'profesores.delete_auth',
  pg_catalog.has_table_privilege('authenticated', 'public.profesores_celex', 'DELETE')
UNION ALL
SELECT
  'profesores.correo_select_anon',
  pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'correo', 'SELECT')
UNION ALL
SELECT
  'profesores.telefono_select_anon',
  pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'telefono', 'SELECT')
UNION ALL
SELECT
  'locks_table_select_anon',
  pg_catalog.has_table_privilege('anon', 'public.cursos_periodo_concurrency_locks', 'SELECT')
UNION ALL
SELECT
  'locks_table_select_auth',
  pg_catalog.has_table_privilege('authenticated', 'public.cursos_periodo_concurrency_locks', 'SELECT')
UNION ALL
SELECT
  'locks_table_select_service_role',
  pg_catalog.has_table_privilege('service_role', 'public.cursos_periodo_concurrency_locks', 'SELECT')
UNION ALL
SELECT
  'mig09_capture_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._capture_course_write_invoker()', 'EXECUTE')
UNION ALL
SELECT
  'mig09_occ_helper_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._is_exclusive_course_occupancy_update(public.cursos_idiomas_celex,public.cursos_idiomas_celex)', 'EXECUTE')
UNION ALL
SELECT
  'mig09_rename_helper_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._is_legitimate_language_rename_sync_update(public.cursos_idiomas_celex,public.cursos_idiomas_celex)', 'EXECUTE')
UNION ALL
SELECT
  'mig09_validate_exec_public',
  pg_catalog.has_function_privilege('public', 'public._validate_course_schedule_teacher_and_code()', 'EXECUTE')
UNION ALL
SELECT
  'mig09_validate_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._validate_course_schedule_teacher_and_code()', 'EXECUTE')
UNION ALL
SELECT
  'mig09_audit_exec_public',
  pg_catalog.has_function_privilege('public', 'public._audit_cursos_idiomas_celex_changes()', 'EXECUTE')
UNION ALL
SELECT
  'mig09_audit_exec_auth',
  pg_catalog.has_function_privilege('authenticated', 'public._audit_cursos_idiomas_celex_changes()', 'EXECUTE')
ORDER BY check_name;

-- 4. Políticas RLS vigentes en cursos_idiomas_celex y profesores_celex
SELECT
  tablename,
  policyname,
  cmd,
  roles
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('cursos_idiomas_celex', 'profesores_celex')
ORDER BY tablename, policyname;
