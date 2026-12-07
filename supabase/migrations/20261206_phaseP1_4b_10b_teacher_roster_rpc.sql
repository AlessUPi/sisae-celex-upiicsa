-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4B.5 — MIGRACIÓN INCREMENTAL 10B:
-- CONTRATO COMPLETO Y SEGURO DE LISTA NOMINAL DOCENTE (`get_teacher_course_students`)
-- ============================================================================
-- INCIDENCIA RESUELTA: INC-P1.4B-005 (Lista nominal docente incompleta)
-- OBJETIVO:
--   1. Ampliar la RPC `public.get_teacher_course_students(p_curso_id VARCHAR(50))`
--      para devolver los campos académicos completos no sensibles requeridos por
--      la lista nominal docente y reutilizables en asistencia y evaluaciones MT/FN:
--      `enrollment_id`, `folio`, `student_id`, `boleta`, `nombre_completo`,
--      `tipo_aspirante`, `carrera`, `semestre`, `turno`, `curso_id`, `grupo`,
--      `estado`, `fecha_inscripcion` y `porcentaje_asistencia`.
--   2. Garantizar aislamiento estricto por grupo asignado al docente titular
--      vigente (`cursos_idiomas_celex.profesor_id = current_authenticated_teacher_id()`
--      y `current_user_role() = 'DOCENTE'`), respetando invalidación de sesiones
--      (`session_invalidated_at`), estado activo y suspensión.
--   3. Jamás exponer RFC, CURP, password_hash, documentos privados de Storage,
--      referencias bancarias ni montos de pago.
--   4. Conservar 100% intactos los datos existentes, CHI-B1-01, los 82 lugares
--      históricos, RLS, Storage y Migración 10 ya aplicada.
--   5. Compatible con usuario remoto `postgres` (sin ALTER TABLE sobre tablas
--      gestionadas por Supabase).
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Prerrequisitos estructurales (sin modificar tablas gestionadas)
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.inscripciones_acreditadas') IS NULL
     OR pg_catalog.to_regclass('public.alumnos_celex') IS NULL
     OR pg_catalog.to_regclass('public.cursos_idiomas_celex') IS NULL
     OR pg_catalog.to_regclass('public.celex_user_roles') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante para Migración 10B: faltan tablas académicas base.';
  END IF;
END;
$$;

-- 1. Reemplazar atómicamente la firma RETURNS TABLE de `get_teacher_course_students(VARCHAR)`
DROP FUNCTION IF EXISTS public.get_teacher_course_students(VARCHAR);

CREATE FUNCTION public.get_teacher_course_students(p_curso_id VARCHAR(50))
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  folio VARCHAR(40),
  student_id VARCHAR(50),
  boleta VARCHAR(30),
  nombre_completo VARCHAR(150),
  tipo_aspirante VARCHAR(30),
  carrera VARCHAR(120),
  semestre INT,
  turno VARCHAR(30),
  curso_id VARCHAR(50),
  grupo VARCHAR(30),
  estado VARCHAR(30),
  fecha_inscripcion VARCHAR(30),
  porcentaje_asistencia INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    i.id AS enrollment_id,
    i.folio,
    a.id AS student_id,
    COALESCE(NULLIF(pg_catalog.btrim(a.boleta), ''), i.alumno_boleta)::VARCHAR(30) AS boleta,
    COALESCE(NULLIF(pg_catalog.btrim(a.nombre_completo), ''), i.alumno_nombre)::VARCHAR(150) AS nombre_completo,
    COALESCE(NULLIF(pg_catalog.btrim(a.tipo_aspirante), ''), i.alumno_tipo)::VARCHAR(30) AS tipo_aspirante,
    COALESCE(NULLIF(pg_catalog.btrim(a.carrera), ''), i.alumno_carrera)::VARCHAR(120) AS carrera,
    a.semestre,
    a.turno,
    i.curso_id,
    COALESCE(NULLIF(pg_catalog.btrim(i.grupo), ''), c.subnivel)::VARCHAR(30) AS grupo,
    i.estado,
    i.fecha_inscripcion,
    COALESCE(i.porcentaje_asistencia, 0)::INT AS porcentaje_asistencia
  FROM public.inscripciones_acreditadas i
  JOIN public.cursos_idiomas_celex c ON c.id = i.curso_id
  JOIN public.alumnos_celex a ON a.id = i.alumno_id
  WHERE i.curso_id = pg_catalog.btrim(COALESCE(p_curso_id, ''))
    AND i.estado IS DISTINCT FROM 'CANCELADO'
    AND public.current_user_role() = 'DOCENTE'
    AND public.current_authenticated_teacher_id() IS NOT NULL
    AND c.profesor_id IS NOT NULL
    AND c.profesor_id = public.current_authenticated_teacher_id()
  ORDER BY
    COALESCE(NULLIF(pg_catalog.btrim(a.nombre_completo), ''), i.alumno_nombre) ASC,
    i.id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_teacher_course_students(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_teacher_course_students(VARCHAR) TO authenticated;

-- 2. Verificación intra-transacción de sobrecarga única y mínimo privilegio
DO $$
DECLARE
  v_overloads INT;
BEGIN
  SELECT COUNT(*) INTO v_overloads
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'get_teacher_course_students';

  IF v_overloads <> 1 THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10B: se esperaba 1 sobrecarga de get_teacher_course_students (detectadas: %).', v_overloads;
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public.get_teacher_course_students(varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_teacher_course_students(varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public.get_teacher_course_students(varchar)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.get_teacher_course_students(varchar)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10B: matriz EXECUTE incorrecta para get_teacher_course_students.';
  END IF;
END;
$$;

COMMIT;
