-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- OPERACIÓN MANUAL POST-TRANSICIÓN (FUERA DE supabase/migrations/)
-- ELIMINACIÓN SEGURA Y BLOQUEADA DE public.alumnos_celex.password_hash
-- ============================================================================
-- REGLAS DE SEGURIDAD:
--   1. Este archivo NO debe moverse a supabase/migrations/.
--   2. NO ejecutar DROP COLUMN en el Bloque A ni antes de completar y validar
--      los Bloques B, C, D y E.
--   3. El bloque DO $$ detiene automáticamente la ejecución (RAISE EXCEPTION)
--      si detecta cualquier dependencia SQL o inconsistencia individual de identidad.
-- ============================================================================

DO $$
DECLARE
  v_attnum SMALLINT;
  v_dep_count INT := 0;
  v_fn_count INT := 0;
  v_view_count INT := 0;
  v_matview_count INT := 0;
  v_trig_count INT := 0;
  v_const_count INT := 0;
  v_pol_count INT := 0;
  v_unlinked_students INT := 0;
  v_orphan_auth_links INT := 0;
  v_rls_enabled BOOLEAN := FALSE;
  v_has_col_priv BOOLEAN := FALSE;
BEGIN
  -- 0. Verificar si la columna existe
  SELECT a.attnum INTO v_attnum
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.alumnos_celex'::regclass
    AND a.attname = 'password_hash'
    AND NOT a.attisdropped;

  IF v_attnum IS NULL THEN
    RAISE NOTICE 'La columna public.alumnos_celex.password_hash ya no existe.';
    RETURN;
  END IF;

  -- 1. Verificar dependencias registradas en pg_depend (todos los esquemas)
  SELECT COUNT(*) INTO v_dep_count
  FROM pg_catalog.pg_depend d
  WHERE d.refobjid = 'public.alumnos_celex'::regclass
    AND d.refobjsubid = v_attnum
    AND d.deptype IN ('n', 'a');

  IF v_dep_count > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Existen % dependencias registradas en pg_depend sobre password_hash.', v_dep_count;
  END IF;

  -- 2. Verificar funciones en todos los esquemas no de sistema
  SELECT COUNT(*) INTO v_fn_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%password_hash%';

  IF v_fn_count > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Existen % funciones que referencian password_hash.', v_fn_count;
  END IF;

  -- 3. Verificar vistas y vistas materializadas en todos los esquemas
  SELECT COUNT(*) INTO v_view_count
  FROM pg_catalog.pg_views
  WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
    AND definition ILIKE '%password_hash%';

  SELECT COUNT(*) INTO v_matview_count
  FROM pg_catalog.pg_matviews
  WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
    AND definition ILIKE '%password_hash%';

  IF v_view_count > 0 OR v_matview_count > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Existen % vistas y % vistas materializadas que referencian password_hash.', v_view_count, v_matview_count;
  END IF;

  -- 4. Verificar triggers y restricciones en todos los esquemas
  SELECT COUNT(*) INTO v_trig_count
  FROM pg_catalog.pg_trigger t
  WHERE NOT t.tgisinternal
    AND pg_catalog.pg_get_triggerdef(t.oid) ILIKE '%password_hash%';

  SELECT COUNT(*) INTO v_const_count
  FROM pg_catalog.pg_constraint c
  WHERE pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%password_hash%';

  IF v_trig_count > 0 OR v_const_count > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Existen % triggers y % restricciones que referencian password_hash.', v_trig_count, v_const_count;
  END IF;

  -- 5. Verificar políticas RLS en todos los esquemas
  SELECT COUNT(*) INTO v_pol_count
  FROM pg_catalog.pg_policies
  WHERE COALESCE(qual, '') ILIKE '%password_hash%'
     OR COALESCE(with_check, '') ILIKE '%password_hash%';

  IF v_pol_count > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Existen % políticas RLS que referencian password_hash.', v_pol_count;
  END IF;

  -- 6. Verificar RLS activa y ausencia de privilegios de lectura/escritura sobre password_hash para anon/authenticated
  SELECT rowsecurity INTO v_rls_enabled
  FROM pg_catalog.pg_tables
  WHERE schemaname = 'public' AND tablename = 'alumnos_celex';

  IF v_rls_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'BLOQUEADO: RLS no está habilitado en public.alumnos_celex.';
  END IF;

  SELECT (
    pg_catalog.has_column_privilege('anon', 'public.alumnos_celex', 'password_hash', 'SELECT')
    OR pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', 'password_hash', 'SELECT')
    OR pg_catalog.has_column_privilege('anon', 'public.alumnos_celex', 'password_hash', 'UPDATE')
    OR pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', 'password_hash', 'UPDATE')
  ) INTO v_has_col_priv;

  IF v_has_col_priv THEN
    RAISE EXCEPTION 'BLOQUEADO: anon o authenticated aún conservan privilegios sobre password_hash.';
  END IF;

  -- 7. Correspondencia INDIVIDUAL verificada (NO simple comparación de conteos)
  SELECT COUNT(*) INTO v_unlinked_students
  FROM public.alumnos_celex a
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.celex_user_roles r
    JOIN auth.users u ON u.id = r.auth_user_id
    WHERE r.student_id = a.id
      AND r.role = 'ALUMNO'
      AND r.is_active = TRUE
  );

  SELECT COUNT(*) INTO v_orphan_auth_links
  FROM public.celex_user_roles r
  LEFT JOIN auth.users u ON u.id = r.auth_user_id
  WHERE u.id IS NULL;

  IF v_unlinked_students > 0 OR v_orphan_auth_links > 0 THEN
    RAISE EXCEPTION 'BLOQUEADO: Hay % alumnos sin vinculación individual activa en auth.users/celex_user_roles y % vínculos huérfanos.',
      v_unlinked_students, v_orphan_auth_links;
  END IF;

  RAISE NOTICE 'Todas las verificaciones previas de PostgreSQL pasaron. Compruebe manualmente las verificaciones externas antes de descomentar DROP COLUMN.';
END;
$$;

-- ============================================================================
-- VERIFICACIONES EXTERNAS OBLIGATORIAS ANTES DE DESCOMENTAR:
--   [ ] Ningún archivo del frontend o servicio referencia password_hash o Student.password.
--   [ ] Respaldo lógico completo de PostgreSQL y prueba de restauración verificada.
--   [ ] Pruebas funcionales de login, recuperación, perfil y soporte aprobadas con SUPABASE_AUTH.
--   [ ] Autorización explícita documentada del propietario del proyecto.
-- ============================================================================
-- ALTER TABLE public.alumnos_celex DROP COLUMN IF EXISTS password_hash;
