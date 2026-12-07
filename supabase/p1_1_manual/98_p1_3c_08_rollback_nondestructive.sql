-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- ROLLBACK 98 NO DESTRUCTIVO DE MIGRACIÓN 08 (FASE P1.3C)
-- ============================================================================
-- Revierte exclusivamente los triggers de auditoría automática, la guarda de
-- renombrado de carreras vinculadas y restaura el privilegio previo de UPDATE
-- sobre `idiomas_celex.codigo` de Migración 05. NO ejecuta DROP TABLE, TRUNCATE
-- ni DELETE.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_idiomas_celex_server_audit ON public.idiomas_celex;
DROP FUNCTION IF EXISTS public._audit_idiomas_celex_changes();

DROP TRIGGER IF EXISTS trg_carreras_celex_server_audit ON public.carreras_celex;
DROP FUNCTION IF EXISTS public._audit_carreras_celex_changes();

DROP TRIGGER IF EXISTS trg_carreras_celex_guard_referenced_rename ON public.carreras_celex;
DROP FUNCTION IF EXISTS public._guard_career_rename_when_referenced();

GRANT UPDATE (codigo, descripcion, flag_asset_id, activo)
  ON public.idiomas_celex TO authenticated;

COMMIT;
