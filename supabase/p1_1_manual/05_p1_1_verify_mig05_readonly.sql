-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1: VERIFICACIÓN POSTERIOR A MIGRACIÓN 05 (SOLO LECTURA, JSON ÚNICO)
-- ============================================================================
-- Ejecutar DESPUÉS de aplicar Migración 05 manteniendo la Data API desactivada.
-- Valida las 16 tablas efectivas (11 previas + 5 nuevas de Migración 05),
-- RLS, permisos por tabla y por columna, semillas conciliadas de idiomas y
-- carreras, triggers de bloqueo de idiomas inactivos, funciones SECURITY
-- DEFINER, preservación MT/FN, Paso 3B y conservación de los 201 registros.
-- NO modifica datos ni esquema.
-- ============================================================================

WITH
tablas_esperadas(tabla) AS (
  VALUES
    ('alumnos_celex'),
    ('anuncios_celex'),
    ('asistencias_celex'),
    ('bitacora_auditoria_udi'),
    ('carreras_celex'),
    ('celex_staff_profiles'),
    ('celex_user_roles'),
    ('cursos_idiomas_celex'),
    ('idiomas_celex'),
    ('inscripciones_acreditadas'),
    ('notificaciones_celex'),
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
conteos_base AS (
  SELECT
    (SELECT COUNT(*) FROM public.alumnos_celex) AS alumnos_celex,
    (SELECT COUNT(*) FROM public.profesores_celex) AS profesores_celex,
    (SELECT COUNT(*) FROM public.cursos_idiomas_celex) AS cursos_idiomas_celex,
    (SELECT COUNT(*) FROM public.solicitudes_preregistro) AS solicitudes_preregistro,
    (SELECT COUNT(*) FROM public.inscripciones_acreditadas) AS inscripciones_acreditadas,
    (SELECT COUNT(*) FROM public.bitacora_auditoria_udi) AS bitacora_auditoria_udi
),
conteos_catalogos_y_operativas AS (
  SELECT
    (SELECT COUNT(*) FROM public.idiomas_celex) AS idiomas_total,
    (SELECT COUNT(*) FROM public.idiomas_celex WHERE activo = TRUE) AS idiomas_activos,
    (SELECT COUNT(*) FROM public.carreras_celex) AS carreras_total,
    (SELECT COUNT(*) FROM public.carreras_celex WHERE activo = TRUE) AS carreras_activas,
    (SELECT COUNT(*) FROM public.asistencias_celex) AS asistencias_total,
    (SELECT COUNT(*) FROM public.notificaciones_celex) AS notificaciones_total,
    (SELECT COUNT(*) FROM public.anuncios_celex) AS anuncios_total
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
    CASE WHEN r.oid IS NULL THEN NULL ELSE (
      pg_catalog.has_table_privilege('anon', r.oid, 'INSERT')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'UPDATE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'DELETE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'TRUNCATE')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'REFERENCES')
      OR pg_catalog.has_table_privilege('anon', r.oid, 'TRIGGER')
    ) END AS anon_write_or_ddl,
    CASE WHEN r.oid IS NULL THEN NULL ELSE (
      pg_catalog.has_table_privilege('authenticated', r.oid, 'DELETE')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'TRUNCATE')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'REFERENCES')
      OR pg_catalog.has_table_privilege('authenticated', r.oid, 'TRIGGER')
    ) END AS auth_delete_or_ddl
  FROM tablas_esperadas e
  LEFT JOIN tablas_public_reales r ON r.tabla = e.tabla
  ORDER BY e.tabla
),
columnas_16_tablas AS (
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
    pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'INSERT') AS auth_insert,
    pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'UPDATE') AS auth_update,
    pg_catalog.has_column_privilege('authenticated', r.oid, a.attname::text, 'REFERENCES') AS auth_ref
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
    COUNT(*) FILTER (WHERE auth_insert) AS auth_insert_cols,
    COUNT(*) FILTER (WHERE auth_update) AS auth_update_cols,
    COUNT(*) FILTER (WHERE auth_ref) AS auth_ref_cols
  FROM columnas_16_tablas
  GROUP BY tabla
  ORDER BY tabla
),
columnas_sensibles_check AS (
  SELECT 'alumnos_celex.password_hash' AS objetivo, r.rol, p.priv,
    pg_catalog.has_column_privilege(r.rol, 'public.alumnos_celex', 'password_hash', p.priv) AS permitido
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS p(priv)
  UNION ALL
  SELECT 'celex_staff_profiles.updated_by', r.rol, p.priv,
    pg_catalog.has_column_privilege(r.rol, 'public.celex_staff_profiles', 'updated_by', p.priv)
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS p(priv)
  UNION ALL
  SELECT 'cursos_idiomas_celex.cupo_ocupado_insert', r.rol, 'INSERT',
    pg_catalog.has_column_privilege(r.rol, 'public.cursos_idiomas_celex', 'cupo_ocupado', 'INSERT')
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  UNION ALL
  SELECT 'cursos_idiomas_celex.cupo_ocupado_update', r.rol, 'UPDATE',
    pg_catalog.has_column_privilege(r.rol, 'public.cursos_idiomas_celex', 'cupo_ocupado', 'UPDATE')
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  UNION ALL
  SELECT 'idiomas_celex.nombre_direct_update', r.rol, 'UPDATE',
    pg_catalog.has_column_privilege(r.rol, 'public.idiomas_celex', 'nombre', 'UPDATE')
  FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(rol)
  UNION ALL
  SELECT 'inscripciones_acreditadas.mt_calificacion_select', 'authenticated', 'SELECT',
    pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', 'mt_calificacion', 'SELECT')
  UNION ALL
  SELECT 'inscripciones_acreditadas.fn_calificacion_select', 'authenticated', 'SELECT',
    pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', 'fn_calificacion', 'SELECT')
),
esquema_mt_fn AS (
  SELECT COUNT(*) AS columnas_mt_fn_presentes
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.inscripciones_acreditadas'::regclass
    AND a.attname IN (
      'eval_record_mode',
      'mt_publicada',
      'fn_publicada',
      'mt_calificacion',
      'fn_calificacion',
      'calificacion_final_exacta',
      'esquema_eval_id',
      'esquema_eval_version',
      'evaluacion_json'
    )
    AND NOT a.attisdropped
),
triggers_mig04_y_05 AS (
  SELECT
    t.tgname AS trigger_name,
    c.relname AS tabla,
    t.tgenabled AS estado
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND NOT t.tgisinternal
    AND t.tgname IN (
      'trg_guard_last_active_admin',
      'trg_enforce_active_language_on_prereg',
      'trg_01_guard_course_occupancy_direct_write',
      'trg_enforce_course_integrity_and_active_language',
      'trg_idiomas_celex_guard_direct_rename',
      'trg_idiomas_celex_timestamps',
      'trg_carreras_celex_timestamps',
      'trg_asistencias_celex_timestamps',
      'trg_anuncios_celex_timestamps'
    )
  ORDER BY t.tgname
),
funciones_mig05_y_criticas AS (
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
      '_normalize_catalog_key',
      '_touch_catalog_timestamps',
      '_touch_operational_timestamps',
      '_guard_language_direct_rename',
      'rename_language_atomic',
      '_enforce_active_language_on_prereg',
      '_guard_course_occupancy_direct_write',
      '_enforce_course_integrity_and_active_language',
      '_teacher_owns_active_enrollment',
      'complete_own_student_registration',
      'submit_preregistration_atomic',
      '_guard_last_active_admin'
    )
  ORDER BY p.proname
),
politicas_mig05 AS (
  SELECT
    tablename AS tabla,
    policyname AS politica,
    cmd,
    roles
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN (
      'idiomas_celex',
      'carreras_celex',
      'asistencias_celex',
      'notificaciones_celex',
      'anuncios_celex',
      'cursos_idiomas_celex'
    )
  ORDER BY tablename, policyname
)
SELECT pg_catalog.jsonb_pretty(
  jsonb_build_object(
    'total_registros_base',
      (SELECT alumnos_celex + profesores_celex + cursos_idiomas_celex + solicitudes_preregistro + inscripciones_acreditadas + bitacora_auditoria_udi FROM conteos_base),
    'conteos_base', (SELECT to_jsonb(conteos_base) FROM conteos_base),
    'conteos_catalogos_y_operativas', (SELECT to_jsonb(conteos_catalogos_y_operativas) FROM conteos_catalogos_y_operativas),
    'cursos_con_idioma_no_conciliado', (
      SELECT COUNT(*)
      FROM public.cursos_idiomas_celex c
      WHERE c.idioma_id IS NULL
         OR NOT EXISTS (SELECT 1 FROM public.idiomas_celex ic WHERE ic.id = c.idioma_id)
    ),
    'fk_cursos_idioma_id_presente', EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint
      WHERE conrelid = 'public.cursos_idiomas_celex'::regclass
        AND conname = 'fk_cursos_idiomas_celex_idioma_id'
        AND contype = 'f'
    ),
    'cursos_idioma_id_not_null', EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = 'public.cursos_idiomas_celex'::regclass
        AND a.attname = 'idioma_id'
        AND a.attnotnull = TRUE
        AND NOT a.attisdropped
    ),
    'asistencias_update_usa_active_enrollment', EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'asistencias_celex'
        AND policyname = 'p_asistencias_teacher_update'
        AND qual LIKE '%_teacher_owns_active_enrollment%'
        AND with_check LIKE '%_teacher_owns_active_enrollment%'
    ),
    'total_tablas_public_reales', (SELECT COUNT(*) FROM tablas_public_reales),
    'total_tablas_esperadas_existentes', (SELECT COUNT(*) FROM tablas_rls WHERE existe),
    'tablas_con_rls', (SELECT COUNT(*) FROM tablas_rls WHERE existe AND rls_habilitado),
    'tablas_con_public_priv', (SELECT COUNT(*) FROM tablas_rls WHERE public_any_priv),
    'tablas_con_anon_write_o_ddl', (SELECT COUNT(*) FROM tablas_rls WHERE anon_write_or_ddl),
    'tablas_con_auth_delete_o_ddl', (SELECT COUNT(*) FROM tablas_rls WHERE auth_delete_or_ddl),
    'columnas_16_tablas_totales', (SELECT COUNT(*) FROM columnas_16_tablas),
    'columnas_16_tablas_public_priv', (SELECT COUNT(*) FROM columnas_16_tablas WHERE public_select OR public_write_or_ref),
    'columnas_16_tablas_anon_write_o_ref', (SELECT COUNT(*) FROM columnas_16_tablas WHERE anon_write_or_ref),
    'columnas_16_tablas_auth_ref', (SELECT COUNT(*) FROM columnas_16_tablas WHERE auth_ref),
    'columnas_16_tablas_resumen', (SELECT jsonb_agg(to_jsonb(resumen_columnas_por_tabla)) FROM resumen_columnas_por_tabla),
    'columnas_sensibles_exposiciones', (SELECT COUNT(*) FROM columnas_sensibles_check WHERE permitido),
    'esquema_mt_fn_columnas_presentes', (SELECT columnas_mt_fn_presentes FROM esquema_mt_fn),
    'triggers_mig04_y_05', (SELECT COALESCE(jsonb_agg(to_jsonb(triggers_mig04_y_05)), '[]'::jsonb) FROM triggers_mig04_y_05),
    'funciones_mig05_y_criticas', (SELECT COALESCE(jsonb_agg(to_jsonb(funciones_mig05_y_criticas)), '[]'::jsonb) FROM funciones_mig05_y_criticas),
    'total_politicas_mig05', (SELECT COUNT(*) FROM politicas_mig05),
    'politicas_mig05', (SELECT COALESCE(jsonb_agg(to_jsonb(politicas_mig05)), '[]'::jsonb) FROM politicas_mig05)
  )
) AS verificacion_migracion_05;
