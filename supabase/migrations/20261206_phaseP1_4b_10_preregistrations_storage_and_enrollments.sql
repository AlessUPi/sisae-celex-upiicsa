-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.4B — MIGRACIÓN 10:
-- PRERREGISTROS REMOTOS, STORAGE PRIVADO (`celex-prereg-docs`), VENTANILLA
-- ADMINISTRATIVA, RESERVAS, INSCRIPCIONES ATÓMICAS Y AUDITORÍA ACOTADA
-- ============================================================================
-- OBJETIVO:
--   1. Extender de forma aditiva y no destructiva `public.solicitudes_preregistro`
--      con estados persistentes de documento/pago, metadatos de versión, vínculo
--      `inscripcion_id`, idempotencia por huella canónica e historial de eventos.
--   2. Proteger la capacidad de `public.cursos_idiomas_celex` (`cupo_maximo >=
--      cupo_ocupado + reservas_activas`) y serializar operaciones concurrentes de
--      aprobación, confirmación, cancelación y ajuste de cupo bajo READ COMMITTED,
--      REPEATABLE READ y SERIALIZABLE mediante `cursos_ocupacion_concurrency_locks`.
--   3. Configurar el bucket privado `celex-prereg-docs` y políticas RLS estrictas
--      en `storage.objects` (ALUMNO activo solo propios; ADMINISTRATIVO/ADMIN solo
--      vinculados a solicitudes; COORDINADOR/DOCENTE/anon sin acceso; inmutable).
--   4. Retirar sobrecargas obsoletas de `submit_preregistration_atomic` y
--      `resubmit_own_preregistration_voucher` e incorporar RPCs atómicas fail-closed
--      con separación estricta de perfiles (ALUMNO vs ADMINISTRATIVO vs ADMIN/COORD).
--   5. Restringir lectura general de `public.bitacora_auditoria_udi` exclusivamente
--      a `ADMIN`, proveyendo `get_scoped_academic_audit_history()` para historiales
--      operativos acotados de COORDINADOR/ADMINISTRATIVO.
--   6. Preservar íntegros los 82 lugares históricos, 145 capacidad, 1 inscripción
--      y 13 solicitudes heredadas (marcadas como históricas no operables), sin
--      reconciliación masiva ni borrado físico.
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Prerrequisitos estructurales (Migraciones 01..09 + esquema storage)
DO $$
DECLARE
  v_dup_enr INT := 0;
  v_dup_req INT := 0;
BEGIN
  IF to_regclass('public.solicitudes_preregistro') IS NULL
     OR to_regclass('public.inscripciones_acreditadas') IS NULL
     OR to_regclass('public.alumnos_celex') IS NULL
     OR to_regclass('public.cursos_idiomas_celex') IS NULL
     OR to_regclass('public.idiomas_celex') IS NULL
     OR to_regclass('public.bitacora_auditoria_udi') IS NULL
     OR to_regclass('public.celex_user_roles') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: ejecute Migraciones 01 a 09 antes de Migración 10.';
  END IF;

  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: el esquema Supabase Storage (storage.buckets / storage.objects) es obligatorio para Migración 10.';
  END IF;

  SELECT COUNT(*) INTO v_dup_enr
  FROM (
    SELECT alumno_id, curso_id
    FROM public.inscripciones_acreditadas
    WHERE alumno_id IS NOT NULL AND curso_id IS NOT NULL AND estado IS DISTINCT FROM 'CANCELADO'
    GROUP BY 1, 2
    HAVING COUNT(*) > 1
  ) d;
  IF v_dup_enr > 0 THEN
    RAISE EXCEPTION 'Migración 10 bloqueada: existen % inscripciones activas duplicadas (alumno_id, curso_id).', v_dup_enr;
  END IF;

  SELECT COUNT(*) INTO v_dup_req
  FROM (
    SELECT alumno_id, curso_id
    FROM public.solicitudes_preregistro
    WHERE alumno_id IS NOT NULL
      AND curso_id IS NOT NULL
      AND estado IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA')
    GROUP BY 1, 2
    HAVING COUNT(*) > 1
  ) d;
  IF v_dup_req > 0 THEN
    RAISE EXCEPTION 'Migración 10 bloqueada: existen % solicitudes activas duplicadas (alumno_id, curso_id).', v_dup_req;
  END IF;
END;
$$;

-- 1. Columnas aditivas no destructivas en `public.solicitudes_preregistro`
ALTER TABLE public.solicitudes_preregistro
  ADD COLUMN IF NOT EXISTS documento_estado VARCHAR(30) NOT NULL DEFAULT 'NO_ADJUNTADO',
  ADD COLUMN IF NOT EXISTS documento_revisado_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS documento_revisado_por UUID,
  ADD COLUMN IF NOT EXISTS documento_observacion TEXT,
  ADD COLUMN IF NOT EXISTS documento_version VARCHAR(120),
  ADD COLUMN IF NOT EXISTS documento_sha256_cliente VARCHAR(64),
  ADD COLUMN IF NOT EXISTS pago_estado VARCHAR(30) NOT NULL DEFAULT 'NO_ADJUNTADO',
  ADD COLUMN IF NOT EXISTS pago_revisado_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pago_revisado_por UUID,
  ADD COLUMN IF NOT EXISTS pago_observacion TEXT,
  ADD COLUMN IF NOT EXISTS pago_version VARCHAR(120),
  ADD COLUMN IF NOT EXISTS pago_sha256_cliente VARCHAR(64),
  ADD COLUMN IF NOT EXISTS inscripcion_id VARCHAR(50) REFERENCES public.inscripciones_acreditadas(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100),
  ADD COLUMN IF NOT EXISTS request_fingerprint VARCHAR(64),
  ADD COLUMN IF NOT EXISTS confirmacion_operation_id VARCHAR(100),
  ADD COLUMN IF NOT EXISTS eventos_historial JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.solicitudes_preregistro'::regclass
      AND conname = 'chk_solicitudes_documento_estado'
  ) THEN
    ALTER TABLE public.solicitudes_preregistro
      ADD CONSTRAINT chk_solicitudes_documento_estado
      CHECK (documento_estado IN ('NO_ADJUNTADO', 'RECIBIDO', 'VALIDADO', 'OBSERVADO', 'RECHAZADO'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.solicitudes_preregistro'::regclass
      AND conname = 'chk_solicitudes_pago_estado'
  ) THEN
    ALTER TABLE public.solicitudes_preregistro
      ADD CONSTRAINT chk_solicitudes_pago_estado
      CHECK (pago_estado IN ('NO_ADJUNTADO', 'RECIBIDO', 'ACREDITADO', 'OBSERVADO', 'RECHAZADO'));
  END IF;
END;
$$;

GRANT SELECT (
  documento_estado, documento_revisado_en, documento_revisado_por, documento_observacion,
  documento_version, documento_sha256_cliente,
  pago_estado, pago_revisado_en, pago_revisado_por, pago_observacion,
  pago_version, pago_sha256_cliente,
  inscripcion_id, idempotency_key, confirmacion_operation_id, eventos_historial
) ON public.solicitudes_preregistro TO authenticated;

-- 2. Índices únicos parciales estructurales (anti-duplicidad e idempotencia)
CREATE UNIQUE INDEX IF NOT EXISTS uq_inscripciones_active_alumno_curso
  ON public.inscripciones_acreditadas (alumno_id, curso_id)
  WHERE alumno_id IS NOT NULL AND curso_id IS NOT NULL AND estado IS DISTINCT FROM 'CANCELADO';

CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitudes_active_alumno_curso
  ON public.solicitudes_preregistro (alumno_id, curso_id)
  WHERE alumno_id IS NOT NULL
    AND curso_id IS NOT NULL
    AND estado IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA');

CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitudes_alumno_idempotency
  ON public.solicitudes_preregistro (alumno_id, idempotency_key)
  WHERE alumno_id IS NOT NULL AND idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitudes_confirm_op_id
  ON public.solicitudes_preregistro (confirmacion_operation_id)
  WHERE confirmacion_operation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_solicitudes_curso_estado_reserva
  ON public.solicitudes_preregistro (curso_id, estado)
  WHERE estado = 'APROBADA' AND inscripcion_id IS NULL AND alumno_id IS NOT NULL;

-- Registro estructural inmutable de objetos documentales vinculados (OBS-M10-02):
-- La clave primaria sobre `storage_path` impide a nivel de índice B-tree que dos
-- solicitudes concurrentes (incluso de cursos distintos o en cualquier nivel de
-- aislamiento) o versiones repetidas de la misma solicitud vinculen el mismo archivo.
CREATE TABLE IF NOT EXISTS public.solicitudes_preregistro_documentos (
  storage_path TEXT PRIMARY KEY,
  request_id VARCHAR(50) NOT NULL REFERENCES public.solicitudes_preregistro(id) ON DELETE RESTRICT,
  doc_type VARCHAR(20) NOT NULL CHECK (doc_type IN ('identificacion', 'comprobante')),
  version_label VARCHAR(40) NOT NULL,
  owner_uid UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.solicitudes_preregistro_documentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.solicitudes_preregistro_documentos FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_solicitudes_prereg_docs_request_id
  ON public.solicitudes_preregistro_documentos (request_id, doc_type);

-- Helper interno: clasifica registros históricos heredados no operables
-- (sin vínculo alumno_id o con rutas heredadas archivo-local:// o demo://).
CREATE OR REPLACE FUNCTION public._is_legacy_non_operable_preregistration(
  p_req public.solicitudes_preregistro
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p_req.alumno_id IS NULL
     OR pg_catalog.btrim(COALESCE(p_req.comprobante_pago_url, '')) ~* '^(archivo-local|demo)://'
     OR pg_catalog.btrim(COALESCE(p_req.identificacion_url, '')) ~* '^(archivo-local|demo)://';
$$;

REVOKE ALL ON FUNCTION public._is_legacy_non_operable_preregistration(public.solicitudes_preregistro) FROM PUBLIC, anon, authenticated, service_role;

-- Endurecimiento fail-closed del mecanismo central de invalidación de sesiones de Migración 06 (OBS-M10-09):
-- * Si `p_invalidated_at IS NULL` -> sesión vigente.
-- * Si `p_invalidated_at IS NOT NULL` -> exige claim numérico `iat` (en `request.jwt.claims` o `request.jwt.claim.iat`)
--   con `to_timestamp(iat) >= p_invalidated_at`; si falta `iat` o es inválido, falla cerrado (`FALSE`).
-- Conserva exactamente firma, SECURITY DEFINER y privilegios mínimos de Migración 06B.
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
  BEGIN
    IF v_raw_claims IS NOT NULL THEN
      v_iat_text := NULLIF(pg_catalog.btrim((v_raw_claims::jsonb ->> 'iat')), '');
    END IF;
    IF v_iat_text IS NULL THEN
      v_iat_text := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('request.jwt.claim.iat', TRUE)), '');
    END IF;
    IF v_iat_text IS NULL THEN
      RETURN FALSE;
    END IF;
    v_iat_epoch := v_iat_text::double precision;
    RETURN pg_catalog.to_timestamp(v_iat_epoch) >= p_invalidated_at;
  EXCEPTION
    WHEN others THEN
      RETURN FALSE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public._is_current_jwt_session_valid(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Infraestructura de serialización por curso (READ COMMITTED, REPEATABLE READ, SERIALIZABLE)
CREATE TABLE IF NOT EXISTS public.cursos_ocupacion_concurrency_locks (
  curso_id VARCHAR(50) PRIMARY KEY,
  lock_version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.cursos_ocupacion_concurrency_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cursos_ocupacion_concurrency_locks FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.cursos_ocupacion_concurrency_locks (curso_id)
SELECT c.id FROM public.cursos_idiomas_celex c
ON CONFLICT (curso_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._acquire_course_occupancy_lock(p_curso_id VARCHAR(50))
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_rows INT := 0;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('sisae_celex::course_occ::' || p_curso_id)
  );

  INSERT INTO public.cursos_ocupacion_concurrency_locks (curso_id)
  VALUES (p_curso_id)
  ON CONFLICT (curso_id) DO NOTHING;

  UPDATE public.cursos_ocupacion_concurrency_locks
  SET lock_version = lock_version + 1,
      updated_at = NOW()
  WHERE curso_id = p_curso_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Conflicto de concurrencia al sincronizar ocupación del curso "%": reintente en una nueva transacción.',
      p_curso_id
      USING ERRCODE = '40001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._acquire_course_occupancy_lock(VARCHAR) FROM PUBLIC, anon, authenticated, service_role;

-- Trigger `trg_z_03`: impide reducir `cupo_maximo` por debajo de `cupo_ocupado + reservas_activas`
-- incluso frente a aprobaciones concurrentes (se ejecuta DESPUÉS de trg_enforce_course y trg_z_02).
CREATE OR REPLACE FUNCTION public._guard_course_capacity_with_reservations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_reserved INT := 0;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (public._is_legitimate_language_rename_sync_update(OLD, NEW)
          OR public._is_exclusive_course_occupancy_update(OLD, NEW)) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (NEW.cupo_maximo IS DISTINCT FROM OLD.cupo_maximo
          OR NEW.activa IS DISTINCT FROM OLD.activa) THEN
    PERFORM public._acquire_course_occupancy_lock(NEW.id);

    SELECT COUNT(*)::INT INTO v_reserved
    FROM public.solicitudes_preregistro s
    WHERE s.curso_id = NEW.id
      AND s.estado = 'APROBADA'
      AND s.inscripcion_id IS NULL
      AND NOT public._is_legacy_non_operable_preregistration(s);

    IF NEW.cupo_maximo < COALESCE(NEW.cupo_ocupado, 0) + v_reserved THEN
      RAISE EXCEPTION 'El cupo máximo (%) no puede ser inferior a ocupados (%) más reservas activas (%).',
        NEW.cupo_maximo, COALESCE(NEW.cupo_ocupado, 0), v_reserved
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_course_capacity_with_reservations() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_z_03_guard_course_capacity_with_reservations ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_z_03_guard_course_capacity_with_reservations
  BEFORE UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._guard_course_capacity_with_reservations();

-- 4. Separación estricta de bitácora general (solo ADMIN) + historial operativo acotado
DROP POLICY IF EXISTS p_auditoria_select_coord_admin ON public.bitacora_auditoria_udi;
DROP POLICY IF EXISTS p_auditoria_select_admin_only ON public.bitacora_auditoria_udi;
CREATE POLICY p_auditoria_select_admin_only
  ON public.bitacora_auditoria_udi FOR SELECT TO authenticated
  USING (public.current_user_role() = 'ADMIN');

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

  RAISE EXCEPTION 'Ámbito de historial operativo inválido.' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) TO authenticated;

-- 5. Helpers de seguridad documental y bucket privado `celex-prereg-docs`
CREATE OR REPLACE FUNCTION public._is_active_student_session()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.current_user_role() = 'ALUMNO'
    AND public.current_authenticated_student_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM auth.users u
      JOIN public.celex_user_roles r ON r.auth_user_id = u.id
      JOIN public.alumnos_celex a ON a.id = r.student_id
      WHERE u.id = auth.uid()
        AND u.email_confirmed_at IS NOT NULL
        AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
        AND r.is_active IS TRUE
        AND r.role = 'ALUMNO'
        AND public._is_current_jwt_session_valid(r.session_invalidated_at) IS TRUE
        AND COALESCE(a.estado_administrativo, 'ACTIVO') IN ('ACTIVO', 'EGRESADO')
    );
$$;

REVOKE ALL ON FUNCTION public._is_active_student_session() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._is_active_student_session() TO authenticated;

-- Helper puramente interno (sin privilegios externos): comprueba vínculo documental sin oráculo
CREATE OR REPLACE FUNCTION public._storage_object_is_linked_internal(p_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.solicitudes_preregistro_documentos d
    WHERE d.storage_path = p_object_name
  ) OR EXISTS (
    SELECT 1
    FROM public.solicitudes_preregistro s
    WHERE s.alumno_id IS NOT NULL
      AND NOT public._is_legacy_non_operable_preregistration(s)
      AND (
        s.identificacion_url = p_object_name
        OR s.comprobante_pago_url = p_object_name
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.jsonb_array_elements(COALESCE(s.historial_correcciones, '[]'::jsonb)) AS h
          WHERE h ->> 'comprobanteAnterior' = p_object_name
             OR h ->> 'identificacionAnterior' = p_object_name
             OR h ->> 'comprobanteNuevo' = p_object_name
             OR h ->> 'identificacionNuevo' = p_object_name
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public._storage_object_is_linked_internal(TEXT) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._is_storage_object_linked_to_preregistration(p_object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30);
BEGIN
  -- Fail-closed estricto (OBS-M10-09): exige sesión autenticada válida (sin oráculo si auth.uid() IS NULL)
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  v_role := public.current_user_role();
  IF v_role IS NULL OR v_role NOT IN ('ADMINISTRATIVO', 'ADMIN') THEN
    RETURN FALSE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.celex_user_roles r ON r.auth_user_id = u.id
    WHERE u.id = v_uid
      AND u.email_confirmed_at IS NOT NULL
      AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
      AND r.is_active IS TRUE
      AND r.role = v_role
      AND public._is_current_jwt_session_valid(r.session_invalidated_at) IS TRUE
  ) THEN
    RETURN FALSE;
  END IF;

  RETURN public._storage_object_is_linked_internal(p_object_name);
END;
$$;

REVOKE ALL ON FUNCTION public._is_storage_object_linked_to_preregistration(TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._is_storage_object_linked_to_preregistration(TEXT) TO authenticated;

-- Verificación fail-closed en servidor de existencia, propietario (owner/owner_id),
-- bucket, metadatos obligatorios, tamaño positivo <= 5 MB, MIME permitido,
-- correspondencia extensión/MIME y no reutilización (OBS-M10-02 y OBS-M10-05).
-- LIMITACIÓN EXPLÍCITA: los metadatos SQL de storage.objects.metadata no constituyen
-- una inspección independiente del contenido binario del archivo en servidor.
CREATE OR REPLACE FUNCTION public._assert_valid_prereg_storage_object(
  p_path TEXT,
  p_doc_type TEXT,
  p_owner_uid UUID,
  p_expected_min_version INT DEFAULT 1
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_clean TEXT := pg_catalog.btrim(COALESCE(p_path, ''));
  v_expected_prefix TEXT := p_owner_uid::text || '/';
  v_obj_json JSONB;
  v_owner_text TEXT;
  v_metadata JSONB;
  v_size_raw TEXT;
  v_size BIGINT;
  v_mime TEXT;
  v_ext TEXT;
  v_ver_match TEXT[];
  v_ver_num INT;
  v_reused BOOLEAN := FALSE;
BEGIN
  IF p_owner_uid IS NULL THEN
    RAISE EXCEPTION 'Identidad autenticada requerida para validar documentos.' USING ERRCODE = '42501';
  END IF;

  IF v_clean = '' OR pg_catalog.char_length(v_clean) > 260 THEN
    RAISE EXCEPTION 'Ruta de archivo documental inválida o vacía.' USING ERRCODE = '22023';
  END IF;

  IF v_clean LIKE '%..%' OR v_clean ~* '^(https?:|archivo-local:|demo:|javascript:|data:|blob:)' THEN
    RAISE EXCEPTION 'Esquema o secuencia no permitida en ruta documental.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.left(v_clean, pg_catalog.char_length(v_expected_prefix)) <> v_expected_prefix THEN
    RAISE EXCEPTION 'El archivo documental debe pertenecer al espacio privado del alumno autenticado.' USING ERRCODE = '42501';
  END IF;

  IF p_doc_type NOT IN ('identificacion', 'comprobante') THEN
    RAISE EXCEPTION 'Tipo documental no autorizado.' USING ERRCODE = '22023';
  END IF;

  IF v_clean !~ ('^' || p_owner_uid::text || '/[0-9a-fA-F-]{8,64}/' || p_doc_type || '_v[0-9]{1,3}_[a-zA-Z0-9]{6,32}\.(pdf|jpg|jpeg|png)$') THEN
    RAISE EXCEPTION 'Nombre de almacenamiento inseguro o inconsistente con el tipo documental (%).', p_doc_type
      USING ERRCODE = '22023';
  END IF;

  v_ver_match := pg_catalog.regexp_match(v_clean, '/' || p_doc_type || '_v([0-9]{1,3})_');
  v_ver_num := COALESCE(v_ver_match[1]::INT, 0);
  IF v_ver_num < GREATEST(1, COALESCE(p_expected_min_version, 1)) THEN
    RAISE EXCEPTION 'La versión del archivo documental (% -> v%) no cumple la versión mínima esperada (v%).',
      p_doc_type, v_ver_num, GREATEST(1, COALESCE(p_expected_min_version, 1))
      USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.to_jsonb(o)
    INTO v_obj_json
  FROM storage.objects o
  WHERE o.bucket_id = 'celex-prereg-docs'
    AND o.name = v_clean
  LIMIT 1;

  IF v_obj_json IS NULL THEN
    RAISE EXCEPTION 'El archivo documental declarado (%) no existe en el almacenamiento privado.', p_doc_type
      USING ERRCODE = '22023';
  END IF;

  -- Fail-closed sobre propietario verificable: soporta `owner` (UUID) y `owner_id` (TEXT en Supabase Storage vigente)
  v_owner_text := COALESCE(
    NULLIF(pg_catalog.btrim(v_obj_json ->> 'owner'), ''),
    NULLIF(pg_catalog.btrim(v_obj_json ->> 'owner_id'), '')
  );
  IF v_owner_text IS NULL OR v_owner_text IS DISTINCT FROM p_owner_uid::text THEN
    RAISE EXCEPTION 'El archivo documental no cuenta con propietario verificable coincidente con el alumno autenticado.'
      USING ERRCODE = '42501';
  END IF;

  -- Fail-closed sobre metadatos obligatorios: rechaza metadata NULL, size ausente/no numérico/<=0/>5MB y mimetype ausente/inválido
  v_metadata := v_obj_json -> 'metadata';
  IF v_metadata IS NULL OR pg_catalog.jsonb_typeof(v_metadata) <> 'object' THEN
    RAISE EXCEPTION 'Metadatos obligatorios de Storage ausentes o inválidos para el archivo documental (%).', p_doc_type
      USING ERRCODE = '22023';
  END IF;

  v_size_raw := NULLIF(pg_catalog.btrim(COALESCE(v_metadata ->> 'size', '')), '');
  IF v_size_raw IS NULL OR v_size_raw !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'El tamaño de archivo en metadatos de Storage es obligatorio y debe ser un entero positivo.'
      USING ERRCODE = '22023';
  END IF;
  v_size := v_size_raw::BIGINT;
  IF v_size <= 0 OR v_size > 5242880 THEN
    RAISE EXCEPTION 'El archivo almacenado excede el límite institucional de 5 MB o está vacío (% bytes).', v_size
      USING ERRCODE = '22023';
  END IF;

  v_mime := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(v_metadata ->> 'mimetype', ''))), '');
  IF v_mime IS NULL OR v_mime NOT IN ('application/pdf', 'image/jpeg', 'image/png') THEN
    RAISE EXCEPTION 'Tipo MIME en metadatos de Storage ausente o no autorizado (%).', COALESCE(v_mime, 'NULL')
      USING ERRCODE = '22023';
  END IF;

  v_ext := pg_catalog.lower(COALESCE((pg_catalog.regexp_match(v_clean, '\.([a-zA-Z0-9]+)$'))[1], ''));
  IF (v_ext = 'pdf' AND v_mime <> 'application/pdf')
     OR (v_ext = 'png' AND v_mime <> 'image/png')
     OR (v_ext IN ('jpg', 'jpeg') AND v_mime <> 'image/jpeg') THEN
    RAISE EXCEPTION 'Inconsistencia entre la extensión (.%) y el tipo MIME almacenado (%).', v_ext, v_mime
      USING ERRCODE = '22023';
  END IF;

  -- Comprobación previa (complementada estructuralmente por PK en public.solicitudes_preregistro_documentos)
  SELECT EXISTS (
    SELECT 1 FROM public.solicitudes_preregistro_documentos d WHERE d.storage_path = v_clean
  ) OR EXISTS (
    SELECT 1
    FROM public.solicitudes_preregistro s
    WHERE s.identificacion_url = v_clean
       OR s.comprobante_pago_url = v_clean
       OR EXISTS (
         SELECT 1
         FROM pg_catalog.jsonb_array_elements(COALESCE(s.historial_correcciones, '[]'::jsonb)) AS h
         WHERE h ->> 'comprobanteAnterior' = v_clean
            OR h ->> 'identificacionAnterior' = v_clean
            OR h ->> 'comprobanteNuevo' = v_clean
            OR h ->> 'identificacionNuevo' = v_clean
       )
  ) INTO v_reused;

  IF v_reused THEN
    RAISE EXCEPTION 'No se permite reutilizar un archivo documental ya vinculado a otra solicitud o versión anterior.'
      USING ERRCODE = '23505';
  END IF;

  RETURN v_clean;
END;
$$;

DROP FUNCTION IF EXISTS public._assert_valid_prereg_storage_object(TEXT, TEXT, UUID, VARCHAR);
REVOKE ALL ON FUNCTION public._assert_valid_prereg_storage_object(TEXT, TEXT, UUID, INT) FROM PUBLIC, anon, authenticated, service_role;

-- Crear/actualizar bucket privado `celex-prereg-docs` (5 MB, solo PDF/JPG/PNG, public = FALSE)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'celex-prereg-docs',
  'celex-prereg-docs',
  FALSE,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png'];

-- Verificación de solo lectura de RLS en `storage.objects` (tabla gestionada por Supabase, P1.4B.4):
-- No ejecuta `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` para ser compatible con el
-- usuario remoto `postgres` (no propietario de `storage.objects`), abortando fail-closed si RLS
-- no se encontrara habilitado.
DO $$
DECLARE
  v_storage_rls_enabled BOOLEAN := FALSE;
BEGIN
  SELECT c.relrowsecurity
    INTO v_storage_rls_enabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage'
    AND c.relname = 'objects';

  IF v_storage_rls_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Migración 10 abortada (fail-closed): storage.objects no tiene Row Level Security (relrowsecurity=true) habilitado.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Políticas PERMISSIVE específicas del bucket privado `celex-prereg-docs`
DROP POLICY IF EXISTS p_storage_prereg_docs_student_insert ON storage.objects;
CREATE POLICY p_storage_prereg_docs_student_insert
  ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'celex-prereg-docs'
    AND public._is_active_student_session() IS TRUE
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS p_storage_prereg_docs_scoped_select ON storage.objects;
CREATE POLICY p_storage_prereg_docs_scoped_select
  ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    bucket_id = 'celex-prereg-docs'
    AND (
      (public._is_active_student_session() IS TRUE AND (storage.foldername(name))[1] = auth.uid()::text)
      OR (
        public.current_user_role() IN ('ADMINISTRATIVO', 'ADMIN')
        AND public._is_storage_object_linked_to_preregistration(name) IS TRUE
      )
    )
  );

-- Políticas RESTRICTIVE estructurales específicas del bucket `celex-prereg-docs` (OBS-M10-08):
-- Garantizan aislamiento efectivo incluso si existen políticas permisivas amplias (USING (true),
-- bucket_id IS NOT NULL, predicados OR o FOR ALL) en storage.objects, SIN afectar otros buckets
-- (`bucket_id IS DISTINCT FROM 'celex-prereg-docs'`).
DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_public_guard ON storage.objects;
CREATE POLICY p_storage_prereg_docs_restrict_public_guard
  ON storage.objects AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (
    bucket_id IS DISTINCT FROM 'celex-prereg-docs'
    OR current_user = 'authenticated'
  )
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'celex-prereg-docs'
    OR current_user = 'authenticated'
  );

DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_auth_select ON storage.objects;
CREATE POLICY p_storage_prereg_docs_restrict_auth_select
  ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    bucket_id IS DISTINCT FROM 'celex-prereg-docs'
    OR (
      (public._is_active_student_session() IS TRUE AND (storage.foldername(name))[1] = auth.uid()::text)
      OR (
        public.current_user_role() IN ('ADMINISTRATIVO', 'ADMIN')
        AND public._is_storage_object_linked_to_preregistration(name) IS TRUE
      )
    )
  );

DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_auth_insert ON storage.objects;
CREATE POLICY p_storage_prereg_docs_restrict_auth_insert
  ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'celex-prereg-docs'
    OR (
      public._is_active_student_session() IS TRUE
      AND (storage.foldername(name))[1] = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_update ON storage.objects;
CREATE POLICY p_storage_prereg_docs_restrict_update
  ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC
  USING (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
  WITH CHECK (bucket_id IS DISTINCT FROM 'celex-prereg-docs');

DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_delete ON storage.objects;
CREATE POLICY p_storage_prereg_docs_restrict_delete
  ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC
  USING (bucket_id IS DISTINCT FROM 'celex-prereg-docs');

-- Garantizar ausencia de políticas permisivas UPDATE/DELETE para authenticated sobre celex-prereg-docs
DROP POLICY IF EXISTS p_storage_prereg_docs_update ON storage.objects;
DROP POLICY IF EXISTS p_storage_prereg_docs_delete ON storage.objects;

-- 6. Helper de mantenimiento controlado para identificar borradores abandonados (jamás borra históricos ni vinculados)
CREATE OR REPLACE FUNCTION public.admin_list_abandoned_prereg_storage_objects(
  p_min_age_hours INT DEFAULT 24
)
RETURNS TABLE (
  object_name TEXT,
  owner_uid UUID,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    o.name::TEXT AS object_name,
    COALESCE(o.owner, NULLIF(pg_catalog.to_jsonb(o) ->> 'owner_id', '')::UUID) AS owner_uid,
    o.created_at
  FROM storage.objects o
  WHERE o.bucket_id = 'celex-prereg-docs'
    AND o.created_at < NOW() - pg_catalog.make_interval(hours => GREATEST(1, COALESCE(p_min_age_hours, 24)))
    AND public._storage_object_is_linked_internal(o.name) IS NOT TRUE;
$$;

REVOKE ALL ON FUNCTION public.admin_list_abandoned_prereg_storage_objects(INT) FROM PUBLIC, anon, authenticated, service_role;

-- 7. RPC pública de solo lectura: conteo real de reservas operables APROBADA por curso activo con idioma activo (sin PII)
CREATE OR REPLACE FUNCTION public.get_public_course_reservation_counts()
RETURNS TABLE (
  curso_id VARCHAR(50),
  reservas_aprobadas INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.curso_id, COUNT(*)::INT AS reservas_aprobadas
  FROM public.solicitudes_preregistro s
  JOIN public.cursos_idiomas_celex c ON c.id = s.curso_id
  JOIN public.idiomas_celex ic ON ic.id = c.idioma_id
  WHERE s.estado = 'APROBADA'
    AND s.inscripcion_id IS NULL
    AND NOT public._is_legacy_non_operable_preregistration(s)
    AND c.activa IS TRUE
    AND ic.activo IS TRUE
  GROUP BY s.curso_id;
$$;

REVOKE ALL ON FUNCTION public.get_public_course_reservation_counts() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_public_course_reservation_counts() TO anon, authenticated;

-- 8. Retirar sobrecargas obsoletas y crear RPCs endurecidas de ALUMNO
DROP FUNCTION IF EXISTS public.submit_preregistration_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.submit_preregistration_atomic(VARCHAR, VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, VARCHAR);

CREATE OR REPLACE FUNCTION public.submit_preregistration_atomic(
  p_curso_id VARCHAR(50),
  p_horario_deseado VARCHAR(100),
  p_numero_referencia_pago TEXT,
  p_comprobante_pago_path TEXT,
  p_identificacion_path TEXT,
  p_idempotency_key VARCHAR(100),
  p_comprobante_sha256_cliente VARCHAR(64) DEFAULT NULL,
  p_identificacion_sha256_cliente VARCHAR(64) DEFAULT NULL,
  p_telefono_contacto VARCHAR(50) DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30),
  monto_pago DECIMAL(10,2),
  fecha_registro VARCHAR(30),
  documento_estado VARCHAR(30),
  pago_estado VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_student_id VARCHAR(50);
  v_student public.alumnos_celex;
  v_course public.cursos_idiomas_celex;
  v_lang_active BOOLEAN;
  v_clean_curso_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_curso_id, ''));
  v_clean_idemp VARCHAR(100) := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
  v_raw_ref TEXT := pg_catalog.btrim(COALESCE(p_numero_referencia_pago, ''));
  v_clean_ref VARCHAR(50);
  v_clean_voucher TEXT;
  v_clean_id_doc TEXT;
  v_clean_voucher_sha VARCHAR(64);
  v_clean_id_sha VARCHAR(64);
  v_eff_identificador VARCHAR(30);
  v_eff_rfc VARCHAR(13);
  v_eff_curp VARCHAR(18);
  v_eff_correo VARCHAR(100);
  v_eff_telefono VARCHAR(50);
  v_eff_horario_norm VARCHAR(100);
  v_voucher_draft TEXT;
  v_id_draft TEXT;
  v_fingerprint VARCHAR(64);
  v_existing public.solicitudes_preregistro;
  v_reserved INT := 0;
  v_monto DECIMAL(10,2);
  v_req_id VARCHAR(50);
  v_folio VARCHAR(40);
  v_alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_suffix TEXT;
  v_i INT;
  v_attempts INT := 0;
  v_fecha VARCHAR(30);
  v_year TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_init_event JSONB;
  v_constraint TEXT;
BEGIN
  IF v_uid IS NULL OR public._is_active_student_session() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Acceso denegado: únicamente cuentas activas y confirmadas con rol ALUMNO pueden registrar prerregistros.' USING ERRCODE = '42501';
  END IF;

  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Acceso denegado: únicamente cuentas activas con rol ALUMNO pueden registrar prerregistros.' USING ERRCODE = '42501';
  END IF;

  SELECT a.* INTO v_student FROM public.alumnos_celex a WHERE a.id = v_student_id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expediente de alumno no encontrado.' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_student.estado_administrativo, 'ACTIVO') NOT IN ('ACTIVO', 'EGRESADO') THEN
    RAISE EXCEPTION 'Tu expediente académico se encuentra en estado "%" y no puede registrar nuevas solicitudes.',
      v_student.estado_administrativo
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_idemp IS NULL OR pg_catalog.char_length(v_clean_idemp) < 8 OR pg_catalog.char_length(v_clean_idemp) > 100 THEN
    RAISE EXCEPTION 'Clave de idempotencia obligatoria (8 a 100 caracteres).' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.char_length(v_raw_ref) < 4 OR pg_catalog.char_length(v_raw_ref) > 50 OR v_raw_ref !~ '^[A-Za-z0-9\-_.\s]{4,50}$' THEN
    RAISE EXCEPTION 'La referencia bancaria debe tener entre 4 y 50 caracteres válidos.' USING ERRCODE = '22023';
  END IF;
  v_clean_ref := v_raw_ref;

  v_clean_voucher_sha := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_comprobante_sha256_cliente, ''))), '');
  IF v_clean_voucher_sha IS NOT NULL AND v_clean_voucher_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Huella SHA-256 de cliente inválida para comprobante.' USING ERRCODE = '22023';
  END IF;
  v_clean_id_sha := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_identificacion_sha256_cliente, ''))), '');
  IF v_clean_id_sha IS NOT NULL AND v_clean_id_sha !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Huella SHA-256 de cliente inválida para identificación.' USING ERRCODE = '22023';
  END IF;

  v_eff_horario_norm := pg_catalog.left(pg_catalog.btrim(COALESCE(p_horario_deseado, '')), 100);
  v_eff_telefono := pg_catalog.left(
    COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_telefono_contacto, '')), ''), v_student.telefono, ''),
    50
  );

  -- Serializar idempotencia por alumno + clave ANTES de validar reutilización de archivos
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('prereg_idemp::' || v_student_id || '::' || v_clean_idemp)
  );

  -- Huella canónica completa (OBS-M10-04): incluye TODOS los parámetros persistidos relevantes
  v_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'curso_id', v_clean_curso_id,
          'horario_deseado', v_eff_horario_norm,
          'telefono_contacto', v_eff_telefono,
          'ref', v_clean_ref,
          'comprobante_path', pg_catalog.btrim(COALESCE(p_comprobante_pago_path, '')),
          'identificacion_path', pg_catalog.btrim(COALESCE(p_identificacion_path, '')),
          'comprobante_sha256_cliente', COALESCE(v_clean_voucher_sha, ''),
          'identificacion_sha256_cliente', COALESCE(v_clean_id_sha, '')
        )::TEXT,
        'UTF8'
      )
    ),
    'hex'
  );

  SELECT s.* INTO v_existing
  FROM public.solicitudes_preregistro s
  WHERE s.alumno_id = v_student_id
    AND s.idempotency_key = v_clean_idemp
  LIMIT 1;

  IF FOUND THEN
    IF v_existing.request_fingerprint IS NOT NULL AND v_existing.request_fingerprint = v_fingerprint THEN
      RETURN QUERY
      SELECT v_existing.id, v_existing.folio, v_existing.estado, v_existing.monto_pago,
             v_existing.fecha_registro, v_existing.documento_estado, v_existing.pago_estado;
      RETURN;
    ELSE
      RAISE EXCEPTION 'Conflicto de idempotencia: clave reutilizada con parámetros incompatibles.' USING ERRCODE = '23505';
    END IF;
  END IF;

  -- Verificación fail-closed de archivos en storage.objects (existencia, propietario, metadatos, MIME, tamaño, versión)
  v_clean_voucher := public._assert_valid_prereg_storage_object(p_comprobante_pago_path, 'comprobante', v_uid, 1);
  v_clean_id_doc := public._assert_valid_prereg_storage_object(p_identificacion_path, 'identificacion', v_uid, 1);

  -- Correspondencia de borrador y versión inicial v1 (OBS-M10-04)
  v_voucher_draft := (pg_catalog.string_to_array(v_clean_voucher, '/'))[2];
  v_id_draft := (pg_catalog.string_to_array(v_clean_id_doc, '/'))[2];
  IF v_voucher_draft IS DISTINCT FROM v_id_draft THEN
    RAISE EXCEPTION 'La identificación y el comprobante deben pertenecer al mismo borrador autorizado.' USING ERRCODE = '22023';
  END IF;
  IF v_clean_voucher !~ '/comprobante_v1_' OR v_clean_id_doc !~ '/identificacion_v1_' THEN
    RAISE EXCEPTION 'La solicitud inicial debe vincular exclusivamente archivos de versión inicial (v1).' USING ERRCODE = '22023';
  END IF;

  -- Orden acíclico de bloqueos: cursos_idiomas_celex -> idiomas_celex -> cursos_ocupacion_concurrency_locks
  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_clean_curso_id
  FOR UPDATE;

  IF NOT FOUND OR v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'El grupo seleccionado no existe o no se encuentra activo.' USING ERRCODE = '22023';
  END IF;

  SELECT ic.activo INTO v_lang_active
  FROM public.idiomas_celex ic
  WHERE ic.id = v_course.idioma_id
  FOR SHARE;

  IF NOT FOUND OR v_lang_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'El idioma del grupo seleccionado se encuentra inactivo.' USING ERRCODE = '42501';
  END IF;

  PERFORM public._acquire_course_occupancy_lock(v_course.id);

  -- Contar exclusivamente reservas operables (las reservas históricas no operables no bloquean cupos nuevos)
  SELECT COUNT(*)::INT INTO v_reserved
  FROM public.solicitudes_preregistro s
  WHERE s.curso_id = v_course.id
    AND s.estado = 'APROBADA'
    AND s.inscripcion_id IS NULL
    AND NOT public._is_legacy_non_operable_preregistration(s);

  IF COALESCE(v_course.cupo_ocupado, 0) + v_reserved >= v_course.cupo_maximo THEN
    RAISE EXCEPTION 'El cupo del grupo seleccionado está agotado considerando inscritos y reservas vigentes.' USING ERRCODE = '22023';
  END IF;

  v_eff_identificador := pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(v_student.boleta, ''), v_student.rfc)));
  v_eff_rfc := pg_catalog.upper(pg_catalog.btrim(v_student.rfc));
  v_eff_curp := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_student.curp, ''))), '');
  v_eff_correo := pg_catalog.lower(pg_catalog.btrim(v_student.correo));

  IF EXISTS (
    SELECT 1 FROM public.inscripciones_acreditadas e
    WHERE e.curso_id = v_course.id
      AND e.estado IS DISTINCT FROM 'CANCELADO'
      AND (e.alumno_id = v_student_id OR pg_catalog.upper(pg_catalog.btrim(e.alumno_boleta)) = v_eff_identificador)
  ) THEN
    RAISE EXCEPTION 'Ya cuentas con una inscripción vigente en este grupo.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.solicitudes_preregistro r
    WHERE r.curso_id = v_course.id
      AND r.estado IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA')
      AND r.alumno_id = v_student_id
  ) THEN
    RAISE EXCEPTION 'Ya existe una solicitud activa para este grupo.' USING ERRCODE = '23505';
  END IF;

  v_monto := CASE WHEN v_student.tipo_aspirante = 'INTERNO_IPN' THEN v_course.costo_interno ELSE v_course.costo_externo END;
  v_req_id := 'req-' || gen_random_uuid()::TEXT;
  v_year := pg_catalog.to_char(v_now AT TIME ZONE 'America/Mexico_City', 'YYYY');
  v_fecha := pg_catalog.to_char(v_now AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD HH24:MI');

  v_init_event := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'id', 'evt_' || gen_random_uuid()::TEXT,
      'fecha', v_now,
      'actorRol', 'ALUMNO',
      'accion', 'SOLICITUD_REGISTRADA',
      'estadoAnterior', NULL,
      'estadoPosterior', 'EN_REVISION',
      'detalle', 'Solicitud registrada con identificación y comprobante en almacenamiento privado.'
    )
  );

  LOOP
    v_attempts := v_attempts + 1;
    v_suffix := '';
    FOR v_i IN 1..6 LOOP
      v_suffix := v_suffix || pg_catalog.substr(v_alphabet, 1 + (pg_catalog.floor(pg_catalog.random() * 32))::INT, 1);
    END LOOP;
    v_folio := 'SISAE-CELEX-' || v_year || '-' || v_suffix;
    BEGIN
      INSERT INTO public.solicitudes_preregistro (
        id, folio, alumno_id, aspirante_nombre, tipo_aspirante, identificador, rfc, curp,
        correo, telefono, carrera, curso_id, curso_nombre, idioma, nivel, modalidad,
        horario_deseado, numero_referencia_pago, monto_pago, comprobante_pago_url,
        identificacion_url, fecha_registro, estado,
        documento_estado, documento_version, documento_sha256_cliente,
        pago_estado, pago_version, pago_sha256_cliente,
        idempotency_key, request_fingerprint, eventos_historial
      ) VALUES (
        v_req_id, v_folio, v_student_id, v_student.nombre_completo, v_student.tipo_aspirante,
        v_eff_identificador, v_eff_rfc, v_eff_curp,
        v_eff_correo, v_eff_telefono, COALESCE(v_student.carrera, 'Público Externo / Otra Institución'),
        v_course.id, v_course.nombre, v_course.idioma, v_course.nivel, v_course.modalidad,
        COALESCE(NULLIF(v_eff_horario_norm, ''), v_course.hora_inicio || ' - ' || v_course.hora_fin),
        v_clean_ref, v_monto, v_clean_voucher, v_clean_id_doc, v_fecha, 'EN_REVISION',
        'RECIBIDO', 'doc_v1', v_clean_id_sha,
        'RECIBIDO', 'pay_v1', v_clean_voucher_sha,
        v_clean_idemp, v_fingerprint, v_init_event
      );
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF COALESCE(v_constraint, '') NOT ILIKE '%folio%' THEN
        RAISE;
      END IF;
      IF v_attempts >= 25 THEN
        RAISE EXCEPTION 'No fue posible generar un folio único para la solicitud.';
      END IF;
    END;
  END LOOP;

  -- Registro estructural inmutable en orden determinista (OBS-M10-02):
  -- Impide reutilización concurrente incluso en distintos cursos y en cualquier nivel de aislamiento
  BEGIN
    INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
    SELECT x.storage_path, v_req_id, x.doc_type, x.version_label, v_uid
    FROM (
      VALUES
        (v_clean_id_doc, 'identificacion', 'doc_v1'),
        (v_clean_voucher, 'comprobante', 'pay_v1')
    ) AS x(storage_path, doc_type, version_label)
    ORDER BY x.storage_path ASC;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'No se permite reutilizar un archivo documental ya vinculado a otra solicitud o versión anterior.'
      USING ERRCODE = '23505';
  END;

  PERFORM public._insert_server_audit_log(
    v_student_id,
    'ALUMNO',
    'PREREGISTRATION_SUBMITTED',
    'Solicitud ' || v_folio || ' registrada para grupo ' || v_course.subnivel || ' (' || v_course.id || '), cuota $' || v_monto || '.',
    'CELEX',
    'SUCCESS'
  );

  RETURN QUERY SELECT v_req_id, v_folio, 'EN_REVISION'::VARCHAR(30), v_monto, v_fecha, 'RECIBIDO'::VARCHAR(30), 'RECIBIDO'::VARCHAR(30);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, VARCHAR) TO authenticated;

-- 8B. Reenvío documental/comprobante del alumno (sobrecarga previa retirada)
DROP FUNCTION IF EXISTS public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR);

CREATE OR REPLACE FUNCTION public.resubmit_own_preregistration_voucher(
  p_request_id VARCHAR(50),
  p_numero_referencia_pago TEXT DEFAULT NULL,
  p_comprobante_pago_path TEXT DEFAULT NULL,
  p_identificacion_path TEXT DEFAULT NULL,
  p_comprobante_sha256_cliente VARCHAR(64) DEFAULT NULL,
  p_identificacion_sha256_cliente VARCHAR(64) DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30),
  fecha_reenvio TIMESTAMPTZ,
  documento_estado VARCHAR(30),
  pago_estado VARCHAR(30),
  historial_correcciones JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_student_id VARCHAR(50);
  v_req public.solicitudes_preregistro;
  v_raw_ref TEXT;
  v_next_ref VARCHAR(50);
  v_next_voucher TEXT;
  v_next_id_doc TEXT;
  v_next_doc_state VARCHAR(30);
  v_next_pay_state VARCHAR(30);
  v_next_doc_ver VARCHAR(120);
  v_next_pay_ver VARCHAR(120);
  v_next_doc_sha VARCHAR(64);
  v_next_pay_sha VARCHAR(64);
  v_next_doc_rev_en TIMESTAMPTZ;
  v_next_doc_rev_por UUID;
  v_next_doc_obs TEXT;
  v_next_pay_rev_en TIMESTAMPTZ;
  v_next_pay_rev_por UUID;
  v_next_pay_obs TEXT;
  v_new_voucher_attached BOOLEAN := FALSE;
  v_new_id_attached BOOLEAN := FALSE;
  v_voucher_draft TEXT;
  v_id_draft TEXT;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
  v_now TIMESTAMPTZ := NOW();
  v_entry JSONB;
  v_new_history JSONB;
  v_new_events JSONB;
  v_ver_num INT;
BEGIN
  IF v_uid IS NULL OR public._is_active_student_session() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Acceso denegado: requiere sesión activa de alumno.' USING ERRCODE = '42501';
  END IF;
  v_student_id := public.current_authenticated_student_id();

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '42501';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico no operable mediante el flujo remoto de reenvío.' USING ERRCODE = '42501';
  END IF;

  IF v_req.alumno_id IS DISTINCT FROM v_student_id THEN
    RAISE EXCEPTION 'Sin autorización para corregir esta solicitud.' USING ERRCODE = '42501';
  END IF;

  IF v_req.estado IS DISTINCT FROM 'REQUIERE_CORRECCION' THEN
    RAISE EXCEPTION 'Solo solicitudes en estado REQUIERE_CORRECCION pueden reenviarse.' USING ERRCODE = '42501';
  END IF;

  v_ver_num := pg_catalog.jsonb_array_length(COALESCE(v_req.historial_correcciones, '[]'::jsonb)) + 2;
  v_next_ref := v_req.numero_referencia_pago;
  v_next_voucher := v_req.comprobante_pago_url;
  v_next_id_doc := v_req.identificacion_url;
  v_next_doc_state := v_req.documento_estado;
  v_next_pay_state := v_req.pago_estado;
  v_next_doc_ver := v_req.documento_version;
  v_next_pay_ver := v_req.pago_version;
  v_next_doc_sha := v_req.documento_sha256_cliente;
  v_next_pay_sha := v_req.pago_sha256_cliente;
  v_next_doc_rev_en := v_req.documento_revisado_en;
  v_next_doc_rev_por := v_req.documento_revisado_por;
  v_next_doc_obs := v_req.documento_observacion;
  v_next_pay_rev_en := v_req.pago_revisado_en;
  v_next_pay_rev_por := v_req.pago_revisado_por;
  v_next_pay_obs := v_req.pago_observacion;

  IF p_numero_referencia_pago IS NOT NULL THEN
    v_raw_ref := pg_catalog.btrim(p_numero_referencia_pago);
    IF pg_catalog.char_length(v_raw_ref) < 4 OR pg_catalog.char_length(v_raw_ref) > 50 OR v_raw_ref !~ '^[A-Za-z0-9\-_.\s]{4,50}$' THEN
      RAISE EXCEPTION 'Referencia bancaria inválida (4 a 50 caracteres).' USING ERRCODE = '22023';
    END IF;
    IF v_raw_ref IS DISTINCT FROM COALESCE(v_req.numero_referencia_pago, '') THEN
      v_next_ref := v_raw_ref;
      v_next_pay_state := 'RECIBIDO';
      v_next_pay_ver := 'pay_v' || v_ver_num;
      v_next_pay_rev_en := NULL;
      v_next_pay_rev_por := NULL;
      v_next_pay_obs := NULL;
      v_changed_fields := pg_catalog.array_append(v_changed_fields, 'numeroReferenciaPago');
    END IF;
  END IF;

  IF p_comprobante_pago_path IS NOT NULL THEN
    v_next_voucher := public._assert_valid_prereg_storage_object(p_comprobante_pago_path, 'comprobante', v_uid, v_ver_num);
    IF v_next_voucher IS DISTINCT FROM COALESCE(v_req.comprobante_pago_url, '') THEN
      v_new_voucher_attached := TRUE;
      v_next_pay_state := 'RECIBIDO';
      v_next_pay_ver := 'pay_v' || v_ver_num;
      v_next_pay_rev_en := NULL;
      v_next_pay_rev_por := NULL;
      v_next_pay_obs := NULL;
      v_next_pay_sha := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_comprobante_sha256_cliente, ''))), '');
      IF v_next_pay_sha IS NOT NULL AND v_next_pay_sha !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Huella SHA-256 de cliente inválida para comprobante.' USING ERRCODE = '22023';
      END IF;
      v_changed_fields := pg_catalog.array_append(v_changed_fields, 'comprobantePago');
    END IF;
  END IF;

  IF p_identificacion_path IS NOT NULL THEN
    v_next_id_doc := public._assert_valid_prereg_storage_object(p_identificacion_path, 'identificacion', v_uid, v_ver_num);
    IF v_next_id_doc IS DISTINCT FROM COALESCE(v_req.identificacion_url, '') THEN
      v_new_id_attached := TRUE;
      v_next_doc_state := 'RECIBIDO';
      v_next_doc_ver := 'doc_v' || v_ver_num;
      v_next_doc_rev_en := NULL;
      v_next_doc_rev_por := NULL;
      v_next_doc_obs := NULL;
      v_next_doc_sha := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_identificacion_sha256_cliente, ''))), '');
      IF v_next_doc_sha IS NOT NULL AND v_next_doc_sha !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Huella SHA-256 de cliente inválida para identificación.' USING ERRCODE = '22023';
      END IF;
      v_changed_fields := pg_catalog.array_append(v_changed_fields, 'identificacion');
    END IF;
  END IF;

  IF v_new_voucher_attached AND v_new_id_attached THEN
    v_voucher_draft := (pg_catalog.string_to_array(v_next_voucher, '/'))[2];
    v_id_draft := (pg_catalog.string_to_array(v_next_id_doc, '/'))[2];
    IF v_voucher_draft IS DISTINCT FROM v_id_draft THEN
      RAISE EXCEPTION 'En reenvío simultáneo ambos archivos deben pertenecer al mismo borrador de corrección.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF COALESCE(pg_catalog.array_length(v_changed_fields, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Debe proporcionar al menos una corrección efectiva antes de reenviar.' USING ERRCODE = '22023';
  END IF;

  -- Preservar dictámenes históricos antes de reiniciar los metadatos de revisión vigentes (OBS-M10-03)
  v_entry := pg_catalog.jsonb_build_object(
    'id', 'corr_' || gen_random_uuid()::TEXT,
    'fechaReenvio', v_now,
    'camposCorregidos', to_jsonb(v_changed_fields),
    'observacionAtendida', v_req.observaciones_admin,
    'comprobanteAnterior', CASE WHEN v_new_voucher_attached THEN v_req.comprobante_pago_url ELSE NULL END,
    'comprobanteNuevo', CASE WHEN v_new_voucher_attached THEN v_next_voucher ELSE NULL END,
    'identificacionAnterior', CASE WHEN v_new_id_attached THEN v_req.identificacion_url ELSE NULL END,
    'identificacionNuevo', CASE WHEN v_new_id_attached THEN v_next_id_doc ELSE NULL END,
    'dictamenDocumentoAnterior', CASE WHEN v_new_id_attached THEN pg_catalog.jsonb_build_object(
      'estado', v_req.documento_estado,
      'version', v_req.documento_version,
      'revisadoEn', v_req.documento_revisado_en,
      'revisadoPor', v_req.documento_revisado_por,
      'observacion', v_req.documento_observacion
    ) ELSE NULL END,
    'dictamenPagoAnterior', CASE WHEN (v_new_voucher_attached OR 'numeroReferenciaPago' = ANY(v_changed_fields)) THEN pg_catalog.jsonb_build_object(
      'estado', v_req.pago_estado,
      'version', v_req.pago_version,
      'revisadoEn', v_req.pago_revisado_en,
      'revisadoPor', v_req.pago_revisado_por,
      'observacion', v_req.pago_observacion
    ) ELSE NULL END,
    'estadoAnterior', 'REQUIERE_CORRECCION',
    'estadoPosterior', 'EN_REVISION'
  );
  v_new_history := COALESCE(v_req.historial_correcciones, '[]'::jsonb) || pg_catalog.jsonb_build_array(v_entry);
  v_new_events := COALESCE(v_req.eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'id', 'evt_' || gen_random_uuid()::TEXT,
      'fecha', v_now,
      'actorRol', 'ALUMNO',
      'accion', 'CORRECCION_REENVIADA',
      'estadoAnterior', 'REQUIERE_CORRECCION',
      'estadoPosterior', 'EN_REVISION',
      'detalle', 'Alumno reenvió correcciones (' || pg_catalog.array_to_string(v_changed_fields, ', ') || ').'
    )
  );

  -- Registrar estructuralmente cada nueva versión en solicitudes_preregistro_documentos (OBS-M10-02)
  BEGIN
    IF v_new_id_attached AND v_new_voucher_attached THEN
      INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
      SELECT x.storage_path, v_req.id, x.doc_type, x.version_label, v_uid
      FROM (
        VALUES
          (v_next_id_doc, 'identificacion', v_next_doc_ver),
          (v_next_voucher, 'comprobante', v_next_pay_ver)
      ) AS x(storage_path, doc_type, version_label)
      ORDER BY x.storage_path ASC;
    ELSIF v_new_id_attached THEN
      INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
      VALUES (v_next_id_doc, v_req.id, 'identificacion', v_next_doc_ver, v_uid);
    ELSIF v_new_voucher_attached THEN
      INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
      VALUES (v_next_voucher, v_req.id, 'comprobante', v_next_pay_ver, v_uid);
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'No se permite reutilizar un archivo documental ya vinculado a otra solicitud o versión anterior.'
      USING ERRCODE = '23505';
  END;

  UPDATE public.solicitudes_preregistro
  SET numero_referencia_pago = v_next_ref,
      comprobante_pago_url = v_next_voucher,
      identificacion_url = v_next_id_doc,
      documento_estado = v_next_doc_state,
      documento_version = v_next_doc_ver,
      documento_revisado_en = v_next_doc_rev_en,
      documento_revisado_por = v_next_doc_rev_por,
      documento_observacion = v_next_doc_obs,
      documento_sha256_cliente = v_next_doc_sha,
      pago_estado = v_next_pay_state,
      pago_version = v_next_pay_ver,
      pago_revisado_en = v_next_pay_rev_en,
      pago_revisado_por = v_next_pay_rev_por,
      pago_observacion = v_next_pay_obs,
      pago_sha256_cliente = v_next_pay_sha,
      fecha_reenvio = v_now,
      historial_correcciones = v_new_history,
      eventos_historial = v_new_events,
      estado = 'EN_REVISION'
  WHERE solicitudes_preregistro.id = v_req.id;

  PERFORM public._insert_server_audit_log(
    v_student_id,
    'ALUMNO',
    'PREREGISTRATION_VOUCHER_RESUBMITTED',
    'Reenvío de correcciones en folio ' || v_req.folio || ' (campos: ' || pg_catalog.array_to_string(v_changed_fields, ', ') || ').',
    'CELEX',
    'SUCCESS'
  );

  RETURN QUERY
  SELECT v_req.id, v_req.folio, 'EN_REVISION'::VARCHAR(30), v_now, v_next_doc_state, v_next_pay_state, v_new_history;
END;
$$;

REVOKE ALL ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR) TO authenticated;

-- 8C. Cancelación de solicitud propia por alumno (sin eliminación física; libera reserva si estaba APROBADA)
CREATE OR REPLACE FUNCTION public.cancel_own_preregistration_atomic(
  p_request_id VARCHAR(50),
  p_reason TEXT
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_clean_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_peek_curso_id VARCHAR(50);
  v_req public.solicitudes_preregistro;
  v_prev_estado VARCHAR(30);
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF auth.uid() IS NULL OR public._is_active_student_session() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Acceso denegado: requiere sesión activa de alumno.' USING ERRCODE = '42501';
  END IF;
  v_student_id := public.current_authenticated_student_id();

  IF pg_catalog.char_length(v_clean_reason) < 5 OR pg_catalog.char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Debe indicar un motivo de cancelación (5 a 500 caracteres).' USING ERRCODE = '22023';
  END IF;

  SELECT s.curso_id INTO v_peek_curso_id
  FROM public.solicitudes_preregistro s
  WHERE s.id = pg_catalog.btrim(COALESCE(p_request_id, ''));

  IF v_peek_curso_id IS NOT NULL THEN
    PERFORM 1 FROM public.cursos_idiomas_celex c WHERE c.id = v_peek_curso_id FOR UPDATE;
    PERFORM public._acquire_course_occupancy_lock(v_peek_curso_id);
  END IF;

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '42501';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico no operable mediante cancelación remota.' USING ERRCODE = '42501';
  END IF;

  IF v_req.alumno_id IS DISTINCT FROM v_student_id THEN
    RAISE EXCEPTION 'No tienes autorización para cancelar esta solicitud.' USING ERRCODE = '42501';
  END IF;

  IF v_req.inscripcion_id IS NOT NULL OR v_req.estado = 'INSCRITA' THEN
    RAISE EXCEPTION 'No puedes cancelar una solicitud que ya cuenta con inscripción acreditada.' USING ERRCODE = '42501';
  END IF;

  IF v_req.estado NOT IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA') THEN
    RAISE EXCEPTION 'La solicitud en estado "%" no puede cancelarse.', v_req.estado USING ERRCODE = '42501';
  END IF;

  v_prev_estado := v_req.estado;

  UPDATE public.solicitudes_preregistro
  SET estado = 'CANCELADA',
      observaciones_admin = COALESCE(observaciones_admin, '') ||
        CASE WHEN COALESCE(observaciones_admin, '') = '' THEN '' ELSE E'\n' END ||
        '[Cancelada por alumno] ' || v_clean_reason,
      eventos_historial = COALESCE(eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', 'evt_' || gen_random_uuid()::TEXT,
          'fecha', v_now,
          'actorRol', 'ALUMNO',
          'accion', 'SOLICITUD_CANCELADA_POR_ALUMNO',
          'estadoAnterior', v_prev_estado,
          'estadoPosterior', 'CANCELADA',
          'detalle', v_clean_reason
        )
      )
  WHERE solicitudes_preregistro.id = v_req.id;

  PERFORM public._insert_server_audit_log(
    v_student_id,
    'ALUMNO',
    'PREREGISTRATION_CANCELLED_BY_STUDENT',
    'Folio ' || v_req.folio || ' cancelado por alumno (estado previo: ' || v_prev_estado || ').',
    'CELEX',
    'WARNING'
  );

  RETURN QUERY SELECT v_req.id, v_req.folio, 'CANCELADA'::VARCHAR(30);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_own_preregistration_atomic(VARCHAR, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_own_preregistration_atomic(VARCHAR, TEXT) TO authenticated;

-- 9. RPCs exclusivas de VENTANILLA (rol estrictamente ADMINISTRATIVO; nunca ADMIN sin autorización)
CREATE OR REPLACE FUNCTION public._assert_administrative_ventanilla_actor()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30) := public.current_user_role();
  v_label TEXT;
BEGIN
  IF v_uid IS NULL OR v_role IS DISTINCT FROM 'ADMINISTRATIVO' THEN
    RAISE EXCEPTION 'Acceso denegado: operación reservada exclusivamente al perfil operativo ADMINISTRATIVO (Ventanilla).'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(pg_catalog.btrim(sp.correo), ''), NULLIF(pg_catalog.btrim(u.email), ''), v_uid::text)
    INTO v_label
  FROM auth.users u
  JOIN public.celex_user_roles r ON r.auth_user_id = u.id
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = u.id
  WHERE u.id = v_uid
    AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
    AND r.is_active IS TRUE
    AND r.role = 'ADMINISTRATIVO'
    AND public._is_current_jwt_session_valid(r.session_invalidated_at) IS TRUE
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Acceso denegado: sesión administrativa inactiva, suspendida, sin confirmar o invalidada.'
      USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(v_label, v_uid::text);
END;
$$;

REVOKE ALL ON FUNCTION public._assert_administrative_ventanilla_actor() FROM PUBLIC, anon, authenticated, service_role;

-- 9A. Revisión documental de identificación (versión esperada obligatoria — OBS-M10-03)
DROP FUNCTION IF EXISTS public.admin_review_preregistration_document_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR);

CREATE OR REPLACE FUNCTION public.admin_review_preregistration_document_atomic(
  p_request_id VARCHAR(50),
  p_decision VARCHAR(30),
  p_observation TEXT,
  p_expected_version VARCHAR(120)
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  documento_estado VARCHAR(30),
  documento_revisado_en TIMESTAMPTZ,
  documento_version VARCHAR(120)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_actor TEXT := public._assert_administrative_ventanilla_actor();
  v_decision VARCHAR(30) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_decision, '')));
  v_obs TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_observation, '')), '');
  v_expected_ver VARCHAR(120) := NULLIF(pg_catalog.btrim(COALESCE(p_expected_version, '')), '');
  v_req public.solicitudes_preregistro;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_decision NOT IN ('VALIDADO', 'OBSERVADO', 'RECHAZADO') THEN
    RAISE EXCEPTION 'Dictamen documental inválido (use VALIDADO, OBSERVADO o RECHAZADO).' USING ERRCODE = '22023';
  END IF;

  IF v_expected_ver IS NULL THEN
    RAISE EXCEPTION 'La versión esperada del documento es obligatoria para dictaminar.' USING ERRCODE = '22023';
  END IF;

  IF v_decision IN ('OBSERVADO', 'RECHAZADO') AND (v_obs IS NULL OR pg_catalog.char_length(v_obs) < 5) THEN
    RAISE EXCEPTION 'Debe registrar una observación detallada (mínimo 5 caracteres) al observar o rechazar el documento.' USING ERRCODE = '22023';
  END IF;

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '22023';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico sin alumno_id verificado o con ruta local: requiere regularización previa y no es operable en el flujo nuevo.'
      USING ERRCODE = '42501';
  END IF;

  IF v_req.estado NOT IN ('REGISTRADA', 'EN_REVISION') THEN
    RAISE EXCEPTION 'Solo pueden revisarse documentos de solicitudes en REGISTRADA o EN_REVISION (actual: %).', v_req.estado
      USING ERRCODE = '42501';
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(v_req.documento_version, '')), '') IS NULL
     OR v_req.documento_version IS DISTINCT FROM v_expected_ver THEN
    RAISE EXCEPTION 'La versión del documento cambió concurrentemente o es inválida (esperada: %, actual: %): recargue la solicitud.',
      v_expected_ver, COALESCE(v_req.documento_version, 'ninguna')
      USING ERRCODE = '40001';
  END IF;

  -- Verificar existencia real del archivo de identificación en Storage privado antes de dictaminar (OBS-M10-03)
  IF NULLIF(pg_catalog.btrim(COALESCE(v_req.identificacion_url, '')), '') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o
       WHERE o.bucket_id = 'celex-prereg-docs'
         AND o.name = v_req.identificacion_url
     ) THEN
    RAISE EXCEPTION 'No existe archivo de identificación vigente en almacenamiento privado para dictaminar esta versión.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.solicitudes_preregistro
  SET documento_estado = v_decision,
      documento_revisado_en = v_now,
      documento_revisado_por = v_uid,
      documento_observacion = v_obs,
      estado = CASE WHEN solicitudes_preregistro.estado = 'REGISTRADA' THEN 'EN_REVISION' ELSE solicitudes_preregistro.estado END,
      eventos_historial = COALESCE(solicitudes_preregistro.eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', 'evt_' || gen_random_uuid()::TEXT,
          'fecha', v_now,
          'actorRol', 'ADMINISTRATIVO',
          'accion', 'REVISION_DOCUMENTO_' || v_decision,
          'estadoAnterior', v_req.documento_estado,
          'estadoPosterior', v_decision,
          'detalle', COALESCE(v_obs, 'Identificación validada en ventanilla.')
        )
      )
  WHERE solicitudes_preregistro.id = v_req.id;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_actor, 120),
    'ADMINISTRATIVO',
    'PREREGISTRATION_DOCUMENT_REVIEWED',
    'Folio ' || v_req.folio || ': dictamen documental ' || v_decision || ' (versión ' || COALESCE(v_req.documento_version, 'n/a') || ').',
    'CELEX',
    CASE WHEN v_decision = 'VALIDADO' THEN 'SUCCESS' ELSE 'WARNING' END
  );

  RETURN QUERY SELECT v_req.id, v_req.folio, v_decision, v_now, v_req.documento_version;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_preregistration_document_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_review_preregistration_document_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) TO authenticated;

-- 9B. Revisión y acreditación administrativa de comprobante de pago (versión esperada obligatoria — OBS-M10-03)
DROP FUNCTION IF EXISTS public.admin_review_preregistration_payment_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR);

CREATE OR REPLACE FUNCTION public.admin_review_preregistration_payment_atomic(
  p_request_id VARCHAR(50),
  p_decision VARCHAR(30),
  p_observation TEXT,
  p_expected_version VARCHAR(120)
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  pago_estado VARCHAR(30),
  pago_revisado_en TIMESTAMPTZ,
  pago_version VARCHAR(120)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_actor TEXT := public._assert_administrative_ventanilla_actor();
  v_decision VARCHAR(30) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_decision, '')));
  v_obs TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_observation, '')), '');
  v_expected_ver VARCHAR(120) := NULLIF(pg_catalog.btrim(COALESCE(p_expected_version, '')), '');
  v_req public.solicitudes_preregistro;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_decision NOT IN ('ACREDITADO', 'OBSERVADO', 'RECHAZADO') THEN
    RAISE EXCEPTION 'Dictamen de comprobante inválido (use ACREDITADO, OBSERVADO o RECHAZADO).' USING ERRCODE = '22023';
  END IF;

  IF v_expected_ver IS NULL THEN
    RAISE EXCEPTION 'La versión esperada del comprobante es obligatoria para dictaminar.' USING ERRCODE = '22023';
  END IF;

  IF v_decision IN ('OBSERVADO', 'RECHAZADO') AND (v_obs IS NULL OR pg_catalog.char_length(v_obs) < 5) THEN
    RAISE EXCEPTION 'Debe registrar una observación detallada (mínimo 5 caracteres) al observar o rechazar el comprobante.' USING ERRCODE = '22023';
  END IF;

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '22023';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico sin alumno_id verificado o con ruta local: requiere regularización previa y no es operable en el flujo nuevo.'
      USING ERRCODE = '42501';
  END IF;

  IF v_req.estado NOT IN ('REGISTRADA', 'EN_REVISION') THEN
    RAISE EXCEPTION 'Solo pueden revisarse comprobantes de solicitudes en REGISTRADA o EN_REVISION (actual: %).', v_req.estado
      USING ERRCODE = '42501';
  END IF;

  IF NULLIF(pg_catalog.btrim(COALESCE(v_req.pago_version, '')), '') IS NULL
     OR v_req.pago_version IS DISTINCT FROM v_expected_ver THEN
    RAISE EXCEPTION 'La versión del comprobante cambió concurrentemente o es inválida (esperada: %, actual: %): recargue la solicitud.',
      v_expected_ver, COALESCE(v_req.pago_version, 'ninguna')
      USING ERRCODE = '40001';
  END IF;

  -- Verificar existencia real del comprobante en Storage privado antes de acreditar su revisión (OBS-M10-03)
  IF NULLIF(pg_catalog.btrim(COALESCE(v_req.comprobante_pago_url, '')), '') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects o
       WHERE o.bucket_id = 'celex-prereg-docs'
         AND o.name = v_req.comprobante_pago_url
     ) THEN
    RAISE EXCEPTION 'No existe archivo de comprobante de pago vigente en almacenamiento privado para dictaminar esta versión.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.solicitudes_preregistro
  SET pago_estado = v_decision,
      pago_revisado_en = v_now,
      pago_revisado_por = v_uid,
      pago_observacion = v_obs,
      estado = CASE WHEN solicitudes_preregistro.estado = 'REGISTRADA' THEN 'EN_REVISION' ELSE solicitudes_preregistro.estado END,
      eventos_historial = COALESCE(solicitudes_preregistro.eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', 'evt_' || gen_random_uuid()::TEXT,
          'fecha', v_now,
          'actorRol', 'ADMINISTRATIVO',
          'accion', 'REVISION_PAGO_' || v_decision,
          'estadoAnterior', v_req.pago_estado,
          'estadoPosterior', v_decision,
          'detalle', COALESCE(v_obs, 'Comprobante acreditado administrativamente en ventanilla.')
        )
      )
  WHERE solicitudes_preregistro.id = v_req.id;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_actor, 120),
    'ADMINISTRATIVO',
    'PREREGISTRATION_PAYMENT_REVIEWED',
    'Folio ' || v_req.folio || ': acreditación administrativa de comprobante ' || v_decision || ' (ref ' || v_req.numero_referencia_pago || ', versión ' || COALESCE(v_req.pago_version, 'n/a') || ').',
    'CELEX',
    CASE WHEN v_decision = 'ACREDITADO' THEN 'SUCCESS' ELSE 'WARNING' END
  );

  RETURN QUERY SELECT v_req.id, v_req.folio, v_decision, v_now, v_req.pago_version;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_preregistration_payment_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_review_preregistration_payment_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) TO authenticated;

-- 9C. Transición de estado de solicitud en Ventanilla (con reserva atómica al aprobar)
CREATE OR REPLACE FUNCTION public.admin_update_preregistration_status_atomic(
  p_request_id VARCHAR(50),
  p_next_status VARCHAR(30),
  p_observation TEXT DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30),
  observaciones_admin TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor TEXT := public._assert_administrative_ventanilla_actor();
  v_next VARCHAR(30) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_next_status, '')));
  v_obs TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_observation, '')), '');
  v_peek_curso_id VARCHAR(50);
  v_course public.cursos_idiomas_celex;
  v_lang_active BOOLEAN;
  v_req public.solicitudes_preregistro;
  v_reserved INT := 0;
  v_allowed BOOLEAN := FALSE;
  v_now TIMESTAMPTZ := NOW();
  v_audit_action VARCHAR(100);
BEGIN
  IF v_next NOT IN ('EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA', 'RECHAZADA', 'CANCELADA') THEN
    RAISE EXCEPTION 'Estado destino inválido para gestión de solicitud (%). Para inscribir utilice admin_confirm_enrollment_atomic.', v_next
      USING ERRCODE = '22023';
  END IF;

  IF v_next IN ('REQUIERE_CORRECCION', 'RECHAZADA', 'CANCELADA')
     AND (v_obs IS NULL OR pg_catalog.char_length(v_obs) < 5) THEN
    RAISE EXCEPTION 'Debe registrar una observación administrativa obligatoria (mínimo 5 caracteres) para pasar a %.', v_next
      USING ERRCODE = '22023';
  END IF;

  -- Orden acíclico: bloquear curso -> idioma -> ocupación -> solicitud
  SELECT s.curso_id INTO v_peek_curso_id
  FROM public.solicitudes_preregistro s
  WHERE s.id = pg_catalog.btrim(COALESCE(p_request_id, ''));

  IF v_peek_curso_id IS NOT NULL THEN
    SELECT c.* INTO v_course FROM public.cursos_idiomas_celex c WHERE c.id = v_peek_curso_id FOR UPDATE;
    IF FOUND THEN
      SELECT ic.activo INTO v_lang_active FROM public.idiomas_celex ic WHERE ic.id = v_course.idioma_id FOR SHARE;
      PERFORM public._acquire_course_occupancy_lock(v_course.id);
    END IF;
  END IF;

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '22023';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico no operable mediante el flujo remoto de ventanilla.' USING ERRCODE = '42501';
  END IF;

  IF v_req.inscripcion_id IS NOT NULL OR v_req.estado = 'INSCRITA' THEN
    RAISE EXCEPTION 'No es posible cambiar el estado de una solicitud que ya cuenta con inscripción confirmada.' USING ERRCODE = '42501';
  END IF;

  v_allowed := (
    (v_req.estado = 'REGISTRADA' AND v_next IN ('EN_REVISION', 'CANCELADA'))
    OR (v_req.estado = 'EN_REVISION' AND v_next IN ('REQUIERE_CORRECCION', 'APROBADA', 'RECHAZADA', 'CANCELADA'))
    OR (v_req.estado = 'REQUIERE_CORRECCION' AND v_next IN ('RECHAZADA', 'CANCELADA'))
    OR (v_req.estado = 'APROBADA' AND v_next IN ('CANCELADA'))
  );

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Transición de estado no permitida: % -> %.', v_req.estado, v_next USING ERRCODE = '42501';
  END IF;

  -- Al aprobar: verificar documento validado, pago acreditado, grupo/idioma activos y cupo_ocupado + reservas_activas < cupo_maximo
  IF v_next = 'APROBADA' THEN
    IF v_req.documento_estado IS DISTINCT FROM 'VALIDADO' THEN
      RAISE EXCEPTION 'Prerrequisito faltante: la identificación del alumno debe estar VALIDADA antes de aprobar.' USING ERRCODE = '22023';
    END IF;
    IF v_req.pago_estado IS DISTINCT FROM 'ACREDITADO' THEN
      RAISE EXCEPTION 'Prerrequisito faltante: el comprobante de pago debe estar ACREDITADO antes de aprobar.' USING ERRCODE = '22023';
    END IF;
    IF v_course.id IS NULL OR v_course.activa IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'No es posible aprobar: el grupo asociado no existe o está inactivo.' USING ERRCODE = '42501';
    END IF;
    IF v_lang_active IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'No es posible aprobar: el idioma del grupo se encuentra inactivo.' USING ERRCODE = '42501';
    END IF;

    SELECT COUNT(*)::INT INTO v_reserved
    FROM public.solicitudes_preregistro s
    WHERE s.curso_id = v_course.id
      AND s.estado = 'APROBADA'
      AND s.inscripcion_id IS NULL
      AND NOT public._is_legacy_non_operable_preregistration(s);

    IF COALESCE(v_course.cupo_ocupado, 0) + v_reserved >= v_course.cupo_maximo THEN
      RAISE EXCEPTION 'Cupo agotado: ocupados (%) + reservas activas (%) alcanzaron el cupo máximo (%).',
        COALESCE(v_course.cupo_ocupado, 0), v_reserved, v_course.cupo_maximo
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.solicitudes_preregistro
  SET estado = v_next,
      observaciones_admin = COALESCE(v_obs, solicitudes_preregistro.observaciones_admin),
      eventos_historial = COALESCE(solicitudes_preregistro.eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', 'evt_' || gen_random_uuid()::TEXT,
          'fecha', v_now,
          'actorRol', 'ADMINISTRATIVO',
          'accion', 'SOLICITUD_' || v_next,
          'estadoAnterior', v_req.estado,
          'estadoPosterior', v_next,
          'detalle', COALESCE(v_obs, 'Cambio de estado a ' || v_next || '.')
        )
      )
  WHERE solicitudes_preregistro.id = v_req.id;

  v_audit_action := CASE v_next
    WHEN 'APROBADA' THEN 'PREREGISTRATION_APPROVED'
    WHEN 'REQUIERE_CORRECCION' THEN 'PREREGISTRATION_CORRECTION_REQUESTED'
    WHEN 'RECHAZADA' THEN 'PREREGISTRATION_REJECTED'
    WHEN 'CANCELADA' THEN 'PREREGISTRATION_CANCELLED_BY_ADMIN'
    ELSE 'PREREGISTRATION_REVIEW_STARTED'
  END;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_actor, 120),
    'ADMINISTRATIVO',
    v_audit_action,
    'Folio ' || v_req.folio || ': transición ' || v_req.estado || ' -> ' || v_next || '.',
    'CELEX',
    CASE WHEN v_next = 'APROBADA' THEN 'SUCCESS' ELSE 'WARNING' END
  );

  RETURN QUERY
  SELECT v_req.id, v_req.folio, v_next, COALESCE(v_obs, v_req.observaciones_admin);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_preregistration_status_atomic(VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_preregistration_status_atomic(VARCHAR, VARCHAR, TEXT) TO authenticated;

-- 9D. Confirmación atómica de inscripción (APROBADA -> INSCRITA + reconocimiento de su propia reserva)
CREATE OR REPLACE FUNCTION public.admin_confirm_enrollment_atomic(
  p_request_id VARCHAR(50),
  p_operation_id VARCHAR(100)
)
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  request_id VARCHAR(50),
  folio VARCHAR(40),
  curso_id VARCHAR(50),
  cupo_ocupado_nuevo INT,
  idempotent_replay BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor TEXT := public._assert_administrative_ventanilla_actor();
  v_clean_req_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_request_id, ''));
  v_clean_op_id VARCHAR(100) := NULLIF(pg_catalog.btrim(COALESCE(p_operation_id, '')), '');
  v_existing_req public.solicitudes_preregistro;
  v_peek_curso_id VARCHAR(50);
  v_course public.cursos_idiomas_celex;
  v_lang_active BOOLEAN;
  v_req public.solicitudes_preregistro;
  v_student public.alumnos_celex;
  v_other_reserved INT := 0;
  v_enr_id VARCHAR(50);
  v_horario_texto VARCHAR(100);
  v_fecha_hoy VARCHAR(20);
  v_now TIMESTAMPTZ := NOW();
  v_new_occ INT;
BEGIN
  IF v_clean_op_id IS NULL OR pg_catalog.char_length(v_clean_op_id) < 8 OR pg_catalog.char_length(v_clean_op_id) > 100 THEN
    RAISE EXCEPTION 'Identificador de operación idempotente obligatorio (8 a 100 caracteres).' USING ERRCODE = '22023';
  END IF;

  -- Serializar idempotencia por operation_id
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('confirm_op::' || v_clean_op_id));

  SELECT s.* INTO v_existing_req
  FROM public.solicitudes_preregistro s
  WHERE s.confirmacion_operation_id = v_clean_op_id
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_req.id = v_clean_req_id AND v_existing_req.inscripcion_id IS NOT NULL THEN
      SELECT COALESCE(c.cupo_ocupado, 0) INTO v_new_occ
      FROM public.cursos_idiomas_celex c WHERE c.id = v_existing_req.curso_id;
      RETURN QUERY
      SELECT v_existing_req.inscripcion_id, v_existing_req.id, v_existing_req.folio,
             v_existing_req.curso_id, v_new_occ, TRUE;
      RETURN;
    ELSE
      RAISE EXCEPTION 'Conflicto de idempotencia: operation_id ya utilizado para otra solicitud.' USING ERRCODE = '23505';
    END IF;
  END IF;

  -- Orden acíclico de bloqueos: cursos_idiomas_celex -> idiomas_celex -> cursos_ocupacion_concurrency_locks -> solicitudes_preregistro
  SELECT s.curso_id INTO v_peek_curso_id
  FROM public.solicitudes_preregistro s
  WHERE s.id = v_clean_req_id;

  IF v_peek_curso_id IS NULL THEN
    RAISE EXCEPTION 'Solicitud no encontrada o sin curso asignado.' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_peek_curso_id
  FOR UPDATE;

  IF NOT FOUND OR v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'No es posible confirmar inscripción: el grupo no existe o está inactivo.' USING ERRCODE = '42501';
  END IF;

  SELECT ic.activo INTO v_lang_active
  FROM public.idiomas_celex ic
  WHERE ic.id = v_course.idioma_id
  FOR SHARE;

  IF NOT FOUND OR v_lang_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'No es posible confirmar inscripción: el idioma del grupo se encuentra inactivo.' USING ERRCODE = '42501';
  END IF;

  PERFORM public._acquire_course_occupancy_lock(v_course.id);

  SELECT sr.* INTO v_req
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = v_clean_req_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '22023';
  END IF;

  IF public._is_legacy_non_operable_preregistration(v_req) THEN
    RAISE EXCEPTION 'Registro histórico no operable para inscripción automática sin regularización.' USING ERRCODE = '42501';
  END IF;

  IF v_req.curso_id IS DISTINCT FROM v_course.id THEN
    RAISE EXCEPTION 'El grupo de la solicitud cambió concurrentemente; reintente.' USING ERRCODE = '40001';
  END IF;

  IF v_req.inscripcion_id IS NOT NULL OR v_req.estado = 'INSCRITA' THEN
    RAISE EXCEPTION 'La solicitud ya cuenta con una inscripción confirmada (%).', COALESCE(v_req.inscripcion_id, v_req.folio)
      USING ERRCODE = '23505';
  END IF;

  IF v_req.estado IS DISTINCT FROM 'APROBADA' THEN
    RAISE EXCEPTION 'Solo solicitudes en estado APROBADA pueden confirmarse como inscripción (estado actual: %).', v_req.estado
      USING ERRCODE = '42501';
  END IF;

  IF v_req.documento_estado IS DISTINCT FROM 'VALIDADO' OR v_req.pago_estado IS DISTINCT FROM 'ACREDITADO' THEN
    RAISE EXCEPTION 'La solicitud debe mantener identificación VALIDADA y pago ACREDITADO para confirmar inscripción.' USING ERRCODE = '22023';
  END IF;

  SELECT a.* INTO v_student FROM public.alumnos_celex a WHERE a.id = v_req.alumno_id LIMIT 1;
  IF NOT FOUND OR COALESCE(v_student.estado_administrativo, 'ACTIVO') NOT IN ('ACTIVO', 'EGRESADO') THEN
    RAISE EXCEPTION 'El expediente del alumno no existe o no está habilitado para inscripción.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.inscripciones_acreditadas e
    WHERE e.alumno_id = v_req.alumno_id
      AND e.curso_id = v_course.id
      AND e.estado IS DISTINCT FROM 'CANCELADO'
  ) THEN
    RAISE EXCEPTION 'El alumno ya cuenta con una inscripción activa en este grupo.' USING ERRCODE = '23505';
  END IF;

  -- Reconocer SU PROPIA RESERVA: excluir v_req.id y registros históricos no operables del conteo de otras reservas
  -- Ejemplo: cap 30, ocupados 29, reserva 1 (propia -> v_other_reserved = 0) => 29 + 1 <= 30 (PERMITIDO)
  SELECT COUNT(*)::INT INTO v_other_reserved
  FROM public.solicitudes_preregistro s
  WHERE s.curso_id = v_course.id
    AND s.estado = 'APROBADA'
    AND s.inscripcion_id IS NULL
    AND NOT public._is_legacy_non_operable_preregistration(s)
    AND s.id <> v_req.id;

  IF COALESCE(v_course.cupo_ocupado, 0) + 1 > v_course.cupo_maximo
     OR COALESCE(v_course.cupo_ocupado, 0) + 1 + v_other_reserved > v_course.cupo_maximo THEN
    RAISE EXCEPTION 'Capacidad insuficiente para confirmar inscripción sin sobrecupo (ocupados %, otras reservas %, cupo máximo %).',
      COALESCE(v_course.cupo_ocupado, 0), v_other_reserved, v_course.cupo_maximo
      USING ERRCODE = '22023';
  END IF;

  v_enr_id := 'enr-' || pg_catalog.left(pg_catalog.replace(gen_random_uuid()::TEXT, '-', ''), 20);
  v_fecha_hoy := pg_catalog.to_char(v_now AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD');
  v_horario_texto := pg_catalog.left(
    COALESCE(
      (SELECT pg_catalog.string_agg(d, ', ') FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_course.dias_json, '[]'::jsonb)) AS d),
      ''
    ) || ' ' || v_course.hora_inicio || ' - ' || v_course.hora_fin,
    100
  );

  -- 1) Insertar inscripción acreditada
  INSERT INTO public.inscripciones_acreditadas (
    id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_curp, alumno_nombre,
    alumno_tipo, alumno_carrera, curso_id, curso_nombre, idioma, nivel, grupo,
    profesor_id, profesor_nombre, horario_texto, salon, fecha_inscripcion, estado,
    porcentaje_asistencia, referencia_bancaria_validada, monto_pagado,
    eval_record_mode, esquema_eval_id, esquema_eval_version, numero_oportunidad
  ) VALUES (
    v_enr_id, v_req.folio, v_student.id,
    pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(v_student.boleta, ''), v_student.rfc))),
    v_student.rfc, v_student.curp, v_student.nombre_completo,
    v_student.tipo_aspirante, COALESCE(v_student.carrera, 'Público Externo / Otra Institución'),
    v_course.id, v_course.nombre, v_course.idioma, v_course.nivel, v_course.subnivel,
    v_course.profesor_id, COALESCE(v_course.profesor_nombre, 'Por asignar'),
    v_horario_texto, v_course.salon, v_fecha_hoy, 'INSCRITO',
    0, v_req.numero_referencia_pago, v_req.monto_pago,
    'MODERN_EXPLICIT', 'CELEX_EVAL_2026_V1', '1.0.0', 1
  );

  -- 2) Convertir reserva en INSCRITA dentro de la misma transacción
  UPDATE public.solicitudes_preregistro
  SET estado = 'INSCRITA',
      inscripcion_id = v_enr_id,
      confirmacion_operation_id = v_clean_op_id,
      grupo_asignado = v_course.subnivel,
      salon_asignado = v_course.salon,
      profesor_asignado = COALESCE(v_course.profesor_nombre, 'Por asignar'),
      horario_asignado = v_horario_texto,
      eventos_historial = COALESCE(eventos_historial, '[]'::jsonb) || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'id', 'evt_' || gen_random_uuid()::TEXT,
          'fecha', v_now,
          'actorRol', 'ADMINISTRATIVO',
          'accion', 'INSCRIPCION_CONFIRMADA',
          'estadoAnterior', 'APROBADA',
          'estadoPosterior', 'INSCRITA',
          'detalle', 'Inscripción acreditada ' || v_enr_id || ' en grupo ' || v_course.subnivel || '.'
        )
      )
  WHERE solicitudes_preregistro.id = v_req.id;

  -- 3) Actualización EXCLUSIVA de `cupo_ocupado` (compatible 100% con Mig 05 y OBS-M09-01)
  UPDATE public.cursos_idiomas_celex
  SET cupo_ocupado = COALESCE(cupo_ocupado, 0) + 1
  WHERE cursos_idiomas_celex.id = v_course.id
  RETURNING cupo_ocupado INTO v_new_occ;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_actor, 120),
    'ADMINISTRATIVO',
    'ENROLLMENT_CONFIRMED',
    'Inscripción ' || v_enr_id || ' confirmada para folio ' || v_req.folio || ' en grupo ' || v_course.subnivel || ' (' || v_new_occ || '/' || v_course.cupo_maximo || ').',
    'CELEX',
    'SUCCESS'
  );

  RETURN QUERY SELECT v_enr_id, v_req.id, v_req.folio, v_course.id, v_new_occ, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_confirm_enrollment_atomic(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_confirm_enrollment_atomic(VARCHAR, VARCHAR) TO authenticated;

-- 9E. Cancelación administrativa de inscripción (conserva historial; SIN GREATEST para no ocultar inconsistencias)
CREATE OR REPLACE FUNCTION public.admin_cancel_enrollment_atomic(
  p_enrollment_id VARCHAR(50),
  p_reason TEXT
)
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  estado VARCHAR(30),
  curso_id VARCHAR(50),
  cupo_ocupado_nuevo INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor TEXT := public._assert_administrative_ventanilla_actor();
  v_clean_enr_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_enrollment_id, ''));
  v_clean_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_peek_curso_id VARCHAR(50);
  v_course public.cursos_idiomas_celex;
  v_enr public.inscripciones_acreditadas;
  v_remaining_active INT := 0;
  v_new_occ INT;
BEGIN
  IF pg_catalog.char_length(v_clean_reason) < 5 OR pg_catalog.char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Debe proporcionar un motivo de cancelación (5 a 500 caracteres).' USING ERRCODE = '22023';
  END IF;

  SELECT e.curso_id INTO v_peek_curso_id
  FROM public.inscripciones_acreditadas e
  WHERE e.id = v_clean_enr_id;

  IF v_peek_curso_id IS NULL THEN
    RAISE EXCEPTION 'Inscripción no encontrada.' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_course
  FROM public.cursos_idiomas_celex c
  WHERE c.id = v_peek_curso_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El grupo asociado a la inscripción no existe.' USING ERRCODE = '22023';
  END IF;

  PERFORM public._acquire_course_occupancy_lock(v_course.id);

  SELECT e.* INTO v_enr
  FROM public.inscripciones_acreditadas e
  WHERE e.id = v_clean_enr_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inscripción no encontrada.' USING ERRCODE = '22023';
  END IF;

  IF v_enr.estado = 'CANCELADO' THEN
    RAISE EXCEPTION 'La inscripción ya se encuentra cancelada (no se permite doble liberación de cupo).' USING ERRCODE = '42501';
  END IF;

  IF v_enr.estado = 'ACREDITADO' THEN
    RAISE EXCEPTION 'No es posible cancelar una inscripción histórica ya acreditada.' USING ERRCODE = '42501';
  END IF;

  -- Sin truncar ni ocultar inconsistencias: la excepción revierte la transacción completa para revisión manual
  IF v_course.cupo_ocupado IS NULL OR v_course.cupo_ocupado < 1 THEN
    RAISE EXCEPTION 'Inconsistencia de ocupación detectada en grupo %: cupo_ocupado (%) no permite decremento seguro; operación revertida para revisión administrativa.',
      v_course.subnivel, COALESCE(v_course.cupo_ocupado, -1)
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)::INT INTO v_remaining_active
  FROM public.inscripciones_acreditadas e
  WHERE e.curso_id = v_course.id
    AND e.id <> v_enr.id
    AND e.estado IN ('INSCRITO', 'EN_CURSO');

  IF (v_course.cupo_ocupado - 1) < v_remaining_active THEN
    RAISE EXCEPTION 'Inconsistencia de ocupación detectada en grupo %: cupo resultante (%) sería menor a inscripciones activas restantes (%); operación revertida para revisión administrativa.',
      v_course.subnivel, (v_course.cupo_ocupado - 1), v_remaining_active
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.inscripciones_acreditadas
  SET estado = 'CANCELADO'
  WHERE inscripciones_acreditadas.id = v_enr.id;

  UPDATE public.cursos_idiomas_celex
  SET cupo_ocupado = cupo_ocupado - 1
  WHERE cursos_idiomas_celex.id = v_course.id
  RETURNING cupo_ocupado INTO v_new_occ;

  PERFORM public._insert_server_audit_log(
    pg_catalog.left(v_actor, 120),
    'ADMINISTRATIVO',
    'ENROLLMENT_CANCELLED',
    'Inscripción ' || v_enr.id || ' (folio ' || v_enr.folio || ') cancelada en grupo ' || v_course.subnivel || '. Motivo: ' || v_clean_reason || '. Ocupación: ' || v_new_occ || '/' || v_course.cupo_maximo || '.',
    'CELEX',
    'WARNING'
  );

  RETURN QUERY SELECT v_enr.id, 'CANCELADO'::VARCHAR(30), v_course.id, v_new_occ;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_cancel_enrollment_atomic(VARCHAR, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_cancel_enrollment_atomic(VARCHAR, TEXT) TO authenticated;

-- 10. Vista diagnóstica restringida (security_invoker = true) + RPC autorizada por perfil (OBS-M10-06)
DROP VIEW IF EXISTS public.v_cursos_ocupacion_diagnostico;

CREATE VIEW public.v_cursos_ocupacion_diagnostico
WITH (security_invoker = true) AS
SELECT
  c.id AS curso_id,
  c.subnivel AS codigo_grupo,
  c.nombre AS curso_nombre,
  c.idioma,
  c.semestre_periodo,
  c.activa,
  c.cupo_maximo,
  COALESCE(c.cupo_ocupado, 0) AS cupo_ocupado_almacenado,
  (
    SELECT COUNT(*)::INT FROM public.inscripciones_acreditadas i
    WHERE i.curso_id = c.id AND i.estado IN ('INSCRITO', 'EN_CURSO')
  ) AS inscripciones_efectivas,
  (
    SELECT COUNT(*)::INT FROM public.inscripciones_acreditadas i
    WHERE i.curso_id = c.id AND i.estado = 'CANCELADO'
  ) AS inscripciones_canceladas,
  (
    SELECT COUNT(*)::INT FROM public.solicitudes_preregistro s
    WHERE s.curso_id = c.id
      AND s.estado = 'APROBADA'
      AND s.inscripcion_id IS NULL
      AND NOT public._is_legacy_non_operable_preregistration(s)
  ) AS reservas_aprobadas,
  (
    SELECT COUNT(*)::INT FROM public.solicitudes_preregistro s
    WHERE s.curso_id = c.id
      AND s.estado = 'APROBADA'
      AND s.inscripcion_id IS NULL
      AND public._is_legacy_non_operable_preregistration(s)
  ) AS reservas_historicas_no_operables,
  (
    SELECT COUNT(*)::INT FROM public.solicitudes_preregistro s
    WHERE s.curso_id = c.id AND s.estado IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA')
  ) AS solicitudes_activas,
  COALESCE(c.cupo_ocupado, 0) - (
    SELECT COUNT(*)::INT FROM public.inscripciones_acreditadas i
    WHERE i.curso_id = c.id AND i.estado IN ('INSCRITO', 'EN_CURSO')
  ) AS delta_historico
FROM public.cursos_idiomas_celex c
WHERE public.current_user_role() IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR');

-- Revocar acceso directo desde authenticated/anon/PUBLIC: el acceso autorizado se canaliza por get_course_occupancy_diagnostics()
REVOKE ALL ON public.v_cursos_ocupacion_diagnostico FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_course_occupancy_diagnostics()
RETURNS TABLE (
  curso_id VARCHAR(50),
  codigo_grupo VARCHAR(50),
  curso_nombre VARCHAR(200),
  idioma VARCHAR(50),
  semestre_periodo VARCHAR(30),
  activa BOOLEAN,
  cupo_maximo INT,
  cupo_ocupado_almacenado INT,
  inscripciones_efectivas INT,
  inscripciones_canceladas INT,
  reservas_aprobadas INT,
  reservas_historicas_no_operables INT,
  solicitudes_activas INT,
  delta_historico INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR') THEN
    RAISE EXCEPTION 'Acceso denegado: el diagnóstico de ocupación está restringido a ADMIN, ADMINISTRATIVO y COORDINADOR.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    d.curso_id, d.codigo_grupo, d.curso_nombre, d.idioma, d.semestre_periodo, d.activa,
    d.cupo_maximo, d.cupo_ocupado_almacenado, d.inscripciones_efectivas, d.inscripciones_canceladas,
    d.reservas_aprobadas, d.reservas_historicas_no_operables, d.solicitudes_activas, d.delta_historico
  FROM public.v_cursos_ocupacion_diagnostico d
  ORDER BY d.codigo_grupo ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_course_occupancy_diagnostics() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_course_occupancy_diagnostics() TO authenticated;

-- Backfill idempotente de documentos ya vinculados en solicitudes operables existentes
INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
SELECT
  s.identificacion_url,
  s.id,
  'identificacion',
  COALESCE(NULLIF(pg_catalog.btrim(s.documento_version), ''), 'doc_v1'),
  (pg_catalog.string_to_array(s.identificacion_url, '/'))[1]::UUID
FROM public.solicitudes_preregistro s
WHERE s.alumno_id IS NOT NULL
  AND s.identificacion_url ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{8,64}/identificacion_v[0-9]{1,3}_[a-zA-Z0-9]{6,32}\.(pdf|jpg|jpeg|png)$'
ON CONFLICT (storage_path) DO NOTHING;

INSERT INTO public.solicitudes_preregistro_documentos (storage_path, request_id, doc_type, version_label, owner_uid)
SELECT
  s.comprobante_pago_url,
  s.id,
  'comprobante',
  COALESCE(NULLIF(pg_catalog.btrim(s.pago_version), ''), 'pay_v1'),
  (pg_catalog.string_to_array(s.comprobante_pago_url, '/'))[1]::UUID
FROM public.solicitudes_preregistro s
WHERE s.alumno_id IS NOT NULL
  AND s.comprobante_pago_url ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{8,64}/comprobante_v[0-9]{1,3}_[a-zA-Z0-9]{6,32}\.(pdf|jpg|jpeg|png)$'
ON CONFLICT (storage_path) DO NOTHING;

-- 11. Verificación intra-transacción de invariantes de seguridad, políticas RESTRICTIVE Storage y ausencia de sobrecargas obsoletas
DO $$
DECLARE
  v_submit_overloads INT;
  v_resubmit_overloads INT;
  v_restrictive_storage_policies INT := 0;
  v_storage_rls_enabled BOOLEAN := FALSE;
  v_coord_audit_policies INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_submit_overloads
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'submit_preregistration_atomic';

  SELECT COUNT(*) INTO v_resubmit_overloads
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'resubmit_own_preregistration_voucher';

  IF v_submit_overloads <> 1 OR v_resubmit_overloads <> 1 THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: sobrecargas obsoletas detectadas (submit=%, resubmit=%).',
      v_submit_overloads, v_resubmit_overloads;
  END IF;

  IF pg_catalog.has_function_privilege('anon', 'public.submit_preregistration_atomic(varchar,varchar,text,text,text,varchar,varchar,varchar,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.submit_preregistration_atomic(varchar,varchar,text,text,text,varchar,varchar,varchar,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.resubmit_own_preregistration_voucher(varchar,text,text,text,varchar,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.cancel_own_preregistration_atomic(varchar,text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_review_preregistration_document_atomic(varchar,varchar,text,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_review_preregistration_payment_atomic(varchar,varchar,text,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_update_preregistration_status_atomic(varchar,varchar,text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_confirm_enrollment_atomic(varchar,varchar)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_cancel_enrollment_atomic(varchar,text)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.get_course_occupancy_diagnostics()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', 'public._is_current_jwt_session_valid(timestamptz)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._storage_object_is_linked_internal(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: privilegios EXECUTE no autorizados en RPCs o auxiliares.';
  END IF;

  IF pg_catalog.has_table_privilege('service_role', 'public.cursos_ocupacion_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.cursos_ocupacion_concurrency_locks', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.cursos_ocupacion_concurrency_locks', 'INSERT')
     OR pg_catalog.has_table_privilege('service_role', 'public.solicitudes_preregistro_documentos', 'SELECT')
     OR pg_catalog.has_table_privilege('authenticated', 'public.solicitudes_preregistro_documentos', 'SELECT')
     OR pg_catalog.has_table_privilege('service_role', 'public.solicitudes_preregistro_documentos', 'DELETE')
     OR pg_catalog.has_table_privilege('authenticated', 'public.v_cursos_ocupacion_diagnostico', 'SELECT') THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: tablas/vistas internas deben permanecer cerradas a acceso directo.';
  END IF;

  -- OBS-M10-08: verificar RLS activo y las 5 políticas RESTRICTIVE estructurales sobre storage.objects
  SELECT c.relrowsecurity INTO v_storage_rls_enabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage' AND c.relname = 'objects';

  IF v_storage_rls_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: RLS no está habilitado en storage.objects.';
  END IF;

  SELECT COUNT(*) INTO v_restrictive_storage_policies
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'storage'
    AND p.tablename = 'objects'
    AND p.permissive = 'RESTRICTIVE'
    AND p.policyname IN (
      'p_storage_prereg_docs_restrict_public_guard',
      'p_storage_prereg_docs_restrict_auth_select',
      'p_storage_prereg_docs_restrict_auth_insert',
      'p_storage_prereg_docs_restrict_update',
      'p_storage_prereg_docs_restrict_delete'
    );

  IF v_restrictive_storage_policies <> 5 THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: faltan políticas RESTRICTIVE estructurales en storage.objects (detectadas: %/5).',
      v_restrictive_storage_policies;
  END IF;

  -- OBS-M10-07: verificar ausencia de acceso general a bitacora_auditoria_udi para COORDINADOR
  SELECT COUNT(*) INTO v_coord_audit_policies
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'bitacora_auditoria_udi'
    AND p.cmd IN ('SELECT', 'ALL')
    AND (
      p.policyname = 'p_auditoria_select_coord_admin'
      OR COALESCE(p.qual, '') ILIKE '%COORDINADOR%'
    );

  IF v_coord_audit_policies > 0 THEN
    RAISE EXCEPTION 'Invariante violada en Migración 10: no debe existir política de acceso general a auditoría para COORDINADOR.';
  END IF;
END;
$$;

COMMIT;
