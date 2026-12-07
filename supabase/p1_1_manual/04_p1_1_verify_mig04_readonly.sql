-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1: VERIFICACIÓN POSTERIOR A MIGRACIÓN 04 (SOLO LECTURA, JSON ÚNICO)
-- ============================================================================
-- Ejecutar DESPUÉS de aplicar Migración 04 manteniendo la Data API desactivada.
-- Valida las 11 tablas efectivas (incluyendo support_messages y
-- support_status_history), RLS, permisos a nivel tabla y columna, funciones
-- SECURITY DEFINER, trigger de último ADMIN, Paso 3B y conservación de los 201
-- registros originales. NO modifica datos ni esquema.
-- ============================================================================

WITH
tablas_esperadas(tabla) AS (
  VALUES
    ('alumnos_celex'),
    ('bitacora_auditoria_udi'),
    ('celex_staff_profiles'),
    ('celex_user_roles'),
    ('cursos_idiomas_celex'),
    ('inscripciones_acreditadas'),
    ('profesores_celex'),
    ('solicitudes_preregistro'),
    ('support_messages'),
    ('support_status_history'),
    ('support_tickets')
),
tablas_public_reales AS (
  SELECT c.oid, c.relname AS tabla, c.relrowsecurity AS rls_habilitado
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
),
conteos AS (
  SELECT
    (SELECT COUNT(*) FROM public.alumnos_celex) AS alumnos_celex,
    (SELECT COUNT(*) FROM public.profesores_celex) AS profesores_celex,
    (SELECT COUNT(*) FROM public.cursos_idiomas_celex) AS cursos_idiomas_celex,
    (SELECT COUNT(*) FROM public.solicitudes_preregistro) AS solicitudes_preregistro,
    (SELECT COUNT(*) FROM public.inscripciones_acreditadas) AS inscripciones_acreditadas,
    (SELECT COUNT(*) FROM public.bitacora_auditoria_udi) AS bitacora_auditoria_udi
),
tablas_rls AS (
  SELECT
    e.tabla,
    (r.oid IS NOT NULL) AS existe,
    COALESCE(r.rls_habilitado, FALSE) AS rls_habilitado,
    CASE WHEN r.oid IS NULL THEN NULL ELSE (
      pg_catalog.has_table_privilege('public', r.oid, 'SELECT')
      OR pg_catalog.has_table_privilege('public', r.oid, 'INSERT')
      OR pg_catalog.has_table_privilege('public', r.oid, 'UPDATE')
      OR pg_catalog.has_table_privilege('public', r.oid, 'DELETE')
      OR pg_catalog.has_table_privilege('public', r.oid, 'TRUNCATE')
      OR pg_catalog.has_table_privilege('public', r.oid, 'REFERENCES')
      OR pg_catalog.has_table_privilege('public', r.oid, 'TRIGGER')
    ) END AS public_any_priv,
    CASE WHEN r.oid IS NULL THEN NULL ELSE pg_catalog.has_table_privilege('anon', r.oid, 'SELECT') END AS anon_table_select,
    CASE WHEN r.oid IS NULL THEN NULL ELSE (
      pg_catalog.has_table_privilege('anon', r.oid, 'INSERT')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'UPDATE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'DELETE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'TRUNCATE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'REFERENCES')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'TRIGGER')
    ) END AS anon_write_or_ddl,
    CASE WHEN r.oid IS NULL THEN NULL ELSE pg_catalog.has_table_privilege('authenticated', r.oid, 'SELECT') END AS auth_table_select,
    CASE WHEN r.oid IS NULL THEN NULL ELSE (
      pg_catalog.has_table_privilege('authenticated', r.oid, 'INSERT')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'UPDATE')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'DELETE')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'TRUNCATE')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'REFERENCES')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'TRIGGER')
    ) END AS auth_write_or_ddl
  FROM tablas_esperadas e
  LEFT JOIN tablas_public_reales r ON r.tabla = e.tabla
  ORDER BY e.tabla
),
columnas_11_tablas AS (
  SELECT
    r.tabla,
    a.attname AS columna,
    pg_catalog.has_column_privilege('public', r.oid, a.attname::text, 'SELECT') AS public_select,
    (
      pg_catalog.has_column_privilege('public', r.oid, a.attname::text, 'INSERT')
      OR pg_catalog.has_column_privilege('public', r.oid, a.attname::text, 'UPDATE')
      OR pg_catalog.has_column_privilege('public', r.oid, a.attname::text, 'REFERENCES')
    ) AS public_write_or_ref,
    pg_catalog.has_column_privilege('anon', r.oid, a.attname::text, 'SELECT') AS anon_select,
    (
      pg_catalog.has_column_privilege('anon', r.oid, a.attname::text, 'INSERT')
      OR pg_catalog.has_column_privilege('anon', r.oid, a.attname::text, 'UPDATE')
      OR pg_catalog.has_column_privilege('anon', r.oid, a.attname::text, 'REFERENCES')
    ) AS anon_write_or_ref,
    pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'SELECT') AS auth_select,
    (
      pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'INSERT')
      OR pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'UPDATE')
      OR pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'REFERENCES')
    ) AS auth_write_or_ref
  FROM tablas_esperadas e
  JOIN tablas_public_reales r ON r.tabla = e.tabla
  JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid
  WHERE a.attnum > 0
    AND NOT a.attisdropped
),
resumen_columnas_por_tabla AS (
  SELECT
    tabla,
    COUNT(*) AS total_columnas,
    COUNT(*) FILTER (WHERE public_select OR public_write_or_ref) AS public_any_col_priv,
    COUNT(*) FILTER (WHERE anon_select) AS anon_select_cols,
    COUNT(*) FILTER (WHERE anon_write_or_ref) AS anon_write_or_ref_cols,
    COUNT(*) FILTER (WHERE auth_select) AS auth_select_cols,
    COUNT(*) FILTER (WHERE auth_write_or_ref) AS auth_write_or_ref_cols
  FROM columnas_11_tablas
  GROUP BY tabla
  ORDER BY tabla
),
columnas_f4 AS (
  SELECT
    a.attname AS columna,
    pg_catalog.has_column_privilege('public', 'public.alumnos_celex', a.attname::text, 'SELECT') AS public_select,
    pg_catalog.has_column_privilege('anon', 'public.alumnos_celex', a.attname::text, 'SELECT') AS anon_select,
    pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', a.attname::text, 'SELECT') AS auth_select,
    pg_catalog.has_column_privilege('authenticated', 'public.alumnos_celex', a.attname::text, 'UPDATE') AS auth_update
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.alumnos_celex'::regclass
    AND a.attname IN (
      'estado_administrativo',
      'motivo_estado',
      'fecha_actualizacion_estado',
      'historial_estados_json'
    )
    AND NOT a.attisdropped
  ORDER BY a.attname
),
password_hash_check AS (
  SELECT
    r.rol,
    p.priv,
    pg_catalog.has_column_privilege(r.rol, 'public.alumnos_celex', 'password_hash', p.priv) AS permitido
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS p(priv)
),
updated_by_check AS (
  SELECT
    r.rol,
    p.priv,
    pg_catalog.has_column_privilege(r.rol, 'public.celex_staff_profiles', 'updated_by', p.priv) AS permitido
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS p(priv)
),
funciones_mig04_y_3b AS (
  SELECT
    p.proname AS funcion,
    p.prosecdef AS security_definer,
    pg_catalog.array_to_string(p.proconfig, ', ') AS config,
    pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS exec_public,
    pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS exec_anon,
    pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS exec_authenticated
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'current_user_role',
      'current_authenticated_student_id',
      'current_authenticated_teacher_id',
      '_guard_last_active_admin',
      'get_my_authenticated_context',
      'update_own_staff_contact',
      'complete_own_student_registration',
      'submit_preregistration_atomic'
    )
  ORDER BY p.proname
),
triggers_mig04 AS (
  SELECT
    t.tgname AS trigger_name,
    c.relname AS tabla,
    t.tgenabled AS estado,
    pg_catalog.pg_get_triggerdef(t.oid) AS definicion
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND NOT t.tgisinternal
    AND t.tgname = 'trg_guard_last_active_admin'
),
politicas_mig04 AS (
  SELECT
    tablename AS tabla,
    policyname AS politica,
    cmd,
    roles,
    qual AS condicion_using
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('celex_user_roles', 'celex_staff_profiles')
  ORDER BY tablename, policyname
),
consistencia_auth_roles AS (
  SELECT
    COUNT(*) FILTER (WHERE r.role = 'ADMIN' AND r.is_active = TRUE AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE) AS admins_efectivos_activos,
    COUNT(*) FILTER (WHERE r.is_active = TRUE AND COALESCE(u.banned_until > NOW(), FALSE) = TRUE) AS cuentas_activas_en_roles_pero_baneadas_en_auth,
    COUNT(*) FILTER (WHERE r.is_active = FALSE AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE) AS cuentas_inactivas_en_roles_sin_ban_en_auth
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
)
SELECT pg_catalog.jsonb_pretty(
  jsonb_build_object(
    'total_registros_base',
      (SELECT alumnos_celex + profesores_celex + cursos_idiomas_celex + solicitudes_preregistro + inscripciones_acreditadas + bitacora_auditoria_udi FROM conteos),
    'conteos_base', (SELECT to_jsonb(conteos) FROM conteos),
    'public_schema_create_revocado', NOT pg_catalog.has_schema_privilege('public', 'public', 'CREATE'),
    'total_tablas_public_reales', (SELECT COUNT(*) FROM tablas_public_reales),
    'total_tablas_esperadas_existentes', (SELECT COUNT(*) FROM tablas_rls WHERE existe),
    'tablas_con_rls', (SELECT COUNT(*) FROM tablas_rls WHERE existe AND rls_habilitado),
    'tablas_con_public_priv', (SELECT COUNT(*) FROM tablas_rls WHERE public_any_priv),
    'tablas_con_anon_write_o_ddl', (SELECT COUNT(*) FROM tablas_rls WHERE anon_write_or_ddl),
    'tablas_con_auth_write_o_ddl', (SELECT COUNT(*) FROM tablas_rls WHERE auth_write_or_ddl),
    'tablas_11_detalle', (SELECT jsonb_agg(to_jsonb(tablas_rls)) FROM tablas_rls),
    'columnas_11_tablas_totales', (SELECT COUNT(*) FROM columnas_11_tablas),
    'columnas_11_tablas_public_priv', (SELECT COUNT(*) FROM columnas_11_tablas WHERE public_select OR public_write_or_ref),
    'columnas_11_tablas_anon_write_o_ref', (SELECT COUNT(*) FROM columnas_11_tablas WHERE anon_write_or_ref),
    'columnas_11_tablas_auth_write_o_ref', (SELECT COUNT(*) FROM columnas_11_tablas WHERE auth_write_or_ref),
    'columnas_11_tablas_anon_select', (SELECT COUNT(*) FROM columnas_11_tablas WHERE anon_select),
    'columnas_11_tablas_auth_select', (SELECT COUNT(*) FROM columnas_11_tablas WHERE auth_select),
    'columnas_11_tablas_resumen', (SELECT jsonb_agg(to_jsonb(resumen_columnas_por_tabla)) FROM resumen_columnas_por_tabla),
    'columnas_f4_presentes', (SELECT COUNT(*) FROM columnas_f4),
    'columnas_f4_detalle', (SELECT jsonb_agg(to_jsonb(columnas_f4)) FROM columnas_f4),
    'chk_alumnos_estado_administrativo_presente', EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.alumnos_celex'::regclass
        AND conname = 'chk_alumnos_estado_administrativo'
    ),
    'password_hash_exposiciones', (SELECT COUNT(*) FROM password_hash_check WHERE permitido),
    'staff_updated_by_exposiciones', (SELECT COUNT(*) FROM updated_by_check WHERE permitido),
    'celex_staff_profiles_indice_unico_correo', EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'celex_staff_profiles'
        AND indexname = 'uq_celex_staff_profiles_correo_lower'
    ),
    'triggers_mig04', (SELECT COALESCE(jsonb_agg(to_jsonb(triggers_mig04)), '[]'::jsonb) FROM triggers_mig04),
    'politicas_mig04', (SELECT COALESCE(jsonb_agg(to_jsonb(politicas_mig04)), '[]'::jsonb) FROM politicas_mig04),
    'funciones_mig04_y_3b', (SELECT COALESCE(jsonb_agg(to_jsonb(funciones_mig04_y_3b)), '[]'::jsonb) FROM funciones_mig04_y_3b),
    'consistencia_auth_roles', (SELECT to_jsonb(consistencia_auth_roles) FROM consistencia_auth_roles)
  )
) AS verificacion_migracion_04;
