-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- ROLLBACK 99 NO DESTRUCTIVO DE MIGRACIÓN 09 (FASE P1.4A)
-- ============================================================================
-- Revierte exclusivamente los triggers, funciones auxiliares y el índice único
-- de código+periodo agregados por Migración 09 sobre `public.cursos_idiomas_celex`.
-- NO ejecuta DROP TABLE, TRUNCATE ni DELETE.
-- ============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_cursos_idiomas_celex_server_audit ON public.cursos_idiomas_celex;
DROP FUNCTION IF EXISTS public._audit_cursos_idiomas_celex_changes();

DROP TRIGGER IF EXISTS trg_z_02_validate_course_schedule_teacher_and_code ON public.cursos_idiomas_celex;
DROP FUNCTION IF EXISTS public._validate_course_schedule_teacher_and_code();

DROP TRIGGER IF EXISTS trg_z_01_capture_course_write_invoker ON public.cursos_idiomas_celex;
DROP FUNCTION IF EXISTS public._capture_course_write_invoker();

DROP FUNCTION IF EXISTS public._is_legitimate_language_rename_sync_update(public.cursos_idiomas_celex, public.cursos_idiomas_celex);
DROP FUNCTION IF EXISTS public._is_exclusive_course_occupancy_update(public.cursos_idiomas_celex, public.cursos_idiomas_celex);
DROP FUNCTION IF EXISTS public._parse_course_date_safe(TEXT);
DROP FUNCTION IF EXISTS public._extract_normalized_days_jsonb(TEXT);

DROP INDEX IF EXISTS public.uq_cursos_idiomas_celex_idioma_codigo_periodo;

COMMIT;
