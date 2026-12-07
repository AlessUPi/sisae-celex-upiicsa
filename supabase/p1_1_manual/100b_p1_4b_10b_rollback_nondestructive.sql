-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- ROLLBACK 100B NO DESTRUCTIVO DE MIGRACIÓN 10B (FASE P1.4B.5)
-- ============================================================================
-- Restaura exactamente la firma y definición previa de Migración 03 para
-- `public.get_teacher_course_students(VARCHAR)` sin modificar tablas ni datos.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.get_teacher_course_students(VARCHAR);

CREATE FUNCTION public.get_teacher_course_students(p_curso_id VARCHAR(50))
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  student_id VARCHAR(50),
  boleta VARCHAR(30),
  nombre_completo VARCHAR(150),
  carrera VARCHAR(120),
  semestre INT,
  turno VARCHAR(30),
  grupo VARCHAR(30),
  estado VARCHAR(30),
  porcentaje_asistencia INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    i.id AS enrollment_id, a.id AS student_id, a.boleta, a.nombre_completo,
    a.carrera, a.semestre, a.turno, i.grupo, i.estado, i.porcentaje_asistencia
  FROM public.inscripciones_acreditadas i
  JOIN public.alumnos_celex a ON a.id = i.alumno_id
  WHERE i.curso_id = p_curso_id
    AND i.estado IS DISTINCT FROM 'CANCELADO'
    AND i.profesor_id IS NOT NULL
    AND i.profesor_id = public.current_authenticated_teacher_id();
$$;

REVOKE ALL ON FUNCTION public.get_teacher_course_students(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_teacher_course_students(VARCHAR) TO authenticated;

COMMIT;
