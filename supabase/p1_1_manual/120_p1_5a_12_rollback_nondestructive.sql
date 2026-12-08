-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- ROLLBACK NO DESTRUCTIVO DE MIGRACIÓN 12 (FASE P1.5A — ANUNCIOS)
-- ============================================================================
-- Garantías:
--   1. Jamás elimina `public.anuncios_celex` ni borra registros existentes.
--   2. Conserva columnas aditivas para evitar pérdida de datos.
--   3. Retira las RPCs de Migración 12 y restaura `get_scoped_academic_audit_history`
--      exactamente a su versión de Migración 11 (conservando `p_auditoria_select_admin_only`
--      sin regresión de privilegios en `bitacora_auditoria_udi`).
--   4. Mantiene protección segura en `p_anuncios_anon_select_active` para evitar que
--      anuncios segmentados internos, borradores, programados o vencidos creados durante
--      Migración 12 queden expuestos a `anon` tras el rollback.
-- ============================================================================

BEGIN;

-- 1. Retirar RPCs de Migración 12
DROP FUNCTION IF EXISTS public.save_announcement_atomic(
  VARCHAR, INT, VARCHAR, TEXT, TEXT, VARCHAR, TEXT[], VARCHAR, DATE, DATE, BOOLEAN, DATE, VARCHAR
);
DROP FUNCTION IF EXISTS public.set_announcement_active_atomic(VARCHAR, BOOLEAN, INT, TEXT);
DROP FUNCTION IF EXISTS public.get_announcements_admin_list();
DROP FUNCTION IF EXISTS public.get_my_segmented_announcements();

-- 2. Restaurar `get_scoped_academic_audit_history` al contrato exacto de Migración 11
CREATE OR REPLACE FUNCTION public.get_scoped_academic_audit_history(
  p_scope VARCHAR(30),
  p_limit INT DEFAULT 30
)
RETURNS TABLE (
  id VARCHAR(50),
  "timestamp" TIMESTAMPTZ,
  usuario VARCHAR(150),
  rol VARCHAR(50),
  accion VARCHAR(100),
  ip_origen VARCHAR(50),
  detalles TEXT,
  modulo VARCHAR(50),
  nivel_seguridad VARCHAR(20),
  origen_evento VARCHAR(30)
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_scope TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_scope, '')));
  v_lim INT := GREATEST(1, LEAST(COALESCE(p_limit, 30), 100));
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional requerida.' USING ERRCODE = '42501';
  END IF;

  IF v_scope = 'GROUPS' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de grupos.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'CATALOG_GROUP_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'LANGUAGES' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de idiomas.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'CATALOG_LANGUAGE_%' OR b.accion = 'RENOMBRADO_IDIOMA_CATALOGO'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'VENTANILLA' THEN
    IF v_role NOT IN ('ADMINISTRATIVO', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de ventanilla.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'PREREGISTRATION_%' OR b.accion LIKE 'ENROLLMENT_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_scope = 'ACADEMIC' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo académico.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'ATTENDANCE_%' OR b.accion LIKE 'EVALUATION_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  RAISE EXCEPTION 'Ámbito de historial operativo inválido.' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) TO authenticated;

-- 3. Restaurar políticas de lectura base en `public.anuncios_celex` SIN exponer
--    anuncios segmentados internos, borradores, programados ni vencidos a `anon`.
DROP POLICY IF EXISTS p_anuncios_anon_select_public_vigente ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_authenticated_select_scoped ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_anon_select_active ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_authenticated_select ON public.anuncios_celex;

CREATE POLICY p_anuncios_anon_select_active
  ON public.anuncios_celex
  FOR SELECT
  TO anon
  USING (
    activo = TRUE
    AND estado = 'PUBLICADO'
    AND es_publico = TRUE
    AND (vigente_desde IS NULL OR vigente_desde <= (NOW() AT TIME ZONE 'America/Mexico_City')::DATE)
    AND (vigente_hasta IS NULL OR vigente_hasta >= (NOW() AT TIME ZONE 'America/Mexico_City')::DATE)
  );

CREATE POLICY p_anuncios_authenticated_select
  ON public.anuncios_celex
  FOR SELECT
  TO authenticated
  USING (
    public.current_user_role() IS NOT NULL
    AND (
      public.current_user_role() IN ('COORDINADOR', 'ADMIN')
      OR (
        activo = TRUE
        AND estado = 'PUBLICADO'
        AND es_publico = TRUE
        AND (vigente_desde IS NULL OR vigente_desde <= (NOW() AT TIME ZONE 'America/Mexico_City')::DATE)
        AND (vigente_hasta IS NULL OR vigente_hasta >= (NOW() AT TIME ZONE 'America/Mexico_City')::DATE)
      )
    )
  );

-- 4. Retirar funciones auxiliares exclusivas de Migración 12
DROP FUNCTION IF EXISTS public._compute_announcement_effective_status(VARCHAR, BOOLEAN, DATE, DATE, DATE);
DROP FUNCTION IF EXISTS public._normalize_announcement_audience(TEXT[]);
DROP FUNCTION IF EXISTS public._resolve_announcement_actor_label(UUID);
DROP FUNCTION IF EXISTS public._celex_mx_today();

-- 5. Invariante de seguridad post-rollback: bitacora_auditoria_udi sigue exclusiva de ADMIN
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'bitacora_auditoria_udi'
      AND p.policyname = 'p_auditoria_select_admin_only'
  ) THEN
    RAISE EXCEPTION 'Invariante Rollback 120 violada: falta p_auditoria_select_admin_only.';
  END IF;
END;
$$;

COMMIT;
