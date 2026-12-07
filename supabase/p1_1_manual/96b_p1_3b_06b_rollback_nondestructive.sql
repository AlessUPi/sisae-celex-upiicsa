-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- REVERSIÓN NO DESTRUCTIVA DE MIGRACIÓN 06B (RESTAURACIÓN DE GRANTS service_role)
-- ============================================================================
-- Restaura los privilegios previos de `service_role` sobre las tablas de P1.3B
-- conservando intactos el `SELECT` requerido sobre `admin_auth_reconciliation_queue`,
-- las políticas RLS y el bloqueo total a `PUBLIC`, `anon` y `authenticated`.
-- ============================================================================

BEGIN;

GRANT SELECT ON TABLE public.admin_auth_reconciliation_queue TO service_role;
GRANT ALL ON TABLE public.celex_user_roles TO service_role;
GRANT ALL ON TABLE public.celex_staff_profiles TO service_role;
GRANT ALL ON TABLE public.profesores_celex TO service_role;
GRANT ALL ON TABLE public.alumnos_celex TO service_role;
GRANT ALL ON TABLE public.bitacora_auditoria_udi TO service_role;
GRANT EXECUTE ON FUNCTION public._assert_active_admin_actor(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public._is_current_jwt_session_valid(TIMESTAMPTZ) TO service_role;

COMMIT;
