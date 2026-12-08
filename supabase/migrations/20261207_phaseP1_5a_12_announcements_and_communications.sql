-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.5A (MIGRACIÓN 12): ANUNCIOS Y COMUNICADOS CON PERSISTENCIA REMOTA
-- ============================================================================
-- Objetivos:
--   1. Evolucionar de forma estrictamente aditiva la tabla existente
--      `public.anuncios_celex` (sin recrearla ni eliminar registros previos).
--   2. Incorporar audiencia pública o segmentada por roles, vigencia por fecha
--      en zona horaria America/Mexico_City, estado de publicación, fijado,
--      autoría verificable derivada del servidor, control de concurrencia
--      optimista (`version`) e idempotencia (`idempotency_key` + huella SHA-256).
--   3. Revocar escrituras directas (`INSERT`, `UPDATE`, `DELETE`) para `anon`
--      y `authenticated`, canalizando toda mutación a RPCs atómicas
--      `SECURITY DEFINER` con verificación de rol, cuenta activa y sesión.
--   4. Garantizar compatibilidad con el frontend desplegado (`3e7024e`) y con
--      consultas anónimas: `anon` jamás ve borradores, anuncios segmentados
--      internos, inactivos, programados futuros ni vencidos.
--   5. Integrar auditoría verificada en `public.bitacora_auditoria_udi` y
--      añadir el ámbito `'ANNOUNCEMENTS'` en `get_scoped_academic_audit_history`
--      conservando `p_auditoria_select_admin_only` exclusiva para `ADMIN`.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. EVOLUCIÓN ADITIVA DE public.anuncios_celex (PRESERVANDO REGISTROS)
-- ============================================================================
ALTER TABLE public.anuncios_celex
  ADD COLUMN IF NOT EXISTS estado VARCHAR(20) NOT NULL DEFAULT 'PUBLICADO',
  ADD COLUMN IF NOT EXISTS es_publico BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS audiencia_roles TEXT[] NOT NULL DEFAULT ARRAY['PUBLICO']::TEXT[],
  ADD COLUMN IF NOT EXISTS vigente_desde DATE,
  ADD COLUMN IF NOT EXISTS vigente_hasta DATE,
  ADD COLUMN IF NOT EXISTS fijado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS autor_nombre VARCHAR(150) NOT NULL DEFAULT 'Coordinación CELEX UPIICSA',
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by_nombre VARCHAR(150),
  ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(100),
  ADD COLUMN IF NOT EXISTS request_fingerprint VARCHAR(64);

-- Normalización segura y retrocompatible de filas existentes (sin borrar datos)
UPDATE public.anuncios_celex
SET
  estado = CASE
    WHEN estado IN ('BORRADOR', 'PUBLICADO', 'INACTIVO') THEN estado
    WHEN activo = TRUE THEN 'PUBLICADO'
    ELSE 'INACTIVO'
  END,
  activo = CASE
    WHEN estado = 'BORRADOR' THEN FALSE
    WHEN estado = 'INACTIVO' THEN FALSE
    WHEN estado = 'PUBLICADO' THEN TRUE
    ELSE activo
  END,
  categoria = CASE
    WHEN pg_catalog.upper(pg_catalog.btrim(COALESCE(categoria, ''))) IN ('URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL')
      THEN pg_catalog.upper(pg_catalog.btrim(categoria))
    ELSE 'GENERAL'
  END,
  audiencia_roles = CASE
    WHEN audiencia_roles IS NULL OR pg_catalog.cardinality(audiencia_roles) = 0
      THEN ARRAY['PUBLICO']::TEXT[]
    ELSE audiencia_roles
  END,
  es_publico = ('PUBLICO' = ANY(
    CASE
      WHEN audiencia_roles IS NULL OR pg_catalog.cardinality(audiencia_roles) = 0
        THEN ARRAY['PUBLICO']::TEXT[]
      ELSE audiencia_roles
    END
  )),
  autor_nombre = COALESCE(NULLIF(pg_catalog.btrim(autor_nombre), ''), 'Coordinación CELEX UPIICSA'),
  version = GREATEST(1, COALESCE(version, 1));

-- Restricciones de integridad declarativas (reconciliación idempotente)
DO $$
BEGIN
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_categoria;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_estado;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_estado_activo_coherence;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_audiencia_nonempty;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_audiencia_valid_tokens;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_es_publico_coherence;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_vigencia_order;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_version_positive;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_autor_nombre;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_resumen_max;
  ALTER TABLE public.anuncios_celex DROP CONSTRAINT IF EXISTS chk_anuncios_contenido_max;

  ALTER TABLE public.anuncios_celex
    ADD CONSTRAINT chk_anuncios_categoria CHECK (
      categoria IN ('URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL')
    ),
    ADD CONSTRAINT chk_anuncios_estado CHECK (
      estado IN ('BORRADOR', 'PUBLICADO', 'INACTIVO')
    ),
    ADD CONSTRAINT chk_anuncios_estado_activo_coherence CHECK (
      (estado = 'PUBLICADO' AND activo = TRUE)
      OR (estado IN ('BORRADOR', 'INACTIVO') AND activo = FALSE)
    ),
    ADD CONSTRAINT chk_anuncios_audiencia_nonempty CHECK (
      pg_catalog.cardinality(audiencia_roles) >= 1
    ),
    ADD CONSTRAINT chk_anuncios_audiencia_valid_tokens CHECK (
      audiencia_roles <@ ARRAY['PUBLICO', 'ALUMNO', 'DOCENTE', 'COORDINADOR', 'ADMINISTRATIVO', 'ADMIN']::TEXT[]
    ),
    ADD CONSTRAINT chk_anuncios_es_publico_coherence CHECK (
      es_publico = ('PUBLICO' = ANY(audiencia_roles))
    ),
    ADD CONSTRAINT chk_anuncios_vigencia_order CHECK (
      vigente_desde IS NULL OR vigente_hasta IS NULL OR vigente_hasta >= vigente_desde
    ),
    ADD CONSTRAINT chk_anuncios_version_positive CHECK (
      version >= 1
    ),
    ADD CONSTRAINT chk_anuncios_autor_nombre CHECK (
      pg_catalog.char_length(pg_catalog.btrim(autor_nombre)) BETWEEN 2 AND 150
    ),
    ADD CONSTRAINT chk_anuncios_resumen_max CHECK (
      pg_catalog.char_length(pg_catalog.btrim(resumen)) <= 500
    ),
    ADD CONSTRAINT chk_anuncios_contenido_max CHECK (
      pg_catalog.char_length(pg_catalog.btrim(contenido)) <= 6000
    );
END;
$$;

-- Índices deterministas de consulta, segmentación e idempotencia
CREATE INDEX IF NOT EXISTS idx_anuncios_public_active_order
  ON public.anuncios_celex (fijado DESC, fecha_publicacion DESC, id ASC)
  WHERE activo = TRUE AND estado = 'PUBLICADO' AND es_publico = TRUE;

CREATE INDEX IF NOT EXISTS idx_anuncios_audiencia_gin
  ON public.anuncios_celex USING GIN (audiencia_roles);

CREATE INDEX IF NOT EXISTS idx_anuncios_admin_order
  ON public.anuncios_celex (estado, fijado DESC, updated_at DESC, id ASC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_anuncios_idempotency_key
  ON public.anuncios_celex (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ============================================================================
-- 2. FUNCIONES AUXILIARES DETERMINISTAS DE VIGENCIA Y AUTORÍA EN SERVIDOR
-- ============================================================================
CREATE OR REPLACE FUNCTION public._celex_mx_today()
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT (NOW() AT TIME ZONE 'America/Mexico_City')::DATE;
$$;

REVOKE ALL ON FUNCTION public._celex_mx_today() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._celex_mx_today() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public._compute_announcement_effective_status(
  p_estado VARCHAR(20),
  p_activo BOOLEAN,
  p_vigente_desde DATE,
  p_vigente_hasta DATE,
  p_today DATE
)
RETURNS VARCHAR(20)
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN p_estado = 'BORRADOR' THEN 'BORRADOR'::VARCHAR(20)
    WHEN p_estado = 'INACTIVO' OR p_activo IS DISTINCT FROM TRUE THEN 'INACTIVO'::VARCHAR(20)
    WHEN p_vigente_desde IS NOT NULL AND p_vigente_desde > p_today THEN 'PROGRAMADO'::VARCHAR(20)
    WHEN p_vigente_hasta IS NOT NULL AND p_vigente_hasta < p_today THEN 'VENCIDO'::VARCHAR(20)
    ELSE 'PUBLICADO'::VARCHAR(20)
  END;
$$;

REVOKE ALL ON FUNCTION public._compute_announcement_effective_status(VARCHAR, BOOLEAN, DATE, DATE, DATE) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public._compute_announcement_effective_status(VARCHAR, BOOLEAN, DATE, DATE, DATE) TO authenticated;

CREATE OR REPLACE FUNCTION public._normalize_announcement_audience(p_roles TEXT[])
RETURNS TEXT[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_allowed CONSTANT TEXT[] := ARRAY['PUBLICO', 'ALUMNO', 'DOCENTE', 'COORDINADOR', 'ADMINISTRATIVO', 'ADMIN']::TEXT[];
  v_clean TEXT[];
  v_token TEXT;
  v_out TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_roles IS NULL OR pg_catalog.cardinality(p_roles) = 0 THEN
    RAISE EXCEPTION 'Debes seleccionar al menos una audiencia válida para el anuncio.' USING ERRCODE = '22023';
  END IF;

  FOREACH v_token IN ARRAY p_roles LOOP
    v_token := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_token, '')));
    IF v_token = '' OR NOT (v_token = ANY(v_allowed)) THEN
      RAISE EXCEPTION 'Audiencia inválida: %.', COALESCE(v_token, '<vacía>') USING ERRCODE = '22023';
    END IF;
    IF NOT (v_token = ANY(v_out)) THEN
      v_out := pg_catalog.array_append(v_out, v_token);
    END IF;
  END LOOP;

  -- Orden canónico determinista para comparaciones de auditoría e idempotencia
  SELECT pg_catalog.array_agg(t ORDER BY pg_catalog.array_position(v_allowed, t))
    INTO v_clean
  FROM pg_catalog.unnest(v_out) AS t;

  IF v_clean IS NULL OR pg_catalog.cardinality(v_clean) = 0 THEN
    RAISE EXCEPTION 'Debes seleccionar al menos una audiencia válida para el anuncio.' USING ERRCODE = '22023';
  END IF;

  RETURN v_clean;
END;
$$;

REVOKE ALL ON FUNCTION public._normalize_announcement_audience(TEXT[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._resolve_announcement_actor_label(p_uid UUID)
RETURNS VARCHAR(150)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_name TEXT;
  v_role VARCHAR(30);
BEGIN
  SELECT NULLIF(pg_catalog.btrim(sp.nombre_completo), '')
    INTO v_name
  FROM public.celex_staff_profiles sp
  WHERE sp.auth_user_id = p_uid
  LIMIT 1;

  IF v_name IS NULL THEN
    SELECT NULLIF(pg_catalog.btrim(u.email), '')
      INTO v_name
    FROM auth.users u
    WHERE u.id = p_uid
    LIMIT 1;
  END IF;

  v_role := public.current_user_role();
  IF v_name IS NULL THEN
    IF v_role = 'ADMIN' THEN
      v_name := 'Administración SISAE CELEX';
    ELSE
      v_name := 'Coordinación CELEX UPIICSA';
    END IF;
  END IF;

  RETURN pg_catalog.left(v_name, 150)::VARCHAR(150);
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_announcement_actor_label(UUID) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 3. ENDURECIMIENTO DE PERMISOS DE TABLA/COLUMNA Y RLS EN public.anuncios_celex
--    - Sin INSERT, UPDATE ni DELETE directos para anon ni authenticated.
--    - `anon` solo recibe proyección pública segura de anuncios PUBLICADOS,
--      públicos y vigentes en America/Mexico_City.
--    - `authenticated` con cuenta activa ve solo anuncios vigentes autorizados
--      a su rol (o gestión completa para COORDINADOR/ADMIN).
-- ============================================================================
ALTER TABLE public.anuncios_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.anuncios_celex FROM PUBLIC, anon, authenticated;

-- Revocación explícita por columna sobre privilegios heredados de Migración 05
REVOKE INSERT (id, titulo, resumen, contenido, categoria, fecha_publicacion, activo)
  ON public.anuncios_celex FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (titulo, resumen, contenido, categoria, fecha_publicacion, activo)
  ON public.anuncios_celex FROM PUBLIC, anon, authenticated;

-- Proyección de solo lectura estricta (sin exponer created_by, updated_by, idempotency_key ni request_fingerprint a anon)
GRANT SELECT (
  id, titulo, resumen, contenido, categoria, fecha_publicacion, activo,
  estado, es_publico, audiencia_roles, vigente_desde, vigente_hasta,
  fijado, autor_nombre, created_at, updated_at
) ON public.anuncios_celex TO anon;

GRANT SELECT (
  id, titulo, resumen, contenido, categoria, fecha_publicacion, activo,
  estado, es_publico, audiencia_roles, vigente_desde, vigente_hasta,
  fijado, autor_nombre, created_at, updated_at, version
) ON public.anuncios_celex TO authenticated;

DROP POLICY IF EXISTS p_anuncios_anon_select_active ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_anon_select_public_vigente ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_authenticated_select ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_authenticated_select_scoped ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_coord_admin_insert ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_coord_admin_update ON public.anuncios_celex;

CREATE POLICY p_anuncios_anon_select_public_vigente
  ON public.anuncios_celex
  FOR SELECT
  TO anon
  USING (
    activo = TRUE
    AND estado = 'PUBLICADO'
    AND es_publico = TRUE
    AND (vigente_desde IS NULL OR vigente_desde <= public._celex_mx_today())
    AND (vigente_hasta IS NULL OR vigente_hasta >= public._celex_mx_today())
  );

CREATE POLICY p_anuncios_authenticated_select_scoped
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
        AND (
          es_publico = TRUE
          OR public.current_user_role()::TEXT = ANY(audiencia_roles)
        )
        AND (vigente_desde IS NULL OR vigente_desde <= public._celex_mx_today())
        AND (vigente_hasta IS NULL OR vigente_hasta >= public._celex_mx_today())
      )
    )
  );

-- ============================================================================
-- 4. RPCs ATÓMICAS DE GESTIÓN Y CONSULTA DE ANUNCIOS
-- ============================================================================

-- 4.1 Crear o actualizar anuncio (COORDINADOR / ADMIN) con concurrencia,
--     idempotencia en creación y auditoría detallada SERVER_VERIFIED.
CREATE OR REPLACE FUNCTION public.save_announcement_atomic(
  p_id VARCHAR(50),
  p_expected_version INT,
  p_titulo VARCHAR(180),
  p_resumen TEXT,
  p_contenido TEXT,
  p_categoria VARCHAR(40),
  p_audiencia_roles TEXT[],
  p_estado VARCHAR(20),
  p_vigente_desde DATE DEFAULT NULL,
  p_vigente_hasta DATE DEFAULT NULL,
  p_fijado BOOLEAN DEFAULT FALSE,
  p_fecha_publicacion DATE DEFAULT NULL,
  p_idempotency_key VARCHAR(100) DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  titulo VARCHAR(180),
  resumen TEXT,
  contenido TEXT,
  categoria VARCHAR(40),
  fecha_publicacion DATE,
  activo BOOLEAN,
  estado VARCHAR(20),
  estado_efectivo VARCHAR(20),
  es_publico BOOLEAN,
  audiencia_roles TEXT[],
  vigente_desde DATE,
  vigente_hasta DATE,
  fijado BOOLEAN,
  autor_nombre VARCHAR(150),
  updated_by_nombre VARCHAR(150),
  version INT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  server_date_mx DATE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30) := public.current_user_role();
  v_actor_label VARCHAR(150);
  v_today DATE := public._celex_mx_today();
  v_now TIMESTAMPTZ := NOW();
  v_clean_id VARCHAR(50) := NULLIF(pg_catalog.btrim(COALESCE(p_id, '')), '');
  v_clean_titulo VARCHAR(180);
  v_clean_resumen TEXT;
  v_clean_contenido TEXT;
  v_clean_categoria VARCHAR(40);
  v_clean_estado VARCHAR(20);
  v_clean_audiencia TEXT[];
  v_es_publico BOOLEAN;
  v_activo BOOLEAN;
  v_fijado BOOLEAN := COALESCE(p_fijado, FALSE);
  v_fecha_pub DATE;
  v_clean_idem VARCHAR(100) := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
  v_canonical TEXT;
  v_fingerprint VARCHAR(64);
  v_existing public.anuncios_celex;
  v_saved public.anuncios_celex;
  v_eff_status VARCHAR(20);
  v_prev_eff_status VARCHAR(20);
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional activa requerida.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: solo COORDINADOR y ADMIN pueden gestionar anuncios.' USING ERRCODE = '42501';
  END IF;

  v_clean_titulo := pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_titulo, ''), E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g'));
  v_clean_resumen := pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_resumen, ''), E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g'));
  v_clean_contenido := pg_catalog.btrim(pg_catalog.regexp_replace(COALESCE(p_contenido, ''), E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g'));
  v_clean_categoria := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_categoria, '')));
  v_clean_estado := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_estado, '')));

  IF pg_catalog.char_length(v_clean_titulo) < 3 OR pg_catalog.char_length(v_clean_titulo) > 180 THEN
    RAISE EXCEPTION 'El título del anuncio debe tener entre 3 y 180 caracteres.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_clean_resumen) < 3 OR pg_catalog.char_length(v_clean_resumen) > 500 THEN
    RAISE EXCEPTION 'El resumen del anuncio debe tener entre 3 y 500 caracteres.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(v_clean_contenido) < 10 OR pg_catalog.char_length(v_clean_contenido) > 6000 THEN
    RAISE EXCEPTION 'El contenido del anuncio debe tener entre 10 y 6000 caracteres.' USING ERRCODE = '22023';
  END IF;
  IF v_clean_categoria NOT IN ('URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL') THEN
    RAISE EXCEPTION 'Categoría de anuncio inválida: %.', COALESCE(v_clean_categoria, '<vacía>') USING ERRCODE = '22023';
  END IF;
  IF v_clean_estado NOT IN ('BORRADOR', 'PUBLICADO') THEN
    RAISE EXCEPTION 'Estado de guardado inválido: use BORRADOR o PUBLICADO (para desactivar use set_announcement_active_atomic).' USING ERRCODE = '22023';
  END IF;

  v_clean_audiencia := public._normalize_announcement_audience(p_audiencia_roles);
  v_es_publico := ('PUBLICO' = ANY(v_clean_audiencia));

  IF p_vigente_desde IS NOT NULL AND p_vigente_hasta IS NOT NULL AND p_vigente_hasta < p_vigente_desde THEN
    RAISE EXCEPTION 'Rango de vigencia inválido: la fecha de fin no puede ser anterior al inicio.' USING ERRCODE = '22023';
  END IF;

  IF v_clean_estado = 'PUBLICADO' AND p_vigente_hasta IS NOT NULL AND p_vigente_hasta < v_today THEN
    RAISE EXCEPTION 'No es posible publicar o programar un anuncio cuya fecha de fin de vigencia (%) ya venció.', p_vigente_hasta USING ERRCODE = '22023';
  END IF;

  v_activo := (v_clean_estado = 'PUBLICADO');
  IF NOT v_activo THEN
    v_fijado := FALSE;
  END IF;

  v_fecha_pub := COALESCE(p_fecha_publicacion, p_vigente_desde, v_today);
  v_actor_label := public._resolve_announcement_actor_label(v_uid);

  -- =========================================================================
  -- RAMA A: CREACIÓN DE NUEVO ANUNCIO (CON PROTECCIÓN DE IDEMPOTENCIA)
  -- =========================================================================
  IF v_clean_id IS NULL THEN
    IF p_expected_version IS NOT NULL AND p_expected_version <> 0 THEN
      RAISE EXCEPTION 'p_expected_version debe omitirse o ser 0 al crear un anuncio.' USING ERRCODE = '22023';
    END IF;

    IF v_clean_idem IS NOT NULL THEN
      IF pg_catalog.char_length(v_clean_idem) < 8 OR pg_catalog.char_length(v_clean_idem) > 100 THEN
        RAISE EXCEPTION 'La clave de idempotencia debe tener entre 8 y 100 caracteres.' USING ERRCODE = '22023';
      END IF;

      v_canonical := pg_catalog.jsonb_build_object(
        'titulo', v_clean_titulo,
        'resumen', v_clean_resumen,
        'contenido', v_clean_contenido,
        'categoria', v_clean_categoria,
        'audiencia_roles', v_clean_audiencia,
        'estado', v_clean_estado,
        'vigente_desde', p_vigente_desde,
        'vigente_hasta', p_vigente_hasta,
        'fijado', v_fijado,
        'fecha_publicacion', v_fecha_pub
      )::TEXT;
      v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_canonical, 'UTF8')), 'hex');

      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ann_idem::' || v_clean_idem));

      SELECT * INTO v_existing
      FROM public.anuncios_celex a
      WHERE a.idempotency_key = v_clean_idem
      LIMIT 1;

      IF FOUND THEN
        IF v_existing.request_fingerprint IS NOT NULL AND v_existing.request_fingerprint = v_fingerprint THEN
          v_saved := v_existing;
          v_eff_status := public._compute_announcement_effective_status(
            v_saved.estado, v_saved.activo, v_saved.vigente_desde, v_saved.vigente_hasta, v_today
          );
          RETURN QUERY
          SELECT
            v_saved.id, v_saved.titulo, v_saved.resumen, v_saved.contenido, v_saved.categoria,
            v_saved.fecha_publicacion, v_saved.activo, v_saved.estado, v_eff_status,
            v_saved.es_publico, v_saved.audiencia_roles, v_saved.vigente_desde, v_saved.vigente_hasta,
            v_saved.fijado, v_saved.autor_nombre, v_saved.updated_by_nombre, v_saved.version,
            v_saved.created_at, v_saved.updated_at, v_today;
          RETURN;
        ELSE
          RAISE EXCEPTION 'Conflicto de idempotencia: la clave de solicitud ya fue utilizada con un contenido distinto.' USING ERRCODE = '23505';
        END IF;
      END IF;
    END IF;

    v_clean_id := 'ann-' || pg_catalog.replace(gen_random_uuid()::TEXT, '-', '')::VARCHAR(32);

    INSERT INTO public.anuncios_celex (
      id, titulo, resumen, contenido, categoria, fecha_publicacion, activo,
      estado, es_publico, audiencia_roles, vigente_desde, vigente_hasta, fijado,
      autor_nombre, created_by, updated_by, updated_by_nombre, version,
      idempotency_key, request_fingerprint, created_at, updated_at
    ) VALUES (
      v_clean_id, v_clean_titulo, v_clean_resumen, v_clean_contenido, v_clean_categoria, v_fecha_pub, v_activo,
      v_clean_estado, v_es_publico, v_clean_audiencia, p_vigente_desde, p_vigente_hasta, v_fijado,
      v_actor_label, v_uid, v_uid, v_actor_label, 1,
      v_clean_idem, v_fingerprint, v_now, v_now
    )
    RETURNING * INTO v_saved;

    v_eff_status := public._compute_announcement_effective_status(
      v_saved.estado, v_saved.activo, v_saved.vigente_desde, v_saved.vigente_hasta, v_today
    );

    PERFORM public._insert_server_audit_log(
      v_actor_label,
      v_role,
      'ANNOUNCEMENT_CREATED',
      'Anuncio ' || v_saved.id || ' creado (' || v_eff_status || ', audiencia=[' || pg_catalog.array_to_string(v_saved.audiencia_roles, ',') || ']).',
      'ANUNCIOS',
      'SUCCESS'
    );

    IF v_eff_status = 'PROGRAMADO' THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_SCHEDULED',
        'Anuncio ' || v_saved.id || ' programado desde ' || COALESCE(v_saved.vigente_desde::TEXT, 'N/D') || ' hasta ' || COALESCE(v_saved.vigente_hasta::TEXT, 'sin fin') || '.',
        'ANUNCIOS',
        'INFO'
      );
    ELSIF v_eff_status = 'PUBLICADO' THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_PUBLISHED',
        'Anuncio ' || v_saved.id || ' publicado inmediatamente (audiencia=[' || pg_catalog.array_to_string(v_saved.audiencia_roles, ',') || ']).',
        'ANUNCIOS',
        'SUCCESS'
      );
    END IF;

    IF v_saved.fijado THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_PINNED',
        'Anuncio ' || v_saved.id || ' fijado en cartelera.',
        'ANUNCIOS',
        'INFO'
      );
    END IF;

  -- =========================================================================
  -- RAMA B: EDICIÓN DE ANUNCIO EXISTENTE (CON CONTROL DE CONCURRENCIA ESTRICTO)
  -- =========================================================================
  ELSE
    IF p_expected_version IS NULL OR p_expected_version < 1 THEN
      RAISE EXCEPTION 'Control de concurrencia obligatorio: p_expected_version debe ser un entero positivo.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_existing
    FROM public.anuncios_celex a
    WHERE a.id = v_clean_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Anuncio no encontrado (%).', v_clean_id USING ERRCODE = 'P0002';
    END IF;

    IF v_existing.version IS DISTINCT FROM p_expected_version THEN
      RAISE EXCEPTION 'Conflicto de concurrencia: el anuncio % fue modificado por otro usuario (versión esperada %, versión actual %).',
        v_clean_id, p_expected_version, v_existing.version
        USING ERRCODE = '40001';
    END IF;

    v_prev_eff_status := public._compute_announcement_effective_status(
      v_existing.estado, v_existing.activo, v_existing.vigente_desde, v_existing.vigente_hasta, v_today
    );

    UPDATE public.anuncios_celex AS a
    SET
      titulo = v_clean_titulo,
      resumen = v_clean_resumen,
      contenido = v_clean_contenido,
      categoria = v_clean_categoria,
      fecha_publicacion = v_fecha_pub,
      activo = v_activo,
      estado = v_clean_estado,
      es_publico = v_es_publico,
      audiencia_roles = v_clean_audiencia,
      vigente_desde = p_vigente_desde,
      vigente_hasta = p_vigente_hasta,
      fijado = v_fijado,
      updated_by = v_uid,
      updated_by_nombre = v_actor_label,
      version = v_existing.version + 1,
      updated_at = v_now
    WHERE a.id = v_clean_id
    RETURNING * INTO v_saved;

    v_eff_status := public._compute_announcement_effective_status(
      v_saved.estado, v_saved.activo, v_saved.vigente_desde, v_saved.vigente_hasta, v_today
    );

    PERFORM public._insert_server_audit_log(
      v_actor_label,
      v_role,
      'ANNOUNCEMENT_UPDATED',
      'Anuncio ' || v_saved.id || ' actualizado (v' || v_existing.version || ' -> v' || v_saved.version || ', estado=' || v_prev_eff_status || ' -> ' || v_eff_status || ').',
      'ANUNCIOS',
      'INFO'
    );

    IF v_prev_eff_status <> 'PUBLICADO' AND v_eff_status = 'PUBLICADO' THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_PUBLISHED',
        'Anuncio ' || v_saved.id || ' publicado (audiencia=[' || pg_catalog.array_to_string(v_saved.audiencia_roles, ',') || ']).',
        'ANUNCIOS',
        'SUCCESS'
      );
    ELSIF v_prev_eff_status <> 'PROGRAMADO' AND v_eff_status = 'PROGRAMADO' THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_SCHEDULED',
        'Anuncio ' || v_saved.id || ' programado desde ' || COALESCE(v_saved.vigente_desde::TEXT, 'N/D') || '.',
        'ANUNCIOS',
        'INFO'
      );
    END IF;

    IF v_existing.audiencia_roles IS DISTINCT FROM v_saved.audiencia_roles THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_AUDIENCE_CHANGED',
        'Anuncio ' || v_saved.id || ' audiencia [' || pg_catalog.array_to_string(v_existing.audiencia_roles, ',') || '] -> [' || pg_catalog.array_to_string(v_saved.audiencia_roles, ',') || '].',
        'ANUNCIOS',
        'INFO'
      );
    END IF;

    IF v_existing.vigente_desde IS DISTINCT FROM v_saved.vigente_desde
       OR v_existing.vigente_hasta IS DISTINCT FROM v_saved.vigente_hasta THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_VALIDITY_CHANGED',
        'Anuncio ' || v_saved.id || ' vigencia (' || COALESCE(v_existing.vigente_desde::TEXT, 'libre') || '..' || COALESCE(v_existing.vigente_hasta::TEXT, 'libre') || ') -> (' || COALESCE(v_saved.vigente_desde::TEXT, 'libre') || '..' || COALESCE(v_saved.vigente_hasta::TEXT, 'libre') || ').',
        'ANUNCIOS',
        'INFO'
      );
    END IF;

    IF v_existing.fijado IS DISTINCT FROM v_saved.fijado THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        CASE WHEN v_saved.fijado THEN 'ANNOUNCEMENT_PINNED' ELSE 'ANNOUNCEMENT_UNPINNED' END,
        'Anuncio ' || v_saved.id || CASE WHEN v_saved.fijado THEN ' fijado en cartelera.' ELSE ' desfijado de cartelera.' END,
        'ANUNCIOS',
        'INFO'
      );
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    v_saved.id, v_saved.titulo, v_saved.resumen, v_saved.contenido, v_saved.categoria,
    v_saved.fecha_publicacion, v_saved.activo, v_saved.estado, v_eff_status,
    v_saved.es_publico, v_saved.audiencia_roles, v_saved.vigente_desde, v_saved.vigente_hasta,
    v_saved.fijado, v_saved.autor_nombre, v_saved.updated_by_nombre, v_saved.version,
    v_saved.created_at, v_saved.updated_at, v_today;
END;
$$;

REVOKE ALL ON FUNCTION public.save_announcement_atomic(
  VARCHAR, INT, VARCHAR, TEXT, TEXT, VARCHAR, TEXT[], VARCHAR, DATE, DATE, BOOLEAN, DATE, VARCHAR
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_announcement_atomic(
  VARCHAR, INT, VARCHAR, TEXT, TEXT, VARCHAR, TEXT[], VARCHAR, DATE, DATE, BOOLEAN, DATE, VARCHAR
) TO authenticated;

-- 4.2 Desactivar o reactivar anuncio (sin borrado físico, con control de versión)
CREATE OR REPLACE FUNCTION public.set_announcement_active_atomic(
  p_id VARCHAR(50),
  p_active BOOLEAN,
  p_expected_version INT,
  p_reason TEXT DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  titulo VARCHAR(180),
  resumen TEXT,
  contenido TEXT,
  categoria VARCHAR(40),
  fecha_publicacion DATE,
  activo BOOLEAN,
  estado VARCHAR(20),
  estado_efectivo VARCHAR(20),
  es_publico BOOLEAN,
  audiencia_roles TEXT[],
  vigente_desde DATE,
  vigente_hasta DATE,
  fijado BOOLEAN,
  autor_nombre VARCHAR(150),
  updated_by_nombre VARCHAR(150),
  version INT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  server_date_mx DATE
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30) := public.current_user_role();
  v_actor_label VARCHAR(150);
  v_today DATE := public._celex_mx_today();
  v_now TIMESTAMPTZ := NOW();
  v_clean_id VARCHAR(50) := NULLIF(pg_catalog.btrim(COALESCE(p_id, '')), '');
  v_clean_reason TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_existing public.anuncios_celex;
  v_saved public.anuncios_celex;
  v_eff_status VARCHAR(20);
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional activa requerida.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: solo COORDINADOR y ADMIN pueden cambiar la vigencia activa de anuncios.' USING ERRCODE = '42501';
  END IF;
  IF v_clean_id IS NULL THEN
    RAISE EXCEPTION 'Identificador de anuncio obligatorio.' USING ERRCODE = '22023';
  END IF;
  IF p_active IS NULL THEN
    RAISE EXCEPTION 'El parámetro p_active es obligatorio.' USING ERRCODE = '22023';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'Control de concurrencia obligatorio: p_expected_version debe ser un entero positivo.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.anuncios_celex a
  WHERE a.id = v_clean_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Anuncio no encontrado (%).', v_clean_id USING ERRCODE = 'P0002';
  END IF;

  IF v_existing.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Conflicto de concurrencia: el anuncio % fue modificado por otro usuario (versión esperada %, versión actual %).',
      v_clean_id, p_expected_version, v_existing.version
      USING ERRCODE = '40001';
  END IF;

  v_actor_label := public._resolve_announcement_actor_label(v_uid);

  IF p_active = TRUE THEN
    -- Validar que la configuración actual permite reactivación/publicación válida
    PERFORM public._normalize_announcement_audience(v_existing.audiencia_roles);
    IF v_existing.vigente_desde IS NOT NULL AND v_existing.vigente_hasta IS NOT NULL
       AND v_existing.vigente_hasta < v_existing.vigente_desde THEN
      RAISE EXCEPTION 'No se puede reactivar el anuncio: el rango de vigencia está invertido.' USING ERRCODE = '22023';
    END IF;
    IF v_existing.vigente_hasta IS NOT NULL AND v_existing.vigente_hasta < v_today THEN
      RAISE EXCEPTION 'No se puede reactivar el anuncio % porque su vigencia finalizó el %. Edita primero las fechas de vigencia.',
        v_clean_id, v_existing.vigente_hasta USING ERRCODE = '22023';
    END IF;

    UPDATE public.anuncios_celex AS a
    SET
      activo = TRUE,
      estado = 'PUBLICADO',
      updated_by = v_uid,
      updated_by_nombre = v_actor_label,
      version = v_existing.version + 1,
      updated_at = v_now
    WHERE a.id = v_clean_id
    RETURNING * INTO v_saved;

    v_eff_status := public._compute_announcement_effective_status(
      v_saved.estado, v_saved.activo, v_saved.vigente_desde, v_saved.vigente_hasta, v_today
    );

    PERFORM public._insert_server_audit_log(
      v_actor_label,
      v_role,
      'ANNOUNCEMENT_REACTIVATED',
      'Anuncio ' || v_saved.id || ' reactivado (' || v_eff_status || ', v' || v_saved.version || ')' || COALESCE(' · motivo: ' || pg_catalog.left(v_clean_reason, 200), '') || '.',
      'ANUNCIOS',
      'SUCCESS'
    );

    IF v_eff_status = 'PROGRAMADO' THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_SCHEDULED',
        'Anuncio ' || v_saved.id || ' reactivado en modalidad programada desde ' || COALESCE(v_saved.vigente_desde::TEXT, 'N/D') || '.',
        'ANUNCIOS',
        'INFO'
      );
    END IF;
  ELSE
    UPDATE public.anuncios_celex AS a
    SET
      activo = FALSE,
      estado = 'INACTIVO',
      fijado = FALSE,
      updated_by = v_uid,
      updated_by_nombre = v_actor_label,
      version = v_existing.version + 1,
      updated_at = v_now
    WHERE a.id = v_clean_id
    RETURNING * INTO v_saved;

    v_eff_status := 'INACTIVO';

    PERFORM public._insert_server_audit_log(
      v_actor_label,
      v_role,
      'ANNOUNCEMENT_DEACTIVATED',
      'Anuncio ' || v_saved.id || ' desactivado lógicamente (v' || v_saved.version || ')' || COALESCE(' · motivo: ' || pg_catalog.left(v_clean_reason, 200), '') || '.',
      'ANUNCIOS',
      'WARNING'
    );

    IF v_existing.fijado = TRUE THEN
      PERFORM public._insert_server_audit_log(
        v_actor_label,
        v_role,
        'ANNOUNCEMENT_UNPINNED',
        'Anuncio ' || v_saved.id || ' desfijado automáticamente al desactivarse.',
        'ANUNCIOS',
        'INFO'
      );
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    v_saved.id, v_saved.titulo, v_saved.resumen, v_saved.contenido, v_saved.categoria,
    v_saved.fecha_publicacion, v_saved.activo, v_saved.estado, v_eff_status,
    v_saved.es_publico, v_saved.audiencia_roles, v_saved.vigente_desde, v_saved.vigente_hasta,
    v_saved.fijado, v_saved.autor_nombre, v_saved.updated_by_nombre, v_saved.version,
    v_saved.created_at, v_saved.updated_at, v_today;
END;
$$;

REVOKE ALL ON FUNCTION public.set_announcement_active_atomic(VARCHAR, BOOLEAN, INT, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_announcement_active_atomic(VARCHAR, BOOLEAN, INT, TEXT) TO authenticated;

-- 4.3 Consulta administrativa completa de anuncios (COORDINADOR / ADMIN)
CREATE OR REPLACE FUNCTION public.get_announcements_admin_list()
RETURNS TABLE (
  id VARCHAR(50),
  titulo VARCHAR(180),
  resumen TEXT,
  contenido TEXT,
  categoria VARCHAR(40),
  fecha_publicacion DATE,
  activo BOOLEAN,
  estado VARCHAR(20),
  estado_efectivo VARCHAR(20),
  es_publico BOOLEAN,
  audiencia_roles TEXT[],
  vigente_desde DATE,
  vigente_hasta DATE,
  fijado BOOLEAN,
  autor_nombre VARCHAR(150),
  updated_by_nombre VARCHAR(150),
  version INT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  server_date_mx DATE
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_today DATE := public._celex_mx_today();
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional activa requerida.' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: la administración de anuncios está reservada a COORDINADOR y ADMIN.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id, a.titulo, a.resumen, a.contenido, a.categoria,
    a.fecha_publicacion, a.activo, a.estado,
    public._compute_announcement_effective_status(a.estado, a.activo, a.vigente_desde, a.vigente_hasta, v_today) AS estado_efectivo,
    a.es_publico, a.audiencia_roles, a.vigente_desde, a.vigente_hasta,
    a.fijado, a.autor_nombre, a.updated_by_nombre, a.version,
    a.created_at, a.updated_at, v_today
  FROM public.anuncios_celex a
  ORDER BY a.fijado DESC, a.updated_at DESC, a.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_announcements_admin_list() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_announcements_admin_list() TO authenticated;

-- 4.4 Consulta de cartelera interna segmentada por rol del usuario autenticado (5 roles)
--     Devuelve únicamente anuncios PUBLICADOS y vigentes en America/Mexico_City
--     cuya audiencia autoriza explícitamente el rol de la sesión actual.
CREATE OR REPLACE FUNCTION public.get_my_segmented_announcements()
RETURNS TABLE (
  id VARCHAR(50),
  titulo VARCHAR(180),
  resumen TEXT,
  contenido TEXT,
  categoria VARCHAR(40),
  fecha_publicacion DATE,
  es_publico BOOLEAN,
  audiencia_roles TEXT[],
  vigente_desde DATE,
  vigente_hasta DATE,
  fijado BOOLEAN,
  autor_nombre VARCHAR(150),
  updated_at TIMESTAMPTZ,
  server_date_mx DATE
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30) := public.current_user_role();
  v_today DATE := public._celex_mx_today();
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Autenticación institucional activa requerida.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id, a.titulo, a.resumen, a.contenido, a.categoria,
    a.fecha_publicacion, a.es_publico, a.audiencia_roles,
    a.vigente_desde, a.vigente_hasta, a.fijado, a.autor_nombre,
    a.updated_at, v_today
  FROM public.anuncios_celex a
  WHERE a.activo = TRUE
    AND a.estado = 'PUBLICADO'
    AND v_role::TEXT = ANY(a.audiencia_roles)
    AND (a.vigente_desde IS NULL OR a.vigente_desde <= v_today)
    AND (a.vigente_hasta IS NULL OR a.vigente_hasta >= v_today)
  ORDER BY a.fijado DESC, a.fecha_publicacion DESC, a.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_segmented_announcements() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_segmented_announcements() TO authenticated;

-- ============================================================================
-- 5. EXTENSIÓN DE AUDITORÍA ACOTADA CON ÁMBITO 'ANNOUNCEMENTS' (COORDINADOR/ADMIN)
--    Conserva p_auditoria_select_admin_only exclusiva de ADMIN en bitacora_auditoria_udi.
-- ============================================================================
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

  IF v_scope = 'ANNOUNCEMENTS' THEN
    IF v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
      RAISE EXCEPTION 'Acceso denegado al historial operativo de anuncios.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT b.id, b."timestamp", b.usuario, b.rol, b.accion, b.ip_origen, b.detalles, b.modulo, b.nivel_seguridad, b.origen_evento
    FROM public.bitacora_auditoria_udi b
    WHERE b.accion LIKE 'ANNOUNCEMENT_%'
    ORDER BY b."timestamp" DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  RAISE EXCEPTION 'Ámbito de historial operativo inválido.' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_scoped_academic_audit_history(VARCHAR, INT) TO authenticated;

-- ============================================================================
-- 6. VERIFICACIONES INTRA-TRANSACCIÓN DE INVARIANTES DE SEGURIDAD
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'anuncios_celex' AND c.relrowsecurity = TRUE
  ) THEN
    RAISE EXCEPTION 'Invariante M12 violada: RLS no está habilitado en public.anuncios_celex.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'anuncios_celex'
      AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  ) OR EXISTS (
    SELECT 1 FROM information_schema.column_privileges
    WHERE table_schema = 'public' AND table_name = 'anuncios_celex'
      AND grantee IN ('PUBLIC', 'anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE')
  ) THEN
    RAISE EXCEPTION 'Invariante M12 violada: existen privilegios de escritura directa en public.anuncios_celex.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'bitacora_auditoria_udi'
      AND p.policyname = 'p_auditoria_select_admin_only'
  ) THEN
    RAISE EXCEPTION 'Invariante M12 violada: falta p_auditoria_select_admin_only en bitacora_auditoria_udi.';
  END IF;
END;
$$;

COMMIT;
