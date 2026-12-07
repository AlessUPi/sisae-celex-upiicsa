-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 10B (FASE P1.4B.5)
-- ============================================================================
-- Comprueba:
--   1. Sobrecarga única, SECURITY DEFINER y search_path explícito de
--      `public.get_teacher_course_students(VARCHAR)`.
--   2. Matriz de privilegios EXECUTE (PUBLIC=f, anon=f, authenticated=t, service_role=f).
--   3. Contrato exacto de 14 columnas de retorno y ausencia absoluta de campos
--      sensibles (RFC, CURP, password, comprobante, referencia bancaria, monto).
--   4. Conservación de `CHI-B1-01` (ocupación actual) y suma de lugares históricos.
-- ============================================================================

-- 1. Metadatos de función y sobrecargas
SELECT
  p.proname AS function_name,
  COUNT(*) AS overload_count,
  BOOL_AND(p.prosecdef) AS all_security_definer,
  BOOL_AND(
    EXISTS (
      SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) cfg
      WHERE cfg LIKE 'search_path=%'
    )
  ) AS all_have_search_path
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'get_teacher_course_students'
GROUP BY p.proname;

-- 2. Matriz EXECUTE
SELECT
  'FN_PRIV_10B' AS section,
  'get_teacher_course_students' AS fn_name,
  pg_catalog.has_function_privilege('public', 'public.get_teacher_course_students(varchar)', 'EXECUTE') AS pub_exec,
  pg_catalog.has_function_privilege('anon', 'public.get_teacher_course_students(varchar)', 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', 'public.get_teacher_course_students(varchar)', 'EXECUTE') AS auth_exec,
  pg_catalog.has_function_privilege('service_role', 'public.get_teacher_course_students(varchar)', 'EXECUTE') AS svc_exec;

-- 3. Contrato de columnas de retorno y verificación de cero campos sensibles
SELECT
  'RESULT_CONTRACT' AS section,
  pg_catalog.pg_get_function_result(p.oid) AS result_signature,
  (pg_catalog.pg_get_function_result(p.oid) ~* '(rfc|curp|password|comprobante|identificacion_url|referencia|monto)') AS exposes_sensitive_column
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'get_teacher_course_students';

-- 4. Conservación de CHI-B1-01 y ocupación general (solo lectura)
SELECT
  subnivel AS codigo_grupo,
  semestre_periodo,
  cupo_ocupado,
  cupo_maximo,
  activa
FROM public.cursos_idiomas_celex
ORDER BY subnivel;
