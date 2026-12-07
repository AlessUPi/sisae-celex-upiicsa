-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1: VERIFICACIÓN POST-MIGRACIÓN DE SEGURIDAD Y PERSISTENCIA (SOLO LECTURA)
-- ============================================================================
-- Ejecutar DESPUÉS de aplicar Migraciones 01..05 y 01_bind_existing_admin_celex.sql.
-- NO modifica datos ni esquema.
-- ============================================================================

-- 1. Verificar que el 100% de tablas en public tienen RLS habilitado (esperado: 0 filas)
SELECT c.relname AS tabla_sin_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relrowsecurity IS DISTINCT FROM TRUE;

-- 2. Verificar que PUBLIC y anon NO tienen INSERT, UPDATE, DELETE ni TRUNCATE efectivos (esperado: 0 filas)
SELECT c.relname AS tabla, r.role_name AS rol_evaluado
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('public'), ('anon')) AS r(role_name)
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND (
    pg_catalog.has_table_privilege(r.role_name, c.oid, 'INSERT')
    OR pg_catalog.has_table_privilege(r.role_name, c.oid, 'UPDATE')
    OR pg_catalog.has_table_privilege(r.role_name, c.oid, 'DELETE')
    OR pg_catalog.has_table_privilege(r.role_name, c.oid, 'TRUNCATE')
  )
ORDER BY c.relname, r.role_name;

-- 3. Verificar que password_hash NO tiene ningún privilegio efectivo para PUBLIC, anon ni authenticated (esperado: 0 filas)
SELECT c.relname AS tabla, a.attname AS columna, r.role_name AS rol_evaluado
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated')) AS r(role_name)
WHERE n.nspname = 'public'
  AND c.relname = 'alumnos_celex'
  AND a.attname = 'password_hash'
  AND NOT a.attisdropped
  AND (
    pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'SELECT')
    OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'INSERT')
    OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'UPDATE')
  );

-- 4. Verificar que todas las funciones SECURITY DEFINER en public fijan search_path y no tienen EXECUTE para public/anon
SELECT
  p.proname AS funcion,
  p.proconfig AS search_path_config,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_puede_ejecutar,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_puede_ejecutar
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prosecdef = TRUE
ORDER BY p.proname;

-- 5. Verificar conservación íntegra de registros en las 6 tablas base + catálogos nuevos
SELECT 'alumnos_celex' AS tabla, COUNT(*) AS registros FROM public.alumnos_celex
UNION ALL SELECT 'profesores_celex', COUNT(*) FROM public.profesores_celex
UNION ALL SELECT 'cursos_idiomas_celex', COUNT(*) FROM public.cursos_idiomas_celex
UNION ALL SELECT 'solicitudes_preregistro', COUNT(*) FROM public.solicitudes_preregistro
UNION ALL SELECT 'inscripciones_acreditadas', COUNT(*) FROM public.inscripciones_acreditadas
UNION ALL SELECT 'bitacora_auditoria_udi', COUNT(*) FROM public.bitacora_auditoria_udi
UNION ALL SELECT 'celex_user_roles', COUNT(*) FROM public.celex_user_roles
UNION ALL SELECT 'celex_staff_profiles', COUNT(*) FROM public.celex_staff_profiles
UNION ALL SELECT 'idiomas_celex', COUNT(*) FROM public.idiomas_celex
UNION ALL SELECT 'carreras_celex', COUNT(*) FROM public.carreras_celex
ORDER BY tabla;

-- 6. Verificar existencia de al menos un ADMIN activo vinculado a admin.celex@ipn.mx
SELECT
  r.role,
  r.is_active,
  sp.correo,
  sp.cargo,
  sp.area
FROM public.celex_user_roles r
JOIN public.celex_staff_profiles sp ON sp.auth_user_id = r.auth_user_id
WHERE r.role = 'ADMIN' AND r.is_active = TRUE;
