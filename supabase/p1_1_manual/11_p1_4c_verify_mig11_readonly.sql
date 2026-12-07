-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4C / P1.4C.1 — VERIFICACIÓN EXHAUSTIVA DE SOLO LECTURA POST-MIGRACIÓN 11
-- ============================================================================
-- NO modifica datos ni esquema. Apto para verificación local y remota.
-- Cubre todos los criterios P1.4C.1 §8:
--   1. Columnas aditivas y tabla interna de concurrencia.
--   2. RLS habilitado en todas las tablas críticas y de concurrencia.
--   3. Privilegios efectivos a nivel TABLA y COLUMNA POR COLUMNA.
--   4. Predicados efectivos de políticas RLS y exclusividad de bitácora general.
--   5. Firmas, sobrecargas, SECURITY DEFINER, volatilidad, search_path y matriz EXECUTE.
--   6. Protección integral de columnas de borradores/evaluación.
--   7. Conservación de datos (CHI-B1-01, 82 lugares históricos, inventario de asistencias).
-- ============================================================================

-- 1. Columnas aditivas y tabla interna de serialización académica
SELECT
  'columns_and_lock_table' AS check_name,
  (pg_catalog.to_regclass('public.cursos_academic_concurrency_locks') IS NOT NULL) AS lock_table_exists,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='asistencias_celex' AND column_name='updated_by_profesor_id') AS att_updated_by_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='asistencias_celex' AND column_name='historial_cambios_json') AS att_history_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='asistencias_celex' AND column_name='row_version') AS att_row_version_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='eval_version') AS enr_eval_version_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='mt_published_at') AS enr_mt_pub_at_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='fn_published_at') AS enr_fn_pub_at_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='mt_observaciones_draft') AS enr_mt_obs_draft_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='fn_observaciones_draft') AS enr_fn_obs_draft_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='mt_observaciones_published') AS enr_mt_obs_pub_col,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inscripciones_acreditadas' AND column_name='fn_observaciones_published') AS enr_fn_obs_pub_col;

-- 2. RLS habilitado en tablas críticas y tabla de concurrencia
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'asistencias_celex',
    'inscripciones_acreditadas',
    'cursos_academic_concurrency_locks',
    'bitacora_auditoria_udi',
    'cursos_idiomas_celex',
    'profesores_celex',
    'celex_user_roles'
  )
ORDER BY c.relname;

-- 3. Privilegios efectivos a nivel TABLA en las 3 tablas auditadas
SELECT
  t.tbl AS table_name,
  pg_catalog.has_table_privilege('public', 'public.' || t.tbl, 'SELECT') AS pub_sel,
  pg_catalog.has_table_privilege('anon', 'public.' || t.tbl, 'SELECT') AS anon_sel,
  pg_catalog.has_table_privilege('authenticated', 'public.' || t.tbl, 'SELECT') AS auth_tbl_sel,
  pg_catalog.has_table_privilege('authenticated', 'public.' || t.tbl, 'INSERT') AS auth_tbl_ins,
  pg_catalog.has_table_privilege('authenticated', 'public.' || t.tbl, 'UPDATE') AS auth_tbl_upd,
  pg_catalog.has_table_privilege('authenticated', 'public.' || t.tbl, 'DELETE') AS auth_tbl_del,
  pg_catalog.has_table_privilege('service_role', 'public.' || t.tbl, 'SELECT') AS svc_tbl_sel
FROM (VALUES
  ('asistencias_celex'),
  ('inscripciones_acreditadas'),
  ('cursos_academic_concurrency_locks')
) AS t(tbl)
ORDER BY t.tbl;

-- 4. Auditoría exhaustiva COLUMNA POR COLUMNA:
--    Debe devolver 0 filas (cualquier fila devuelta indica un privilegio indebido por columna)
SELECT
  c.relname AS table_name,
  a.attname AS column_name,
  pg_catalog.has_column_privilege('public', c.oid, a.attnum, 'SELECT') AS pub_sel,
  pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'SELECT') AS anon_sel,
  pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT') AS auth_sel,
  pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT') AS auth_ins,
  pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE') AS auth_upd,
  pg_catalog.has_column_privilege('service_role', c.oid, a.attnum, 'SELECT') AS svc_sel
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE n.nspname = 'public'
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND (
    (
      c.relname = 'asistencias_celex'
      AND (
        pg_catalog.has_column_privilege('public', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT')
        OR pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE')
      )
    )
    OR (
      c.relname = 'inscripciones_acreditadas'
      AND (
        pg_catalog.has_column_privilege('public', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'INSERT')
        OR pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE')
        OR (
          a.attname NOT IN (
            'id','folio','alumno_id','alumno_boleta','alumno_rfc','alumno_curp','alumno_nombre',
            'alumno_tipo','alumno_carrera','curso_id','curso_nombre','idioma','nivel','grupo',
            'profesor_id','profesor_nombre','horario_texto','salon','fecha_inscripcion','estado',
            'porcentaje_asistencia','numero_oportunidad','referencia_bancaria_validada','monto_pagado'
          )
          AND pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
        )
      )
    )
    OR (
      c.relname = 'cursos_academic_concurrency_locks'
      AND (
        pg_catalog.has_column_privilege('public', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('anon', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege('service_role', c.oid, a.attnum, 'SELECT')
      )
    )
  )
ORDER BY c.relname, a.attnum;

-- 5. Predicados de políticas RLS efectivas y exclusividad de bitácora general
SELECT
  tablename,
  policyname,
  cmd,
  roles::text AS roles,
  qual,
  with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('asistencias_celex', 'bitacora_auditoria_udi', 'inscripciones_acreditadas', 'cursos_academic_concurrency_locks')
ORDER BY tablename, policyname;

-- 6. Firmas, sobrecargas, SECURITY DEFINER, volatilidad, search_path y matriz EXECUTE de todas las funciones M11
SELECT
  p.proname AS rpc_name,
  COUNT(*) OVER (PARTITION BY p.proname) AS overload_count,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.provolatile AS volatility,
  COALESCE(pg_catalog.array_to_string(p.proconfig, ', '), '') AS function_config,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'teacher_save_group_attendance_atomic',
    'get_teacher_course_attendance',
    'get_own_student_attendance',
    'get_academic_attendance_supervision',
    'get_teacher_course_evaluations',
    'teacher_save_evaluation_draft_atomic',
    'teacher_publish_evaluation_atomic',
    'get_own_student_published_evaluations',
    'get_own_student_published_evaluations_v2',
    'get_academic_evaluations_supervision',
    'get_scoped_academic_audit_history',
    '_acquire_academic_course_lock',
    '_assert_active_teacher_actor',
    '_validate_celex_eval_v1_block',
    '_attendance_record_anomaly_reason',
    '_build_published_observations_summary'
  )
ORDER BY p.proname, args;

-- 7. Conservación de datos: grupo CHI-B1-01, 82 lugares históricos e inventario de asistencias
SELECT
  c.id,
  c.subnivel,
  c.idioma,
  c.semestre_periodo,
  c.fecha_inicio,
  c.fecha_fin,
  c.cupo_ocupado,
  c.cupo_maximo,
  c.activa,
  c.profesor_id
FROM public.cursos_idiomas_celex c
WHERE c.subnivel = 'CHI-B1-01';

SELECT
  COUNT(*) AS total_courses,
  COALESCE(SUM(cupo_ocupado) FILTER (WHERE subnivel <> 'CHI-B1-01'), 0) AS historical_occupancy_non_chi,
  COALESCE(SUM(cupo_ocupado) FILTER (WHERE subnivel = 'CHI-B1-01'), 0) AS chi_occupancy
FROM public.cursos_idiomas_celex;

SELECT
  COUNT(*) AS total_attendance_rows,
  COUNT(*) FILTER (
    WHERE public._attendance_record_anomaly_reason(
      a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin,
      (NOW() AT TIME ZONE 'America/Mexico_City')::DATE
    ) IS NOT NULL
  ) AS anomalous_attendance_rows
FROM public.asistencias_celex a
LEFT JOIN public.inscripciones_acreditadas i ON i.id = a.inscripcion_id
LEFT JOIN public.cursos_idiomas_celex c ON c.id = a.curso_id;
