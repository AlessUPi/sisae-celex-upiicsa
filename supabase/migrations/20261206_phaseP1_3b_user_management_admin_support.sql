-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.3B / P1.3B.1 (MIGRACIÓN 06 DEFINITIVA):
-- SOPORTE TRANSACCIONAL, IDEMPOTENCIA ATÓMICA, RECONCILIACIÓN FAIL-CLOSED,
-- INVALIDACIÓN INMEDIATA DE ACCESS TOKENS Y REVALIDACIÓN INTERNA DE ACTOR ADMIN
-- ============================================================================
-- PRERREQUISITOS:
--   Ejecutar DESPUÉS de Migraciones 01, 02, 03, Paso 03B, Migración 04 y Migración 05.
--   NO ejecuta DROP TABLE, TRUNCATE ni eliminaciones físicas.
--   Conserva 100% de los registros existentes y mantiene alumnos_celex.password_hash
--   inaccesible para PUBLIC, anon y authenticated.
--   Todas las tablas y RPCs administrativas creadas aquí son exclusivas de
--   `service_role` (REVOKE ALL FROM PUBLIC, anon, authenticated).
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 1. Validar prerrequisitos estructurales
DO $$
DECLARE
  v_missing TEXT;
BEGIN
  SELECT pg_catalog.string_agg(req.tbl, ', ')
    INTO v_missing
  FROM (VALUES
    ('celex_user_roles'),
    ('celex_staff_profiles'),
    ('alumnos_celex'),
    ('profesores_celex'),
    ('idiomas_celex'),
    ('carreras_celex'),
    ('bitacora_auditoria_udi')
  ) AS req(tbl)
  WHERE pg_catalog.to_regclass('public.' || req.tbl) IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.3B incumplido: faltan tablas obligatorias (%).', v_missing;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'celex_user_roles'
      AND t.tgname = 'trg_guard_last_active_admin'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'Prerrequisito P1.3B incumplido: falta trg_guard_last_active_admin de Migración 04.';
  END IF;
END;
$$;

-- 2. Columna aditiva para invalidación inmediata en RLS/RPC de access tokens
--    emitidos antes de un restablecimiento de contraseña o desactivación (OBS-P1.3B-04).
--    No se concede SELECT a anon ni authenticated (uso interno en helpers SECURITY DEFINER).
ALTER TABLE public.celex_user_roles
  ADD COLUMN IF NOT EXISTS session_invalidated_at TIMESTAMPTZ;

-- 2B. Función interna pura que compara `iat` del JWT vigente contra `session_invalidated_at`.
--     - Si `p_invalidated_at` es NULL -> sesión vigente.
--     - Si existe claim numérico `iat` en `request.jwt.claims` -> exige `to_timestamp(iat) >= p_invalidated_at`.
--     - Si `iat` no está presente en contextos sintéticos SQL sin JWT completo -> permite (fail-closed sigue
--       aplicando por `is_active` y `banned_until`).
CREATE OR REPLACE FUNCTION public._is_current_jwt_session_valid(p_invalidated_at TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_raw_claims TEXT;
  v_iat_text TEXT;
  v_iat_epoch DOUBLE PRECISION;
BEGIN
  IF p_invalidated_at IS NULL THEN
    RETURN TRUE;
  END IF;

  v_raw_claims := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('request.jwt.claims', TRUE)), '');
  IF v_raw_claims IS NULL THEN
    RETURN TRUE;
  END IF;

  BEGIN
    v_iat_text := NULLIF(pg_catalog.btrim((v_raw_claims::jsonb ->> 'iat')), '');
    IF v_iat_text IS NULL THEN
      RETURN TRUE;
    END IF;
    v_iat_epoch := v_iat_text::double precision;
    RETURN pg_catalog.to_timestamp(v_iat_epoch) >= p_invalidated_at;
  EXCEPTION
    WHEN others THEN
      RETURN FALSE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public._is_current_jwt_session_valid(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- 2C. Actualizar helpers de identidad para exigir también vigencia de JWT respecto a `session_invalidated_at`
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
    AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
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
    AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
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
    AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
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
    (
      r.is_active
      AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE
      AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
    ) AS is_active,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN r.student_id ELSE NULL END AS student_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN r.teacher_id ELSE NULL END AS teacher_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN COALESCE(sp.nombre_completo, p.nombre_completo, a.nombre_completo, '')::VARCHAR(150)
      ELSE ''::VARCHAR(150)
    END AS nombre_completo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN COALESCE(sp.correo, p.correo, a.correo, '')::VARCHAR(120)
      ELSE ''::VARCHAR(120)
    END AS correo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN COALESCE(sp.telefono, p.telefono, a.telefono)::VARCHAR(50)
      ELSE NULL::VARCHAR(50)
    END AS telefono,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN COALESCE(sp.rfc, a.rfc)::VARCHAR(13)
      ELSE NULL::VARCHAR(13)
    END AS rfc,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN a.boleta ELSE NULL END AS boleta,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN a.carrera ELSE NULL END AS carrera,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN a.tipo_aspirante ELSE NULL END AS tipo_aspirante,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN sp.cargo ELSE NULL END AS cargo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN sp.area ELSE NULL END AS area,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN sp.extension ELSE NULL END AS extension,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > pg_catalog.now(), FALSE) = FALSE AND public._is_current_jwt_session_valid(r.session_invalidated_at) = TRUE
      THEN sp.horario_atencion ELSE NULL END AS horario_atencion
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

-- 3. Guarda interna obligatoria: revalida DENTRO de cada transacción SQL privilegiada
--    que el actor continúa siendo ADMIN activo y no bloqueado (OBS-P1.3B-03).
CREATE OR REPLACE FUNCTION public._assert_active_admin_actor(p_actor_auth_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30);
  v_is_active BOOLEAN;
  v_is_banned BOOLEAN;
BEGIN
  IF p_actor_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Actor administrativo requerido.' USING ERRCODE = '42501';
  END IF;

  SELECT
    r.role,
    r.is_active,
    COALESCE(u.banned_until > pg_catalog.now(), FALSE)
    INTO v_role, v_is_active, v_is_banned
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = p_actor_auth_user_id
  FOR SHARE OF r;

  IF NOT FOUND OR v_role IS DISTINCT FROM 'ADMIN' OR v_is_active IS DISTINCT FROM TRUE OR v_is_banned IS TRUE THEN
    RAISE EXCEPTION 'Acceso denegado: el actor ya no cuenta con rol ADMIN activo vigente.' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._assert_active_admin_actor(UUID) FROM PUBLIC, anon, authenticated;

-- 4. Tabla de idempotencia atómica (exclusiva service_role; nunca almacena contraseñas ni secretos)
CREATE TABLE IF NOT EXISTS public.admin_operation_idempotency (
  idempotency_key VARCHAR(128) PRIMARY KEY,
  actor_auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action VARCHAR(60) NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS',
  target_auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  response_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (pg_catalog.now() + INTERVAL '24 hours'),

  CONSTRAINT chk_admin_idempotency_status
    CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED')),
  CONSTRAINT chk_admin_idempotency_action
    CHECK (action IN ('CREATE_USER', 'UPDATE_USER', 'SET_USER_ACTIVE', 'RESET_USER_PASSWORD'))
);

CREATE INDEX IF NOT EXISTS idx_admin_op_idempotency_expires_at
  ON public.admin_operation_idempotency (expires_at);

ALTER TABLE public.admin_operation_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_operation_idempotency FROM PUBLIC, anon, authenticated;

-- 5. Cola de reconciliación fail-closed Auth <-> PostgreSQL (OBS-P1.3B-02 y OBS-P1.3B-03)
--    Conserva estado denegado cuando falla el bloqueo en Auth y permite completar la
--    sincronización sin reabrir jamás el acceso de una cuenta desactivada.
CREATE TABLE IF NOT EXISTS public.admin_auth_reconciliation_queue (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  target_auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operation VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  attempt_count INT NOT NULL DEFAULT 1,
  last_error_code VARCHAR(80),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  resolved_at TIMESTAMPTZ,

  CONSTRAINT chk_admin_recon_operation
    CHECK (operation IN (
      'BAN_AND_REVOKE_SESSIONS',
      'UNBAN_USER',
      'REVOKE_SESSIONS_ONLY',
      'DELETE_ORPHAN_AUTH_USER',
      'RESTORE_AUTH_EMAIL'
    )),
  CONSTRAINT chk_admin_recon_status
    CHECK (status IN ('PENDING', 'COMPLETED', 'SUPERSEDED'))
);

CREATE INDEX IF NOT EXISTS idx_admin_recon_status_created
  ON public.admin_auth_reconciliation_queue (status, created_at);

ALTER TABLE public.admin_auth_reconciliation_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_auth_reconciliation_queue FROM PUBLIC, anon, authenticated;

-- 6. Escritor atómico de auditoría administrativa con actor explícito (service_role)
CREATE OR REPLACE FUNCTION public.admin_record_user_audit_event(
  p_actor_auth_user_id UUID,
  p_actor_label VARCHAR(150),
  p_actor_role VARCHAR(50),
  p_accion VARCHAR(100),
  p_detalles TEXT,
  p_nivel_seguridad VARCHAR(20) DEFAULT 'INFO'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.bitacora_auditoria_udi (
    id,
    timestamp,
    usuario,
    rol,
    accion,
    ip_origen,
    detalles,
    modulo,
    nivel_seguridad,
    origen_evento,
    auth_user_id
  ) VALUES (
    'aud_' || pg_catalog.left(pg_catalog.replace(pg_catalog.gen_random_uuid()::TEXT, '-', ''), 18),
    pg_catalog.now(),
    pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_actor_label), ''), p_actor_auth_user_id::TEXT, 'ADMIN'), 150),
    pg_catalog.left(COALESCE(NULLIF(pg_catalog.btrim(p_actor_role), ''), 'ADMIN'), 50),
    pg_catalog.left(pg_catalog.btrim(COALESCE(p_accion, 'ADMIN_USER_EVENT')), 100),
    'edge-admin-user-management',
    pg_catalog.left(COALESCE(p_detalles, ''), 1000),
    'UDI_SEGURIDAD',
    CASE
      WHEN p_nivel_seguridad IN ('INFO', 'SUCCESS', 'WARNING', 'CRITICAL') THEN p_nivel_seguridad
      ELSE 'INFO'
    END,
    'SERVER_VERIFIED',
    p_actor_auth_user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_record_user_audit_event(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_user_audit_event(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR)
  TO service_role;

-- 7. RPC de reclamación atómica de clave de idempotencia (elimina TOCTOU en solicitudes simultáneas)
CREATE OR REPLACE FUNCTION public.admin_claim_idempotency_key(
  p_actor_auth_user_id UUID,
  p_idempotency_key VARCHAR(128),
  p_action VARCHAR(60),
  p_request_hash VARCHAR(64)
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_existing RECORD;
  v_clean_key VARCHAR(128);
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  v_clean_key := pg_catalog.btrim(COALESCE(p_idempotency_key, ''));
  IF pg_catalog.length(v_clean_key) < 4 THEN
    RAISE EXCEPTION 'Clave de idempotencia inválida.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.admin_operation_idempotency (
    idempotency_key,
    actor_auth_user_id,
    action,
    request_hash,
    status,
    response_payload
  ) VALUES (
    v_clean_key,
    p_actor_auth_user_id,
    p_action,
    p_request_hash,
    'IN_PROGRESS',
    '{}'::jsonb
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CLAIMED');
  END IF;

  SELECT *
    INTO v_existing
  FROM public.admin_operation_idempotency
  WHERE idempotency_key = v_clean_key
  FOR UPDATE;

  IF v_existing.request_hash IS DISTINCT FROM p_request_hash
     OR v_existing.action IS DISTINCT FROM p_action THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'CONFLICT_HASH');
  END IF;

  IF v_existing.status = 'COMPLETED' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'REPLAY_COMPLETED',
      'target_auth_user_id', v_existing.target_auth_user_id,
      'response_payload', v_existing.response_payload
    );
  END IF;

  IF v_existing.status = 'IN_PROGRESS' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'IN_PROGRESS');
  END IF;

  -- Estado FAILED previo: permitir reintento tomando nuevamente el lock atómico
  UPDATE public.admin_operation_idempotency
  SET status = 'IN_PROGRESS',
      actor_auth_user_id = p_actor_auth_user_id,
      updated_at = pg_catalog.now()
  WHERE idempotency_key = v_clean_key;

  RETURN pg_catalog.jsonb_build_object('outcome', 'CLAIMED');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_claim_idempotency_key(UUID, VARCHAR, VARCHAR, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_claim_idempotency_key(UUID, VARCHAR, VARCHAR, VARCHAR)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_complete_idempotency_key(
  p_idempotency_key VARCHAR(128),
  p_status VARCHAR(20),
  p_target_auth_user_id UUID DEFAULT NULL,
  p_response_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.admin_operation_idempotency
  SET status = p_status,
      target_auth_user_id = p_target_auth_user_id,
      response_payload = COALESCE(p_response_payload, '{}'::jsonb),
      updated_at = pg_catalog.now()
  WHERE idempotency_key = pg_catalog.btrim(COALESCE(p_idempotency_key, ''));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_complete_idempotency_key(VARCHAR, VARCHAR, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_complete_idempotency_key(VARCHAR, VARCHAR, UUID, JSONB)
  TO service_role;

-- 8. RPCs de reconciliación fail-closed (OBS-P1.3B-02)
CREATE OR REPLACE FUNCTION public.admin_enqueue_auth_reconciliation(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_operation VARCHAR(40),
  p_error_code VARCHAR(80) DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_id UUID;
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  INSERT INTO public.admin_auth_reconciliation_queue (
    target_auth_user_id,
    operation,
    status,
    requested_by,
    last_error_code,
    metadata
  ) VALUES (
    p_target_auth_user_id,
    p_operation,
    'PENDING',
    p_actor_auth_user_id,
    pg_catalog.left(COALESCE(p_error_code, 'AUTH_SYNC_FAILED'), 80),
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    'USER_AUTH_RECONCILIATION_PENDING',
    'Reconciliación fail-closed registrada (' || p_operation || ') para UID ' || p_target_auth_user_id::TEXT || '.',
    'WARNING'
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_enqueue_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR, VARCHAR, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_enqueue_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR, VARCHAR, JSONB)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_resolve_auth_reconciliation(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_reconciliation_id UUID,
  p_status VARCHAR(20) DEFAULT 'COMPLETED'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_op VARCHAR(40);
  v_target UUID;
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  UPDATE public.admin_auth_reconciliation_queue
  SET status = p_status,
      updated_at = pg_catalog.now(),
      resolved_at = pg_catalog.now()
  WHERE id = p_reconciliation_id
    AND status = 'PENDING'
  RETURNING operation, target_auth_user_id INTO v_op, v_target;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    'USER_AUTH_RECONCILIATION_COMPLETED',
    'Reconciliación ' || v_op || ' cerrada con estado ' || p_status || ' para UID ' || v_target::TEXT || '.',
    'SUCCESS'
  );

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR)
  TO service_role;

-- 9. RPC transaccional para alta o vinculación explícita de perfil + rol en PostgreSQL
CREATE OR REPLACE FUNCTION public.admin_create_user_profile_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_role VARCHAR(30),
  p_nombre_completo VARCHAR(150),
  p_correo VARCHAR(120),
  p_telefono VARCHAR(50) DEFAULT NULL,
  p_rfc VARCHAR(13) DEFAULT NULL,
  p_cargo VARCHAR(150) DEFAULT NULL,
  p_area VARCHAR(150) DEFAULT NULL,
  p_extension VARCHAR(30) DEFAULT NULL,
  p_horario_atencion VARCHAR(120) DEFAULT NULL,
  p_especialidad VARCHAR(200) DEFAULT NULL,
  p_idiomas_json JSONB DEFAULT NULL,
  p_certificaciones TEXT DEFAULT NULL,
  p_semblanza TEXT DEFAULT NULL,
  p_tipo_aspirante VARCHAR(30) DEFAULT NULL,
  p_boleta VARCHAR(30) DEFAULT NULL,
  p_carrera VARCHAR(120) DEFAULT NULL,
  p_semestre INT DEFAULT 1,
  p_turno VARCHAR(30) DEFAULT 'Matutino',
  p_link_existing_profile_id VARCHAR(50) DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_clean_role VARCHAR(30);
  v_clean_nombre VARCHAR(150);
  v_clean_correo VARCHAR(120);
  v_clean_rfc VARCHAR(13);
  v_clean_boleta VARCHAR(30);
  v_clean_link_id VARCHAR(50);
  v_student_id VARCHAR(50) := NULL;
  v_teacher_id VARCHAR(50) := NULL;
  v_linked_existing BOOLEAN := FALSE;
BEGIN
  -- Revalidar autorización del actor DENTRO de la transacción SQL (OBS-P1.3B-03)
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  v_clean_role := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_role, '')));
  IF v_clean_role NOT IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO', 'DOCENTE', 'ALUMNO') THEN
    RAISE EXCEPTION 'Rol institucional inválido (%).', v_clean_role USING ERRCODE = '22023';
  END IF;

  v_clean_nombre := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo debe tener al menos 3 caracteres.' USING ERRCODE = '22023';
  END IF;

  v_clean_correo := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo, '')));
  IF v_clean_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Formato de correo electrónico inválido.' USING ERRCODE = '22023';
  END IF;

  v_clean_rfc := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), '');
  v_clean_link_id := NULLIF(pg_catalog.btrim(COALESCE(p_link_existing_profile_id, '')), '');

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::admin_user_email::' || v_clean_correo));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::admin_user_uid::' || p_target_auth_user_id::TEXT));

  IF EXISTS (SELECT 1 FROM public.celex_user_roles WHERE auth_user_id = p_target_auth_user_id) THEN
    RAISE EXCEPTION 'La identidad de Supabase Auth ya cuenta con un rol asignado.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (SELECT 1 FROM public.celex_staff_profiles s WHERE pg_catalog.lower(s.correo) = v_clean_correo) THEN
    RAISE EXCEPTION 'El correo ya está registrado en celex_staff_profiles.' USING ERRCODE = '23505';
  END IF;

  IF v_clean_role IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO') THEN
    IF v_clean_link_id IS NOT NULL THEN
      RAISE EXCEPTION 'Los roles de personal no admiten vinculación a perfiles académicos.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo)
       OR EXISTS (SELECT 1 FROM public.alumnos_celex a WHERE pg_catalog.lower(a.correo) = v_clean_correo) THEN
      RAISE EXCEPTION 'El correo ya existe en un perfil docente o de alumno.' USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, v_clean_role, NULL, NULL, TRUE
    );

    INSERT INTO public.celex_staff_profiles (
      auth_user_id, nombre_completo, correo, telefono, rfc, cargo, area,
      extension, horario_atencion, origen, updated_by
    ) VALUES (
      p_target_auth_user_id,
      v_clean_nombre,
      v_clean_correo,
      NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      v_clean_rfc,
      NULLIF(pg_catalog.btrim(COALESCE(p_cargo, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_area, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_extension, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_horario_atencion, '')), ''),
      'GESTION_USUARIOS',
      p_actor_auth_user_id
    );

  ELSIF v_clean_role = 'DOCENTE' THEN
    IF v_clean_link_id IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::admin_teacher_id::' || v_clean_link_id));
      IF NOT EXISTS (SELECT 1 FROM public.profesores_celex WHERE id = v_clean_link_id) THEN
        RAISE EXCEPTION 'El perfil docente especificado para vinculación no existe.' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.celex_user_roles WHERE teacher_id = v_clean_link_id) THEN
        RAISE EXCEPTION 'El perfil docente especificado ya se encuentra vinculado a otra cuenta.' USING ERRCODE = '23505';
      END IF;
      IF EXISTS (SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo AND p.id <> v_clean_link_id)
         OR EXISTS (SELECT 1 FROM public.alumnos_celex a WHERE pg_catalog.lower(a.correo) = v_clean_correo) THEN
        RAISE EXCEPTION 'El correo ya pertenece a otro perfil institucional.' USING ERRCODE = '23505';
      END IF;

      UPDATE public.profesores_celex
      SET correo = v_clean_correo, activo = TRUE
      WHERE id = v_clean_link_id;

      v_teacher_id := v_clean_link_id;
      v_linked_existing := TRUE;
    ELSE
      IF EXISTS (SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo)
         OR EXISTS (SELECT 1 FROM public.alumnos_celex a WHERE pg_catalog.lower(a.correo) = v_clean_correo) THEN
        RAISE EXCEPTION 'Ya existe un perfil registrado con ese correo; requiere vinculación explícita o correo distinto.' USING ERRCODE = '23505';
      END IF;

      v_teacher_id := 'prof-' || pg_catalog.substr(pg_catalog.replace(p_target_auth_user_id::TEXT, '-', ''), 1, 16);

      INSERT INTO public.profesores_celex (
        id, nombre_completo, especialidad, idiomas_json, certificaciones,
        correo, telefono, semblanza, activo
      ) VALUES (
        v_teacher_id,
        v_clean_nombre,
        COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_especialidad, '')), ''), 'Docente de Lenguas Extranjeras CELEX'),
        COALESCE(p_idiomas_json, '["Inglés"]'::jsonb),
        COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_certificaciones, '')), ''), 'Certificación institucional CELEX'),
        v_clean_correo,
        NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
        NULLIF(pg_catalog.btrim(COALESCE(p_semblanza, '')), ''),
        TRUE
      );
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, 'DOCENTE', NULL, v_teacher_id, TRUE
    );

  ELSIF v_clean_role = 'ALUMNO' THEN
    IF v_clean_link_id IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::admin_student_id::' || v_clean_link_id));
      IF NOT EXISTS (SELECT 1 FROM public.alumnos_celex WHERE id = v_clean_link_id) THEN
        RAISE EXCEPTION 'El expediente de alumno especificado para vinculación no existe.' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.celex_user_roles WHERE student_id = v_clean_link_id) THEN
        RAISE EXCEPTION 'El expediente de alumno especificado ya se encuentra vinculado a otra cuenta.' USING ERRCODE = '23505';
      END IF;
      IF EXISTS (SELECT 1 FROM public.alumnos_celex a WHERE pg_catalog.lower(a.correo) = v_clean_correo AND a.id <> v_clean_link_id)
         OR EXISTS (SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo) THEN
        RAISE EXCEPTION 'El correo ya pertenece a otro perfil institucional.' USING ERRCODE = '23505';
      END IF;

      UPDATE public.alumnos_celex
      SET correo = v_clean_correo
      WHERE id = v_clean_link_id;

      v_student_id := v_clean_link_id;
      v_linked_existing := TRUE;
    ELSE
      IF v_clean_rfc IS NULL OR v_clean_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' THEN
        RAISE EXCEPTION 'RFC inválido para expediente de alumno.' USING ERRCODE = '22023';
      END IF;

      IF pg_catalog.upper(COALESCE(p_tipo_aspirante, 'INTERNO_IPN')) = 'INTERNO_IPN' THEN
        v_clean_boleta := pg_catalog.btrim(COALESCE(p_boleta, ''));
        IF v_clean_boleta !~ '^[0-9]{10}$' THEN
          RAISE EXCEPTION 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' USING ERRCODE = '22023';
        END IF;
      ELSE
        v_clean_boleta := v_clean_rfc;
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_boleta::' || pg_catalog.upper(v_clean_boleta)));
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_rfc::' || v_clean_rfc));

      IF EXISTS (
        SELECT 1 FROM public.alumnos_celex a
        WHERE pg_catalog.upper(pg_catalog.btrim(a.boleta)) = pg_catalog.upper(v_clean_boleta)
           OR pg_catalog.lower(pg_catalog.btrim(a.correo)) = v_clean_correo
           OR pg_catalog.upper(pg_catalog.btrim(a.rfc)) = v_clean_rfc
      ) OR EXISTS (
        SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo
      ) THEN
        RAISE EXCEPTION 'Ya existe un expediente con esa boleta, RFC o correo; requiere vinculación explícita o datos distintos.' USING ERRCODE = '23505';
      END IF;

      v_student_id := 'alu-' || pg_catalog.substr(pg_catalog.replace(p_target_auth_user_id::TEXT, '-', ''), 1, 16);

      INSERT INTO public.alumnos_celex (
        id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono,
        carrera, semestre, turno, creditos_acumulados, password_hash,
        fecha_registro, estado_administrativo
      ) VALUES (
        v_student_id,
        v_clean_boleta,
        v_clean_rfc,
        CASE WHEN pg_catalog.upper(COALESCE(p_tipo_aspirante, 'INTERNO_IPN')) = 'EXTERNO' THEN 'EXTERNO' ELSE 'INTERNO_IPN' END,
        v_clean_nombre,
        v_clean_correo,
        NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
        COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_carrera, '')), ''), 'Licenciatura en Ciencias de la Informática'),
        GREATEST(1, LEAST(COALESCE(p_semestre, 1), 12)),
        CASE WHEN COALESCE(p_turno, 'Matutino') IN ('Matutino', 'Vespertino', 'Sabatino', 'Mixto') THEN p_turno ELSE 'Matutino' END,
        0,
        NULL,
        CURRENT_DATE,
        'ACTIVO'
      );
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, 'ALUMNO', v_student_id, NULL, TRUE
    );
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    CASE WHEN v_linked_existing THEN 'USER_PROFILE_LINKED' ELSE 'USER_ACCOUNT_CREATED' END,
    'Cuenta ' || v_clean_correo || ' (' || v_clean_role || ', UID ' || p_target_auth_user_id::TEXT || ')' ||
      CASE WHEN v_linked_existing THEN ' vinculada explícitamente a perfil preexistente.' ELSE ' creada con perfil institucional.' END,
    'SUCCESS'
  );

  RETURN pg_catalog.jsonb_build_object(
    'auth_user_id', p_target_auth_user_id,
    'role', v_clean_role,
    'student_id', v_student_id,
    'teacher_id', v_teacher_id,
    'linked_existing', v_linked_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
) TO service_role;

-- 10. RPC transaccional para edición controlada (revalida actor + FOR UPDATE + concurrencia optimista)
CREATE OR REPLACE FUNCTION public.admin_update_user_profile_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_nombre_completo VARCHAR(150),
  p_correo VARCHAR(120),
  p_telefono VARCHAR(50) DEFAULT NULL,
  p_rfc VARCHAR(13) DEFAULT NULL,
  p_cargo VARCHAR(150) DEFAULT NULL,
  p_area VARCHAR(150) DEFAULT NULL,
  p_extension VARCHAR(30) DEFAULT NULL,
  p_horario_atencion VARCHAR(120) DEFAULT NULL,
  p_especialidad VARCHAR(200) DEFAULT NULL,
  p_idiomas_json JSONB DEFAULT NULL,
  p_certificaciones TEXT DEFAULT NULL,
  p_semblanza TEXT DEFAULT NULL,
  p_carrera VARCHAR(120) DEFAULT NULL,
  p_semestre INT DEFAULT NULL,
  p_turno VARCHAR(30) DEFAULT NULL,
  p_next_role VARCHAR(30) DEFAULT NULL,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_cur_role VARCHAR(30);
  v_student_id VARCHAR(50);
  v_teacher_id VARCHAR(50);
  v_cur_updated_at TIMESTAMPTZ;
  v_clean_nombre VARCHAR(150);
  v_clean_correo VARCHAR(120);
  v_clean_next_role VARCHAR(30);
  v_role_changed BOOLEAN := FALSE;
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  SELECT r.role, r.student_id, r.teacher_id, r.updated_at
    INTO v_cur_role, v_student_id, v_teacher_id, v_cur_updated_at
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = p_target_auth_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La cuenta objetivo no existe en celex_user_roles.' USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_cur_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el registro fue modificado por otra sesión.' USING ERRCODE = '40001';
  END IF;

  v_clean_nombre := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  v_clean_correo := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo, '')));
  IF pg_catalog.length(v_clean_nombre) < 3 OR v_clean_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Nombre completo o correo electrónico inválidos.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::admin_user_email::' || v_clean_correo));

  IF EXISTS (
    SELECT 1 FROM public.celex_staff_profiles s
    WHERE pg_catalog.lower(s.correo) = v_clean_correo AND s.auth_user_id <> p_target_auth_user_id
  ) OR EXISTS (
    SELECT 1 FROM public.profesores_celex p
    WHERE pg_catalog.lower(p.correo) = v_clean_correo AND (v_teacher_id IS NULL OR p.id <> v_teacher_id)
  ) OR EXISTS (
    SELECT 1 FROM public.alumnos_celex a
    WHERE pg_catalog.lower(a.correo) = v_clean_correo AND (v_student_id IS NULL OR a.id <> v_student_id)
  ) THEN
    RAISE EXCEPTION 'El correo electrónico ya pertenece a otra cuenta registrada.' USING ERRCODE = '23505';
  END IF;

  v_clean_next_role := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_next_role, ''))), '');
  IF v_clean_next_role IS NOT NULL AND v_clean_next_role <> v_cur_role THEN
    IF v_cur_role NOT IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO')
       OR v_clean_next_role NOT IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO') THEN
      RAISE EXCEPTION 'Transición de rol insegura bloqueada: no se permiten cambios entre roles académicos y de personal.' USING ERRCODE = '42501';
    END IF;

    UPDATE public.celex_user_roles
    SET role = v_clean_next_role, updated_at = pg_catalog.now()
    WHERE auth_user_id = p_target_auth_user_id;

    v_role_changed := TRUE;
    v_cur_role := v_clean_next_role;
  ELSE
    UPDATE public.celex_user_roles
    SET updated_at = pg_catalog.now()
    WHERE auth_user_id = p_target_auth_user_id;
  END IF;

  IF v_cur_role IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO') THEN
    UPDATE public.celex_staff_profiles
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      rfc = NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), ''),
      cargo = NULLIF(pg_catalog.btrim(COALESCE(p_cargo, '')), ''),
      area = NULLIF(pg_catalog.btrim(COALESCE(p_area, '')), ''),
      extension = NULLIF(pg_catalog.btrim(COALESCE(p_extension, '')), ''),
      horario_atencion = NULLIF(pg_catalog.btrim(COALESCE(p_horario_atencion, '')), ''),
      updated_at = pg_catalog.now(),
      updated_by = p_actor_auth_user_id
    WHERE auth_user_id = p_target_auth_user_id;

  ELSIF v_cur_role = 'DOCENTE' AND v_teacher_id IS NOT NULL THEN
    UPDATE public.profesores_celex
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      especialidad = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_especialidad, '')), ''), especialidad),
      idiomas_json = COALESCE(p_idiomas_json, idiomas_json),
      certificaciones = COALESCE(p_certificaciones, certificaciones),
      semblanza = COALESCE(p_semblanza, semblanza)
    WHERE id = v_teacher_id;

  ELSIF v_cur_role = 'ALUMNO' AND v_student_id IS NOT NULL THEN
    UPDATE public.alumnos_celex
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      rfc = COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), ''), rfc),
      carrera = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_carrera, '')), ''), carrera),
      semestre = COALESCE(GREATEST(1, LEAST(p_semestre, 12)), semestre),
      turno = CASE WHEN p_turno IN ('Matutino', 'Vespertino', 'Sabatino', 'Mixto') THEN p_turno ELSE turno END
    WHERE id = v_student_id;
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    CASE WHEN v_role_changed THEN 'USER_ROLE_CHANGED' ELSE 'USER_ACCOUNT_UPDATED' END,
    'Actualización autorizada de cuenta ' || v_clean_correo || ' (' || v_cur_role || ', UID ' || p_target_auth_user_id::TEXT || ').',
    'INFO'
  );

  RETURN pg_catalog.jsonb_build_object(
    'auth_user_id', p_target_auth_user_id,
    'role', v_cur_role,
    'role_changed', v_role_changed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
) TO service_role;

-- 11. RPC transaccional para activación/desactivación fail-closed (revalida actor + último ADMIN)
CREATE OR REPLACE FUNCTION public.admin_set_user_active_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_is_active BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30);
  v_teacher_id VARCHAR(50);
  v_prev_active BOOLEAN;
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  SELECT r.role, r.teacher_id, r.is_active
    INTO v_role, v_teacher_id, v_prev_active
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = p_target_auth_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La cuenta objetivo no existe en celex_user_roles.' USING ERRCODE = 'P0002';
  END IF;

  -- trg_guard_last_active_admin serializa mediante pg_advisory_xact_lock + FOR UPDATE OF r
  UPDATE public.celex_user_roles
  SET is_active = p_is_active,
      session_invalidated_at = CASE
        WHEN p_is_active = FALSE THEN pg_catalog.date_trunc('second', pg_catalog.now())
        ELSE session_invalidated_at
      END,
      updated_at = pg_catalog.now()
  WHERE auth_user_id = p_target_auth_user_id;

  IF v_role = 'DOCENTE' AND v_teacher_id IS NOT NULL THEN
    UPDATE public.profesores_celex
    SET activo = p_is_active
    WHERE id = v_teacher_id;
  END IF;

  -- Si se reactiva, marcar como SUPERSEDED cualquier tarea pendiente de ban
  IF p_is_active = TRUE THEN
    UPDATE public.admin_auth_reconciliation_queue
    SET status = 'SUPERSEDED',
        updated_at = pg_catalog.now(),
        resolved_at = pg_catalog.now()
    WHERE target_auth_user_id = p_target_auth_user_id
      AND operation = 'BAN_AND_REVOKE_SESSIONS'
      AND status = 'PENDING';
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    CASE WHEN p_is_active THEN 'USER_ACCOUNT_ACTIVATED' ELSE 'USER_ACCOUNT_INACTIVATED' END,
    'Cuenta UID ' || p_target_auth_user_id::TEXT || ' (' || v_role || ') ' ||
      CASE WHEN p_is_active THEN 'reactivada.' ELSE 'desactivada en modo fail-closed (historial preservado).' END ||
      CASE WHEN NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') IS NOT NULL
        THEN ' Motivo: ' || pg_catalog.left(pg_catalog.btrim(p_reason), 240)
        ELSE ''
      END,
    CASE WHEN p_is_active THEN 'SUCCESS' ELSE 'WARNING' END
  );

  RETURN pg_catalog.jsonb_build_object(
    'auth_user_id', p_target_auth_user_id,
    'role', v_role,
    'previous_active', v_prev_active,
    'is_active', p_is_active
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_active_atomic(UUID, VARCHAR, UUID, BOOLEAN, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_active_atomic(UUID, VARCHAR, UUID, BOOLEAN, TEXT)
  TO service_role;

-- 12. RPC transaccional de sello de invalidación de sesiones tras restablecimiento de contraseña (OBS-P1.3B-04)
CREATE OR REPLACE FUNCTION public.admin_mark_password_reset_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_target_email VARCHAR(150),
  p_refresh_tokens_revoked BOOLEAN DEFAULT TRUE
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30);
  v_cut_at TIMESTAMPTZ := pg_catalog.date_trunc('second', pg_catalog.now());
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  UPDATE public.celex_user_roles
  SET session_invalidated_at = v_cut_at,
      updated_at = pg_catalog.now()
  WHERE auth_user_id = p_target_auth_user_id
  RETURNING role INTO v_role;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La cuenta objetivo no existe en celex_user_roles.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    'USER_CREDENTIAL_RESET',
    'Restablecimiento administrativo de contraseña para ' || COALESCE(p_target_email, p_target_auth_user_id::TEXT) ||
      ' (' || v_role || ', UID ' || p_target_auth_user_id::TEXT || '). Access tokens anteriores a ' ||
      v_cut_at::TEXT || ' invalidados en RLS/RPC; revocación global de refresh tokens: ' ||
      CASE WHEN p_refresh_tokens_revoked THEN 'confirmada.' ELSE 'pendiente de reconciliación.' END,
    'WARNING'
  );

  RETURN v_cut_at;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_mark_password_reset_atomic(UUID, VARCHAR, UUID, VARCHAR, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mark_password_reset_atomic(UUID, VARCHAR, UUID, VARCHAR, BOOLEAN)
  TO service_role;

COMMIT;
