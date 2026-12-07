-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4C / P1.4C.1 — MIGRACIÓN 11:
-- ASISTENCIAS Y EVALUACIONES ACADÉMICAS REMOTAS (MT / FN) CON SEGURIDAD,
-- CONTROL OBLIGATORIO DE VERSIONES, PROTECCIÓN INTEGRAL DE BORRADORES,
-- PRIVACIDAD POR COLUMNA, CONCURRENCIA TRANSACCIONAL Y AUDITORÍA
-- ============================================================================
-- PRERREQUISITOS:
--   Ejecutar DESPUÉS de Migraciones 01..10B.
--   100% compatible con usuario remoto `postgres` (no superuser, sin ALTER TABLE
--   sobre esquemas gestionados por Supabase).
--   NO ejecuta DROP TABLE, TRUNCATE ni eliminaciones físicas.
--   Conserva 100% de los datos existentes (incluido CHI-B1-01, enr-10c1b595eb9c4395ac9b,
--   solicitudes, documentos en Storage, auditoría y 82 lugares históricos).
--   ESTADO: PREPARADA LOCALMENTE (P1.4C.1) — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 0. VALIDACIÓN DE PRERREQUISITOS ESTRUCTURALES (FAIL-CLOSED)
-- ============================================================================
DO $$
DECLARE
  v_missing TEXT;
  v_rls_off TEXT;
BEGIN
  SELECT pg_catalog.string_agg(req.tbl, ', ')
    INTO v_missing
  FROM (VALUES
    ('cursos_idiomas_celex'),
    ('profesores_celex'),
    ('alumnos_celex'),
    ('inscripciones_acreditadas'),
    ('asistencias_celex'),
    ('bitacora_auditoria_udi'),
    ('celex_user_roles')
  ) AS req(tbl)
  WHERE pg_catalog.to_regclass('public.' || req.tbl) IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.4C incumplido: faltan tablas base (%).', v_missing;
  END IF;

  SELECT pg_catalog.string_agg(c.relname, ', ')
    INTO v_rls_off
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname IN (
      'cursos_idiomas_celex',
      'profesores_celex',
      'alumnos_celex',
      'inscripciones_acreditadas',
      'asistencias_celex',
      'bitacora_auditoria_udi',
      'celex_user_roles'
    )
    AND c.relrowsecurity IS DISTINCT FROM TRUE;

  IF v_rls_off IS NOT NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.4C incumplido: RLS desactivado en (%).', v_rls_off;
  END IF;

  IF pg_catalog.to_regprocedure('public.current_user_role()') IS NULL
     OR pg_catalog.to_regprocedure('public.current_authenticated_teacher_id()') IS NULL
     OR pg_catalog.to_regprocedure('public.current_authenticated_student_id()') IS NULL
     OR pg_catalog.to_regprocedure('public._is_current_jwt_session_valid(timestamp with time zone)') IS NULL
     OR pg_catalog.to_regprocedure('public._insert_server_audit_log(character varying,character varying,character varying,text,character varying,character varying)') IS NULL
     OR pg_catalog.to_regprocedure('public._parse_course_date_safe(text)') IS NULL
     OR pg_catalog.to_regprocedure('public._extract_normalized_days_jsonb(text)') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.4C incumplido: faltan funciones base de Migraciones 01..10B.';
  END IF;
END;
$$;

-- ============================================================================
-- 1. COLUMNAS ADITIVAS DE TRAZABILIDAD, VERSIONADO Y SEPARACIÓN DE BORRADORES
--    (SIN ALTERAR NI ELIMINAR DATOS HISTÓRICOS)
-- ============================================================================
-- 1.1. Trazabilidad y control optimista de versión en `public.asistencias_celex`
--      (conserva `profesor_id` original inmutable; evita sobrescrituras silenciosas)
ALTER TABLE public.asistencias_celex
  ADD COLUMN IF NOT EXISTS updated_by_profesor_id VARCHAR(50) REFERENCES public.profesores_celex(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS historial_cambios_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS row_version INT NOT NULL DEFAULT 1;

-- 1.2. Control obligatorio de versiones, marcas de publicación e instantáneas
--      de observaciones separadas por bloque MT / FN en `public.inscripciones_acreditadas`
--      (jamás concedidos por SELECT ni UPDATE directo a PUBLIC, anon o authenticated)
ALTER TABLE public.inscripciones_acreditadas
  ADD COLUMN IF NOT EXISTS eval_version INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mt_published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mt_published_by VARCHAR(50) REFERENCES public.profesores_celex(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fn_published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS fn_published_by VARCHAR(50) REFERENCES public.profesores_celex(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS eval_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS eval_updated_by VARCHAR(50) REFERENCES public.profesores_celex(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mt_observaciones_draft TEXT,
  ADD COLUMN IF NOT EXISTS fn_observaciones_draft TEXT,
  ADD COLUMN IF NOT EXISTS mt_observaciones_published TEXT,
  ADD COLUMN IF NOT EXISTS fn_observaciones_published TEXT;

-- ============================================================================
-- 2. INFRAESTRUCTURA DE SERIALIZACIÓN ACADÉMICA POR CURSO (CONCURRENCIA)
-- ============================================================================
-- Orden global acíclico de bloqueos compatible con Migraciones 09, 10 y 10B:
--   1. public.cursos_idiomas_celex (FOR SHARE en RPCs académicas; FOR UPDATE en Mig 09/10)
--   2. public.cursos_academic_concurrency_locks vía _acquire_academic_course_lock(curso_id)
--   3. public.celex_user_roles (FOR SHARE) -> public.profesores_celex (FOR SHARE)
--      vía _assert_active_teacher_actor(TRUE) (detección de invalidación concurrente)
--   4. public.inscripciones_acreditadas (FOR UPDATE en ORDER BY id ASC)
--   5. public.asistencias_celex (FOR UPDATE)
CREATE TABLE IF NOT EXISTS public.cursos_academic_concurrency_locks (
  curso_id VARCHAR(50) PRIMARY KEY,
  lock_version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.cursos_academic_concurrency_locks ENABLE ROW LEVEL SECURITY;

INSERT INTO public.cursos_academic_concurrency_locks (curso_id)
SELECT c.id FROM public.cursos_idiomas_celex c
ON CONFLICT (curso_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._acquire_academic_course_lock(p_curso_id VARCHAR(50))
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_rows INT := 0;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('sisae_celex::academic_course::' || p_curso_id)
  );

  INSERT INTO public.cursos_academic_concurrency_locks (curso_id)
  VALUES (p_curso_id)
  ON CONFLICT (curso_id) DO NOTHING;

  UPDATE public.cursos_academic_concurrency_locks
  SET lock_version = lock_version + 1,
      updated_at = NOW()
  WHERE curso_id = p_curso_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Conflicto de concurrencia académica sobre el curso "%": reintente la operación.',
      p_curso_id
      USING ERRCODE = '40001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._acquire_academic_course_lock(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 3. ENDURECIMIENTO EXPLÍCITO DE PRIVILEGIOS POR TABLA Y POR COLUMNA + RLS
--    (P1.4C.1 §2: REVOKE ALL ON TABLE + REVOKE EXPLÍCITO COLUMNA POR COLUMNA)
-- ============================================================================
DO $$
DECLARE
  v_col TEXT;
BEGIN
  -- 3.1. public.asistencias_celex: revocar tabla y TODAS sus columnas
  REVOKE ALL ON TABLE public.asistencias_celex FROM PUBLIC, anon, authenticated;
  FOR v_col IN
    SELECT a.attname
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.asistencias_celex'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL (%I) ON TABLE public.asistencias_celex FROM PUBLIC, anon, authenticated;',
      v_col
    );
  END LOOP;

  -- Conceder exclusivamente SELECT de columnas seguras de lectura (cero INSERT/UPDATE/DELETE)
  GRANT SELECT (
    id,
    curso_id,
    inscripcion_id,
    profesor_id,
    updated_by_profesor_id,
    fecha,
    estatus,
    observaciones,
    historial_cambios_json,
    row_version,
    created_at,
    updated_at
  ) ON TABLE public.asistencias_celex TO authenticated;

  -- 3.2. public.inscripciones_acreditadas: revocar tabla y TODAS sus columnas
  --      para impedir cualquier lectura directa de borradores o escrituras directas
  REVOKE ALL ON TABLE public.inscripciones_acreditadas FROM PUBLIC, anon, authenticated;
  FOR v_col IN
    SELECT a.attname
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.inscripciones_acreditadas'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL (%I) ON TABLE public.inscripciones_acreditadas FROM PUBLIC, anon, authenticated;',
      v_col
    );
  END LOOP;

  -- Conceder exclusivamente las 24 columnas no-evaluación requeridas por módulos aprobados
  GRANT SELECT (
    id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_curp, alumno_nombre,
    alumno_tipo, alumno_carrera, curso_id, curso_nombre, idioma, nivel, grupo,
    profesor_id, profesor_nombre, horario_texto, salon, fecha_inscripcion, estado,
    porcentaje_asistencia, numero_oportunidad,
    referencia_bancaria_validada, monto_pagado
  ) ON TABLE public.inscripciones_acreditadas TO authenticated;

  -- 3.3. public.cursos_academic_concurrency_locks: revocar tabla y TODAS sus columnas
  --      incluso a service_role (tabla interna exclusiva de SECURITY DEFINER)
  REVOKE ALL ON TABLE public.cursos_academic_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;
  FOR v_col IN
    SELECT a.attname
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.cursos_academic_concurrency_locks'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL (%I) ON TABLE public.cursos_academic_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;',
      v_col
    );
  END LOOP;
END;
$$;

-- Eliminar políticas de escritura directa heredadas de Migración 05 en asistencias_celex
DROP POLICY IF EXISTS p_asistencias_teacher_insert ON public.asistencias_celex;
DROP POLICY IF EXISTS p_asistencias_teacher_update ON public.asistencias_celex;

-- Reducir lectura directa eliminando ADMINISTRATIVO y exigiendo expediente docente ACTIVO
DROP POLICY IF EXISTS p_asistencias_select_scoped ON public.asistencias_celex;
CREATE POLICY p_asistencias_select_scoped
  ON public.asistencias_celex FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('COORDINADOR', 'ADMIN')
    OR (
      public.current_user_role() = 'DOCENTE'
      AND public.current_authenticated_teacher_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.profesores_celex p
        WHERE p.id = public.current_authenticated_teacher_id()
          AND p.activo = TRUE
      )
      AND EXISTS (
        SELECT 1
        FROM public.cursos_idiomas_celex c
        WHERE c.id = asistencias_celex.curso_id
          AND c.profesor_id = public.current_authenticated_teacher_id()
      )
    )
    OR (
      public.current_user_role() = 'ALUMNO'
      AND public.current_authenticated_student_id() IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.inscripciones_acreditadas i
        WHERE i.id = asistencias_celex.inscripcion_id
          AND i.alumno_id = public.current_authenticated_student_id()
      )
    )
  );

-- Revocar ejecución directa de helper interno heredado de Migración 05
REVOKE ALL ON FUNCTION public._teacher_owns_active_enrollment(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 4. HELPERS INTERNOS: IDENTIDAD DOCENTE (VOLATILE + LOCK), VALIDACIÓN DE
--    ESQUEMA CELEX_EVAL_2026_V1 Y UTILIDAD DE OBSERVACIONES CONSOLIDADAS
-- ============================================================================
-- Eliminar posible firma previa sin parámetro de _assert_active_teacher_actor
DROP FUNCTION IF EXISTS public._assert_active_teacher_actor();
DROP FUNCTION IF EXISTS public._assert_active_teacher_actor(BOOLEAN);

-- VOLATILE para impedir cacheo intra-transaccional ante invalidación concurrente
-- de sesión (`session_invalidated_at`, `is_active`, `banned_until`, `profesores_celex.activo`).
CREATE OR REPLACE FUNCTION public._assert_active_teacher_actor(
  p_lock_actor BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  teacher_id VARCHAR(50),
  teacher_label VARCHAR(150)
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30);
  v_role_active BOOLEAN;
  v_invalidated_at TIMESTAMPTZ;
  v_teacher_id VARCHAR(50);
  v_banned_until TIMESTAMPTZ;
  v_teacher_active BOOLEAN;
  v_teacher_name VARCHAR(150);
  v_teacher_email VARCHAR(120);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional requerida.' USING ERRCODE = '42501';
  END IF;

  IF p_lock_actor THEN
    SELECT r.role, r.is_active, r.session_invalidated_at, r.teacher_id
      INTO v_role, v_role_active, v_invalidated_at, v_teacher_id
    FROM public.celex_user_roles r
    WHERE r.auth_user_id = v_uid
    FOR SHARE;
  ELSE
    SELECT r.role, r.is_active, r.session_invalidated_at, r.teacher_id
      INTO v_role, v_role_active, v_invalidated_at, v_teacher_id
    FROM public.celex_user_roles r
    WHERE r.auth_user_id = v_uid;
  END IF;

  IF NOT FOUND OR v_role_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Acceso denegado: cuenta inactiva o sin rol asignado.' USING ERRCODE = '42501';
  END IF;

  SELECT u.banned_until
    INTO v_banned_until
  FROM auth.users u
  WHERE u.id = v_uid;

  IF NOT FOUND OR COALESCE(v_banned_until > pg_catalog.now(), FALSE) THEN
    RAISE EXCEPTION 'Acceso denegado: cuenta suspendida o inexistente.' USING ERRCODE = '42501';
  END IF;

  IF public._is_current_jwt_session_valid(v_invalidated_at) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Sesión invalidada: inicie sesión nuevamente para continuar.' USING ERRCODE = '42501';
  END IF;

  IF v_role IS DISTINCT FROM 'DOCENTE' THEN
    RAISE EXCEPTION 'Acceso denegado: operación reservada exclusivamente al perfil DOCENTE activo.' USING ERRCODE = '42501';
  END IF;

  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Sesión docente sin expediente vinculado activo.' USING ERRCODE = '42501';
  END IF;

  IF p_lock_actor THEN
    SELECT p.activo, p.nombre_completo, p.correo
      INTO v_teacher_active, v_teacher_name, v_teacher_email
    FROM public.profesores_celex p
    WHERE p.id = v_teacher_id
    FOR SHARE;
  ELSE
    SELECT p.activo, p.nombre_completo, p.correo
      INTO v_teacher_active, v_teacher_name, v_teacher_email
    FROM public.profesores_celex p
    WHERE p.id = v_teacher_id;
  END IF;

  IF NOT FOUND OR v_teacher_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'El expediente docente no existe o se encuentra inactivo.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    v_teacher_id,
    pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(v_teacher_email), ''), NULLIF(pg_catalog.btrim(v_teacher_name), ''), v_teacher_id), 150)::VARCHAR(150);
END;
$$;

REVOKE ALL ON FUNCTION public._assert_active_teacher_actor(BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;

-- Helper interno: valida criterios exactos de CELEX_EVAL_2026_V1 (v1.0.0)
CREATE OR REPLACE FUNCTION public._validate_celex_eval_v1_block(
  p_block VARCHAR(10),
  p_criteria JSONB,
  p_require_complete BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  normalized_criteria JSONB,
  block_total NUMERIC,
  is_complete BOOLEAN
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_block TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_block, '')));
  v_expected_keys TEXT[];
  v_max_points NUMERIC[];
  v_key TEXT;
  v_val_json JSONB;
  v_val_type TEXT;
  v_num NUMERIC;
  v_idx INT;
  v_norm JSONB := '{}'::jsonb;
  v_sum NUMERIC := 0;
  v_complete BOOLEAN := TRUE;
BEGIN
  IF v_block = 'MT' THEN
    v_expected_keys := ARRAY[
      'mt_uso_idioma',
      'mt_recepcion_auditiva',
      'mt_recepcion_escrita',
      'mt_ti_actividades',
      'mt_writing'
    ];
    v_max_points := ARRAY[40::NUMERIC, 20::NUMERIC, 20::NUMERIC, 10::NUMERIC, 10::NUMERIC];
  ELSIF v_block = 'FN' THEN
    v_expected_keys := ARRAY[
      'fn_uso_idioma',
      'fn_recepcion_auditiva',
      'fn_proyecto_lectura',
      'fn_ti_escrita',
      'fn_ti_oral',
      'fn_ti_etapas_restantes'
    ];
    v_max_points := ARRAY[40::NUMERIC, 10::NUMERIC, 10::NUMERIC, 10::NUMERIC, 10::NUMERIC, 20::NUMERIC];
  ELSE
    RAISE EXCEPTION 'Bloque de evaluación inválido ("%"): valores permitidos MT o FN.', COALESCE(p_block, '')
      USING ERRCODE = '22023';
  END IF;

  IF p_criteria IS NULL OR pg_catalog.jsonb_typeof(p_criteria) <> 'object' THEN
    RAISE EXCEPTION 'El conjunto de criterios del bloque % debe ser un objeto JSON válido.', v_block
      USING ERRCODE = '22023';
  END IF;

  FOR v_key IN SELECT pg_catalog.jsonb_object_keys(p_criteria)
  LOOP
    IF NOT (v_key = ANY(v_expected_keys)) THEN
      RAISE EXCEPTION 'Criterio no reconocido para el bloque %: "%".', v_block, v_key
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  FOR v_idx IN 1..pg_catalog.array_length(v_expected_keys, 1)
  LOOP
    v_key := v_expected_keys[v_idx];
    IF NOT (p_criteria ? v_key) THEN
      v_val_json := 'null'::jsonb;
    ELSE
      v_val_json := p_criteria -> v_key;
    END IF;

    v_val_type := pg_catalog.jsonb_typeof(v_val_json);

    IF v_val_type = 'null' THEN
      IF p_require_complete THEN
        RAISE EXCEPTION 'El criterio obligatorio "%" del bloque % está pendiente (vacío). Capture todos los criterios antes de publicar (0 es válido).',
          v_key, v_block
          USING ERRCODE = '22023';
      END IF;
      v_complete := FALSE;
      v_norm := v_norm || pg_catalog.jsonb_build_object(v_key, NULL);
    ELSIF v_val_type = 'number' THEN
      v_num := (v_val_json #>> '{}')::NUMERIC;
      IF v_num < 0 THEN
        RAISE EXCEPTION 'El criterio "%" del bloque % no admite valores negativos (%).', v_key, v_block, v_num
          USING ERRCODE = '22023';
      END IF;
      IF v_num > v_max_points[v_idx] THEN
        RAISE EXCEPTION 'El criterio "%" del bloque % (%) supera el puntaje máximo permitido (%).',
          v_key, v_block, v_num, v_max_points[v_idx]
          USING ERRCODE = '22023';
      END IF;
      IF (v_num * 100) <> pg_catalog.trunc(v_num * 100) THEN
        RAISE EXCEPTION 'El criterio "%" del bloque % (%) excede el máximo de 2 decimales permitidos.',
          v_key, v_block, v_num
          USING ERRCODE = '22023';
      END IF;
      v_sum := v_sum + v_num;
      v_norm := v_norm || pg_catalog.jsonb_build_object(v_key, v_num);
    ELSE
      RAISE EXCEPTION 'Tipo de dato inválido para el criterio "%" del bloque % (se esperaba número o null, recibido: %).',
        v_key, v_block, COALESCE(v_val_type, 'desconocido')
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_complete AND (v_sum < 0 OR v_sum > 100) THEN
    RAISE EXCEPTION 'La suma calculada del bloque % (%) está fuera del rango permitido [0, 100].', v_block, v_sum
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    v_norm,
    CASE WHEN v_complete THEN v_sum ELSE NULL END,
    v_complete;
END;
$$;

REVOKE ALL ON FUNCTION public._validate_celex_eval_v1_block(VARCHAR, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;

-- Helper interno: evalúa si una fila de asistencia es válida para métricas
-- (jamás altera ni borra registros históricos incompatibles; solo los clasifica explícitamente)
CREATE OR REPLACE FUNCTION public._attendance_record_anomaly_reason(
  p_estatus TEXT,
  p_fecha DATE,
  p_fecha_inscripcion TEXT,
  p_course_start TEXT,
  p_course_end TEXT,
  p_today_cdmx DATE
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_norm_status TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_estatus, '')));
  v_enr_date DATE := public._parse_course_date_safe(p_fecha_inscripcion);
  v_start_date DATE := public._parse_course_date_safe(p_course_start);
  v_end_date DATE := public._parse_course_date_safe(p_course_end);
BEGIN
  IF v_norm_status NOT IN ('PRESENTE', 'RETARDO', 'AUSENTE', 'JUSTIFICADO') THEN
    RETURN 'Estatus fuera de las 4 categorías autorizadas.';
  END IF;
  IF p_fecha IS NULL THEN
    RETURN 'Fecha de asistencia ausente.';
  END IF;
  IF p_today_cdmx IS NOT NULL AND p_fecha > p_today_cdmx THEN
    RETURN 'Fecha futura respecto a America/Mexico_City.';
  END IF;
  IF v_enr_date IS NOT NULL AND p_fecha < v_enr_date THEN
    RETURN 'Fecha anterior a la fecha de inscripción efectiva.';
  END IF;
  IF v_start_date IS NOT NULL AND p_fecha < v_start_date THEN
    RETURN 'Fecha anterior al inicio configurado del grupo.';
  END IF;
  IF v_end_date IS NOT NULL AND p_fecha > v_end_date THEN
    RETURN 'Fecha posterior a la conclusión configurada del grupo.';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._attendance_record_anomaly_reason(TEXT, DATE, TEXT, TEXT, TEXT, DATE) FROM PUBLIC, anon, authenticated, service_role;

-- Helper interno: construye observaciones consolidadas exclusivamente desde instantáneas publicadas
-- (o preserva observaciones históricas heredadas si ambas instantáneas nuevas son NULL)
CREATE OR REPLACE FUNCTION public._build_published_observations_summary(
  p_mt_published TEXT,
  p_fn_published TEXT,
  p_legacy_obs TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_mt TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_mt_published, '')), '');
  v_fn TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_fn_published, '')), '');
  v_legacy TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_legacy_obs, '')), '');
BEGIN
  IF v_mt IS NOT NULL AND v_fn IS NOT NULL THEN
    IF v_mt = v_fn THEN
      RETURN v_mt;
    END IF;
    RETURN 'MT: ' || v_mt || E'\nFN: ' || v_fn;
  ELSIF v_mt IS NOT NULL THEN
    RETURN 'MT: ' || v_mt;
  ELSIF v_fn IS NOT NULL THEN
    RETURN 'FN: ' || v_fn;
  END IF;
  RETURN v_legacy;
END;
$$;

REVOKE ALL ON FUNCTION public._build_published_observations_summary(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 5. RPCs DE ASISTENCIAS (CAPTURA ATÓMICA CON VERSIONADO, DOCENTE, ALUMNO Y SUPERVISIÓN)
-- ============================================================================
DROP FUNCTION IF EXISTS public.teacher_save_group_attendance_atomic(VARCHAR, DATE, JSONB);

CREATE OR REPLACE FUNCTION public.teacher_save_group_attendance_atomic(
  p_curso_id VARCHAR(50),
  p_fecha DATE,
  p_entries JSONB
)
RETURNS TABLE (
  curso_id VARCHAR(50),
  fecha DATE,
  created_count INT,
  updated_count INT,
  unchanged_count INT,
  total_processed INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor RECORD;
  v_teacher_id VARCHAR(50);
  v_teacher_label VARCHAR(150);
  v_clean_curso_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_curso_id, ''));
  v_course public.cursos_idiomas_celex;
  v_start_date DATE;
  v_end_date DATE;
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
  v_days_jsonb JSONB;
  v_weekday_name TEXT;
  v_elem JSONB;
  v_enr_id VARCHAR(50);
  v_status VARCHAR(20);
  v_obs TEXT;
  v_exp_ver_json JSONB;
  v_exp_ver_num NUMERIC;
  v_exp_ver INT;
  v_seen_ids TEXT[] := ARRAY[]::TEXT[];
  v_entry_count INT;
  v_enr public.inscripciones_acreditadas;
  v_enr_date DATE;
  v_existing public.asistencias_celex;
  v_now TIMESTAMPTZ := NOW();
  v_created INT := 0;
  v_updated INT := 0;
  v_unchanged INT := 0;
  v_prev_resp VARCHAR(50);
  v_change_entry JSONB;
  v_correction_notes TEXT := '';
  v_total_att INT;
  v_present_att INT;
  v_pct_int INT;
  v_rec RECORD;
BEGIN
  -- Verificación rápida fail-closed inicial
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(FALSE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  IF v_clean_curso_id = '' THEN
    RAISE EXCEPTION 'El identificador del grupo es obligatorio.' USING ERRCODE = '22023';
  END IF;

  IF p_fecha IS NULL THEN
    RAISE EXCEPTION 'La fecha de la sesión es obligatoria.' USING ERRCODE = '22023';
  END IF;

  IF p_entries IS NULL OR pg_catalog.jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'El payload de asistencias debe ser un arreglo JSON válido.' USING ERRCODE = '22023';
  END IF;

  v_entry_count := pg_catalog.jsonb_array_length(p_entries);
  IF v_entry_count <= 0 THEN
    RAISE EXCEPTION 'Debe incluir al menos un registro de asistencia para guardar la sesión.' USING ERRCODE = '22023';
  END IF;

  -- Pre-validación estructural del payload: duplicados, estados y expectedVersion obligatorio (>= 0)
  FOR v_elem IN SELECT pg_catalog.jsonb_array_elements(p_entries)
  LOOP
    IF pg_catalog.jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'Cada entrada de asistencia debe ser un objeto JSON válido.' USING ERRCODE = '22023';
    END IF;

    v_enr_id := pg_catalog.btrim(COALESCE(v_elem ->> 'inscripcionId', v_elem ->> 'inscripcion_id', ''));
    v_status := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_elem ->> 'estatus', '')));
    v_obs := NULLIF(pg_catalog.btrim(COALESCE(v_elem ->> 'observaciones', '')), '');

    IF v_enr_id = '' THEN
      RAISE EXCEPTION 'Todas las entradas de asistencia deben especificar inscripcionId.' USING ERRCODE = '22023';
    END IF;

    IF v_enr_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'Payload inválido: la inscripción "%" aparece duplicada en la misma solicitud.', v_enr_id
        USING ERRCODE = '22023';
    END IF;
    v_seen_ids := pg_catalog.array_append(v_seen_ids, v_enr_id);

    IF v_status NOT IN ('PRESENTE', 'RETARDO', 'AUSENTE', 'JUSTIFICADO') THEN
      RAISE EXCEPTION 'Estado de asistencia inválido ("%"): valores permitidos PRESENTE, RETARDO, AUSENTE o JUSTIFICADO.',
        v_status
        USING ERRCODE = '22023';
    END IF;

    IF v_obs IS NOT NULL AND pg_catalog.char_length(v_obs) > 500 THEN
      RAISE EXCEPTION 'Las observaciones de asistencia no pueden exceder 500 caracteres (inscripción "%").', v_enr_id
        USING ERRCODE = '22023';
    END IF;

    -- Control obligatorio de versión optimista por entrada (0 = alta nueva, >=1 = corrección de versión exacta)
    IF v_elem ? 'expectedVersion' THEN
      v_exp_ver_json := v_elem -> 'expectedVersion';
    ELSIF v_elem ? 'expected_version' THEN
      v_exp_ver_json := v_elem -> 'expected_version';
    ELSE
      RAISE EXCEPTION 'Control de versiones obligatorio: falta expectedVersion para la inscripción "%".', v_enr_id
        USING ERRCODE = '22023';
    END IF;

    IF v_exp_ver_json IS NULL OR pg_catalog.jsonb_typeof(v_exp_ver_json) <> 'number' THEN
      RAISE EXCEPTION 'Control de versiones obligatorio: expectedVersion inválido para la inscripción "%".', v_enr_id
        USING ERRCODE = '22023';
    END IF;

    v_exp_ver_num := (v_exp_ver_json #>> '{}')::NUMERIC;
    IF v_exp_ver_num < 0 OR v_exp_ver_num <> pg_catalog.trunc(v_exp_ver_num) THEN
      RAISE EXCEPTION 'Control de versiones obligatorio: expectedVersion debe ser un entero >= 0 (inscripción "%").', v_enr_id
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Paso 1 del orden global de bloqueos: cursos_idiomas_celex FOR SHARE
  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_clean_curso_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Grupo no encontrado.' USING ERRCODE = '22023';
  END IF;

  -- Paso 2 del orden global de bloqueos: serialización académica por curso
  PERFORM public._acquire_academic_course_lock(v_course.id);

  -- Paso 3: revalidación bajo bloqueo del actor docente (detecta invalidación concurrente de sesión/expediente)
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(TRUE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  IF v_course.profesor_id IS NULL OR v_course.profesor_id IS DISTINCT FROM v_teacher_id THEN
    RAISE EXCEPTION 'Acceso denegado: no eres el docente titular vigente del grupo "%".', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  IF v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" se encuentra inactivo.', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  v_start_date := public._parse_course_date_safe(v_course.fecha_inicio);
  v_end_date := public._parse_course_date_safe(v_course.fecha_fin);

  IF v_start_date IS NULL OR v_end_date IS NULL OR v_end_date < v_start_date THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" no tiene fechas válidas de inicio y conclusión configuradas.',
      v_course.subnivel
      USING ERRCODE = '22023';
  END IF;

  IF p_fecha > v_today_cdmx THEN
    RAISE EXCEPTION 'No se puede registrar asistencia en fechas futuras (% > hoy %).', p_fecha, v_today_cdmx
      USING ERRCODE = '22023';
  END IF;

  IF p_fecha < v_start_date THEN
    RAISE EXCEPTION 'No se puede registrar asistencia antes de la fecha de inicio del grupo (% < %).', p_fecha, v_start_date
      USING ERRCODE = '22023';
  END IF;

  IF p_fecha > v_end_date THEN
    RAISE EXCEPTION 'No se puede registrar asistencia después de la fecha de conclusión del grupo (% > %).', p_fecha, v_end_date
      USING ERRCODE = '22023';
  END IF;

  v_days_jsonb := public._extract_normalized_days_jsonb(COALESCE(v_course.dias_json::TEXT, ''));
  IF pg_catalog.jsonb_array_length(v_days_jsonb) = 0 THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" no tiene días de clase válidos configurados.', v_course.subnivel
      USING ERRCODE = '22023';
  END IF;

  v_weekday_name := CASE pg_catalog.date_part('dow', p_fecha)::INT
    WHEN 0 THEN 'domingo'
    WHEN 1 THEN 'lunes'
    WHEN 2 THEN 'martes'
    WHEN 3 THEN 'miercoles'
    WHEN 4 THEN 'jueves'
    WHEN 5 THEN 'viernes'
    WHEN 6 THEN 'sabado'
  END;

  IF NOT (v_days_jsonb ? v_weekday_name) THEN
    RAISE EXCEPTION 'La fecha % (%) no corresponde a los días de clase configurados para el grupo "%".',
      p_fecha, v_weekday_name, v_course.subnivel
      USING ERRCODE = '22023';
  END IF;

  -- Paso 4: bloquear inscripciones en ORDER BY id ASC
  FOR v_rec IN
    SELECT
      pg_catalog.btrim(COALESCE(e ->> 'inscripcionId', e ->> 'inscripcion_id', ''))::VARCHAR(50) AS enr_id,
      pg_catalog.upper(pg_catalog.btrim(COALESCE(e ->> 'estatus', '')))::VARCHAR(20) AS estatus,
      NULLIF(pg_catalog.btrim(COALESCE(e ->> 'observaciones', '')), '') AS observaciones,
      ((COALESCE(e -> 'expectedVersion', e -> 'expected_version')) #>> '{}')::INT AS expected_version
    FROM pg_catalog.jsonb_array_elements(p_entries) AS e
    ORDER BY 1 ASC
  LOOP
    v_exp_ver := v_rec.expected_version;

    SELECT i.* INTO v_enr
    FROM public.inscripciones_acreditadas i
    WHERE i.id = v_rec.enr_id
    FOR UPDATE;

    IF NOT FOUND OR v_enr.curso_id IS DISTINCT FROM v_course.id THEN
      RAISE EXCEPTION 'Operación rechazada: la inscripción "%" no pertenece al grupo "%".',
        v_rec.enr_id, v_course.subnivel
        USING ERRCODE = '42501';
    END IF;

    -- Bloqueo simétrico para inscripciones canceladas o académicamente concluidas (MT y FN publicados)
    IF v_enr.estado IS NULL
       OR v_enr.estado NOT IN ('INSCRITO', 'EN_CURSO')
       OR (COALESCE(v_enr.mt_publicada, FALSE) AND COALESCE(v_enr.fn_publicada, FALSE)) THEN
      RAISE EXCEPTION 'Operación rechazada: la inscripción "%" (estado "%") se encuentra concluida o no es editable para asistencia.',
        v_enr.folio, COALESCE(v_enr.estado, 'NULL')
        USING ERRCODE = '42501';
    END IF;

    v_enr_date := public._parse_course_date_safe(v_enr.fecha_inscripcion);
    IF v_enr_date IS NULL THEN
      RAISE EXCEPTION 'Operación rechazada: la inscripción "%" carece de fecha de incorporación válida.', v_enr.folio
        USING ERRCODE = '22023';
    END IF;

    IF p_fecha < v_enr_date THEN
      RAISE EXCEPTION 'No se puede registrar asistencia en fecha % anterior a la incorporación efectiva del alumno (%).',
        p_fecha, v_enr_date
        USING ERRCODE = '22023';
    END IF;

    -- Paso 5: bloqueo y control optimista de versión sobre asistencias_celex
    SELECT a.* INTO v_existing
    FROM public.asistencias_celex a
    WHERE a.curso_id = v_course.id
      AND a.inscripcion_id = v_enr.id
      AND a.fecha = p_fecha
    FOR UPDATE;

    IF NOT FOUND THEN
      IF v_exp_ver <> 0 THEN
        RAISE EXCEPTION 'Conflicto de versión en asistencia de "%" (%): se esperaba versión %, pero el registro aún no existe. Recargue la sesión.',
          v_enr.folio, p_fecha, v_exp_ver
          USING ERRCODE = '40001';
      END IF;

      INSERT INTO public.asistencias_celex (
        id,
        curso_id,
        inscripcion_id,
        profesor_id,
        updated_by_profesor_id,
        fecha,
        estatus,
        observaciones,
        historial_cambios_json,
        row_version
      ) VALUES (
        'att-' || pg_catalog.left(pg_catalog.replace(gen_random_uuid()::TEXT, '-', ''), 24),
        v_course.id,
        v_enr.id,
        v_teacher_id,
        NULL,
        p_fecha,
        v_rec.estatus,
        v_rec.observaciones,
        '[]'::jsonb,
        1
      );
      v_created := v_created + 1;
    ELSE
      IF COALESCE(v_existing.row_version, 1) IS DISTINCT FROM v_exp_ver THEN
        RAISE EXCEPTION 'Conflicto de versión en asistencia de "%" (%): otra sesión ya registró o modificó esta asistencia (esperada %, actual %). Recargue antes de guardar.',
          v_enr.folio, p_fecha, v_exp_ver, COALESCE(v_existing.row_version, 1)
          USING ERRCODE = '40001';
      END IF;

      IF v_existing.estatus IS DISTINCT FROM v_rec.estatus
         OR v_existing.observaciones IS DISTINCT FROM v_rec.observaciones THEN
        v_prev_resp := COALESCE(v_existing.updated_by_profesor_id, v_existing.profesor_id);
        v_change_entry := pg_catalog.jsonb_build_object(
          'fechaCambio', v_now,
          'profesorAnteriorId', v_prev_resp,
          'profesorNuevoId', v_teacher_id,
          'estatusAnterior', v_existing.estatus,
          'estatusNuevo', v_rec.estatus,
          'observacionesAnteriores', v_existing.observaciones,
          'observacionesNuevas', v_rec.observaciones,
          'versionAnterior', COALESCE(v_existing.row_version, 1),
          'versionNueva', COALESCE(v_existing.row_version, 1) + 1
        );

        UPDATE public.asistencias_celex
        SET estatus = v_rec.estatus,
            observaciones = v_rec.observaciones,
            updated_by_profesor_id = v_teacher_id,
            row_version = COALESCE(row_version, 1) + 1,
            historial_cambios_json = COALESCE(historial_cambios_json, '[]'::jsonb) || pg_catalog.jsonb_build_array(v_change_entry)
        WHERE asistencias_celex.id = v_existing.id;

        v_updated := v_updated + 1;
        IF pg_catalog.char_length(v_correction_notes) < 500 THEN
          v_correction_notes := v_correction_notes
            || CASE WHEN v_correction_notes = '' THEN '' ELSE '; ' END
            || v_enr.folio || ':' || v_existing.estatus || '->' || v_rec.estatus
            || ' (prev:' || v_prev_resp || ', nuevo:' || v_teacher_id || ')';
        END IF;
      ELSE
        v_unchanged := v_unchanged + 1;
      END IF;
    END IF;

    -- Recalcular porcentaje_asistencia usando EXCLUSIVAMENTE registros válidos de las 4 categorías
    -- autorizadas y dentro de la vigencia efectiva (jamás borra ni modifica históricos incompatibles).
    -- Si v_total_att = 0 => NULL (distinto de 0% real cuando v_total_att > 0 y v_present_att = 0).
    SELECT
      COUNT(*)::INT,
      COUNT(*) FILTER (WHERE a.estatus IN ('PRESENTE', 'RETARDO'))::INT
      INTO v_total_att, v_present_att
    FROM public.asistencias_celex a
    WHERE a.inscripcion_id = v_enr.id
      AND a.estatus IN ('PRESENTE', 'RETARDO', 'AUSENTE', 'JUSTIFICADO')
      AND public._attendance_record_anomaly_reason(
            a.estatus,
            a.fecha,
            v_enr.fecha_inscripcion,
            v_course.fecha_inicio,
            v_course.fecha_fin,
            v_today_cdmx
          ) IS NULL;

    v_pct_int := CASE
      WHEN v_total_att > 0 THEN pg_catalog.round((100.0 * v_present_att::NUMERIC) / v_total_att::NUMERIC)::INT
      ELSE NULL
    END;

    UPDATE public.inscripciones_acreditadas
    SET porcentaje_asistencia = v_pct_int
    WHERE inscripciones_acreditadas.id = v_enr.id;
  END LOOP;

  IF v_created > 0 OR (v_updated = 0 AND v_unchanged > 0) THEN
    PERFORM public._insert_server_audit_log(
      pg_catalog.left(v_teacher_label, 120),
      'DOCENTE',
      'ATTENDANCE_SESSION_SAVED',
      'Asistencia registrada en grupo ' || v_course.subnivel || ' (' || v_course.id || ') fecha ' || p_fecha::TEXT
        || ': ' || v_created || ' nuevo(s), ' || v_updated || ' corregido(s), ' || v_unchanged || ' sin cambios.',
      'CELEX',
      'SUCCESS'
    );
  END IF;

  IF v_updated > 0 THEN
    PERFORM public._insert_server_audit_log(
      pg_catalog.left(v_teacher_label, 120),
      'DOCENTE',
      'ATTENDANCE_SESSION_CORRECTED',
      'Corrección de asistencia en grupo ' || v_course.subnivel || ' (' || v_course.id || ') fecha ' || p_fecha::TEXT
        || ': ' || v_updated || ' registro(s) corregido(s). Detalle: ' || pg_catalog.left(v_correction_notes, 600),
      'CELEX',
      'INFO'
    );
  END IF;

  RETURN QUERY
  SELECT
    v_course.id,
    p_fecha,
    v_created,
    v_updated,
    v_unchanged,
    (v_created + v_updated + v_unchanged)::INT;
END;
$$;

REVOKE ALL ON FUNCTION public.teacher_save_group_attendance_atomic(VARCHAR, DATE, JSONB) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.teacher_save_group_attendance_atomic(VARCHAR, DATE, JSONB) TO authenticated;

-- 5.2. Lectura de asistencias del docente (solo grupos asignados; incluye row_version y clasificación histórica)
DROP FUNCTION IF EXISTS public.get_teacher_course_attendance(VARCHAR);

CREATE OR REPLACE FUNCTION public.get_teacher_course_attendance(p_curso_id VARCHAR(50))
RETURNS TABLE (
  attendance_id VARCHAR(120),
  curso_id VARCHAR(50),
  inscripcion_id VARCHAR(50),
  folio VARCHAR(40),
  alumno_nombre VARCHAR(150),
  alumno_boleta VARCHAR(30),
  enrollment_estado VARCHAR(30),
  fecha DATE,
  estatus VARCHAR(20),
  observaciones TEXT,
  profesor_id VARCHAR(50),
  profesor_nombre VARCHAR(150),
  updated_by_profesor_id VARCHAR(50),
  updated_by_profesor_nombre VARCHAR(150),
  historial_cambios_json JSONB,
  row_version INT,
  is_valid_for_metrics BOOLEAN,
  anomaly_reason TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor RECORD;
  v_clean_curso_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_curso_id, ''));
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
BEGIN
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(FALSE);

  IF NOT EXISTS (
    SELECT 1
    FROM public.cursos_idiomas_celex c
    WHERE c.id = v_clean_curso_id
      AND c.profesor_id = v_actor.teacher_id
  ) THEN
    RAISE EXCEPTION 'Acceso denegado: el grupo no existe o no está asignado a tu expediente docente.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS attendance_id,
    a.curso_id,
    a.inscripcion_id,
    i.folio,
    COALESCE(NULLIF(pg_catalog.btrim(al.nombre_completo), ''), i.alumno_nombre)::VARCHAR(150) AS alumno_nombre,
    COALESCE(NULLIF(pg_catalog.btrim(al.boleta), ''), i.alumno_boleta)::VARCHAR(30) AS alumno_boleta,
    i.estado AS enrollment_estado,
    a.fecha,
    a.estatus,
    a.observaciones,
    a.profesor_id,
    p_orig.nombre_completo AS profesor_nombre,
    a.updated_by_profesor_id,
    p_upd.nombre_completo AS updated_by_profesor_nombre,
    COALESCE(a.historial_cambios_json, '[]'::jsonb) AS historial_cambios_json,
    COALESCE(a.row_version, 1) AS row_version,
    (
      public._attendance_record_anomaly_reason(
        a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
      ) IS NULL
    ) AS is_valid_for_metrics,
    public._attendance_record_anomaly_reason(
      a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
    ) AS anomaly_reason,
    a.created_at,
    a.updated_at
  FROM public.asistencias_celex a
  JOIN public.cursos_idiomas_celex c ON c.id = a.curso_id
  JOIN public.inscripciones_acreditadas i ON i.id = a.inscripcion_id
  LEFT JOIN public.alumnos_celex al ON al.id = i.alumno_id
  LEFT JOIN public.profesores_celex p_orig ON p_orig.id = a.profesor_id
  LEFT JOIN public.profesores_celex p_upd ON p_upd.id = a.updated_by_profesor_id
  WHERE a.curso_id = v_clean_curso_id
  ORDER BY a.fecha DESC, alumno_nombre ASC, a.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_course_attendance(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_teacher_course_attendance(VARCHAR) TO authenticated;

-- 5.3. Lectura de asistencias propias del alumno (fail-closed + clasificación de validez histórica)
DROP FUNCTION IF EXISTS public.get_own_student_attendance();

CREATE OR REPLACE FUNCTION public.get_own_student_attendance()
RETURNS TABLE (
  attendance_id VARCHAR(120),
  inscripcion_id VARCHAR(50),
  folio VARCHAR(40),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  grupo VARCHAR(30),
  semestre_periodo VARCHAR(20),
  enrollment_estado VARCHAR(30),
  fecha DATE,
  estatus VARCHAR(20),
  observaciones TEXT,
  is_valid_for_metrics BOOLEAN,
  anomaly_reason TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
BEGIN
  IF auth.uid() IS NULL OR public.current_user_role() IS DISTINCT FROM 'ALUMNO' THEN
    RAISE EXCEPTION 'Acceso denegado: se requiere sesión ALUMNO activa.' USING ERRCODE = '42501';
  END IF;

  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Sesión sin expediente de alumno vinculado.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS attendance_id,
    a.inscripcion_id,
    i.folio,
    a.curso_id,
    i.curso_nombre,
    i.idioma,
    i.nivel,
    i.grupo,
    COALESCE(c.semestre_periodo, '')::VARCHAR(20) AS semestre_periodo,
    i.estado AS enrollment_estado,
    a.fecha,
    a.estatus,
    a.observaciones,
    (
      public._attendance_record_anomaly_reason(
        a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
      ) IS NULL
    ) AS is_valid_for_metrics,
    public._attendance_record_anomaly_reason(
      a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
    ) AS anomaly_reason,
    a.created_at,
    a.updated_at
  FROM public.asistencias_celex a
  JOIN public.inscripciones_acreditadas i ON i.id = a.inscripcion_id
  LEFT JOIN public.cursos_idiomas_celex c ON c.id = a.curso_id
  WHERE i.alumno_id IS NOT NULL
    AND i.alumno_id = v_student_id
  ORDER BY a.fecha DESC, a.curso_id ASC, a.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_own_student_attendance() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_own_student_attendance() TO authenticated;

-- 5.4. Supervisión académica de asistencias (solo COORDINADOR y ADMIN, solo lectura)
DROP FUNCTION IF EXISTS public.get_academic_attendance_supervision(VARCHAR);

CREATE OR REPLACE FUNCTION public.get_academic_attendance_supervision(
  p_curso_id VARCHAR(50) DEFAULT NULL
)
RETURNS TABLE (
  attendance_id VARCHAR(120),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  grupo VARCHAR(30),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  semestre_periodo VARCHAR(20),
  curso_activo BOOLEAN,
  profesor_titular_id VARCHAR(50),
  profesor_titular_nombre VARCHAR(150),
  inscripcion_id VARCHAR(50),
  folio VARCHAR(40),
  alumno_nombre VARCHAR(150),
  alumno_boleta VARCHAR(30),
  enrollment_estado VARCHAR(30),
  fecha DATE,
  estatus VARCHAR(20),
  observaciones TEXT,
  profesor_registro_id VARCHAR(50),
  updated_by_profesor_id VARCHAR(50),
  is_valid_for_metrics BOOLEAN,
  anomaly_reason TEXT,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_clean_curso_id VARCHAR(50) := NULLIF(pg_catalog.btrim(COALESCE(p_curso_id, '')), '');
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: la supervisión de asistencias está reservada a COORDINADOR y ADMIN.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS attendance_id,
    a.curso_id,
    c.nombre AS curso_nombre,
    COALESCE(NULLIF(pg_catalog.btrim(c.subnivel), ''), i.grupo)::VARCHAR(30) AS grupo,
    c.idioma,
    c.nivel,
    COALESCE(c.semestre_periodo, '')::VARCHAR(20) AS semestre_periodo,
    COALESCE(c.activa, FALSE) AS curso_activo,
    c.profesor_id AS profesor_titular_id,
    COALESCE(p.nombre_completo, c.profesor_nombre, 'Por asignar')::VARCHAR(150) AS profesor_titular_nombre,
    a.inscripcion_id,
    i.folio,
    COALESCE(NULLIF(pg_catalog.btrim(al.nombre_completo), ''), i.alumno_nombre)::VARCHAR(150) AS alumno_nombre,
    COALESCE(NULLIF(pg_catalog.btrim(al.boleta), ''), i.alumno_boleta)::VARCHAR(30) AS alumno_boleta,
    i.estado AS enrollment_estado,
    a.fecha,
    a.estatus,
    a.observaciones,
    a.profesor_id AS profesor_registro_id,
    a.updated_by_profesor_id,
    (
      public._attendance_record_anomaly_reason(
        a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
      ) IS NULL
    ) AS is_valid_for_metrics,
    public._attendance_record_anomaly_reason(
      a.estatus, a.fecha, i.fecha_inscripcion, c.fecha_inicio, c.fecha_fin, v_today_cdmx
    ) AS anomaly_reason,
    a.updated_at
  FROM public.asistencias_celex a
  JOIN public.cursos_idiomas_celex c ON c.id = a.curso_id
  JOIN public.inscripciones_acreditadas i ON i.id = a.inscripcion_id
  LEFT JOIN public.alumnos_celex al ON al.id = i.alumno_id
  LEFT JOIN public.profesores_celex p ON p.id = c.profesor_id
  WHERE v_clean_curso_id IS NULL OR a.curso_id = v_clean_curso_id
  ORDER BY a.fecha DESC, c.subnivel ASC, alumno_nombre ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_academic_attendance_supervision(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_academic_attendance_supervision(VARCHAR) TO authenticated;

-- ============================================================================
-- 6. RPCs DE EVALUACIONES MT / FN (VERSIONADO OBLIGATORIO + BORRADORES SEPARADOS)
-- ============================================================================
-- 6.1. Lectura docente de evaluaciones y borradores de un grupo propio
DROP FUNCTION IF EXISTS public.get_teacher_course_evaluations(VARCHAR);

CREATE OR REPLACE FUNCTION public.get_teacher_course_evaluations(p_curso_id VARCHAR(50))
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  folio VARCHAR(40),
  student_id VARCHAR(50),
  boleta VARCHAR(30),
  nombre_completo VARCHAR(150),
  estado VARCHAR(30),
  fecha_inscripcion VARCHAR(20),
  eval_record_mode VARCHAR(20),
  esquema_eval_id VARCHAR(50),
  esquema_eval_version VARCHAR(20),
  eval_version INT,
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  mt_published_at TIMESTAMPTZ,
  fn_published_at TIMESTAMPTZ,
  mt_calificacion NUMERIC,
  fn_calificacion NUMERIC,
  calificacion_final_exacta NUMERIC,
  acreditado BOOLEAN,
  mt_criteria_json JSONB,
  fn_criteria_json JSONB,
  mt_observaciones TEXT,
  fn_observaciones TEXT,
  observaciones_docente TEXT,
  numero_oportunidad INT,
  eval_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor RECORD;
  v_clean_curso_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_curso_id, ''));
BEGIN
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(FALSE);

  IF NOT EXISTS (
    SELECT 1
    FROM public.cursos_idiomas_celex c
    WHERE c.id = v_clean_curso_id
      AND c.profesor_id = v_actor.teacher_id
  ) THEN
    RAISE EXCEPTION 'Acceso denegado: el grupo no existe o no está asignado a tu expediente docente.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    i.id AS enrollment_id,
    i.folio,
    i.alumno_id AS student_id,
    COALESCE(NULLIF(pg_catalog.btrim(al.boleta), ''), i.alumno_boleta)::VARCHAR(30) AS boleta,
    COALESCE(NULLIF(pg_catalog.btrim(al.nombre_completo), ''), i.alumno_nombre)::VARCHAR(150) AS nombre_completo,
    i.estado,
    i.fecha_inscripcion,
    i.eval_record_mode,
    i.esquema_eval_id,
    i.esquema_eval_version,
    COALESCE(i.eval_version, 0) AS eval_version,
    CASE
      WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.mt_publicada, FALSE)
      ELSE COALESCE(i.calificacion_publicada, FALSE)
    END AS mt_publicada,
    CASE
      WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.fn_publicada, FALSE)
      ELSE COALESCE(i.calificacion_publicada, FALSE)
    END AS fn_publicada,
    i.mt_published_at,
    i.fn_published_at,
    i.mt_calificacion,
    i.fn_calificacion,
    i.calificacion_final_exacta,
    CASE
      WHEN i.calificacion_final_exacta IS NOT NULL AND COALESCE(i.mt_publicada, FALSE) AND COALESCE(i.fn_publicada, FALSE)
        THEN (i.calificacion_final_exacta >= 80)
      ELSE NULL
    END AS acreditado,
    CASE
      WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'mtCriteria') = 'object'
        THEN i.evaluacion_json -> 'mtCriteria'
      ELSE NULL
    END AS mt_criteria_json,
    CASE
      WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'fnCriteria') = 'object'
        THEN i.evaluacion_json -> 'fnCriteria'
      ELSE NULL
    END AS fn_criteria_json,
    CASE
      WHEN COALESCE(i.mt_publicada, FALSE) THEN i.mt_observaciones_published
      ELSE i.mt_observaciones_draft
    END AS mt_observaciones,
    CASE
      WHEN COALESCE(i.fn_publicada, FALSE) THEN i.fn_observaciones_published
      ELSE i.fn_observaciones_draft
    END AS fn_observaciones,
    i.observaciones_docente,
    COALESCE(i.numero_oportunidad, 1) AS numero_oportunidad,
    i.eval_updated_at
  FROM public.inscripciones_acreditadas i
  LEFT JOIN public.alumnos_celex al ON al.id = i.alumno_id
  WHERE i.curso_id = v_clean_curso_id
    AND i.estado IS DISTINCT FROM 'CANCELADO'
  ORDER BY nombre_completo ASC, i.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_course_evaluations(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_teacher_course_evaluations(VARCHAR) TO authenticated;

-- 6.2. Guardado atómico de borrador MT o FN
--      - Control OBLIGATORIO de versiones (rechaza p_expected_version omitido, NULL, < 0 o desactualizado bajo bloqueo).
--      - Escribe observaciones EXCLUSIVAMENTE en el borrador del bloque solicitado (jamás modifica datos publicados).
DROP FUNCTION IF EXISTS public.teacher_save_evaluation_draft_atomic(VARCHAR, VARCHAR, JSONB, TEXT, INT);

CREATE OR REPLACE FUNCTION public.teacher_save_evaluation_draft_atomic(
  p_enrollment_id VARCHAR(50),
  p_block VARCHAR(10),
  p_criteria JSONB,
  p_observaciones TEXT DEFAULT NULL,
  p_expected_version INT DEFAULT NULL
)
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  block VARCHAR(10),
  eval_version INT,
  draft_total NUMERIC,
  is_complete BOOLEAN,
  mt_criteria_json JSONB,
  fn_criteria_json JSONB,
  mt_observaciones TEXT,
  fn_observaciones TEXT,
  observaciones_docente TEXT,
  eval_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor RECORD;
  v_teacher_id VARCHAR(50);
  v_teacher_label VARCHAR(150);
  v_clean_enr_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_enrollment_id, ''));
  v_block VARCHAR(10) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_block, '')))::VARCHAR(10);
  v_peek_curso_id VARCHAR(50);
  v_course public.cursos_idiomas_celex;
  v_enr public.inscripciones_acreditadas;
  v_start_date DATE;
  v_end_date DATE;
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
  v_eff_mt_pub BOOLEAN;
  v_eff_fn_pub BOOLEAN;
  v_val RECORD;
  v_prev_json JSONB;
  v_next_json JSONB;
  v_clean_obs TEXT;
  v_next_mt_obs_draft TEXT;
  v_next_fn_obs_draft TEXT;
  v_next_version INT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(FALSE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  IF v_clean_enr_id = '' THEN
    RAISE EXCEPTION 'El identificador de inscripción es obligatorio.' USING ERRCODE = '22023';
  END IF;

  IF v_block NOT IN ('MT', 'FN') THEN
    RAISE EXCEPTION 'Bloque de evaluación inválido ("%"): utilice MT o FN.', COALESCE(p_block, '')
      USING ERRCODE = '22023';
  END IF;

  -- P1.4C.1 §1: p_expected_version obligatorio (rechaza omitido/NULL/negativo)
  IF p_expected_version IS NULL OR p_expected_version < 0 THEN
    RAISE EXCEPTION 'Control de versiones obligatorio: p_expected_version debe ser un entero mayor o igual a 0.'
      USING ERRCODE = '22023';
  END IF;

  IF p_observaciones IS NOT NULL THEN
    v_clean_obs := NULLIF(pg_catalog.btrim(p_observaciones), '');
    IF v_clean_obs IS NOT NULL AND pg_catalog.char_length(v_clean_obs) > 1000 THEN
      RAISE EXCEPTION 'Las observaciones docentes no pueden exceder 1000 caracteres.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Validar criterios antes de adquirir bloqueos
  SELECT * INTO v_val FROM public._validate_celex_eval_v1_block(v_block, p_criteria, FALSE);

  SELECT i.curso_id INTO v_peek_curso_id
  FROM public.inscripciones_acreditadas i
  WHERE i.id = v_clean_enr_id;

  IF v_peek_curso_id IS NULL THEN
    RAISE EXCEPTION 'Inscripción no encontrada.' USING ERRCODE = '22023';
  END IF;

  -- Orden global de bloqueos: cursos_idiomas_celex -> academic lock -> actor lock -> inscripciones_acreditadas
  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_peek_curso_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El grupo asociado a la inscripción no existe.' USING ERRCODE = '22023';
  END IF;

  PERFORM public._acquire_academic_course_lock(v_course.id);

  -- Revalidación bajo bloqueo del actor docente (detección de invalidación concurrente)
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(TRUE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  SELECT i.* INTO v_enr
  FROM public.inscripciones_acreditadas i
  WHERE i.id = v_clean_enr_id
  FOR UPDATE;

  IF NOT FOUND OR v_enr.curso_id IS DISTINCT FROM v_course.id THEN
    RAISE EXCEPTION 'Inscripción no encontrada o inconsistente.' USING ERRCODE = '22023';
  END IF;

  IF v_course.profesor_id IS NULL OR v_course.profesor_id IS DISTINCT FROM v_teacher_id THEN
    RAISE EXCEPTION 'Acceso denegado: no eres el docente titular vigente del grupo "%".', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  IF v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" se encuentra inactivo.', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  v_start_date := public._parse_course_date_safe(v_course.fecha_inicio);
  v_end_date := public._parse_course_date_safe(v_course.fecha_fin);
  IF v_start_date IS NULL OR v_end_date IS NULL OR v_end_date < v_start_date THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" no tiene fechas académicas válidas configuradas.', v_course.subnivel
      USING ERRCODE = '22023';
  END IF;

  IF v_today_cdmx < v_start_date THEN
    RAISE EXCEPTION 'No se pueden capturar evaluaciones antes del inicio del curso (% < %).', v_today_cdmx, v_start_date
      USING ERRCODE = '22023';
  END IF;

  IF v_enr.estado IS NULL OR v_enr.estado NOT IN ('INSCRITO', 'EN_CURSO') THEN
    RAISE EXCEPTION 'Operación rechazada: la inscripción "%" tiene estado "%" y no admite captura de borradores.',
      v_enr.folio, COALESCE(v_enr.estado, 'NULL')
      USING ERRCODE = '42501';
  END IF;

  IF v_enr.eval_record_mode IS DISTINCT FROM 'MODERN_EXPLICIT'
     OR v_enr.esquema_eval_id IS DISTINCT FROM 'CELEX_EVAL_2026_V1'
     OR v_enr.esquema_eval_version IS DISTINCT FROM '1.0.0' THEN
    RAISE EXCEPTION 'Esquema de evaluación no compatible o registro histórico protegido (% / % / %).',
      COALESCE(v_enr.eval_record_mode, 'NULL'),
      COALESCE(v_enr.esquema_eval_id, 'NULL'),
      COALESCE(v_enr.esquema_eval_version, 'NULL')
      USING ERRCODE = '42501';
  END IF;

  -- Validación OBLIGATORIA de versión bajo bloqueo FOR UPDATE
  IF COALESCE(v_enr.eval_version, 0) IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Conflicto de versión en borrador de evaluación (esperada %, actual %): recargue los datos antes de guardar.',
      p_expected_version, COALESCE(v_enr.eval_version, 0)
      USING ERRCODE = '40001';
  END IF;

  v_eff_mt_pub := CASE
    WHEN v_enr.mt_publicada IS NOT NULL OR v_enr.fn_publicada IS NOT NULL THEN COALESCE(v_enr.mt_publicada, FALSE)
    ELSE COALESCE(v_enr.calificacion_publicada, FALSE)
  END;
  v_eff_fn_pub := CASE
    WHEN v_enr.mt_publicada IS NOT NULL OR v_enr.fn_publicada IS NOT NULL THEN COALESCE(v_enr.fn_publicada, FALSE)
    ELSE COALESCE(v_enr.calificacion_publicada, FALSE)
  END;

  IF v_block = 'MT' AND v_eff_mt_pub IS TRUE THEN
    RAISE EXCEPTION 'La evaluación MT ya fue publicada y permanece bloqueada contra modificaciones.' USING ERRCODE = '42501';
  END IF;
  IF v_block = 'FN' AND v_eff_fn_pub IS TRUE THEN
    RAISE EXCEPTION 'La evaluación FN ya fue publicada y permanece bloqueada contra modificaciones.' USING ERRCODE = '42501';
  END IF;

  v_prev_json := CASE
    WHEN v_enr.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(v_enr.evaluacion_json) = 'object'
      THEN v_enr.evaluacion_json
    ELSE '{}'::jsonb
  END;

  -- Separación estricta de observaciones por bloque: jamás altera el otro bloque ni observaciones publicadas
  v_next_mt_obs_draft := CASE
    WHEN v_block = 'MT' AND p_observaciones IS NOT NULL THEN v_clean_obs
    ELSE v_enr.mt_observaciones_draft
  END;
  v_next_fn_obs_draft := CASE
    WHEN v_block = 'FN' AND p_observaciones IS NOT NULL THEN v_clean_obs
    ELSE v_enr.fn_observaciones_draft
  END;

  v_next_json := v_prev_json || pg_catalog.jsonb_build_object(
    'schemaId', 'CELEX_EVAL_2026_V1',
    'schemaVersion', '1.0.0',
    CASE WHEN v_block = 'MT' THEN 'mtCriteria' ELSE 'fnCriteria' END, v_val.normalized_criteria,
    CASE WHEN v_block = 'MT' THEN 'mtObservacionesDraft' ELSE 'fnObservacionesDraft' END,
      CASE WHEN v_block = 'MT' THEN v_next_mt_obs_draft ELSE v_next_fn_obs_draft END,
    'updatedAt', v_now,
    'updatedBy', v_teacher_id
  );

  v_next_version := COALESCE(v_enr.eval_version, 0) + 1;

  -- JAMÁS modifica `observaciones_docente`, `mt_observaciones_published` ni `fn_observaciones_published` en borrador
  UPDATE public.inscripciones_acreditadas
  SET evaluacion_json = v_next_json,
      mt_observaciones_draft = v_next_mt_obs_draft,
      fn_observaciones_draft = v_next_fn_obs_draft,
      eval_version = v_next_version,
      eval_updated_at = v_now,
      eval_updated_by = v_teacher_id
  WHERE inscripciones_acreditadas.id = v_enr.id;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_teacher_label, 120),
    'DOCENTE',
    'EVALUATION_DRAFT_SAVED',
    'Borrador ' || v_block || ' guardado para ' || v_enr.folio || ' (' || v_course.subnivel || '), versión ' || v_next_version
      || CASE WHEN v_val.is_complete THEN ', total preliminar ' || v_val.block_total::TEXT || '/100.' ELSE ', captura parcial pendiente.' END,
    'CELEX',
    'INFO'
  );

  RETURN QUERY
  SELECT
    v_enr.id,
    v_block,
    v_next_version,
    v_val.block_total,
    v_val.is_complete,
    CASE WHEN pg_catalog.jsonb_typeof(v_next_json -> 'mtCriteria') = 'object' THEN v_next_json -> 'mtCriteria' ELSE NULL END,
    CASE WHEN pg_catalog.jsonb_typeof(v_next_json -> 'fnCriteria') = 'object' THEN v_next_json -> 'fnCriteria' ELSE NULL END,
    CASE WHEN v_eff_mt_pub THEN v_enr.mt_observaciones_published ELSE v_next_mt_obs_draft END,
    CASE WHEN v_eff_fn_pub THEN v_enr.fn_observaciones_published ELSE v_next_fn_obs_draft END,
    v_enr.observaciones_docente,
    v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.teacher_save_evaluation_draft_atomic(VARCHAR, VARCHAR, JSONB, TEXT, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.teacher_save_evaluation_draft_atomic(VARCHAR, VARCHAR, JSONB, TEXT, INT) TO authenticated;

-- 6.3. Publicación atómica independiente de MT o FN
--      - Control OBLIGATORIO de versiones (rechaza omitido, NULL, < 0 o desactualizado bajo bloqueo).
--      - Congela instantánea inmutable de observaciones del bloque publicado.
--      - Exige consistencia COMPLETA del esquema moderno (incluidos los criterios del bloque publicado anteriormente).
--      - Conserva `estado = 'EN_CURSO'` cuando promedio < 80 conforme a `EnrollmentStatus` canónico
--        (`INSCRITO | EN_CURSO | ACREDITADO | CANCELADO`), registrando `acreditado = FALSE`,
--        `estado_evaluacion = 'NO_ACREDITADO'` y `calificacion_o_constancia = '<exacta>/100 - No acreditado'`.
DROP FUNCTION IF EXISTS public.teacher_publish_evaluation_atomic(VARCHAR, VARCHAR, INT);

CREATE OR REPLACE FUNCTION public.teacher_publish_evaluation_atomic(
  p_enrollment_id VARCHAR(50),
  p_block VARCHAR(10),
  p_expected_version INT DEFAULT NULL
)
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  block VARCHAR(10),
  eval_version INT,
  block_total NUMERIC,
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  mt_calificacion NUMERIC,
  fn_calificacion NUMERIC,
  calificacion_final_exacta NUMERIC,
  acreditado BOOLEAN,
  enrollment_estado VARCHAR(30),
  published_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor RECORD;
  v_teacher_id VARCHAR(50);
  v_teacher_label VARCHAR(150);
  v_clean_enr_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_enrollment_id, ''));
  v_block VARCHAR(10) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_block, '')))::VARCHAR(10);
  v_peek_curso_id VARCHAR(50);
  v_course public.cursos_idiomas_celex;
  v_enr public.inscripciones_acreditadas;
  v_start_date DATE;
  v_end_date DATE;
  v_today_cdmx DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
  v_eff_mt_pub BOOLEAN;
  v_eff_fn_pub BOOLEAN;
  v_raw_block_criteria JSONB;
  v_raw_other_criteria JSONB;
  v_val RECORD;
  v_other_val RECORD;
  v_next_mt_pub BOOLEAN;
  v_next_fn_pub BOOLEAN;
  v_next_mt_score NUMERIC;
  v_next_fn_score NUMERIC;
  v_next_final NUMERIC := NULL;
  v_accredited BOOLEAN := NULL;
  v_next_estado VARCHAR(30);
  v_next_constancia VARCHAR(50);
  v_next_mt_obs_pub TEXT;
  v_next_fn_obs_pub TEXT;
  v_next_obs_docente TEXT;
  v_next_json JSONB;
  v_next_version INT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(FALSE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  IF v_clean_enr_id = '' THEN
    RAISE EXCEPTION 'El identificador de inscripción es obligatorio.' USING ERRCODE = '22023';
  END IF;

  IF v_block NOT IN ('MT', 'FN') THEN
    RAISE EXCEPTION 'Bloque de evaluación inválido ("%"): utilice MT o FN.', COALESCE(p_block, '')
      USING ERRCODE = '22023';
  END IF;

  -- P1.4C.1 §1: p_expected_version obligatorio (rechaza omitido/NULL/negativo)
  IF p_expected_version IS NULL OR p_expected_version < 0 THEN
    RAISE EXCEPTION 'Control de versiones obligatorio: p_expected_version debe ser un entero mayor o igual a 0.'
      USING ERRCODE = '22023';
  END IF;

  SELECT i.curso_id INTO v_peek_curso_id
  FROM public.inscripciones_acreditadas i
  WHERE i.id = v_clean_enr_id;

  IF v_peek_curso_id IS NULL THEN
    RAISE EXCEPTION 'Inscripción no encontrada.' USING ERRCODE = '22023';
  END IF;

  -- Orden global de bloqueos: cursos_idiomas_celex -> academic lock -> actor lock -> inscripciones_acreditadas
  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_peek_curso_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El grupo asociado a la inscripción no existe.' USING ERRCODE = '22023';
  END IF;

  PERFORM public._acquire_academic_course_lock(v_course.id);

  -- Revalidación bajo bloqueo del actor docente (detección de invalidación concurrente)
  SELECT * INTO v_actor FROM public._assert_active_teacher_actor(TRUE);
  v_teacher_id := v_actor.teacher_id;
  v_teacher_label := v_actor.teacher_label;

  SELECT i.* INTO v_enr
  FROM public.inscripciones_acreditadas i
  WHERE i.id = v_clean_enr_id
  FOR UPDATE;

  IF NOT FOUND OR v_enr.curso_id IS DISTINCT FROM v_course.id THEN
    RAISE EXCEPTION 'Inscripción no encontrada o inconsistente.' USING ERRCODE = '22023';
  END IF;

  IF v_course.profesor_id IS NULL OR v_course.profesor_id IS DISTINCT FROM v_teacher_id THEN
    RAISE EXCEPTION 'Acceso denegado: no eres el docente titular vigente del grupo "%".', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  IF v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" se encuentra inactivo.', v_course.subnivel
      USING ERRCODE = '42501';
  END IF;

  v_start_date := public._parse_course_date_safe(v_course.fecha_inicio);
  v_end_date := public._parse_course_date_safe(v_course.fecha_fin);
  IF v_start_date IS NULL OR v_end_date IS NULL OR v_end_date < v_start_date THEN
    RAISE EXCEPTION 'Operación bloqueada: el grupo "%" no tiene fechas académicas válidas configuradas.', v_course.subnivel
      USING ERRCODE = '22023';
  END IF;

  IF v_today_cdmx < v_start_date THEN
    RAISE EXCEPTION 'No se pueden publicar evaluaciones antes del inicio del curso (% < %).', v_today_cdmx, v_start_date
      USING ERRCODE = '22023';
  END IF;

  IF v_enr.estado IS NULL OR v_enr.estado NOT IN ('INSCRITO', 'EN_CURSO') THEN
    RAISE EXCEPTION 'Operación rechazada: la inscripción "%" tiene estado "%" y no admite publicación.',
      v_enr.folio, COALESCE(v_enr.estado, 'NULL')
      USING ERRCODE = '42501';
  END IF;

  IF v_enr.eval_record_mode IS DISTINCT FROM 'MODERN_EXPLICIT'
     OR v_enr.esquema_eval_id IS DISTINCT FROM 'CELEX_EVAL_2026_V1'
     OR v_enr.esquema_eval_version IS DISTINCT FROM '1.0.0' THEN
    RAISE EXCEPTION 'Esquema de evaluación no compatible o registro histórico protegido.' USING ERRCODE = '42501';
  END IF;

  -- Validación OBLIGATORIA de versión bajo bloqueo FOR UPDATE
  IF COALESCE(v_enr.eval_version, 0) IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Conflicto de versión al publicar evaluación (esperada %, actual %): recargue antes de publicar.',
      p_expected_version, COALESCE(v_enr.eval_version, 0)
      USING ERRCODE = '40001';
  END IF;

  v_eff_mt_pub := CASE
    WHEN v_enr.mt_publicada IS NOT NULL OR v_enr.fn_publicada IS NOT NULL THEN COALESCE(v_enr.mt_publicada, FALSE)
    ELSE COALESCE(v_enr.calificacion_publicada, FALSE)
  END;
  v_eff_fn_pub := CASE
    WHEN v_enr.mt_publicada IS NOT NULL OR v_enr.fn_publicada IS NOT NULL THEN COALESCE(v_enr.fn_publicada, FALSE)
    ELSE COALESCE(v_enr.calificacion_publicada, FALSE)
  END;

  IF v_block = 'MT' AND v_eff_mt_pub IS TRUE THEN
    RAISE EXCEPTION 'La evaluación MT ya fue publicada previamente (no se permite doble publicación).' USING ERRCODE = '42501';
  END IF;
  IF v_block = 'FN' AND v_eff_fn_pub IS TRUE THEN
    RAISE EXCEPTION 'La evaluación FN ya fue publicada previamente (no se permite doble publicación).' USING ERRCODE = '42501';
  END IF;

  -- Validar exhaustivamente los criterios obligatorios del bloque a publicar
  v_raw_block_criteria := CASE
    WHEN v_enr.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(v_enr.evaluacion_json) = 'object'
      THEN v_enr.evaluacion_json -> (CASE WHEN v_block = 'MT' THEN 'mtCriteria' ELSE 'fnCriteria' END)
    ELSE NULL
  END;

  IF v_raw_block_criteria IS NULL THEN
    RAISE EXCEPTION 'No existe borrador guardado del bloque % para publicar.', v_block USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_val FROM public._validate_celex_eval_v1_block(v_block, v_raw_block_criteria, TRUE);

  v_next_mt_pub := CASE WHEN v_block = 'MT' THEN TRUE ELSE v_eff_mt_pub END;
  v_next_fn_pub := CASE WHEN v_block = 'FN' THEN TRUE ELSE v_eff_fn_pub END;
  v_next_mt_score := CASE WHEN v_block = 'MT' THEN v_val.block_total ELSE v_enr.mt_calificacion END;
  v_next_fn_score := CASE WHEN v_block = 'FN' THEN v_val.block_total ELSE v_enr.fn_calificacion END;
  v_next_estado := v_enr.estado;
  v_next_constancia := v_enr.calificacion_o_constancia;

  -- Instantáneas inmutables de observaciones por bloque al publicar
  v_next_mt_obs_pub := CASE WHEN v_block = 'MT' THEN v_enr.mt_observaciones_draft ELSE v_enr.mt_observaciones_published END;
  v_next_fn_obs_pub := CASE WHEN v_block = 'FN' THEN v_enr.fn_observaciones_draft ELSE v_enr.fn_observaciones_published END;
  v_next_obs_docente := v_enr.observaciones_docente;

  -- Si ambos bloques quedan publicados: exigir consistencia COMPLETA del esquema moderno
  -- (incluyendo criterios completos y suma exacta del bloque publicado previamente)
  IF v_next_mt_pub IS TRUE AND v_next_fn_pub IS TRUE THEN
    IF v_next_mt_score IS NULL OR v_next_fn_score IS NULL THEN
      RAISE EXCEPTION 'Inconsistencia: ambos bloques aparecen publicados pero falta calificación numérica.' USING ERRCODE = '22023';
    END IF;

    v_raw_other_criteria := CASE
      WHEN v_enr.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(v_enr.evaluacion_json) = 'object'
        THEN v_enr.evaluacion_json -> (CASE WHEN v_block = 'MT' THEN 'fnCriteria' ELSE 'mtCriteria' END)
      ELSE NULL
    END;

    IF v_raw_other_criteria IS NULL OR pg_catalog.jsonb_typeof(v_raw_other_criteria) <> 'object' THEN
      RAISE EXCEPTION 'Inconsistencia del esquema moderno: faltan los criterios completos del bloque % publicado anteriormente.',
        CASE WHEN v_block = 'MT' THEN 'FN' ELSE 'MT' END
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_other_val
    FROM public._validate_celex_eval_v1_block(
      CASE WHEN v_block = 'MT' THEN 'FN' ELSE 'MT' END,
      v_raw_other_criteria,
      TRUE
    );

    IF v_block = 'MT' AND v_other_val.block_total IS DISTINCT FROM v_next_fn_score THEN
      RAISE EXCEPTION 'Inconsistencia detectada en bloque FN publicado previamente (suma criterios % <> registrada %).',
        v_other_val.block_total, v_next_fn_score
        USING ERRCODE = '22023';
    END IF;
    IF v_block = 'FN' AND v_other_val.block_total IS DISTINCT FROM v_next_mt_score THEN
      RAISE EXCEPTION 'Inconsistencia detectada en bloque MT publicado previamente (suma criterios % <> registrada %).',
        v_other_val.block_total, v_next_mt_score
        USING ERRCODE = '22023';
    END IF;

    -- Exactitud NUMERIC sin redondeo aprobatorio: (MT * 0.5) + (FN * 0.5)
    v_next_final := (v_next_mt_score * 0.5) + (v_next_fn_score * 0.5);
    v_accredited := (v_next_final >= 80);
    v_next_estado := CASE WHEN v_accredited THEN 'ACREDITADO' ELSE 'EN_CURSO' END;
    v_next_constancia := pg_catalog.left(
      pg_catalog.rtrim(pg_catalog.rtrim(v_next_final::TEXT, '0'), '.')
      || '/100 - ' || CASE WHEN v_accredited THEN 'Acreditado' ELSE 'No acreditado' END,
      50
    );
    -- Consolidar observaciones_docente exclusivamente desde las instantáneas publicadas (jamás desde borradores)
    v_next_obs_docente := public._build_published_observations_summary(
      v_next_mt_obs_pub,
      v_next_fn_obs_pub,
      v_enr.observaciones_docente
    );
  END IF;

  v_next_version := COALESCE(v_enr.eval_version, 0) + 1;
  v_next_json := COALESCE(v_enr.evaluacion_json, '{}'::jsonb) || pg_catalog.jsonb_build_object(
    'schemaId', 'CELEX_EVAL_2026_V1',
    'schemaVersion', '1.0.0',
    CASE WHEN v_block = 'MT' THEN 'mtCriteria' ELSE 'fnCriteria' END, v_val.normalized_criteria,
    CASE WHEN v_block = 'MT' THEN 'mtPublishedAt' ELSE 'fnPublishedAt' END, v_now,
    CASE WHEN v_block = 'MT' THEN 'mtPublishedBy' ELSE 'fnPublishedBy' END, v_teacher_id,
    CASE WHEN v_block = 'MT' THEN 'mtObservacionesPublished' ELSE 'fnObservacionesPublished' END,
      CASE WHEN v_block = 'MT' THEN v_next_mt_obs_pub ELSE v_next_fn_obs_pub END
  );

  -- Actualizar exclusivamente inscripciones_acreditadas (jamás altera cupo_ocupado ni reservas)
  UPDATE public.inscripciones_acreditadas
  SET mt_publicada = v_next_mt_pub,
      fn_publicada = v_next_fn_pub,
      mt_calificacion = v_next_mt_score,
      fn_calificacion = v_next_fn_score,
      mt_published_at = CASE WHEN v_block = 'MT' THEN v_now ELSE v_enr.mt_published_at END,
      mt_published_by = CASE WHEN v_block = 'MT' THEN v_teacher_id ELSE v_enr.mt_published_by END,
      fn_published_at = CASE WHEN v_block = 'FN' THEN v_now ELSE v_enr.fn_published_at END,
      fn_published_by = CASE WHEN v_block = 'FN' THEN v_teacher_id ELSE v_enr.fn_published_by END,
      mt_observaciones_published = v_next_mt_obs_pub,
      fn_observaciones_published = v_next_fn_obs_pub,
      observaciones_docente = v_next_obs_docente,
      calificacion_primer_ordinario = CASE WHEN v_block = 'MT' THEN pg_catalog.trunc(v_val.block_total)::INT ELSE v_enr.calificacion_primer_ordinario END,
      calificacion_segundo_ordinario = CASE WHEN v_block = 'FN' THEN pg_catalog.trunc(v_val.block_total)::INT ELSE v_enr.calificacion_segundo_ordinario END,
      calificacion_final_exacta = CASE WHEN v_next_final IS NOT NULL THEN v_next_final ELSE v_enr.calificacion_final_exacta END,
      -- TRUNC asegura que 79.995 nunca se almacene como 80 en la columna entera heredada
      calificacion_final = CASE WHEN v_next_final IS NOT NULL THEN pg_catalog.trunc(v_next_final)::INT ELSE v_enr.calificacion_final END,
      calificacion_publicada = (v_next_mt_pub IS TRUE AND v_next_fn_pub IS TRUE),
      calificacion_o_constancia = v_next_constancia,
      estado = v_next_estado,
      evaluacion_json = v_next_json,
      eval_version = v_next_version,
      eval_updated_at = v_now,
      eval_updated_by = v_teacher_id
  WHERE inscripciones_acreditadas.id = v_enr.id;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_teacher_label, 120),
    'DOCENTE',
    CASE WHEN v_block = 'MT' THEN 'EVALUATION_MT_PUBLISHED' ELSE 'EVALUATION_FN_PUBLISHED' END,
    'Publicación ' || v_block || ' para ' || v_enr.folio || ' (' || v_course.subnivel || '): '
      || v_val.block_total::TEXT || '/100'
      || CASE
           WHEN v_next_final IS NOT NULL
             THEN ' · Final exacta ' || v_next_final::TEXT || '/100 (' || CASE WHEN v_accredited THEN 'ACREDITADO' ELSE 'NO_ACREDITADO' END || ').'
           ELSE ' (publicación independiente).'
         END,
    'CELEX',
    'SUCCESS'
  );

  RETURN QUERY
  SELECT
    v_enr.id,
    v_block,
    v_next_version,
    v_val.block_total,
    v_next_mt_pub,
    v_next_fn_pub,
    v_next_mt_score,
    v_next_fn_score,
    v_next_final,
    v_accredited,
    v_next_estado,
    v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.teacher_publish_evaluation_atomic(VARCHAR, VARCHAR, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.teacher_publish_evaluation_atomic(VARCHAR, VARCHAR, INT) TO authenticated;

-- 6.4. Endurecimiento del contrato histórico v1 `get_own_student_published_evaluations()`
--      (conserva exactamente su firma de retorno de Mig 03, refuerza protección de borradores
--       y observaciones publicadas, y exige current_user_role() = 'ALUMNO')
CREATE OR REPLACE FUNCTION public.get_own_student_published_evaluations()
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  grupo VARCHAR(30),
  estado VARCHAR(30),
  eval_record_mode VARCHAR(20),
  esquema_eval_id VARCHAR(50),
  esquema_eval_version VARCHAR(20),
  estado_evaluacion VARCHAR(30),
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  mt_score NUMERIC,
  fn_score NUMERIC,
  final_score NUMERIC,
  acreditado BOOLEAN,
  inconsistencia_motivo TEXT,
  numero_oportunidad INT,
  observaciones_docente TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH base AS (
    SELECT
      i.id AS enrollment_id,
      i.curso_id,
      i.curso_nombre,
      i.idioma,
      i.nivel,
      i.grupo,
      i.estado,
      i.eval_record_mode,
      i.esquema_eval_id,
      i.esquema_eval_version,
      (
        i.eval_record_mode IS NOT DISTINCT FROM 'MODERN_EXPLICIT'
        AND i.esquema_eval_id IS NOT DISTINCT FROM 'CELEX_EVAL_2026_V1'
        AND i.esquema_eval_version IS NOT DISTINCT FROM '1.0.0'
      ) AS is_known_v1,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.mt_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_mt_pub,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.fn_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_fn_pub,
      i.mt_calificacion AS raw_mt,
      i.fn_calificacion AS raw_fn,
      i.calificacion_final_exacta AS raw_stored_final,
      i.numero_oportunidad,
      public._build_published_observations_summary(
        i.mt_observaciones_published,
        i.fn_observaciones_published,
        i.observaciones_docente
      ) AS safe_published_obs
    FROM public.inscripciones_acreditadas i
    WHERE public.current_user_role() = 'ALUMNO'
      AND i.alumno_id IS NOT NULL
      AND i.alumno_id = public.current_authenticated_student_id()
      AND i.estado IS DISTINCT FROM 'CANCELADO'
  ),
  calc AS (
    SELECT
      b.*,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE THEN b.raw_mt ELSE NULL END AS pub_mt,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_fn_pub IS TRUE THEN b.raw_fn ELSE NULL END AS pub_fn,
      CASE
        WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE AND b.eff_fn_pub IS TRUE
             AND b.raw_mt IS NOT NULL AND b.raw_fn IS NOT NULL
        THEN (b.raw_mt * 0.5) + (b.raw_fn * 0.5)
        ELSE NULL
      END AS exact_calc_final
    FROM base b
  ),
  resolved AS (
    SELECT
      c.*,
      CASE
        WHEN c.is_known_v1 IS DISTINCT FROM TRUE THEN 'ESQUEMA_DESCONOCIDO'
        WHEN c.exact_calc_final IS NOT NULL AND c.raw_stored_final IS NOT NULL AND c.raw_stored_final IS DISTINCT FROM c.exact_calc_final THEN 'INCONSISTENTE'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final >= 80 THEN 'ACREDITADO'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final < 80 THEN 'NO_ACREDITADO'
        WHEN c.eff_mt_pub IS TRUE OR c.eff_fn_pub IS TRUE THEN 'PARCIAL'
        ELSE 'PENDIENTE'
      END AS eff_status
    FROM calc c
  )
  SELECT
    r.enrollment_id,
    r.curso_id,
    r.curso_nombre,
    r.idioma,
    r.nivel,
    r.grupo,
    r.estado,
    r.eval_record_mode,
    r.esquema_eval_id,
    r.esquema_eval_version,
    r.eff_status::VARCHAR(30) AS estado_evaluacion,
    r.eff_mt_pub AS mt_publicada,
    r.eff_fn_pub AS fn_publicada,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_mt END AS mt_score,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_fn END AS fn_score,
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.exact_calc_final ELSE NULL END AS final_score,
    CASE
      WHEN r.eff_status = 'ACREDITADO' THEN TRUE
      WHEN r.eff_status = 'NO_ACREDITADO' THEN FALSE
      ELSE NULL
    END AS acreditado,
    CASE
      WHEN r.eff_status = 'ESQUEMA_DESCONOCIDO' THEN 'Esquema o versión de evaluación no identificado o no soportado.'
      WHEN r.eff_status = 'INCONSISTENTE' THEN 'La calificación final almacenada no coincide con el cálculo exacto (MT*0.5 + FN*0.5).'
      ELSE NULL
    END AS inconsistencia_motivo,
    r.numero_oportunidad,
    -- Solo expone observaciones consolidadas de bloques efectivamente publicados; jamás borradores
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.safe_published_obs ELSE NULL END AS observaciones_docente
  FROM resolved r
  ORDER BY r.enrollment_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_own_student_published_evaluations() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_own_student_published_evaluations() TO authenticated;

-- 6.5. Contrato ampliado v2 de evaluaciones publicadas del alumno
--      (jamás expone borradores, criterios no publicados ni observaciones de borrador)
DROP FUNCTION IF EXISTS public.get_own_student_published_evaluations_v2();

CREATE OR REPLACE FUNCTION public.get_own_student_published_evaluations_v2()
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  folio VARCHAR(40),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  grupo VARCHAR(30),
  semestre_periodo VARCHAR(20),
  profesor_nombre VARCHAR(150),
  fecha_inscripcion VARCHAR(20),
  estado VARCHAR(30),
  eval_record_mode VARCHAR(20),
  esquema_eval_id VARCHAR(50),
  esquema_eval_version VARCHAR(20),
  estado_evaluacion VARCHAR(30),
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  mt_published_at TIMESTAMPTZ,
  fn_published_at TIMESTAMPTZ,
  mt_score NUMERIC,
  fn_score NUMERIC,
  final_score NUMERIC,
  acreditado BOOLEAN,
  mt_criteria_json JSONB,
  fn_criteria_json JSONB,
  mt_observaciones TEXT,
  fn_observaciones TEXT,
  inconsistencia_motivo TEXT,
  numero_oportunidad INT,
  observaciones_docente TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH base AS (
    SELECT
      i.id AS enrollment_id,
      i.folio,
      i.curso_id,
      i.curso_nombre,
      i.idioma,
      i.nivel,
      i.grupo,
      COALESCE(c.semestre_periodo, '')::VARCHAR(20) AS semestre_periodo,
      i.profesor_nombre,
      i.fecha_inscripcion,
      i.estado,
      i.eval_record_mode,
      i.esquema_eval_id,
      i.esquema_eval_version,
      (
        i.eval_record_mode IS NOT DISTINCT FROM 'MODERN_EXPLICIT'
        AND i.esquema_eval_id IS NOT DISTINCT FROM 'CELEX_EVAL_2026_V1'
        AND i.esquema_eval_version IS NOT DISTINCT FROM '1.0.0'
      ) AS is_known_v1,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.mt_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_mt_pub,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.fn_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_fn_pub,
      i.mt_published_at,
      i.fn_published_at,
      i.mt_calificacion AS raw_mt,
      i.fn_calificacion AS raw_fn,
      i.calificacion_final_exacta AS raw_stored_final,
      CASE
        WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'mtCriteria') = 'object'
          THEN i.evaluacion_json -> 'mtCriteria'
        ELSE NULL
      END AS raw_mt_criteria,
      CASE
        WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'fnCriteria') = 'object'
          THEN i.evaluacion_json -> 'fnCriteria'
        ELSE NULL
      END AS raw_fn_criteria,
      i.mt_observaciones_published,
      i.fn_observaciones_published,
      public._build_published_observations_summary(
        i.mt_observaciones_published,
        i.fn_observaciones_published,
        i.observaciones_docente
      ) AS safe_published_obs,
      i.numero_oportunidad
    FROM public.inscripciones_acreditadas i
    LEFT JOIN public.cursos_idiomas_celex c ON c.id = i.curso_id
    WHERE public.current_user_role() = 'ALUMNO'
      AND i.alumno_id IS NOT NULL
      AND i.alumno_id = public.current_authenticated_student_id()
      AND i.estado IS DISTINCT FROM 'CANCELADO'
  ),
  calc AS (
    SELECT
      b.*,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE THEN b.raw_mt ELSE NULL END AS pub_mt,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_fn_pub IS TRUE THEN b.raw_fn ELSE NULL END AS pub_fn,
      CASE
        WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE AND b.eff_fn_pub IS TRUE
             AND b.raw_mt IS NOT NULL AND b.raw_fn IS NOT NULL
        THEN (b.raw_mt * 0.5) + (b.raw_fn * 0.5)
        ELSE NULL
      END AS exact_calc_final
    FROM base b
  ),
  resolved AS (
    SELECT
      c.*,
      CASE
        WHEN c.is_known_v1 IS DISTINCT FROM TRUE THEN 'ESQUEMA_DESCONOCIDO'
        WHEN c.exact_calc_final IS NOT NULL AND c.raw_stored_final IS NOT NULL AND c.raw_stored_final IS DISTINCT FROM c.exact_calc_final THEN 'INCONSISTENTE'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final >= 80 THEN 'ACREDITADO'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final < 80 THEN 'NO_ACREDITADO'
        WHEN c.eff_mt_pub IS TRUE OR c.eff_fn_pub IS TRUE THEN 'PARCIAL'
        ELSE 'PENDIENTE'
      END AS eff_status
    FROM calc c
  )
  SELECT
    r.enrollment_id,
    r.folio,
    r.curso_id,
    r.curso_nombre,
    r.idioma,
    r.nivel,
    r.grupo,
    r.semestre_periodo,
    r.profesor_nombre,
    r.fecha_inscripcion,
    r.estado,
    r.eval_record_mode,
    r.esquema_eval_id,
    r.esquema_eval_version,
    r.eff_status::VARCHAR(30) AS estado_evaluacion,
    r.eff_mt_pub AS mt_publicada,
    r.eff_fn_pub AS fn_publicada,
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_mt_pub IS TRUE THEN r.mt_published_at ELSE NULL END AS mt_published_at,
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_fn_pub IS TRUE THEN r.fn_published_at ELSE NULL END AS fn_published_at,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_mt END AS mt_score,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_fn END AS fn_score,
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.exact_calc_final ELSE NULL END AS final_score,
    CASE
      WHEN r.eff_status = 'ACREDITADO' THEN TRUE
      WHEN r.eff_status = 'NO_ACREDITADO' THEN FALSE
      ELSE NULL
    END AS acreditado,
    -- Solo criterios e instantáneas de observaciones del bloque efectivamente publicado (jamás borradores)
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_mt_pub IS TRUE THEN r.raw_mt_criteria ELSE NULL END AS mt_criteria_json,
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_fn_pub IS TRUE THEN r.raw_fn_criteria ELSE NULL END AS fn_criteria_json,
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_mt_pub IS TRUE THEN r.mt_observaciones_published ELSE NULL END AS mt_observaciones,
    CASE WHEN r.eff_status NOT IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') AND r.eff_fn_pub IS TRUE THEN r.fn_observaciones_published ELSE NULL END AS fn_observaciones,
    CASE
      WHEN r.eff_status = 'ESQUEMA_DESCONOCIDO' THEN 'Esquema o versión de evaluación no identificado o no soportado.'
      WHEN r.eff_status = 'INCONSISTENTE' THEN 'La calificación final almacenada no coincide con el cálculo exacto (MT*0.5 + FN*0.5).'
      ELSE NULL
    END AS inconsistencia_motivo,
    r.numero_oportunidad,
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.safe_published_obs ELSE NULL END AS observaciones_docente
  FROM resolved r
  ORDER BY r.fecha_inscripcion DESC, r.enrollment_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_own_student_published_evaluations_v2() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_own_student_published_evaluations_v2() TO authenticated;

-- 6.6. Supervisión académica de evaluaciones MT/FN (solo lectura para COORDINADOR y ADMIN)
CREATE OR REPLACE FUNCTION public.get_academic_evaluations_supervision(
  p_curso_id VARCHAR(50) DEFAULT NULL
)
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  folio VARCHAR(40),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  grupo VARCHAR(30),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  semestre_periodo VARCHAR(20),
  curso_activo BOOLEAN,
  profesor_id VARCHAR(50),
  profesor_nombre VARCHAR(150),
  alumno_nombre VARCHAR(150),
  alumno_boleta VARCHAR(30),
  enrollment_estado VARCHAR(30),
  eval_record_mode VARCHAR(20),
  esquema_eval_id VARCHAR(50),
  esquema_eval_version VARCHAR(20),
  eval_status VARCHAR(30),
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  has_mt_draft BOOLEAN,
  has_fn_draft BOOLEAN,
  mt_calificacion NUMERIC,
  fn_calificacion NUMERIC,
  calificacion_final_exacta NUMERIC,
  acreditado BOOLEAN,
  mt_published_at TIMESTAMPTZ,
  fn_published_at TIMESTAMPTZ,
  eval_updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_clean_curso_id VARCHAR(50) := NULLIF(pg_catalog.btrim(COALESCE(p_curso_id, '')), '');
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: la supervisión de evaluaciones está reservada a COORDINADOR y ADMIN.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT
      i.id AS enrollment_id,
      i.folio,
      i.curso_id,
      COALESCE(c.nombre, i.curso_nombre)::VARCHAR(150) AS curso_nombre,
      COALESCE(NULLIF(pg_catalog.btrim(c.subnivel), ''), i.grupo)::VARCHAR(30) AS grupo,
      COALESCE(c.idioma, i.idioma)::VARCHAR(50) AS idioma,
      COALESCE(c.nivel, i.nivel)::VARCHAR(50) AS nivel,
      COALESCE(c.semestre_periodo, '')::VARCHAR(20) AS semestre_periodo,
      COALESCE(c.activa, FALSE) AS curso_activo,
      COALESCE(c.profesor_id, i.profesor_id) AS profesor_id,
      COALESCE(p.nombre_completo, c.profesor_nombre, i.profesor_nombre, 'Por asignar')::VARCHAR(150) AS profesor_nombre,
      COALESCE(NULLIF(pg_catalog.btrim(al.nombre_completo), ''), i.alumno_nombre)::VARCHAR(150) AS alumno_nombre,
      COALESCE(NULLIF(pg_catalog.btrim(al.boleta), ''), i.alumno_boleta)::VARCHAR(30) AS alumno_boleta,
      i.estado AS enrollment_estado,
      i.eval_record_mode,
      i.esquema_eval_id,
      i.esquema_eval_version,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.mt_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_mt_pub,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.fn_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_fn_pub,
      EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_each(
          CASE WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'mtCriteria') = 'object'
            THEN i.evaluacion_json -> 'mtCriteria' ELSE '{}'::jsonb END
        ) kv
        WHERE pg_catalog.jsonb_typeof(kv.value) = 'number'
      ) AS has_mt_num,
      EXISTS (
        SELECT 1
        FROM pg_catalog.jsonb_each(
          CASE WHEN i.evaluacion_json IS NOT NULL AND pg_catalog.jsonb_typeof(i.evaluacion_json -> 'fnCriteria') = 'object'
            THEN i.evaluacion_json -> 'fnCriteria' ELSE '{}'::jsonb END
        ) kv
        WHERE pg_catalog.jsonb_typeof(kv.value) = 'number'
      ) AS has_fn_num,
      i.mt_calificacion,
      i.fn_calificacion,
      i.calificacion_final_exacta,
      i.mt_published_at,
      i.fn_published_at,
      i.eval_updated_at
    FROM public.inscripciones_acreditadas i
    LEFT JOIN public.cursos_idiomas_celex c ON c.id = i.curso_id
    LEFT JOIN public.profesores_celex p ON p.id = COALESCE(c.profesor_id, i.profesor_id)
    LEFT JOIN public.alumnos_celex al ON al.id = i.alumno_id
    WHERE i.estado IS DISTINCT FROM 'CANCELADO'
      AND (v_clean_curso_id IS NULL OR i.curso_id = v_clean_curso_id)
  )
  SELECT
    b.enrollment_id,
    b.folio,
    b.curso_id,
    b.curso_nombre,
    b.grupo,
    b.idioma,
    b.nivel,
    b.semestre_periodo,
    b.curso_activo,
    b.profesor_id,
    b.profesor_nombre,
    b.alumno_nombre,
    b.alumno_boleta,
    b.enrollment_estado,
    b.eval_record_mode,
    b.esquema_eval_id,
    b.esquema_eval_version,
    CASE
      WHEN b.eval_record_mode IS DISTINCT FROM 'MODERN_EXPLICIT' THEN 'HISTORICA'
      WHEN b.eff_mt_pub AND b.eff_fn_pub AND b.mt_calificacion IS NOT NULL AND b.fn_calificacion IS NOT NULL
           AND b.calificacion_final_exacta IS NOT NULL
           AND b.calificacion_final_exacta IS DISTINCT FROM ((b.mt_calificacion * 0.5) + (b.fn_calificacion * 0.5))
        THEN 'INCONSISTENTE'
      WHEN b.eff_mt_pub AND b.eff_fn_pub THEN 'COMPLETA'
      WHEN b.eff_mt_pub OR b.eff_fn_pub THEN 'PARCIAL'
      WHEN b.has_mt_num OR b.has_fn_num THEN 'BORRADOR'
      ELSE 'PENDIENTE'
    END::VARCHAR(30) AS eval_status,
    b.eff_mt_pub AS mt_publicada,
    b.eff_fn_pub AS fn_publicada,
    (NOT b.eff_mt_pub AND b.has_mt_num) AS has_mt_draft,
    (NOT b.eff_fn_pub AND b.has_fn_num) AS has_fn_draft,
    b.mt_calificacion,
    b.fn_calificacion,
    b.calificacion_final_exacta,
    CASE
      WHEN b.eff_mt_pub AND b.eff_fn_pub AND b.calificacion_final_exacta IS NOT NULL
        THEN (b.calificacion_final_exacta >= 80)
      ELSE NULL
    END AS acreditado,
    b.mt_published_at,
    b.fn_published_at,
    b.eval_updated_at
  FROM base b
  ORDER BY b.semestre_periodo DESC, b.grupo ASC, b.alumno_nombre ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_academic_evaluations_supervision(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_academic_evaluations_supervision(VARCHAR) TO authenticated;

-- ============================================================================
-- 7. EXTENSIÓN DE AUDITORÍA ACOTADA CON ÁMBITO 'ACADEMIC' (COORDINADOR / ADMIN)
--    Conserva p_auditoria_select_admin_only exclusiva de ADMIN en bitacora_auditoria_udi.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_scoped_academic_audit_history(
  p_scope VARCHAR(30),
  p_limit INT DEFAULT 30
)
RETURNS TABLE (
  id VARCHAR(50),
  "timestamp" TIMESTAMPTZ,
  usuario VARCHAR(150),
  rol VARCHAR(50),
  accion VARCHAR(100),
  ip_origen VARCHAR(50),
  detalles TEXT,
  modulo VARCHAR(50),
  nivel_seguridad VARCHAR(20),
  origen_evento VARCHAR(30)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_scope TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_scope, '')));
  v_lim INT := GREATEST(1, LEAST(COALESCE(p_limit, 30), 100));
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional requerida.' USING ERRCODE = '42501';
  END IF;

  IF v_scope = 'GROUPS' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de grupos.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'CATALOG_GROUP_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'LANGUAGES' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de idiomas.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'CATALOG_LANGUAGE_%' OR b.accion = 'RENOMBRADO_IDIOMA_CATALOGO'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'VENTANILLA' THEN
    IF v_role NOT IN ('ADMINISTRATIVO', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de ventanilla.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'PREREGISTRATION_%' OR b.accion LIKE 'ENROLLMENT_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'ACADEMIC' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo académico.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'ATTENDANCE_%' OR b.accion LIKE 'EVALUATION_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  RAISE EXCEPTION 'Ámbito de historial operativo inválido.' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) TO authenticated;

-- ============================================================================
-- 8. VERIFICACIONES INTRA-TRANSACCIÓN EXHAUSTIVAS DE INVARIANTES DE SEGURIDAD
-- ============================================================================
DO $$
DECLARE
  v_bad_col TEXT;
  v_overloads INT;
BEGIN
  -- 1) Verificar ausencia total de privilegios directos de escritura a nivel TABLA y COLUMNA en asistencias_celex
  IF pg_catalog.has_table_privilege('authenticated', 'public.asistencias_celex', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.asistencias_celex', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.asistencias_celex', 'DELETE')
     OR pg_catalog.has_table_privilege('anon', 'public.asistencias_celex', 'SELECT')
     OR pg_catalog.has_table_privilege('public', 'public.asistencias_celex', 'SELECT') THEN
    RAISE EXCEPTION 'Invariante M11 violada: permisos de tabla inseguros en public.asistencias_celex.';
  END IF;

  SELECT pg_catalog.string_agg(a.attname, ', ')
    INTO v_bad_col
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.asistencias_celex'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND (
      pg_catalog.has_column_privilege('authenticated', 'public.asistencias_celex', a.attname, 'INSERT')
      OR pg_catalog.has_column_privilege('authenticated', 'public.asistencias_celex', a.attname, 'UPDATE')
      OR pg_catalog.has_column_privilege('anon', 'public.asistencias_celex', a.attname, 'SELECT')
      OR pg_catalog.has_column_privilege('public', 'public.asistencias_celex', a.attname, 'SELECT')
    );

  IF v_bad_col IS NOT NULL THEN
    RAISE EXCEPTION 'Invariante M11 violada: privilegios por columna inseguros en public.asistencias_celex (%).', v_bad_col;
  END IF;

  -- 2) Verificar ausencia total de escrituras y de SELECT en TODAS las columnas de evaluación de inscripciones_acreditadas
  IF pg_catalog.has_table_privilege('authenticated', 'public.inscripciones_acreditadas', 'INSERT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.inscripciones_acreditadas', 'UPDATE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.inscripciones_acreditadas', 'DELETE')
     OR pg_catalog.has_table_privilege('anon', 'public.inscripciones_acreditadas', 'SELECT')
     OR pg_catalog.has_table_privilege('public', 'public.inscripciones_acreditadas', 'SELECT') THEN
    RAISE EXCEPTION 'Invariante M11 violada: permisos de tabla inseguros en public.inscripciones_acreditadas.';
  END IF;

  SELECT pg_catalog.string_agg(a.attname, ', ')
    INTO v_bad_col
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.inscripciones_acreditadas'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND (
      pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', a.attname, 'INSERT')
      OR pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', a.attname, 'UPDATE')
      OR (
        a.attname NOT IN (
          'id','folio','alumno_id','alumno_boleta','alumno_rfc','alumno_curp','alumno_nombre',
          'alumno_tipo','alumno_carrera','curso_id','curso_nombre','idioma','nivel','grupo',
          'profesor_id','profesor_nombre','horario_texto','salon','fecha_inscripcion','estado',
          'porcentaje_asistencia','numero_oportunidad','referencia_bancaria_validada','monto_pagado'
        )
        AND pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', a.attname, 'SELECT')
      )
    );

  IF v_bad_col IS NOT NULL THEN
    RAISE EXCEPTION 'Invariante M11 violada: columnas expuestas o editables en inscripciones_acreditadas (%).', v_bad_col;
  END IF;

  -- 3) Verificar cierre absoluto (tabla y columnas) de public.cursos_academic_concurrency_locks
  IF pg_catalog.has_table_privilege('public', 'public.cursos_academic_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('anon', 'public.cursos_academic_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.cursos_academic_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.cursos_academic_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.cursos_academic_concurrency_locks', 'UPDATE') THEN
    RAISE EXCEPTION 'Invariante M11 violada: permisos indebidos en public.cursos_academic_concurrency_locks.';
  END IF;

  -- 4) Verificar ausencia de sobrecargas fantasma y matriz EXECUTE exacta en funciones M11
  SELECT COUNT(*)::INT INTO v_overloads
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'teacher_save_group_attendance_atomic',
      'teacher_save_evaluation_draft_atomic',
      'teacher_publish_evaluation_atomic',
      '_assert_active_teacher_actor'
    );

  IF v_overloads <> 4 THEN
    RAISE EXCEPTION 'Invariante M11 violada: se detectaron sobrecargas inesperadas en RPCs críticas (count=%).', v_overloads;
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.teacher_save_group_attendance_atomic(varchar,date,jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.teacher_save_group_attendance_atomic(varchar,date,jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.teacher_save_group_attendance_atomic(varchar,date,jsonb)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.teacher_save_evaluation_draft_atomic(varchar,varchar,jsonb,text,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.teacher_save_evaluation_draft_atomic(varchar,varchar,jsonb,text,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.teacher_save_evaluation_draft_atomic(varchar,varchar,jsonb,text,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.teacher_publish_evaluation_atomic(varchar,varchar,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.teacher_publish_evaluation_atomic(varchar,varchar,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.teacher_publish_evaluation_atomic(varchar,varchar,int)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.get_own_student_published_evaluations()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_own_student_published_evaluations()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.get_own_student_published_evaluations_v2()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_own_student_published_evaluations_v2()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.get_academic_evaluations_supervision(varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_academic_evaluations_supervision(varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._acquire_academic_course_lock(varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._assert_active_teacher_actor(boolean)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._validate_celex_eval_v1_block(varchar,jsonb,boolean)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._attendance_record_anomaly_reason(text,date,text,text,text,date)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._build_published_observations_summary(text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Invariante M11 violada: matriz EXECUTE incorrecta en funciones de Migración 11.';
  END IF;

  -- 5) Bitácora general permanece exclusiva de ADMIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'bitacora_auditoria_udi'
      AND p.policyname = 'p_auditoria_select_admin_only'
  ) THEN
    RAISE EXCEPTION 'Invariante M11 violada: falta p_auditoria_select_admin_only en bitacora_auditoria_udi.';
  END IF;
END;
$$;

COMMIT;
