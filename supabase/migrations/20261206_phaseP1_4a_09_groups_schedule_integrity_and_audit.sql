-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4A — MIGRACIÓN 09 (REVISIÓN ENDURECIDA OBS-M09-01 A OBS-M09-04):
-- INTEGRIDAD CONCURRENTE DE GRUPOS, ASIGNACIÓN DOCENTE, EMPALMES DE HORARIO
-- Y AUDITORÍA AUTOMÁTICA DE SERVIDOR EN `public.cursos_idiomas_celex`
-- ============================================================================
-- OBJETIVO:
--   1. OBS-M09-01: Unificar la detección integral de actualizaciones exclusivas
--      de `cupo_ocupado` (`_is_exclusive_course_occupancy_update`) comparando
--      íntegramente `OLD` y `NEW` salvo `cupo_ocupado` y timestamps técnicos,
--      exigiendo invocador `SECURITY DEFINER`/propietario capturado en servidor.
--   2. OBS-M09-02: Restringir la excepción `sisae.allow_language_rename_sync`
--      exclusivamente a cambios legítimos ejecutados desde
--      `public.rename_language_atomic()` (`_is_legitimate_language_rename_sync_update`),
--      verificando invocador no directo (`SECURITY INVOKER` -> `current_user`),
--      modificación exclusiva de `idioma` y coincidencia exacta con
--      `public.idiomas_celex.nombre`.
--   3. OBS-M09-03: Garantizar integridad concurrente real bajo `READ COMMITTED`,
--      `REPEATABLE READ` y `SERIALIZABLE` mediante:
--        - Validación estricta de longitudes de código (`subnivel`, 2..20) y
--          periodo (`semestre_periodo`, 4..20) sin truncamiento silencioso.
--        - Índice único estructural `uq_cursos_idiomas_celex_idioma_codigo_periodo`
--          previa comprobación de datos existentes (compatible con cursos base
--          existentes que comparten código `B1` en distintos idiomas).
--        - Serialización por fila real (`public.cursos_periodo_concurrency_locks`)
--          y `pg_advisory_xact_lock` en orden ascendente determinista para
--          movimientos entre periodos (libre de interbloqueos AB-BA y write skew).
--   4. OBS-M09-04: Auditoría automática fail-closed (`origen_evento = 'SERVER_VERIFIED'`)
--      con cobertura íntegra de todos los campos académicos editables, incluidos
--      `semestre_periodo`, `fecha_examen_diagnostico`, `creditos_electiva`,
--      `descripcion`, `requisitos`, `imagen_url` e `idioma`.
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Verificar prerrequisitos estructurales (Migraciones 01..08) e integridad previa
DO $$
DECLARE
  v_dup_count INT := 0;
  v_bad_len_count INT := 0;
BEGIN
  IF to_regclass('public.cursos_idiomas_celex') IS NULL
     OR to_regclass('public.profesores_celex') IS NULL
     OR to_regclass('public.idiomas_celex') IS NULL
     OR to_regclass('public.bitacora_auditoria_udi') IS NULL
     OR to_regclass('public.celex_user_roles') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: ejecute Migraciones 01 a 08 antes de Migración 09.';
  END IF;

  SELECT COUNT(*) INTO v_bad_len_count
  FROM public.cursos_idiomas_celex c
  WHERE pg_catalog.length(pg_catalog.btrim(COALESCE(c.subnivel, ''))) < 2
     OR pg_catalog.length(pg_catalog.btrim(COALESCE(c.subnivel, ''))) > 20
     OR pg_catalog.length(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) < 4
     OR pg_catalog.length(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) > 20;

  IF v_bad_len_count > 0 THEN
    RAISE EXCEPTION 'Migración 09 bloqueada: existen % registros en cursos_idiomas_celex con código (subnivel) o periodo (semestre_periodo) fuera de rango permitido.', v_bad_len_count;
  END IF;

  SELECT COUNT(*) INTO v_dup_count
  FROM (
    SELECT
      c.idioma_id,
      pg_catalog.upper(pg_catalog.btrim(c.subnivel)) AS code_norm,
      pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) AS per_norm
    FROM public.cursos_idiomas_celex c
    GROUP BY 1, 2, 3
    HAVING COUNT(*) > 1
  ) dup;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Migración 09 bloqueada: existen % combinaciones duplicadas de (idioma_id, subnivel, semestre_periodo) en cursos_idiomas_celex.', v_dup_count;
  END IF;
END;
$$;

-- 1. Restricción estructural de unicidad (idioma + código + periodo) e infraestructura de serialización real
CREATE UNIQUE INDEX IF NOT EXISTS uq_cursos_idiomas_celex_idioma_codigo_periodo
  ON public.cursos_idiomas_celex (
    idioma_id,
    pg_catalog.upper(pg_catalog.btrim(subnivel)),
    pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(semestre_periodo), ''), '2026-2')))
  );

-- Tabla técnica interna de serialización por periodo:
-- Fuerza conflicto MVCC (40001) en REPEATABLE READ / SERIALIZABLE ante escrituras
-- concurrentes del mismo periodo y elimina write skew sin bloquear lecturas públicas.
CREATE TABLE IF NOT EXISTS public.cursos_periodo_concurrency_locks (
  periodo_key VARCHAR(20) PRIMARY KEY,
  lock_version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.cursos_periodo_concurrency_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cursos_periodo_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.cursos_periodo_concurrency_locks (periodo_key)
SELECT DISTINCT
  pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2')))
FROM public.cursos_idiomas_celex c
UNION
SELECT '2026-2'
ON CONFLICT (periodo_key) DO NOTHING;

-- 2. Helpers internos unificados (días, invocador real, ocupación exclusiva y renombrado legítimo)
CREATE OR REPLACE FUNCTION public._extract_normalized_days_jsonb(p_raw TEXT)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_arr JSONB;
  v_result JSONB := '[]'::jsonb;
  v_item TEXT;
  v_norm TEXT;
BEGIN
  IF p_raw IS NULL OR pg_catalog.btrim(p_raw) = '' THEN
    RETURN '[]'::jsonb;
  END IF;

  BEGIN
    v_arr := p_raw::jsonb;
  EXCEPTION WHEN others THEN
    RETURN '[]'::jsonb;
  END;

  IF pg_catalog.jsonb_typeof(v_arr) <> 'array' THEN
    RETURN '[]'::jsonb;
  END IF;

  FOR v_item IN SELECT pg_catalog.jsonb_array_elements_text(v_arr)
  LOOP
    v_norm := public._normalize_catalog_key(v_item);
    IF v_norm IN ('lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado') THEN
      IF NOT (v_result ? v_norm) THEN
        v_result := v_result || pg_catalog.to_jsonb(v_norm);
      END IF;
    ELSE
      RETURN '[]'::jsonb;
    END IF;
  END LOOP;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public._extract_normalized_days_jsonb(TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- Helper interno: parsea fechas en formato ISO (YYYY-MM-DD) o institucional heredado (DD/MM/YYYY)
CREATE OR REPLACE FUNCTION public._parse_course_date_safe(p_raw TEXT)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_clean TEXT := pg_catalog.btrim(COALESCE(p_raw, ''));
BEGIN
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;
  IF v_clean ~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN pg_catalog.to_date(v_clean, 'YYYY-MM-DD');
  END IF;
  IF v_clean ~ '^\d{2}/\d{2}/\d{4}$' THEN
    RETURN pg_catalog.to_date(v_clean, 'DD/MM/YYYY');
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._parse_course_date_safe(TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- OBS-M09-01 / OBS-M09-02: Captura autoritativa del invocador real mediante SECURITY INVOKER.
-- Se ejecuta SIEMPRE antes de trg_z_02 y del trigger de auditoría en cada fila actualizada,
-- sobreescribiendo cualquier intento de falsificación de variable de sesión por anon/authenticated.
CREATE OR REPLACE FUNCTION public._capture_course_write_invoker()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM pg_catalog.set_config(
    'sisae._course_update_invoker_is_definer',
    CASE WHEN current_user NOT IN ('anon', 'authenticated') THEN 'on' ELSE 'off' END,
    TRUE
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._capture_course_write_invoker() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_z_01_capture_course_write_invoker ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_z_01_capture_course_write_invoker
  BEFORE UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._capture_course_write_invoker();

-- OBS-M09-01: Helper unificado para detectar actualizaciones EXCLUSIVAS de `cupo_ocupado`.
-- Compara integralmente TODAS las columnas de OLD y NEW (vía JSONB del registro completo),
-- exceptuando únicamente `cupo_ocupado` y timestamps técnicos (`updated_at`, `fecha_actualizacion`),
-- y exigiendo invocador SECURITY DEFINER/propietario (compatible con RPCs de inscripción P1.4B).
CREATE OR REPLACE FUNCTION public._is_exclusive_course_occupancy_update(
  p_old public.cursos_idiomas_celex,
  p_new public.cursos_idiomas_celex
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT pg_catalog.current_setting('sisae._course_update_invoker_is_definer', TRUE) = 'on'
     AND (p_new.cupo_ocupado IS DISTINCT FROM p_old.cupo_ocupado)
     AND (
       (pg_catalog.to_jsonb(p_new) - ARRAY['cupo_ocupado', 'updated_at', 'fecha_actualizacion'])
       IS NOT DISTINCT FROM
       (pg_catalog.to_jsonb(p_old) - ARRAY['cupo_ocupado', 'updated_at', 'fecha_actualizacion'])
     );
$$;

REVOKE ALL ON FUNCTION public._is_exclusive_course_occupancy_update(public.cursos_idiomas_celex, public.cursos_idiomas_celex)
  FROM PUBLIC, anon, authenticated, service_role;

-- OBS-M09-02: Helper unificado para detectar sincronización LEGÍTIMA desde `rename_language_atomic()`.
-- No confía únicamente en la variable de sesión: exige simultáneamente:
--   1) invocador SECURITY DEFINER/propietario capturado por `trg_z_01_capture_course_write_invoker`,
--   2) bandera `sisae.allow_language_rename_sync = 'on'`,
--   3) cambio EXCLUSIVO de `idioma` (cero cambios en horario, docente, cupo, periodo, cuotas u otros campos),
--   4) `idioma_id` intacto y coincidencia exacta de `NEW.idioma` con `left(idiomas_celex.nombre, 60)`.
CREATE OR REPLACE FUNCTION public._is_legitimate_language_rename_sync_update(
  p_old public.cursos_idiomas_celex,
  p_new public.cursos_idiomas_celex
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT pg_catalog.current_setting('sisae._course_update_invoker_is_definer', TRUE) = 'on'
     AND pg_catalog.current_setting('sisae.allow_language_rename_sync', TRUE) = 'on'
     AND p_new.idioma_id IS NOT DISTINCT FROM p_old.idioma_id
     AND p_new.idioma IS DISTINCT FROM p_old.idioma
     AND (
       (pg_catalog.to_jsonb(p_new) - ARRAY['idioma', 'updated_at', 'fecha_actualizacion'])
       IS NOT DISTINCT FROM
       (pg_catalog.to_jsonb(p_old) - ARRAY['idioma', 'updated_at', 'fecha_actualizacion'])
     )
     AND EXISTS (
       SELECT 1
       FROM public.idiomas_celex ic
       WHERE ic.id = p_new.idioma_id
         AND pg_catalog.left(ic.nombre, 60) = p_new.idioma
     );
$$;

REVOKE ALL ON FUNCTION public._is_legitimate_language_rename_sync_update(public.cursos_idiomas_celex, public.cursos_idiomas_celex)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Trigger de integridad académica, asignación docente, códigos duplicados y empalmes
--    Orden alfabético garantizado en BEFORE INSERT/UPDATE:
--      1) trg_01_guard_course_occupancy_direct_write (SECURITY INVOKER, Mig 05)
--      2) trg_enforce_course_integrity_and_active_language (SECURITY DEFINER, Mig 05)
--      3) trg_z_01_capture_course_write_invoker (SECURITY INVOKER, Mig 09)
--      4) trg_z_02_validate_course_schedule_teacher_and_code (SECURITY DEFINER, Mig 09)
CREATE OR REPLACE FUNCTION public._validate_course_schedule_teacher_and_code()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_raw_period TEXT;
  v_period_key TEXT;
  v_old_period_key TEXT;
  v_lock_periods TEXT[];
  v_lock_period TEXT;
  v_lock_rows INT := 0;
  v_clean_code TEXT;
  v_clean_salon_norm TEXT;
  v_start_time TIME;
  v_end_time TIME;
  v_start_date DATE;
  v_end_date DATE;
  v_days_norm JSONB;
  v_clean_teacher_id VARCHAR(50);
  v_teacher_name VARCHAR(150);
  v_teacher_active BOOLEAN;
  v_teacher_langs_raw TEXT;
  v_teacher_langs JSONB;
  v_lang_compatible BOOLEAN := FALSE;
  v_conflict RECORD;
BEGIN
  -- OBS-M09-02: Permitir únicamente sincronización legítima de `rename_language_atomic()`
  IF TG_OP = 'UPDATE'
     AND public._is_legitimate_language_rename_sync_update(OLD, NEW) THEN
    RETURN NEW;
  END IF;

  -- OBS-M09-01: Permitir únicamente actualizaciones exclusivas de `cupo_ocupado` desde RPCs de inscripción
  IF TG_OP = 'UPDATE'
     AND public._is_exclusive_course_occupancy_update(OLD, NEW) THEN
    RETURN NEW;
  END IF;

  -- OBS-M09-03: Normalización sin truncamiento silencioso (rechazar longitudes inválidas)
  v_raw_period := pg_catalog.btrim(COALESCE(NEW.semestre_periodo, ''));
  v_period_key := pg_catalog.upper(CASE WHEN v_raw_period = '' THEN '2026-2' ELSE v_raw_period END);
  v_clean_code := pg_catalog.upper(pg_catalog.btrim(COALESCE(NEW.subnivel, '')));
  v_clean_salon_norm := public._normalize_catalog_key(COALESCE(NEW.salon, ''));

  IF pg_catalog.length(pg_catalog.btrim(COALESCE(NEW.nombre, ''))) < 3 THEN
    RAISE EXCEPTION 'El nombre del grupo es obligatorio (mínimo 3 caracteres).' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_clean_code) < 2 OR pg_catalog.length(v_clean_code) > 20 THEN
    RAISE EXCEPTION 'El código de grupo debe tener entre 2 y 20 caracteres válidos (sin truncamiento).'
      USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_period_key) < 4 OR pg_catalog.length(v_period_key) > 20 THEN
    RAISE EXCEPTION 'El periodo escolar debe tener entre 4 y 20 caracteres válidos (sin truncamiento).'
      USING ERRCODE = '22023';
  END IF;

  NEW.subnivel := v_clean_code;
  NEW.semestre_periodo := v_period_key;

  BEGIN
    v_start_time := NULLIF(pg_catalog.btrim(COALESCE(NEW.hora_inicio, '')), '')::time;
    v_end_time := NULLIF(pg_catalog.btrim(COALESCE(NEW.hora_fin, '')), '')::time;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'El horario del grupo tiene formato inválido (use HH:MM en 24 horas).'
      USING ERRCODE = '22023';
  END;

  IF v_start_time IS NULL OR v_end_time IS NULL OR v_end_time <= v_start_time THEN
    RAISE EXCEPTION 'El horario del grupo es inválido: la hora de término debe ser posterior a la hora de inicio.'
      USING ERRCODE = '22023';
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(NEW.fecha_inicio, '')), '') IS NOT NULL
     AND NULLIF(pg_catalog.btrim(COALESCE(NEW.fecha_fin, '')), '') IS NOT NULL THEN
    v_start_date := public._parse_course_date_safe(NEW.fecha_inicio);
    v_end_date := public._parse_course_date_safe(NEW.fecha_fin);
    IF v_start_date IS NULL OR v_end_date IS NULL THEN
      RAISE EXCEPTION 'Las fechas del grupo tienen formato inválido (use YYYY-MM-DD o DD/MM/YYYY).'
        USING ERRCODE = '22023';
    END IF;
    IF v_end_date < v_start_date THEN
      RAISE EXCEPTION 'Las fechas del grupo son inválidas: la fecha de fin no puede ser anterior a la fecha de inicio.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_days_norm := public._extract_normalized_days_jsonb(NEW.dias_json::text);
  IF pg_catalog.jsonb_array_length(v_days_norm) < 1 THEN
    RAISE EXCEPTION 'Debe especificar al menos un día de clase válido (Lunes a Sábado).'
      USING ERRCODE = '22023';
  END IF;

  -- OBS-M09-03: Orden ascendente determinista de bloqueos (evita AB-BA en cambios de periodo)
  -- y actualización de fila real en `cursos_periodo_concurrency_locks` para garantizar
  -- exclusión mutua real bajo READ COMMITTED, REPEATABLE READ y SERIALIZABLE.
  IF TG_OP = 'UPDATE' THEN
    v_old_period_key := pg_catalog.upper(
      CASE WHEN pg_catalog.btrim(COALESCE(OLD.semestre_periodo, '')) = ''
           THEN '2026-2'
           ELSE pg_catalog.btrim(OLD.semestre_periodo)
      END
    );
    IF v_old_period_key <> v_period_key THEN
      v_lock_periods := ARRAY[LEAST(v_old_period_key, v_period_key), GREATEST(v_old_period_key, v_period_key)];
    ELSE
      v_lock_periods := ARRAY[v_period_key];
    END IF;
  ELSE
    v_lock_periods := ARRAY[v_period_key];
  END IF;

  FOREACH v_lock_period IN ARRAY v_lock_periods
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('sisae_celex::course_period::' || v_lock_period)
    );

    INSERT INTO public.cursos_periodo_concurrency_locks (periodo_key)
    VALUES (v_lock_period)
    ON CONFLICT (periodo_key) DO NOTHING;

    UPDATE public.cursos_periodo_concurrency_locks
    SET lock_version = lock_version + 1,
        updated_at = NOW()
    WHERE periodo_key = v_lock_period;

    GET DIAGNOSTICS v_lock_rows = ROW_COUNT;
    IF v_lock_rows = 0 THEN
      RAISE EXCEPTION 'Conflicto de concurrencia al serializar el periodo "%": reintente en una nueva transacción.',
        v_lock_period
        USING ERRCODE = '40001';
    END IF;
  END LOOP;

  -- Validar unicidad de código de grupo por idioma en el mismo periodo (respaldada además por índice UNIQUE)
  IF EXISTS (
    SELECT 1
    FROM public.cursos_idiomas_celex c
    WHERE c.id <> NEW.id
      AND c.idioma_id = NEW.idioma_id
      AND pg_catalog.upper(pg_catalog.btrim(COALESCE(c.subnivel, ''))) = v_clean_code
      AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) = v_period_key
  ) THEN
    RAISE EXCEPTION 'Ya existe otro grupo registrado con el código "%" para el idioma "%" en el periodo "%".',
      v_clean_code, NEW.idioma, v_period_key
      USING ERRCODE = '23505';
  END IF;

  -- Validar docente asignado (si se proporcionó profesor_id)
  v_clean_teacher_id := NULLIF(pg_catalog.btrim(COALESCE(NEW.profesor_id, '')), '');
  IF v_clean_teacher_id IS NOT NULL THEN
    SELECT p.nombre_completo, p.activo, p.idiomas_json::text
      INTO v_teacher_name, v_teacher_active, v_teacher_langs_raw
    FROM public.profesores_celex p
    WHERE p.id = v_clean_teacher_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'El docente asignado (%) no existe en el directorio institucional.', v_clean_teacher_id
        USING ERRCODE = '22023';
    END IF;

    -- Exigir docente activo y compatible en altas, reasignación, cambio de idioma o reactivación
    IF TG_OP = 'INSERT'
       OR NEW.profesor_id IS DISTINCT FROM OLD.profesor_id
       OR NEW.idioma_id IS DISTINCT FROM OLD.idioma_id
       OR (NEW.activa IS TRUE AND OLD.activa IS DISTINCT FROM TRUE) THEN
      IF v_teacher_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'No es posible asignar al docente "%" porque se encuentra inactivo.', v_teacher_name
          USING ERRCODE = '22023';
      END IF;

      BEGIN
        v_teacher_langs := COALESCE(NULLIF(v_teacher_langs_raw, ''), '[]')::jsonb;
      EXCEPTION WHEN others THEN
        v_teacher_langs := '[]'::jsonb;
      END;

      IF pg_catalog.jsonb_typeof(v_teacher_langs) = 'array' THEN
        SELECT EXISTS (
          SELECT 1
          FROM pg_catalog.jsonb_array_elements_text(v_teacher_langs) AS lang_elem
          WHERE public._normalize_catalog_key(lang_elem) = public._normalize_catalog_key(NEW.idioma)
        ) INTO v_lang_compatible;
      END IF;

      IF NOT v_lang_compatible THEN
        RAISE EXCEPTION 'El docente "%" no tiene habilitado el idioma "%" en su perfil académico.',
          v_teacher_name, NEW.idioma
          USING ERRCODE = '22023';
      END IF;
    END IF;

    NEW.profesor_id := v_clean_teacher_id;
    NEW.profesor_nombre := pg_catalog.left(v_teacher_name, 150);
  ELSE
    NEW.profesor_id := NULL;
    NEW.profesor_nombre := NULL;
  END IF;

  -- Validar ausencia de empalmes de horario (docente y salón) entre grupos activos del mismo periodo
  IF NEW.activa IS TRUE THEN
    IF v_clean_teacher_id IS NOT NULL THEN
      SELECT c.id, c.subnivel, c.nombre
        INTO v_conflict
      FROM public.cursos_idiomas_celex c
      WHERE c.id <> NEW.id
        AND c.activa IS TRUE
        AND c.profesor_id = v_clean_teacher_id
        AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) = v_period_key
        AND c.hora_inicio::time < v_end_time
        AND v_start_time < c.hora_fin::time
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.jsonb_array_elements_text(public._extract_normalized_days_jsonb(c.dias_json::text)) AS d1
          JOIN pg_catalog.jsonb_array_elements_text(v_days_norm) AS d2 ON d1 = d2
        )
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Conflicto de horario docente: "%" ya tiene asignado el grupo % (%) en un horario traslapado.',
          v_teacher_name, v_conflict.subnivel, v_conflict.nombre
          USING ERRCODE = '23P01';
      END IF;
    END IF;

    IF v_clean_salon_norm <> '' THEN
      SELECT c.id, c.subnivel, c.nombre
        INTO v_conflict
      FROM public.cursos_idiomas_celex c
      WHERE c.id <> NEW.id
        AND c.activa IS TRUE
        AND public._normalize_catalog_key(COALESCE(c.salon, '')) = v_clean_salon_norm
        AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(c.semestre_periodo, '')), ''), '2026-2'))) = v_period_key
        AND c.hora_inicio::time < v_end_time
        AND v_start_time < c.hora_fin::time
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.jsonb_array_elements_text(public._extract_normalized_days_jsonb(c.dias_json::text)) AS d1
          JOIN pg_catalog.jsonb_array_elements_text(v_days_norm) AS d2 ON d1 = d2
        )
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION 'Conflicto de salón: el aula "%" ya se encuentra ocupada por el grupo % (%) en un horario traslapado.',
          NEW.salon, v_conflict.subnivel, v_conflict.nombre
          USING ERRCODE = '23P01';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._validate_course_schedule_teacher_and_code() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_z_02_validate_course_schedule_teacher_and_code ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_z_02_validate_course_schedule_teacher_and_code
  BEFORE INSERT OR UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._validate_course_schedule_teacher_and_code();

-- 4. Trigger de auditoría automática de servidor sobre `public.cursos_idiomas_celex` (fail-closed)
--    OBS-M09-01, OBS-M09-02 y OBS-M09-04: helpers unificados + cobertura total de campos editables.
CREATE OR REPLACE FUNCTION public._audit_cursos_idiomas_celex_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30);
  v_actor_label VARCHAR(150);
  v_changed_fields TEXT := '';
BEGIN
  -- Preservar ejecución limpia para migraciones/seeds sin sesión autenticada
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- OBS-M09-02: Omitir duplicado únicamente durante sincronización legítima de `rename_language_atomic()`
  IF TG_OP = 'UPDATE'
     AND public._is_legitimate_language_rename_sync_update(OLD, NEW) THEN
    RETURN NEW;
  END IF;

  -- OBS-M09-01: Omitir únicamente actualizaciones exclusivas de `cupo_ocupado` desde RPCs de inscripción
  IF TG_OP = 'UPDATE'
     AND public._is_exclusive_course_occupancy_update(OLD, NEW) THEN
    RETURN NEW;
  END IF;

  -- Fail-closed (OBS-M08-02): resolver rol autoritativo real sin defaults privilegiados
  v_role := public.current_user_role();
  IF v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: la sesión autenticada no cuenta con rol autorizado vigente (COORDINADOR o ADMIN) para modificar cursos_idiomas_celex.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    NULLIF(pg_catalog.btrim(sp.correo), ''),
    NULLIF(pg_catalog.btrim(u.email), ''),
    v_uid::text
  )
    INTO v_actor_label
  FROM auth.users u
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = u.id
  WHERE u.id = v_uid
  LIMIT 1;

  v_actor_label := COALESCE(v_actor_label, v_uid::text);

  IF TG_OP = 'INSERT' THEN
    PERFORM public._insert_server_audit_log(
      pg_catalog.left(v_actor_label, 120),
      v_role,
      'CATALOG_GROUP_CREATED',
      'Alta de grupo "' || NEW.nombre || '" (código ' || NEW.subnivel || ', idioma ' || NEW.idioma || ', periodo ' || COALESCE(NEW.semestre_periodo, '2026-2') || ', id ' || NEW.id || ').',
      'CELEX',
      'SUCCESS'
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.activa IS DISTINCT FROM OLD.activa THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        CASE WHEN NEW.activa THEN 'CATALOG_GROUP_ACTIVATED' ELSE 'CATALOG_GROUP_INACTIVATED' END,
        'Grupo "' || NEW.nombre || '" (' || NEW.subnivel || ', id ' || NEW.id || ') marcado como ' ||
          CASE WHEN NEW.activa THEN 'ACTIVO.' ELSE 'INACTIVO (solicitudes e inscripciones históricas conservadas).' END,
        'CELEX',
        CASE WHEN NEW.activa THEN 'SUCCESS' ELSE 'WARNING' END
      );
    END IF;

    IF NEW.profesor_id IS DISTINCT FROM OLD.profesor_id
       OR NEW.profesor_nombre IS DISTINCT FROM OLD.profesor_nombre THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        'CATALOG_GROUP_TEACHER_ASSIGNED',
        'Grupo "' || NEW.nombre || '" (' || NEW.subnivel || ', id ' || NEW.id || '): titular actualizado a ' ||
          COALESCE(NEW.profesor_nombre || ' (' || NEW.profesor_id || ')', 'Sin titular asignado') || '.',
        'CELEX',
        'INFO'
      );
    END IF;

    -- OBS-M09-04: Cobertura íntegra de todos los campos académicos editables
    IF NEW.nombre IS DISTINCT FROM OLD.nombre THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'nombre'; END IF;
    IF NEW.idioma_id IS DISTINCT FROM OLD.idioma_id THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'idioma_id'; END IF;
    IF NEW.idioma IS DISTINCT FROM OLD.idioma THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'idioma'; END IF;
    IF NEW.nivel IS DISTINCT FROM OLD.nivel THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'nivel'; END IF;
    IF NEW.subnivel IS DISTINCT FROM OLD.subnivel THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'subnivel'; END IF;
    IF NEW.modalidad IS DISTINCT FROM OLD.modalidad THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'modalidad'; END IF;
    IF NEW.semestre_periodo IS DISTINCT FROM OLD.semestre_periodo THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'semestre_periodo'; END IF;
    IF NEW.cupo_maximo IS DISTINCT FROM OLD.cupo_maximo THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'cupo_maximo'; END IF;
    IF NEW.salon IS DISTINCT FROM OLD.salon THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'salon'; END IF;
    IF NEW.dias_json::text IS DISTINCT FROM OLD.dias_json::text OR NEW.hora_inicio IS DISTINCT FROM OLD.hora_inicio OR NEW.hora_fin IS DISTINCT FROM OLD.hora_fin THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'horario';
    END IF;
    IF NEW.turno IS DISTINCT FROM OLD.turno THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'turno'; END IF;
    IF NEW.creditos_electiva IS DISTINCT FROM OLD.creditos_electiva THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'creditos_electiva'; END IF;
    IF NEW.costo_interno IS DISTINCT FROM OLD.costo_interno OR NEW.costo_externo IS DISTINCT FROM OLD.costo_externo THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'cuotas';
    END IF;
    IF NEW.fecha_inicio IS DISTINCT FROM OLD.fecha_inicio OR NEW.fecha_fin IS DISTINCT FROM OLD.fecha_fin THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'fechas';
    END IF;
    IF NEW.fecha_examen_diagnostico IS DISTINCT FROM OLD.fecha_examen_diagnostico THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'fecha_examen_diagnostico';
    END IF;
    IF NEW.descripcion IS DISTINCT FROM OLD.descripcion THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'descripcion'; END IF;
    IF NEW.requisitos IS DISTINCT FROM OLD.requisitos THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'requisitos'; END IF;
    IF NEW.imagen_url IS DISTINCT FROM OLD.imagen_url THEN v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'imagen_url'; END IF;

    IF v_changed_fields <> '' THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        'CATALOG_GROUP_UPDATED',
        'Actualización académica de grupo "' || NEW.nombre || '" (' || NEW.subnivel || ', id ' || NEW.id || '): campos [' || v_changed_fields || '].',
        'CELEX',
        'INFO'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._audit_cursos_idiomas_celex_changes() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_cursos_idiomas_celex_server_audit ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_cursos_idiomas_celex_server_audit
  AFTER INSERT OR UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._audit_cursos_idiomas_celex_changes();

-- 5. Garantías de invariantes de seguridad y mínimo privilegio
DO $$
BEGIN
  IF pg_catalog.has_column_privilege('authenticated', 'public.cursos_idiomas_celex', 'cupo_ocupado', 'INSERT')
     OR pg_catalog.has_column_privilege('authenticated', 'public.cursos_idiomas_celex', 'cupo_ocupado', 'UPDATE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 09: cupo_ocupado no debe ser editable por authenticated.';
  END IF;

  IF pg_catalog.has_table_privilege('authenticated', 'public.cursos_idiomas_celex', 'DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.profesores_celex', 'DELETE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 09: no se permite DELETE sobre cursos o docentes.';
  END IF;

  IF pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'correo', 'SELECT')
     OR pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'telefono', 'SELECT') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 09: correo/telefono docente no deben exponerse a anon.';
  END IF;

  IF pg_catalog.has_table_privilege('anon', 'public.cursos_periodo_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.cursos_periodo_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.cursos_periodo_concurrency_locks', 'SELECT') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 09: cursos_periodo_concurrency_locks debe ser estrictamente interna.';
  END IF;
END;
$$;

COMMIT;
