-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4C / P1.4C.1 — ROLLBACK NO DESTRUCTIVO DE MIGRACIÓN 11
-- ============================================================================
-- ESTRATEGIA DE RECUPERACIÓN OPERATIVA SEGURA:
--   1. Jamás elimina tablas ni columnas (`asistencias_celex`, `inscripciones_acreditadas`,
--      `historial_cambios_json`, `row_version`, `eval_version`, `mt_published_at`,
--      `fn_published_at`, `mt_observaciones_*`, `fn_observaciones_*`, `bitacora_auditoria_udi`),
--      conservando 100% de asistencias, evaluaciones, publicaciones, inscripciones y auditoría.
--   2. Revoca explícitamente a nivel TABLA y COLUMNA POR COLUMNA cualquier privilegio
--      inseguro sobre `asistencias_celex`, `inscripciones_acreditadas` y
--      `cursos_academic_concurrency_locks`: jamás reabre escrituras directas ni lectura
--      directa de borradores/calificaciones.
--   3. Jamás reabre acceso directo general a `bitacora_auditoria_udi` para COORDINADOR
--      ni lectura innecesaria de `asistencias_celex` para ADMINISTRATIVO.
--   4. Detecta automáticamente el modo:
--      - PRE_OPERATION (sin asistencias ni evaluaciones P1.4C): revoca EXECUTE
--        de los contratos P1.4C de escritura y lectura ampliada, restaurando
--        `get_scoped_academic_audit_history` a los 3 ámbitos de Migración 10.
--      - POST_OPERATION (ya existen asistencias o evaluaciones P1.4C): mantiene
--        desactivadas las escrituras P1.4C (fail-closed) y conserva intactos los
--        contratos de solo lectura seguros para no interrumpir resultados publicados
--        ni su auditoría.
--   5. Totalmente reversible reaplicando `20261207_phaseP1_4c_11_attendance_and_academic_evaluations.sql`.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_has_attendance BOOLEAN := FALSE;
  v_has_eval_ops BOOLEAN := FALSE;
  v_mode TEXT := 'PRE_OPERATION';
  v_col TEXT;
BEGIN
  IF pg_catalog.to_regclass('public.asistencias_celex') IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.asistencias_celex LIMIT 1) INTO v_has_attendance;
  END IF;

  IF pg_catalog.to_regclass('public.inscripciones_acreditadas') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.inscripciones_acreditadas i
      WHERE COALESCE(i.eval_version, 0) > 0
         OR i.mt_published_at IS NOT NULL
         OR i.fn_published_at IS NOT NULL
         OR i.mt_observaciones_draft IS NOT NULL
         OR i.fn_observaciones_draft IS NOT NULL
         OR i.mt_observaciones_published IS NOT NULL
         OR i.fn_observaciones_published IS NOT NULL
      LIMIT 1
    ) INTO v_has_eval_ops;
  END IF;

  IF v_has_attendance OR v_has_eval_ops THEN
    v_mode := 'POST_OPERATION';
  END IF;

  RAISE NOTICE 'Rollback Migración 11 (P1.4C.1) ejecutándose en modo: % (has_attendance=%, has_eval_ops=%)',
    v_mode, v_has_attendance, v_has_eval_ops;

  -- 1. Desactivar siempre de forma fail-closed las RPCs de escritura P1.4C
  IF pg_catalog.to_regprocedure('public.teacher_save_group_attendance_atomic(character varying,date,jsonb)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.teacher_save_group_attendance_atomic(VARCHAR, DATE, JSONB)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;

  IF pg_catalog.to_regprocedure('public.teacher_save_evaluation_draft_atomic(character varying,character varying,jsonb,text,integer)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.teacher_save_evaluation_draft_atomic(VARCHAR, VARCHAR, JSONB, TEXT, INT)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;

  IF pg_catalog.to_regprocedure('public.teacher_publish_evaluation_atomic(character varying,character varying,integer)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.teacher_publish_evaluation_atomic(VARCHAR, VARCHAR, INT)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;

  -- 2. Reafirmar explícitamente por TABLA y COLUMNA POR COLUMNA el cierre de escrituras
  --    directas y protección de borradores en las 3 tablas sensibles (P1.4C.1 §2)
  IF pg_catalog.to_regclass('public.asistencias_celex') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.asistencias_celex FROM PUBLIC, anon, authenticated;
    FOR v_col IN
      SELECT a.attname FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = 'public.asistencias_celex'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL (%I) ON TABLE public.asistencias_celex FROM PUBLIC, anon, authenticated;', v_col);
    END LOOP;
    GRANT SELECT (
      id, curso_id, inscripcion_id, profesor_id, updated_by_profesor_id,
      fecha, estatus, observaciones, historial_cambios_json, row_version,
      created_at, updated_at
    ) ON TABLE public.asistencias_celex TO authenticated;
  END IF;

  IF pg_catalog.to_regclass('public.inscripciones_acreditadas') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.inscripciones_acreditadas FROM PUBLIC, anon, authenticated;
    FOR v_col IN
      SELECT a.attname FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = 'public.inscripciones_acreditadas'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL (%I) ON TABLE public.inscripciones_acreditadas FROM PUBLIC, anon, authenticated;', v_col);
    END LOOP;
    GRANT SELECT (
      id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_curp, alumno_nombre,
      alumno_tipo, alumno_carrera, curso_id, curso_nombre, idioma, nivel, grupo,
      profesor_id, profesor_nombre, horario_texto, salon, fecha_inscripcion, estado,
      porcentaje_asistencia, numero_oportunidad,
      referencia_bancaria_validada, monto_pagado
    ) ON TABLE public.inscripciones_acreditadas TO authenticated;
  END IF;

  IF pg_catalog.to_regclass('public.cursos_academic_concurrency_locks') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.cursos_academic_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;
    FOR v_col IN
      SELECT a.attname FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = 'public.cursos_academic_concurrency_locks'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL (%I) ON TABLE public.cursos_academic_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;', v_col);
    END LOOP;
  END IF;

  -- Garantizar que permanecen eliminadas las políticas heredadas de escritura directa en asistencias_celex
  DROP POLICY IF EXISTS p_asistencias_teacher_insert ON public.asistencias_celex;
  DROP POLICY IF EXISTS p_asistencias_teacher_update ON public.asistencias_celex;

  -- 3. En PRE_OPERATION, revocar lectura ampliada M11 y restaurar get_scoped_academic_audit_history a Mig 10
  IF v_mode = 'PRE_OPERATION' THEN
    IF pg_catalog.to_regprocedure('public.get_teacher_course_attendance(character varying)') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_teacher_course_attendance(VARCHAR)
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;
    IF pg_catalog.to_regprocedure('public.get_own_student_attendance()') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_own_student_attendance()
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;
    IF pg_catalog.to_regprocedure('public.get_academic_attendance_supervision(character varying)') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_academic_attendance_supervision(VARCHAR)
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;
    IF pg_catalog.to_regprocedure('public.get_teacher_course_evaluations(character varying)') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_teacher_course_evaluations(VARCHAR)
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;
    IF pg_catalog.to_regprocedure('public.get_own_student_published_evaluations_v2()') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_own_student_published_evaluations_v2()
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;
    IF pg_catalog.to_regprocedure('public.get_academic_evaluations_supervision(character varying)') IS NOT NULL THEN
      REVOKE ALL ON FUNCTION public.get_academic_evaluations_supervision(VARCHAR)
        FROM PUBLIC, anon, authenticated, service_role;
    END IF;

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
    AS $fn$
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
        ORDER BY b."timestamp" DESC LIMIT v_lim;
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
        ORDER BY b."timestamp" DESC LIMIT v_lim;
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
        ORDER BY b."timestamp" DESC LIMIT v_lim;
        RETURN;
      END IF;
      RAISE EXCEPTION 'Ámbito de historial operativo inválido.' USING ERRCODE = '22023';
    END;
    $fn$;

    REVOKE ALL ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT)
      FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT)
      TO authenticated;
  END IF;

  -- 4. Reafirmar bitácora general exclusiva de ADMIN (jamás regresar privilegios a COORDINADOR)
  DROP POLICY IF EXISTS p_auditoria_select_coord_admin ON public.bitacora_auditoria_udi;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'bitacora_auditoria_udi'
      AND policyname = 'p_auditoria_select_admin_only'
  ) THEN
    CREATE POLICY p_auditoria_select_admin_only
      ON public.bitacora_auditoria_udi FOR SELECT TO authenticated
      USING (public.current_user_role() = 'ADMIN');
  END IF;
END;
$$;

COMMIT;
