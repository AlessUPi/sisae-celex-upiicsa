-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- REVERSIÓN NO DESTRUCTIVA DEFINITIVA DE MIGRACIÓN 06 (FASE P1.3B / P1.3B.1)
-- ============================================================================
-- - Restaura exactamente las definiciones de Migración 04 para current_user_role(),
--   current_authenticated_student_id(), current_authenticated_teacher_id() y
--   get_my_authenticated_context().
-- - Elimina únicamente las tablas, columna aditiva y funciones introducidas por
--   la Migración 06.
-- - Conserva intactos los 201+ registros existentes, todas las tablas previas,
--   políticas RLS y trg_guard_last_active_admin.
-- ============================================================================

BEGIN;

-- 1. Restaurar helpers de Migración 04 (sin referencia a session_invalidated_at)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS VARCHAR(30)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.role
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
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
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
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
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
    AND r.role = 'DOCENTE'
    AND r.teacher_id IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_authenticated_teacher_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_authenticated_teacher_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_my_authenticated_context()
RETURNS TABLE (
  auth_user_id UUID,
  role VARCHAR(30),
  is_active BOOLEAN,
  student_id VARCHAR(50),
  teacher_id VARCHAR(50),
  nombre_completo VARCHAR(150),
  correo VARCHAR(120),
  telefono VARCHAR(50),
  rfc VARCHAR(13),
  boleta VARCHAR(30),
  carrera VARCHAR(120),
  tipo_aspirante VARCHAR(30),
  cargo VARCHAR(150),
  area VARCHAR(150),
  extension VARCHAR(30),
  horario_atencion VARCHAR(120)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    r.auth_user_id,
    r.role,
    (r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE) AS is_active,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN r.student_id ELSE NULL END AS student_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN r.teacher_id ELSE NULL END AS teacher_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
      THEN COALESCE(sp.nombre_completo, p.nombre_completo, a.nombre_completo, '')::VARCHAR(150)
      ELSE ''::VARCHAR(150)
    END AS nombre_completo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
      THEN COALESCE(sp.correo, p.correo, a.correo, '')::VARCHAR(120)
      ELSE ''::VARCHAR(120)
    END AS correo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
      THEN COALESCE(sp.telefono, p.telefono, a.telefono)::VARCHAR(50)
      ELSE NULL::VARCHAR(50)
    END AS telefono,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
      THEN COALESCE(sp.rfc, a.rfc)::VARCHAR(13)
      ELSE NULL::VARCHAR(13)
    END AS rfc,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN a.boleta ELSE NULL END AS boleta,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN a.carrera ELSE NULL END AS carrera,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN a.tipo_aspirante ELSE NULL END AS tipo_aspirante,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN sp.cargo ELSE NULL END AS cargo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN sp.area ELSE NULL END AS area,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN sp.extension ELSE NULL END AS extension,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE THEN sp.horario_atencion ELSE NULL END AS horario_atencion
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = r.auth_user_id
  LEFT JOIN public.profesores_celex p ON p.id = r.teacher_id
  LEFT JOIN public.alumnos_celex a ON a.id = r.student_id
  WHERE r.auth_user_id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_authenticated_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_authenticated_context() TO authenticated;

-- 2. Eliminar únicamente los objetos introducidos por Migración 06
DROP FUNCTION IF EXISTS public.admin_mark_password_reset_atomic(UUID, VARCHAR, UUID, VARCHAR, BOOLEAN);
DROP FUNCTION IF EXISTS public.admin_set_user_active_atomic(UUID, VARCHAR, UUID, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
);
DROP FUNCTION IF EXISTS public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
);
DROP FUNCTION IF EXISTS public.admin_resolve_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR);
DROP FUNCTION IF EXISTS public.admin_enqueue_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR, VARCHAR, JSONB);
DROP FUNCTION IF EXISTS public.admin_complete_idempotency_key(VARCHAR, VARCHAR, UUID, JSONB);
DROP FUNCTION IF EXISTS public.admin_claim_idempotency_key(UUID, VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS public.admin_record_user_audit_event(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR);
DROP FUNCTION IF EXISTS public._assert_active_admin_actor(UUID);
DROP FUNCTION IF EXISTS public._is_current_jwt_session_valid(TIMESTAMPTZ);

DROP TABLE IF EXISTS public.admin_auth_reconciliation_queue;
DROP TABLE IF EXISTS public.admin_operation_idempotency;

ALTER TABLE public.celex_user_roles
  DROP COLUMN IF EXISTS session_invalidated_at;

COMMIT;
