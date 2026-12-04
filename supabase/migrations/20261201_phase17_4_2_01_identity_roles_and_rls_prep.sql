-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE 17.4.2.2-A.2 (PASO 1): IDENTIDAD AUTORIZADA Y ROLES (CERO VENTANA EXPUESTA)
-- ============================================================================
-- DISEÑO DE TRANSICIÓN SEGURA (C05):
--   - Este paso NO agrega columnas nuevas a las 6 tablas originales (que aún
--     podrían tener permisos heredados previos al Paso 3).
--   - Crea únicamente public.celex_user_roles (con RLS habilitada y REVOKE ALL
--     en la misma transacción) y las funciones auxiliares de identidad y perfil.
--   - Todas las columnas incrementales sobre las 6 tablas originales se añaden
--     en el Paso 3 DESPUÉS de REVOKE ALL + ENABLE ROW LEVEL SECURITY.
--
-- VALIDACIÓN ESTRUCTURAL (C02):
--   - Verifica existencia exacta de las 6 tablas base y sus columnas clave sin
--     depender de comparaciones ambiguas con LIKE.
-- ============================================================================

BEGIN;

-- 1. Validación estructural exacta de tablas y columnas críticas del esquema base (C02)
DO $$
DECLARE
  v_missing_cols TEXT;
BEGIN
  SELECT pg_catalog.string_agg(req.tbl || '.' || req.col, ', ')
    INTO v_missing_cols
  FROM (VALUES
    ('alumnos_celex', 'id'),
    ('alumnos_celex', 'boleta'),
    ('alumnos_celex', 'rfc'),
    ('alumnos_celex', 'tipo_aspirante'),
    ('alumnos_celex', 'nombre_completo'),
    ('alumnos_celex', 'correo'),
    ('profesores_celex', 'id'),
    ('profesores_celex', 'nombre_completo'),
    ('cursos_idiomas_celex', 'id'),
    ('cursos_idiomas_celex', 'activa'),
    ('cursos_idiomas_celex', 'cupo_maximo'),
    ('cursos_idiomas_celex', 'cupo_ocupado'),
    ('cursos_idiomas_celex', 'costo_interno'),
    ('cursos_idiomas_celex', 'costo_externo'),
    ('solicitudes_preregistro', 'id'),
    ('solicitudes_preregistro', 'folio'),
    ('solicitudes_preregistro', 'identificador'),
    ('solicitudes_preregistro', 'estado'),
    ('inscripciones_acreditadas', 'id'),
    ('inscripciones_acreditadas', 'alumno_id'),
    ('inscripciones_acreditadas', 'curso_id'),
    ('inscripciones_acreditadas', 'estado'),
    ('bitacora_auditoria_udi', 'id'),
    ('bitacora_auditoria_udi', 'accion')
  ) AS req(tbl, col)
  WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = req.tbl
      AND c.column_name = req.col
  );

  IF v_missing_cols IS NOT NULL THEN
    RAISE EXCEPTION 'Esquema base incompatible (C02): faltan columnas obligatorias: %', v_missing_cols;
  END IF;
END;
$$;

-- 2. Tabla central de identidad y roles (protegida con RLS desde su creación)
CREATE TABLE IF NOT EXISTS public.celex_user_roles (
  auth_user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role VARCHAR(30) NOT NULL,
  student_id VARCHAR(50) UNIQUE REFERENCES public.alumnos_celex(id) ON DELETE RESTRICT,
  teacher_id VARCHAR(50) UNIQUE REFERENCES public.profesores_celex(id) ON DELETE RESTRICT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_celex_user_roles_valid_role
    CHECK (role IN ('ALUMNO', 'DOCENTE', 'ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')),
  CONSTRAINT chk_celex_user_roles_exclusive_link
    CHECK (
      (role = 'ALUMNO' AND student_id IS NOT NULL AND teacher_id IS NULL)
      OR (role = 'DOCENTE' AND teacher_id IS NOT NULL AND student_id IS NULL)
      OR (role IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN') AND student_id IS NULL AND teacher_id IS NULL)
    )
);

-- Reconciliación estructural exacta (sin LIKE ambiguo: C02)
DO $$
DECLARE
  v_has_pk BOOLEAN;
  v_has_uq_student BOOLEAN;
  v_has_uq_teacher BOOLEAN;
BEGIN
  ALTER TABLE public.celex_user_roles DROP CONSTRAINT IF EXISTS chk_celex_user_roles_student_link;
  ALTER TABLE public.celex_user_roles DROP CONSTRAINT IF EXISTS chk_celex_user_roles_teacher_link;
  ALTER TABLE public.celex_user_roles DROP CONSTRAINT IF EXISTS chk_celex_user_roles_valid_role;
  ALTER TABLE public.celex_user_roles DROP CONSTRAINT IF EXISTS chk_celex_user_roles_exclusive_link;

  ALTER TABLE public.celex_user_roles
    ADD CONSTRAINT chk_celex_user_roles_valid_role
    CHECK (role IN ('ALUMNO', 'DOCENTE', 'ADMINISTRATIVO', 'COORDINADOR', 'ADMIN'));

  ALTER TABLE public.celex_user_roles
    ADD CONSTRAINT chk_celex_user_roles_exclusive_link
    CHECK (
      (role = 'ALUMNO' AND student_id IS NOT NULL AND teacher_id IS NULL)
      OR (role = 'DOCENTE' AND teacher_id IS NOT NULL AND student_id IS NULL)
      OR (role IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN') AND student_id IS NULL AND teacher_id IS NULL)
    );

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.celex_user_roles'::regclass AND contype = 'p'
  ) INTO v_has_pk;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.celex_user_roles'::regclass AND contype = 'u'
      AND pg_catalog.pg_get_constraintdef(oid) = 'UNIQUE (student_id)'
  ) INTO v_has_uq_student;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.celex_user_roles'::regclass AND contype = 'u'
      AND pg_catalog.pg_get_constraintdef(oid) = 'UNIQUE (teacher_id)'
  ) INTO v_has_uq_teacher;

  IF NOT (v_has_pk AND v_has_uq_student AND v_has_uq_teacher) THEN
    RAISE EXCEPTION 'Inconsistencia estructural en celex_user_roles: faltan claves PK/UNIQUE obligatorias.';
  END IF;
END;
$$;

ALTER TABLE public.celex_user_roles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.celex_user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT (auth_user_id, role, student_id, teacher_id, is_active, created_at, updated_at)
  ON public.celex_user_roles TO authenticated;

DROP POLICY IF EXISTS p_celex_user_roles_select_own ON public.celex_user_roles;
CREATE POLICY p_celex_user_roles_select_own
  ON public.celex_user_roles
  FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

-- 3. Funciones auxiliares de identidad (fuente única celex_user_roles, search_path exacto)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS VARCHAR(30)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.role
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_authenticated_student_id()
RETURNS VARCHAR(50)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.student_id
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND r.role = 'ALUMNO'
    AND r.student_id IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_authenticated_student_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_authenticated_student_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_authenticated_teacher_id()
RETURNS VARCHAR(50)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.teacher_id
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND r.role = 'DOCENTE'
    AND r.teacher_id IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_authenticated_teacher_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_authenticated_teacher_id() TO authenticated;

-- 4. RPC de perfil seguro del alumno (excluye password_hash)
CREATE OR REPLACE FUNCTION public.get_own_student_profile()
RETURNS TABLE (
  id VARCHAR(50),
  boleta VARCHAR(30),
  rfc VARCHAR(13),
  curp VARCHAR(18),
  tipo_aspirante VARCHAR(30),
  nombre_completo VARCHAR(150),
  correo_contacto VARCHAR(100),
  telefono VARCHAR(50),
  carrera VARCHAR(120),
  semestre INT,
  turno VARCHAR(30),
  creditos_acumulados INT,
  fecha_registro DATE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    a.id,
    a.boleta,
    a.rfc,
    a.curp,
    a.tipo_aspirante,
    a.nombre_completo,
    a.correo AS correo_contacto,
    a.telefono,
    a.carrera,
    a.semestre,
    a.turno,
    a.creditos_acumulados,
    a.fecha_registro
  FROM public.alumnos_celex a
  WHERE a.id = public.current_authenticated_student_id()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_own_student_profile() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_own_student_profile() TO authenticated;

COMMIT;
