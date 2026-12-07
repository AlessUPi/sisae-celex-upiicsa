-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.3B (MIGRACIÓN 06B — DOCUMENTACIÓN Y MÍNIMO PRIVILEGIO DE service_role)
-- ============================================================================
-- OBJETIVO:
--   1. Versionar y documentar formalmente el permiso SELECT concedido manualmente
--      a `service_role` sobre `public.admin_auth_reconciliation_queue`, necesario
--      para que la Edge Function `admin-user-management` consulte reconciliaciones
--      pendientes (`listPendingReconciliations`), revocando cualquier permiso de
--      escritura directa (las escrituras ocurren exclusivamente vía RPCs
--      `SECURITY DEFINER` con revalidación interna de actor ADMIN).
--   2. Aplicar principio de mínimo privilegio a `service_role` sobre los objetos
--      de la Fase P1.3B:
--      - `admin_operation_idempotency`: cero acceso directo de tabla (solo RPCs).
--      - `admin_auth_reconciliation_queue`: únicamente `SELECT` (mutaciones solo RPCs).
--      - `celex_user_roles`, `celex_staff_profiles`, `profesores_celex`,
--        `bitacora_auditoria_udi`: únicamente `SELECT` directo (todas las mutaciones
--        y escritura de auditoría fluyen exclusivamente por RPCs `SECURITY DEFINER`,
--        impidiendo borrado/alteración de bitácora o bypass de `_assert_active_admin_actor`).
--      - `alumnos_celex`: únicamente `SELECT` por lista explícita de columnas NO
--        sensibles (excluye `password_hash` incluso para `service_role`).
--      - `idiomas_celex` y `carreras_celex`: garantiza `SELECT` para lectura de
--        catálogos activos en el directorio administrativo.
--      - Helpers internos `_assert_active_admin_actor(UUID)` y
--        `_is_current_jwt_session_valid(TIMESTAMPTZ)`: revoca `EXECUTE` a
--        `service_role` (solo invocables internamente desde funciones `SECURITY DEFINER`).
--      - Reafirma `EXECUTE` exclusivo para `service_role` en las 9 RPCs operativas
--        de Migración 06 y cero acceso para `PUBLIC`, `anon` y `authenticated`.
-- PRERREQUISITOS:
--   Ejecutar DESPUÉS de Migración 06 (`20261206_phaseP1_3b_user_management_admin_support.sql`).
--   Idempotente y 100% no destructiva (no altera filas ni definiciones de tablas).
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Verificar prerrequisitos de Migración 06
DO $$
BEGIN
  IF to_regclass('public.admin_auth_reconciliation_queue') IS NULL
     OR to_regclass('public.admin_operation_idempotency') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: ejecute Migración 06 antes de Migración 06B.';
  END IF;
END;
$$;

-- 1. Cola de reconciliación fail-closed:
--    Documenta el GRANT SELECT requerido por `admin-user-management` y revoca
--    explícitamente INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER a `service_role`.
REVOKE ALL ON TABLE public.admin_auth_reconciliation_queue
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.admin_auth_reconciliation_queue
  TO service_role;

-- 2. Tabla de idempotencia atómica:
--    Cero acceso directo de tabla (ni siquiera para `service_role`);
--    toda interacción ocurre a través de `admin_claim_idempotency_key` y
--    `admin_complete_idempotency_key` (`SECURITY DEFINER`).
REVOKE ALL ON TABLE public.admin_operation_idempotency
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Tablas núcleo de identidad, perfiles y auditoría leídas por `admin-user-management`:
--    Mínimo privilegio `SELECT` para `service_role` (mutaciones obligatoriamente vía RPCs
--    `SECURITY DEFINER` que validan `_assert_active_admin_actor`, `trg_guard_last_active_admin`
--    y auditoría inmutable).
REVOKE ALL ON TABLE public.celex_user_roles FROM service_role;
GRANT SELECT ON TABLE public.celex_user_roles TO service_role;

REVOKE ALL ON TABLE public.celex_staff_profiles FROM service_role;
GRANT SELECT ON TABLE public.celex_staff_profiles TO service_role;

REVOKE ALL ON TABLE public.profesores_celex FROM service_role;
GRANT SELECT ON TABLE public.profesores_celex TO service_role;

REVOKE ALL ON TABLE public.bitacora_auditoria_udi FROM service_role;
GRANT SELECT ON TABLE public.bitacora_auditoria_udi TO service_role;

-- 4. Expedientes de alumnos (`alumnos_celex`):
--    `SELECT` por lista explícita de columnas no sensibles para `service_role`,
--    excluyendo `password_hash` incluso del rol de servicio.
REVOKE ALL ON TABLE public.alumnos_celex FROM service_role;
GRANT SELECT (
  id,
  boleta,
  rfc,
  curp,
  tipo_aspirante,
  nombre_completo,
  correo,
  telefono,
  carrera,
  semestre,
  turno,
  creditos_acumulados,
  fecha_registro,
  estado_administrativo,
  motivo_estado,
  fecha_actualizacion_estado,
  historial_estados_json
) ON TABLE public.alumnos_celex TO service_role;

-- Garantía defensiva adicional sobre columna heredada `password_hash`
REVOKE ALL (password_hash) ON TABLE public.alumnos_celex
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. Catálogos consultados en modo lectura por `admin-user-management`:
--    Garantizar `SELECT` para `service_role` (sin alterar otros permisos de fases posteriores).
GRANT SELECT ON TABLE public.idiomas_celex TO service_role;
GRANT SELECT ON TABLE public.carreras_celex TO service_role;

-- 6. Helpers internos de Migración 06:
--    Nunca se invocan directamente desde la Edge Function; solo internamente por
--    funciones `SECURITY DEFINER` propiedad del owner.
REVOKE ALL ON FUNCTION public._assert_active_admin_actor(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._is_current_jwt_session_valid(TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role;

-- 7. Reafirmación explícita de la superficie mínima de RPCs de Migración 06 para `service_role`
REVOKE ALL ON FUNCTION public.admin_record_user_audit_event(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_user_audit_event(UUID, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_claim_idempotency_key(UUID, VARCHAR, VARCHAR, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_claim_idempotency_key(UUID, VARCHAR, VARCHAR, VARCHAR)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_complete_idempotency_key(VARCHAR, VARCHAR, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_complete_idempotency_key(VARCHAR, VARCHAR, UUID, JSONB)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_enqueue_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR, VARCHAR, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_enqueue_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR, VARCHAR, JSONB)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_resolve_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_auth_reconciliation(UUID, VARCHAR, UUID, VARCHAR)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_user_active_atomic(UUID, VARCHAR, UUID, BOOLEAN, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_active_atomic(UUID, VARCHAR, UUID, BOOLEAN, TEXT)
  TO service_role;

REVOKE ALL ON FUNCTION public.admin_mark_password_reset_atomic(UUID, VARCHAR, UUID, VARCHAR, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mark_password_reset_atomic(UUID, VARCHAR, UUID, VARCHAR, BOOLEAN)
  TO service_role;

COMMIT;
