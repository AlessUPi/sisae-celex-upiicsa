-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.3C — MIGRACIÓN 08:
-- AUDITORÍA AUTOMÁTICA DE SERVIDOR, INMUTABILIDAD DE CÓDIGO EN IDIOMAS Y
-- PROTECCIÓN CONTRA RENOMBRADO DE CARRERAS VINCULADAS A EXPEDIENTES HISTÓRICOS
-- ============================================================================
-- OBJETIVO:
--   1. Registrar automáticamente en `public.bitacora_auditoria_udi` (con
--      `origen_evento = 'SERVER_VERIFIED'`) todas las operaciones de alta,
--      edición y activación/inactivación sobre `public.idiomas_celex` y
--      `public.carreras_celex` ejecutadas por sesiones autenticadas autorizadas.
--   2. Aplicar comportamiento estrictamente fail-closed en los triggers de
--      auditoría: jamás asignar roles privilegiados por defecto cuando exista
--      sesión autenticada (`auth.uid() IS NOT NULL`) sin rol vigente autorizado;
--      preservar ejecución limpia para migraciones/seeds sin sesión (`auth.uid() IS NULL`).
--   3. Proteger en PostgreSQL la inmutabilidad de `public.idiomas_celex.codigo`
--      tras el alta revocando `UPDATE (codigo)` a `PUBLIC`, `anon` y `authenticated`,
--      manteniendo `nombre` exclusivo de `public.rename_language_atomic()`.
--   4. Bloquear en servidor el renombrado de `public.carreras_celex.nombre`
--      cuando existan referencias textuales en `alumnos_celex`,
--      `inscripciones_acreditadas` o `solicitudes_preregistro`, hasta contar con
--      vinculación por FK estable (`carrera_id`).
--   5. Preservar íntegramente RLS, mínimo privilegio de Migración 06B, datos
--      históricos, inscripciones, cursos y ausencia de eliminación física.
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Verificar prerrequisitos estructurales (Migraciones 01..07)
DO $$
BEGIN
  IF to_regclass('public.idiomas_celex') IS NULL
     OR to_regclass('public.carreras_celex') IS NULL
     OR to_regclass('public.cursos_idiomas_celex') IS NULL
     OR to_regclass('public.alumnos_celex') IS NULL
     OR to_regclass('public.inscripciones_acreditadas') IS NULL
     OR to_regclass('public.solicitudes_preregistro') IS NULL
     OR to_regclass('public.bitacora_auditoria_udi') IS NULL
     OR to_regclass('public.celex_user_roles') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: ejecute Migraciones 01 a 07 antes de Migración 08.';
  END IF;
END;
$$;

-- 1. Inmutabilidad de `codigo` tras el alta en `public.idiomas_celex`
--    (`nombre` permanece exclusivo de `public.rename_language_atomic()`; `id` y
--     `codigo` quedan protegidos contra modificación directa vía Data API).
REVOKE UPDATE (codigo) ON public.idiomas_celex FROM PUBLIC, anon, authenticated;
GRANT UPDATE (descripcion, flag_asset_id, activo) ON public.idiomas_celex TO authenticated;

-- 2. Protección contra renombrado de carreras vinculadas a expedientes históricos
--    (`alumnos_celex.carrera`, `inscripciones_acreditadas.alumno_carrera` y
--     `solicitudes_preregistro.carrera` usan referencia textual por nombre).
CREATE OR REPLACE FUNCTION public._guard_career_rename_when_referenced()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_old_norm TEXT := public._normalize_catalog_key(OLD.nombre);
  v_has_refs BOOLEAN := FALSE;
BEGIN
  IF pg_catalog.btrim(COALESCE(NEW.nombre, '')) IS NOT DISTINCT FROM pg_catalog.btrim(COALESCE(OLD.nombre, '')) THEN
    RETURN NEW;
  END IF;

  SELECT (
    EXISTS (
      SELECT 1 FROM public.alumnos_celex a
      WHERE public._normalize_catalog_key(a.carrera) = v_old_norm
    )
    OR EXISTS (
      SELECT 1 FROM public.inscripciones_acreditadas i
      WHERE public._normalize_catalog_key(i.alumno_carrera) = v_old_norm
    )
    OR EXISTS (
      SELECT 1 FROM public.solicitudes_preregistro s
      WHERE public._normalize_catalog_key(s.carrera) = v_old_norm
    )
  ) INTO v_has_refs;

  IF v_has_refs THEN
    RAISE EXCEPTION 'No es posible renombrar la carrera "%" porque existen expedientes, inscripciones o solicitudes históricas vinculadas por referencia textual. Solo puedes editar clave, tipo de programa, unidad académica o su estado activo/inactivo.',
      OLD.nombre
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_career_rename_when_referenced() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_carreras_celex_guard_referenced_rename ON public.carreras_celex;
CREATE TRIGGER trg_carreras_celex_guard_referenced_rename
  BEFORE UPDATE OF nombre ON public.carreras_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._guard_career_rename_when_referenced();

-- 3. Trigger de auditoría automática de servidor sobre `public.idiomas_celex` (OBS-M08-02: fail-closed)
CREATE OR REPLACE FUNCTION public._audit_idiomas_celex_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30);
  v_actor_label VARCHAR(150);
  v_changed_fields TEXT := '';
BEGIN
  -- Preservar ejecución limpia para migraciones/seeds ejecutadas sin sesión autenticada
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- OBS-M08-02: Resolver rol autoritativo real en servidor, sin valores privilegiados por defecto
  v_role := public.current_user_role();
  IF v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: la sesión autenticada no cuenta con un rol vigente autorizado (COORDINADOR o ADMIN) para modificar idiomas_celex.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    NULLIF(pg_catalog.btrim(sp.correo), ''),
    NULLIF(pg_catalog.btrim(u.email), ''),
    v_uid::text
  )
    INTO v_actor_label
  FROM auth.users u
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = u.id
  WHERE u.id = v_uid
  LIMIT 1;

  v_actor_label := COALESCE(v_actor_label, v_uid::text);

  IF TG_OP = 'INSERT' THEN
    PERFORM public._insert_server_audit_log(
      pg_catalog.left(v_actor_label, 120),
      v_role,
      'CATALOG_LANGUAGE_CREATED',
      'Alta de idioma "' || NEW.nombre || '" (código ' || NEW.codigo || ', id ' || NEW.id || ') en catálogo institucional CELEX.',
      'CELEX',
      'SUCCESS'
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        CASE WHEN NEW.activo THEN 'CATALOG_LANGUAGE_ACTIVATED' ELSE 'CATALOG_LANGUAGE_INACTIVATED' END,
        'Idioma "' || NEW.nombre || '" (' || NEW.codigo || ', id ' || NEW.id || ') marcado como ' ||
          CASE WHEN NEW.activo THEN 'ACTIVO.' ELSE 'INACTIVO (cursos, docentes e historial conservados).' END,
        'CELEX',
        CASE WHEN NEW.activo THEN 'SUCCESS' ELSE 'WARNING' END
      );
    END IF;

    IF NEW.descripcion IS DISTINCT FROM OLD.descripcion THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'descripcion';
    END IF;
    IF NEW.flag_asset_id IS DISTINCT FROM OLD.flag_asset_id THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'flag_asset_id';
    END IF;
    IF NEW.codigo IS DISTINCT FROM OLD.codigo THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'codigo';
    END IF;

    -- Nota: el cambio exclusivo de `nombre` ya queda auditado como `RENOMBRADO_IDIOMA_CATALOGO`
    -- dentro de `public.rename_language_atomic()`; aquí se registran cambios de metadatos.
    IF v_changed_fields <> '' THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        'CATALOG_LANGUAGE_UPDATED',
        'Actualización de idioma "' || NEW.nombre || '" (' || NEW.codigo || ', id ' || NEW.id || '): campos [' || v_changed_fields || '].',
        'CELEX',
        'INFO'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._audit_idiomas_celex_changes() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_idiomas_celex_server_audit ON public.idiomas_celex;
CREATE TRIGGER trg_idiomas_celex_server_audit
  AFTER INSERT OR UPDATE ON public.idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._audit_idiomas_celex_changes();

-- 4. Trigger de auditoría automática de servidor sobre `public.carreras_celex` (OBS-M08-02: fail-closed)
CREATE OR REPLACE FUNCTION public._audit_carreras_celex_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30);
  v_actor_label VARCHAR(150);
  v_changed_fields TEXT := '';
BEGIN
  -- Preservar ejecución limpia para migraciones/seeds ejecutadas sin sesión autenticada
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- OBS-M08-02: Resolver rol autoritativo real en servidor, sin valores privilegiados por defecto
  v_role := public.current_user_role();
  IF v_role IS NULL OR v_role <> 'ADMIN' THEN
    RAISE EXCEPTION 'Acceso denegado: la sesión autenticada no cuenta con rol ADMIN vigente para modificar carreras_celex.'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
    NULLIF(pg_catalog.btrim(sp.correo), ''),
    NULLIF(pg_catalog.btrim(u.email), ''),
    v_uid::text
  )
    INTO v_actor_label
  FROM auth.users u
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = u.id
  WHERE u.id = v_uid
  LIMIT 1;

  v_actor_label := COALESCE(v_actor_label, v_uid::text);

  IF TG_OP = 'INSERT' THEN
    PERFORM public._insert_server_audit_log(
      pg_catalog.left(v_actor_label, 120),
      v_role,
      'CATALOG_CAREER_CREATED',
      'Alta de carrera "' || NEW.nombre || '" (clave ' || NEW.clave || ', programa ' || NEW.tipo_programa || ', unidad ' || NEW.unidad_academica || ', id ' || NEW.id || ').',
      'CELEX',
      'SUCCESS'
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        CASE WHEN NEW.activo THEN 'CATALOG_CAREER_ACTIVATED' ELSE 'CATALOG_CAREER_INACTIVATED' END,
        'Carrera "' || NEW.nombre || '" (' || NEW.clave || ', id ' || NEW.id || ') marcada como ' ||
          CASE WHEN NEW.activo THEN 'ACTIVA.' ELSE 'INACTIVA (expedientes históricos conservados).' END,
        'CELEX',
        CASE WHEN NEW.activo THEN 'SUCCESS' ELSE 'WARNING' END
      );
    END IF;

    IF NEW.clave IS DISTINCT FROM OLD.clave THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'clave';
    END IF;
    IF NEW.nombre IS DISTINCT FROM OLD.nombre THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'nombre';
    END IF;
    IF NEW.tipo_programa IS DISTINCT FROM OLD.tipo_programa THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'tipo_programa';
    END IF;
    IF NEW.unidad_academica IS DISTINCT FROM OLD.unidad_academica THEN
      v_changed_fields := v_changed_fields || CASE WHEN v_changed_fields = '' THEN '' ELSE ', ' END || 'unidad_academica';
    END IF;

    IF v_changed_fields <> '' THEN
      PERFORM public._insert_server_audit_log(
        pg_catalog.left(v_actor_label, 120),
        v_role,
        'CATALOG_CAREER_UPDATED',
        'Actualización de carrera "' || NEW.nombre || '" (' || NEW.clave || ', id ' || NEW.id || '): campos [' || v_changed_fields || '].',
        'CELEX',
        'INFO'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._audit_carreras_celex_changes() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_carreras_celex_server_audit ON public.carreras_celex;
CREATE TRIGGER trg_carreras_celex_server_audit
  AFTER INSERT OR UPDATE ON public.carreras_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._audit_carreras_celex_changes();

-- 5. Garantías de invariantes de seguridad y mínimo privilegio
DO $$
BEGIN
  IF pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'codigo', 'UPDATE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 08: authenticated no debe poder actualizar idiomas_celex.codigo.';
  END IF;

  IF pg_catalog.has_column_privilege('authenticated', 'public.idiomas_celex', 'nombre', 'UPDATE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 08: authenticated no debe poder actualizar idiomas_celex.nombre directamente.';
  END IF;

  IF pg_catalog.has_table_privilege('authenticated', 'public.idiomas_celex', 'DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.carreras_celex', 'DELETE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 08: no se permite DELETE sobre catálogos institucionales.';
  END IF;
END;
$$;

COMMIT;
