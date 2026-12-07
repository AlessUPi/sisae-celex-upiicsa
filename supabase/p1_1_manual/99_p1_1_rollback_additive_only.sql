-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1: SCRIPT DE REVERSIÓN SELECTIVA DE OBJETOS ADITIVOS (REFERENCIA)
-- ============================================================================
-- IMPORTANTE:
--   - NO ejecutar automáticamente. Usar solo ante incidente grave en P1.1.
--   - JAMÁS elimina las 6 tablas académicas originales ni borra usuarios de auth.users.
--   - Si se requiere volver exactamente al estado previo a P1.1, restaurar el
--     respaldo lógico verificado siguiendo el procedimiento de restauración.
-- ============================================================================

BEGIN;

-- 1. Revertir objetos aditivos de Migración 05
DROP POLICY IF EXISTS p_cursos_coord_admin_insert ON public.cursos_idiomas_celex;
DROP POLICY IF EXISTS p_cursos_coord_admin_update ON public.cursos_idiomas_celex;
REVOKE INSERT, UPDATE ON public.cursos_idiomas_celex FROM authenticated;

DROP TABLE IF EXISTS public.anuncios_celex;
DROP TABLE IF EXISTS public.notificaciones_celex;
DROP TABLE IF EXISTS public.asistencias_celex;
DROP TABLE IF EXISTS public.carreras_celex;
DROP TABLE IF EXISTS public.idiomas_celex;

-- 2. Revertir funciones y trigger de Migración 04 (conservando celex_user_roles y RLS de Migración 03)
DROP FUNCTION IF EXISTS public.complete_own_student_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR);
DROP FUNCTION IF EXISTS public.update_own_staff_contact(VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS public.get_my_authenticated_context();

DROP TRIGGER IF EXISTS trg_guard_last_active_admin ON public.celex_user_roles;
DROP FUNCTION IF EXISTS public._guard_last_active_admin();

DROP TABLE IF EXISTS public.celex_staff_profiles;

-- Restaurar política original de celex_user_roles (Migración 01)
DROP POLICY IF EXISTS p_celex_user_roles_select_own ON public.celex_user_roles;
CREATE POLICY p_celex_user_roles_select_own
  ON public.celex_user_roles
  FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

COMMIT;
