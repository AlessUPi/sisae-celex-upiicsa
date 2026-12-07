-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (MIGRACIÓN 05): CATÁLOGOS DINÁMICOS (A.5), BLOQUEO CONCURRENTE DE
-- IDIOMAS INACTIVOS, VALIDACIÓN DE CARRERAS ACTIVAS Y TABLAS OPERATIVAS (D/E/F)
-- ============================================================================
-- PRERREQUISITOS:
--   Ejecutar DESPUÉS de Migraciones 01, 02, 03, Paso 03B y Migración 04.
--   NO ejecuta DROP TABLE, TRUNCATE ni eliminaciones físicas.
--   Conserva 100% de los 201 registros existentes e historial académico.
--   Mantiene alumnos_celex.password_hash inaccesible y preserva el esquema MT/FN.
--   Semilla idempotente conciliada con DEMO_ISOLATED (ON CONFLICT DO NOTHING).
-- ============================================================================

BEGIN;

-- 1. Validar prerrequisitos de Migraciones 01, 02, 03, Paso 03B y Migración 04
DO $$
DECLARE
  v_missing TEXT;
  v_rls_off TEXT;
  v_prereg_oid OID;
BEGIN
  SELECT pg_catalog.string_agg(tbl, ', ')
    INTO v_missing
  FROM (VALUES
    ('celex_user_roles'),
    ('celex_staff_profiles'),
    ('alumnos_celex'),
    ('profesores_celex'),
    ('cursos_idiomas_celex'),
    ('solicitudes_preregistro'),
    ('inscripciones_acreditadas'),
    ('bitacora_auditoria_udi'),
    ('support_tickets'),
    ('support_messages'),
    ('support_status_history')
  ) AS req(tbl)
  WHERE to_regclass('public.' || req.tbl) IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: faltan tablas obligatorias (%). Aplique primero Migraciones 01..04.', v_missing;
  END IF;

  SELECT pg_catalog.string_agg(c.relname, ', ')
    INTO v_rls_off
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname IN (
      'celex_user_roles',
      'celex_staff_profiles',
      'alumnos_celex',
      'profesores_celex',
      'cursos_idiomas_celex',
      'solicitudes_preregistro',
      'inscripciones_acreditadas',
      'bitacora_auditoria_udi',
      'support_tickets',
      'support_messages',
      'support_status_history'
    )
    AND c.relrowsecurity IS DISTINCT FROM TRUE;

  IF v_rls_off IS NOT NULL THEN
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: RLS desactivado en (%).', v_rls_off;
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
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: falta trg_guard_last_active_admin de Migración 04.';
  END IF;

  SELECT p.oid INTO v_prereg_oid
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'submit_preregistration_atomic'
  LIMIT 1;

  IF v_prereg_oid IS NULL
     OR pg_catalog.has_function_privilege('anon', v_prereg_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', v_prereg_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: aplique Paso 03B antes de Migración 05 (submit_preregistration_atomic no debe permitir EXECUTE a PUBLIC/anon).';
  END IF;
END;
$$;

-- 2. Función pura de normalización de claves de catálogo (sin acentos, minúsculas, espacios colapsados)
--    Previene duplicados ortográficos ('Inglés' vs 'Ingles') y asegura emparejamiento determinista.
CREATE OR REPLACE FUNCTION public._normalize_catalog_key(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.regexp_replace(
    pg_catalog.translate(
      pg_catalog.lower(pg_catalog.btrim(p_text)),
      'áàäâéèëêíìïîóòöôúùüûñ',
      'aaaaeeeeiiiioooouuuun'
    ),
    '\s+',
    ' ',
    'g'
  );
$$;

REVOKE ALL ON FUNCTION public._normalize_catalog_key(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._normalize_catalog_key(TEXT) TO anon, authenticated;

-- 2B. Triggers internos para sello automático de timestamps (sin privilegios de ejecución para clientes)
CREATE OR REPLACE FUNCTION public._touch_catalog_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.fecha_creacion := OLD.fecha_creacion;
  NEW.fecha_actualizacion := NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._touch_catalog_timestamps() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._touch_operational_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._touch_operational_timestamps() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. CATÁLOGO DINÁMICO DE IDIOMAS Y BANDERAS (E-R2-MVP / TRAMO A.5)
--    Gestión autorizada: COORDINADOR y ADMIN (sin eliminación física).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.idiomas_celex (
  id VARCHAR(50) PRIMARY KEY,
  nombre VARCHAR(80) NOT NULL,
  codigo VARCHAR(16) NOT NULL,
  descripcion TEXT,
  flag_asset_id VARCHAR(40),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_idiomas_celex_nombre CHECK (pg_catalog.length(pg_catalog.btrim(nombre)) >= 2),
  CONSTRAINT chk_idiomas_celex_codigo CHECK (pg_catalog.length(pg_catalog.btrim(codigo)) >= 2)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_idiomas_celex_codigo_upper
  ON public.idiomas_celex (UPPER(pg_catalog.btrim(codigo)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_idiomas_celex_nombre_norm
  ON public.idiomas_celex (public._normalize_catalog_key(nombre));

DROP TRIGGER IF EXISTS trg_idiomas_celex_timestamps ON public.idiomas_celex;
CREATE TRIGGER trg_idiomas_celex_timestamps
  BEFORE UPDATE ON public.idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._touch_catalog_timestamps();

ALTER TABLE public.idiomas_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.idiomas_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion)
  ON public.idiomas_celex TO anon, authenticated;
GRANT INSERT (id, nombre, codigo, descripcion, flag_asset_id, activo)
  ON public.idiomas_celex TO authenticated;
-- El renombrado de `nombre` se canaliza vía rename_language_atomic() para garantizar
-- orden de bloqueos acíclico (cursos_idiomas_celex -> idiomas_celex) sin interbloqueos.
GRANT UPDATE (codigo, descripcion, flag_asset_id, activo)
  ON public.idiomas_celex TO authenticated;

DROP POLICY IF EXISTS p_idiomas_anon_select_active ON public.idiomas_celex;
CREATE POLICY p_idiomas_anon_select_active
  ON public.idiomas_celex FOR SELECT TO anon
  USING (activo = TRUE);

DROP POLICY IF EXISTS p_idiomas_authenticated_select ON public.idiomas_celex;
CREATE POLICY p_idiomas_authenticated_select
  ON public.idiomas_celex FOR SELECT TO authenticated
  USING (
    activo = TRUE
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

DROP POLICY IF EXISTS p_idiomas_coord_admin_insert ON public.idiomas_celex;
CREATE POLICY p_idiomas_coord_admin_insert
  ON public.idiomas_celex FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

DROP POLICY IF EXISTS p_idiomas_coord_admin_update ON public.idiomas_celex;
CREATE POLICY p_idiomas_coord_admin_update
  ON public.idiomas_celex FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('COORDINADOR', 'ADMIN'))
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

-- Semilla idempotente conciliada exactamente con los 6 idiomas base de DEMO_ISOLATED (sin duplicados)
INSERT INTO public.idiomas_celex (id, nombre, codigo, descripcion, flag_asset_id, activo)
VALUES
  ('lang-en', 'Inglés', 'EN', 'Idioma base CELEX UPIICSA (niveles Básico, Intermedio, Avanzado y Certificación TOEFL).', 'gb', TRUE),
  ('lang-fr', 'Francés', 'FR', 'Idioma base CELEX UPIICSA con preparación orientada a certificación DELF.', 'fr', TRUE),
  ('lang-de', 'Alemán', 'DE', 'Idioma base CELEX UPIICSA con orientación técnica y certificación Goethe.', 'de', TRUE),
  ('lang-it', 'Italiano', 'IT', 'Idioma base CELEX UPIICSA con preparación CILS.', 'it', TRUE),
  ('lang-pt', 'Portugués', 'PT', 'Idioma base CELEX UPIICSA en modalidades regular e intensiva.', 'br', TRUE),
  ('lang-ja', 'Japonés', 'JA', 'Idioma base CELEX UPIICSA con formación en escritura y conversación.', 'jp', TRUE)
ON CONFLICT DO NOTHING;

-- Conciliación defensiva: si existiera algún idioma adicional en cursos_idiomas_celex históricos
-- no presente en los 6 base, registrarlo sin duplicar para no huérfanos en oferta/historial.
INSERT INTO public.idiomas_celex (id, nombre, codigo, descripcion, flag_asset_id, activo)
SELECT
  'lang-' || pg_catalog.left(pg_catalog.regexp_replace(public._normalize_catalog_key(c.idioma), '[^a-z0-9]+', '-', 'g'), 36),
  pg_catalog.btrim(c.idioma),
  UPPER(pg_catalog.left(pg_catalog.regexp_replace(public._normalize_catalog_key(c.idioma), '[^a-z0-9]+', '', 'g'), 8)),
  'Idioma conciliado desde oferta histórica CELEX UPIICSA.',
  NULL,
  TRUE
FROM (
  SELECT DISTINCT pg_catalog.btrim(idioma) AS idioma
  FROM public.cursos_idiomas_celex
  WHERE pg_catalog.length(pg_catalog.btrim(COALESCE(idioma, ''))) >= 2
) c
WHERE NOT EXISTS (
  SELECT 1
  FROM public.idiomas_celex ic
  WHERE public._normalize_catalog_key(ic.nombre) = public._normalize_catalog_key(c.idioma)
)
ON CONFLICT DO NOTHING;

-- 3B. OBS-M05-01: Identidad estable idioma_id (FK -> public.idiomas_celex) en cursos_idiomas_celex
--     Conserva la columna cursos_idiomas_celex.idioma sincronizada para retrocompatibilidad del
--     frontend y de submit_preregistration_atomic, evitando desvinculación al renombrar idiomas.
ALTER TABLE public.cursos_idiomas_celex
  ADD COLUMN IF NOT EXISTS idioma_id VARCHAR(50);

ALTER TABLE public.cursos_idiomas_celex
  ALTER COLUMN cupo_ocupado SET DEFAULT 0;

UPDATE public.cursos_idiomas_celex c
SET idioma_id = ic.id
FROM public.idiomas_celex ic
WHERE c.idioma_id IS NULL
  AND public._normalize_catalog_key(ic.nombre) = public._normalize_catalog_key(c.idioma);

DO $$
DECLARE
  v_unlinked INT;
BEGIN
  SELECT COUNT(*) INTO v_unlinked
  FROM public.cursos_idiomas_celex
  WHERE idioma_id IS NULL;

  IF v_unlinked > 0 THEN
    RAISE EXCEPTION 'Conciliación incompleta: existen % cursos sin idioma_id vinculable en idiomas_celex.', v_unlinked;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.cursos_idiomas_celex'::regclass
      AND conname = 'fk_cursos_idiomas_celex_idioma_id'
  ) THEN
    ALTER TABLE public.cursos_idiomas_celex
      ADD CONSTRAINT fk_cursos_idiomas_celex_idioma_id
      FOREIGN KEY (idioma_id) REFERENCES public.idiomas_celex(id) ON DELETE RESTRICT;
  END IF;

  ALTER TABLE public.cursos_idiomas_celex
    ALTER COLUMN idioma_id SET NOT NULL;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_cursos_idiomas_celex_idioma_id
  ON public.cursos_idiomas_celex(idioma_id);

-- Eliminar trigger AFTER UPDATE previo (reemplazado por rename_language_atomic con orden de locks acíclico)
DROP TRIGGER IF EXISTS trg_idiomas_celex_sync_course_name ON public.idiomas_celex;
DROP FUNCTION IF EXISTS public._sync_course_language_name();

-- Guarda contra renombrado directo fuera de rename_language_atomic():
-- evita el ciclo AB-BA (idiomas_celex -> cursos_idiomas_celex vs cursos_idiomas_celex -> idiomas_celex).
CREATE OR REPLACE FUNCTION public._guard_language_direct_rename()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.nombre IS DISTINCT FROM OLD.nombre
     AND pg_catalog.current_setting('sisae.allow_language_rename_sync', TRUE) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Operación denegada: para renombrar un idioma manteniendo sincronizados los cursos sin riesgo de interbloqueo, utilice public.rename_language_atomic().'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_language_direct_rename() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_idiomas_celex_guard_direct_rename ON public.idiomas_celex;
CREATE TRIGGER trg_idiomas_celex_guard_direct_rename
  BEFORE UPDATE OF nombre ON public.idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._guard_language_direct_rename();

-- RPC atómica de renombrado de idioma libre de interbloqueos y desincronizaciones:
-- - Exige READ COMMITTED para asegurar lectura fresca de cursos recién insertados o reasignados.
-- - Adquiere LOCK TABLE cursos_idiomas_celex IN EXCLUSIVE MODE ANTES de bloquear
--   idiomas_celex: permite lecturas concurrentes (SELECT / ACCESS SHARE), serializa tanto
--   escrituras de cursos (INSERT/UPDATE -> ROW EXCLUSIVE) como bloqueos de prerregistro
--   (SELECT ... FOR UPDATE -> ROW SHARE) en orden estrictamente acíclico
--   (cursos_idiomas_celex -> idiomas_celex) y garantiza sincronización 100% consistente.
CREATE OR REPLACE FUNCTION public.rename_language_atomic(
  p_language_id VARCHAR(50),
  p_new_nombre VARCHAR(80)
)
RETURNS TABLE (
  id VARCHAR(50),
  nombre VARCHAR(80),
  cursos_sincronizados INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30) := public.current_user_role();
  v_clean_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_language_id, ''));
  v_clean_nombre VARCHAR(80) := pg_catalog.btrim(COALESCE(p_new_nombre, ''));
  v_old_nombre VARCHAR(80);
  v_synced INT := 0;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN
    RAISE EXCEPTION 'Acceso denegado: requiere cuenta activa de COORDINADOR o ADMIN.' USING ERRCODE = '42501';
  END IF;

  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Operación denegada: rename_language_atomic() requiere aislamiento READ COMMITTED para garantizar sincronización consistente de cursos concurrentes.'
      USING ERRCODE = '25001';
  END IF;

  IF v_clean_id = '' OR pg_catalog.length(v_clean_nombre) < 2 THEN
    RAISE EXCEPTION 'El identificador y el nuevo nombre del idioma son obligatorios (mínimo 2 caracteres).' USING ERRCODE = '22023';
  END IF;

  -- Paso 1: Serializar escrituras y FOR UPDATE sobre cursos_idiomas_celex ANTES de bloquear
  -- idiomas_celex (EXCLUSIVE permite SELECT/ACCESS SHARE concurrentes; elimina ciclos AB-BA
  -- tanto con INSERT/UPDATE de cursos como con submit_preregistration_atomic).
  LOCK TABLE public.cursos_idiomas_celex IN EXCLUSIVE MODE;

  -- Paso 2: Bloquear y validar existencia del idioma en idiomas_celex
  SELECT ic.nombre
    INTO v_old_nombre
  FROM public.idiomas_celex ic
  WHERE ic.id = v_clean_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El idioma (%) no existe en el catálogo.', v_clean_id USING ERRCODE = '22023';
  END IF;

  -- Paso 3: Actualizar nombre en idiomas_celex habilitando bandera transaccional local
  PERFORM pg_catalog.set_config('sisae.allow_language_rename_sync', 'on', TRUE);

  UPDATE public.idiomas_celex ic
  SET nombre = v_clean_nombre
  WHERE ic.id = v_clean_id;

  -- Paso 4: Sincronizar cursos_idiomas_celex.idioma (cubriendo 100% de cursos existentes y recién confirmados)
  UPDATE public.cursos_idiomas_celex c
  SET idioma = pg_catalog.left(v_clean_nombre, 60)
  WHERE c.idioma_id = v_clean_id
    AND c.idioma IS DISTINCT FROM pg_catalog.left(v_clean_nombre, 60);

  GET DIAGNOSTICS v_synced = ROW_COUNT;

  PERFORM public._insert_server_audit_log(
    v_uid::text,
    v_role,
    'RENOMBRADO_IDIOMA_CATALOGO',
    'Idioma ' || v_clean_id || ' renombrado de "' || v_old_nombre || '" a "' || v_clean_nombre || '" (' || v_synced || ' cursos sincronizados).',
    'CELEX',
    'INFO'
  );

  RETURN QUERY SELECT v_clean_id, v_clean_nombre, v_synced;
END;
$$;

REVOKE ALL ON FUNCTION public.rename_language_atomic(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rename_language_atomic(VARCHAR, VARCHAR) TO authenticated;

-- ============================================================================
-- 4. CATÁLOGO INSTITUCIONAL DE CARRERAS (TRAMO A.5)
--    Gestión autorizada EXCLUSIVAMENTE para el rol ADMIN (sin eliminación física).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.carreras_celex (
  id VARCHAR(50) PRIMARY KEY,
  clave VARCHAR(20) NOT NULL,
  nombre VARCHAR(160) NOT NULL,
  tipo_programa VARCHAR(40) NOT NULL DEFAULT 'Licenciatura',
  unidad_academica VARCHAR(80) NOT NULL DEFAULT 'UPIICSA',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_carreras_celex_clave CHECK (pg_catalog.length(pg_catalog.btrim(clave)) >= 2),
  CONSTRAINT chk_carreras_celex_nombre CHECK (pg_catalog.length(pg_catalog.btrim(nombre)) >= 3),
  CONSTRAINT chk_carreras_celex_tipo_programa
    CHECK (tipo_programa IN ('Licenciatura', 'Ingeniería', 'Posgrado', 'Técnico Superior', 'Otro programa'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_carreras_celex_clave_upper
  ON public.carreras_celex (UPPER(pg_catalog.btrim(clave)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_carreras_celex_nombre_norm
  ON public.carreras_celex (public._normalize_catalog_key(nombre));

DROP TRIGGER IF EXISTS trg_carreras_celex_timestamps ON public.carreras_celex;
CREATE TRIGGER trg_carreras_celex_timestamps
  BEFORE UPDATE ON public.carreras_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._touch_catalog_timestamps();

ALTER TABLE public.carreras_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.carreras_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion)
  ON public.carreras_celex TO anon, authenticated;
GRANT INSERT (id, clave, nombre, tipo_programa, unidad_academica, activo)
  ON public.carreras_celex TO authenticated;
GRANT UPDATE (clave, nombre, tipo_programa, unidad_academica, activo)
  ON public.carreras_celex TO authenticated;

DROP POLICY IF EXISTS p_carreras_anon_select_active ON public.carreras_celex;
CREATE POLICY p_carreras_anon_select_active
  ON public.carreras_celex FOR SELECT TO anon
  USING (activo = TRUE);

DROP POLICY IF EXISTS p_carreras_authenticated_select ON public.carreras_celex;
CREATE POLICY p_carreras_authenticated_select
  ON public.carreras_celex FOR SELECT TO authenticated
  USING (
    activo = TRUE
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

DROP POLICY IF EXISTS p_carreras_coord_admin_insert ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_admin_insert ON public.carreras_celex;
CREATE POLICY p_carreras_admin_insert
  ON public.carreras_celex FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() = 'ADMIN');

DROP POLICY IF EXISTS p_carreras_coord_admin_update ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_admin_update ON public.carreras_celex;
CREATE POLICY p_carreras_admin_update
  ON public.carreras_celex FOR UPDATE TO authenticated
  USING (public.current_user_role() = 'ADMIN')
  WITH CHECK (public.current_user_role() = 'ADMIN');

-- Semilla idempotente conciliada con las 6 carreras oficiales UPIICSA de DEMO_ISOLATED
INSERT INTO public.carreras_celex (id, clave, nombre, tipo_programa, unidad_academica, activo)
VALUES
  ('car-lci', 'LCI', 'Licenciatura en Ciencias de la Informática', 'Licenciatura', 'UPIICSA', TRUE),
  ('car-iinf', 'IINF', 'Ingeniería en Informática', 'Ingeniería', 'UPIICSA', TRUE),
  ('car-iia', 'IIA', 'Ingeniería en Inteligencia Artificial', 'Ingeniería', 'UPIICSA', TRUE),
  ('car-it', 'IT', 'Ingeniería en Transporte', 'Ingeniería', 'UPIICSA', TRUE),
  ('car-iind', 'IIND', 'Ingeniería Industrial', 'Ingeniería', 'UPIICSA', TRUE),
  ('car-lai', 'LAI', 'Licenciatura en Administración Industrial', 'Licenciatura', 'UPIICSA', TRUE)
ON CONFLICT DO NOTHING;

-- ============================================================================
-- 5. INTEGRACIÓN DE CARRERAS ACTIVAS EN AUTORREGISTRO DE ALUMNOS (TRAMO A.5)
--    Reemplaza complete_own_student_registration exigiendo carrera activa de
--    public.carreras_celex (con bloqueo FOR SHARE) para aspirantes INTERNO_IPN,
--    conservando intactas todas las validaciones anti-apropiación de Migración 04.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.complete_own_student_registration(
  p_tipo_aspirante VARCHAR(30),
  p_boleta VARCHAR(30),
  p_rfc VARCHAR(13),
  p_nombre_completo VARCHAR(150),
  p_telefono VARCHAR(50),
  p_carrera VARCHAR(120),
  p_semestre INT DEFAULT 1,
  p_turno VARCHAR(30) DEFAULT 'Matutino'
)
RETURNS VARCHAR(50)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_auth_email TEXT;
  v_is_banned BOOLEAN := FALSE;
  v_clean_tipo VARCHAR(30);
  v_clean_rfc VARCHAR(13);
  v_clean_boleta VARCHAR(30);
  v_clean_nombre VARCHAR(150);
  v_clean_tel VARCHAR(50);
  v_input_carrera TEXT;
  v_clean_carrera VARCHAR(120);
  v_career_active BOOLEAN;
  v_career_canonical VARCHAR(160);
  v_clean_turno VARCHAR(30);
  v_new_student_id VARCHAR(50);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión de Supabase Auth requerida para completar el registro.' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_uid::' || v_uid::text));

  IF EXISTS (SELECT 1 FROM public.celex_user_roles WHERE auth_user_id = v_uid) THEN
    RAISE EXCEPTION 'La cuenta autenticada ya cuenta con un perfil asignado en SISAE CELEX.' USING ERRCODE = '42501';
  END IF;

  SELECT
    LOWER(pg_catalog.btrim(u.email)),
    COALESCE(u.banned_until > NOW(), FALSE)
    INTO v_auth_email, v_is_banned
  FROM auth.users u
  WHERE u.id = v_uid
  LIMIT 1;

  IF v_auth_email IS NULL OR v_auth_email = '' THEN
    RAISE EXCEPTION 'No se pudo verificar el correo de la cuenta autenticada.' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_is_banned, TRUE) THEN
    RAISE EXCEPTION 'La cuenta autenticada presenta un bloqueo activo.' USING ERRCODE = '42501';
  END IF;

  v_clean_tipo := UPPER(pg_catalog.btrim(COALESCE(p_tipo_aspirante, '')));
  IF v_clean_tipo IS NULL OR v_clean_tipo NOT IN ('INTERNO_IPN', 'EXTERNO') THEN
    RAISE EXCEPTION 'Tipo de aspirante inválido. Valores permitidos: INTERNO_IPN o EXTERNO.' USING ERRCODE = '22023';
  END IF;

  v_clean_rfc := UPPER(pg_catalog.btrim(COALESCE(p_rfc, '')));
  IF v_clean_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' THEN
    RAISE EXCEPTION 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.' USING ERRCODE = '22023';
  END IF;

  v_input_carrera := pg_catalog.btrim(COALESCE(p_carrera, ''));

  IF v_clean_tipo = 'INTERNO_IPN' THEN
    v_clean_boleta := pg_catalog.btrim(COALESCE(p_boleta, ''));
    IF v_clean_boleta !~ '^[0-9]{10}$' THEN
      RAISE EXCEPTION 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' USING ERRCODE = '22023';
    END IF;

    IF v_input_carrera = '' THEN
      RAISE EXCEPTION 'La carrera activa es obligatoria para alumnos internos del IPN.' USING ERRCODE = '22023';
    END IF;

    SELECT cc.nombre, cc.activo
      INTO v_career_canonical, v_career_active
    FROM public.carreras_celex cc
    WHERE public._normalize_catalog_key(cc.nombre) = public._normalize_catalog_key(v_input_carrera)
       OR UPPER(pg_catalog.btrim(cc.clave)) = UPPER(v_input_carrera)
    LIMIT 1
    FOR SHARE;

    IF NOT FOUND OR v_career_active IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'La carrera seleccionada no existe o no se encuentra activa en el catálogo institucional.' USING ERRCODE = '22023';
    END IF;

    v_clean_carrera := pg_catalog.left(v_career_canonical, 120);
  ELSE
    v_clean_boleta := v_clean_rfc;
    v_clean_carrera := COALESCE(NULLIF(pg_catalog.left(v_input_carrera, 120), ''), 'Público Externo / Otra Institución');
  END IF;

  v_clean_nombre := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo es obligatorio.' USING ERRCODE = '22023';
  END IF;

  v_clean_tel := pg_catalog.btrim(COALESCE(p_telefono, ''));
  v_clean_turno := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_turno, '')), ''), 'Matutino');

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_boleta::' || UPPER(v_clean_boleta)));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_rfc::' || v_clean_rfc));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_email::' || v_auth_email));

  IF EXISTS (
    SELECT 1 FROM public.alumnos_celex a
    WHERE UPPER(pg_catalog.btrim(a.boleta)) = UPPER(v_clean_boleta)
       OR LOWER(pg_catalog.btrim(a.correo)) = v_auth_email
       OR UPPER(pg_catalog.btrim(a.rfc)) = v_clean_rfc
  ) THEN
    RAISE EXCEPTION 'Ya existe un expediente registrado con esa boleta, RFC o correo electrónico.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (SELECT 1 FROM public.celex_staff_profiles s WHERE LOWER(s.correo) = v_auth_email)
     OR EXISTS (SELECT 1 FROM public.profesores_celex p WHERE LOWER(p.correo) = v_auth_email) THEN
    RAISE EXCEPTION 'El correo ingresado corresponde a una cuenta institucional administrada.' USING ERRCODE = '42501';
  END IF;

  v_new_student_id := 'alu-' || pg_catalog.substr(pg_catalog.replace(v_uid::text, '-', ''), 1, 16);

  INSERT INTO public.alumnos_celex (
    id,
    boleta,
    rfc,
    tipo_aspirante,
    nombre_completo,
    correo,
    telefono,
    carrera,
    semestre,
    turno,
    creditos_acumulados,
    password_hash,
    fecha_registro,
    estado_administrativo
  ) VALUES (
    v_new_student_id,
    v_clean_boleta,
    v_clean_rfc,
    v_clean_tipo,
    v_clean_nombre,
    v_auth_email,
    v_clean_tel,
    v_clean_carrera,
    GREATEST(1, LEAST(COALESCE(p_semestre, 1), 12)),
    v_clean_turno,
    0,
    NULL,
    CURRENT_DATE,
    'ACTIVO'
  );

  INSERT INTO public.celex_user_roles (
    auth_user_id,
    role,
    student_id,
    teacher_id,
    is_active
  ) VALUES (
    v_uid,
    'ALUMNO',
    v_new_student_id,
    NULL,
    TRUE
  );

  PERFORM public._insert_server_audit_log(
    v_auth_email,
    'ALUMNO',
    'AUTORREGISTRO_ALUMNO_REMOTO',
    'Alta controlada de expediente de alumno vinculada a Supabase Auth con validación de carrera activa.',
    'UDI_SEGURIDAD',
    'INFO'
  );

  RETURN v_new_student_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_own_student_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_own_student_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR)
  TO authenticated;

-- ============================================================================
-- 6. BLOQUEO CONCURRENTE DE PRERREGISTROS Y ALTA DE CURSOS CON IDIOMAS INACTIVOS
--    - Protege incluso ante invocación directa de submit_preregistration_atomic
--      o desactivación concurrente de idiomas bajo READ COMMITTED, REPEATABLE READ
--      y SERIALIZABLE (mediante bloqueo FOR SHARE sobre public.idiomas_celex).
--    - Conserva 100% de solicitudes, inscripciones y cursos históricos existentes.
-- ============================================================================
CREATE OR REPLACE FUNCTION public._enforce_active_language_on_prereg()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_course_idioma_id VARCHAR(50);
  v_course_idioma VARCHAR(60);
  v_course_activa BOOLEAN;
  v_lang_active BOOLEAN;
BEGIN
  SELECT c.idioma_id, c.idioma, c.activa
    INTO v_course_idioma_id, v_course_idioma, v_course_activa
  FROM public.cursos_idiomas_celex c
  WHERE c.id = NEW.curso_id
  LIMIT 1;

  IF NOT FOUND OR v_course_activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación denegada: el curso seleccionado no existe o no se encuentra activo.'
      USING ERRCODE = '22023';
  END IF;

  -- Bloqueo FOR SHARE por PK estable idioma_id en idiomas_celex (inmune a renombrados):
  -- - Compatible con prerregistros paralelos sobre idiomas activos (sin contención entre alumnos).
  -- - Conflictivo con UPDATE idiomas_celex SET activo = FALSE (FOR NO KEY UPDATE):
  --   * En READ COMMITTED espera al COMMIT de coordinación y lee activo = FALSE (42501).
  --   * En REPEATABLE READ / SERIALIZABLE detecta modificación concurrente y aborta (40001).
  -- - Grafo de locks acíclico: tanto submit_preregistration_atomic como rename_language_atomic
  --   bloquean cursos_idiomas_celex ANTES que idiomas_celex.
  SELECT ic.nombre, ic.activo
    INTO v_course_idioma, v_lang_active
  FROM public.idiomas_celex ic
  WHERE ic.id = v_course_idioma_id
  FOR SHARE;

  IF NOT FOUND OR v_lang_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación denegada: el idioma (%) asociado al curso no se encuentra activo para nuevos prerregistros.', v_course_idioma
      USING ERRCODE = '42501';
  END IF;

  -- Asegurar que el nuevo prerregistro refleje el nombre canónico vigente del idioma
  NEW.idioma := pg_catalog.left(v_course_idioma, 60);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._enforce_active_language_on_prereg() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_active_language_on_prereg ON public.solicitudes_preregistro;
CREATE TRIGGER trg_enforce_active_language_on_prereg
  BEFORE INSERT ON public.solicitudes_preregistro
  FOR EACH ROW
  EXECUTE FUNCTION public._enforce_active_language_on_prereg();

-- Guarda SECURITY INVOKER específica para integridad de cupo_ocupado:
-- Al ejecutarse como SECURITY INVOKER (y NO SECURITY DEFINER), current_user refleja el rol
-- efectivo que invoca la sentencia SQL:
--   * Cliente directo PostgREST (anon / authenticated): current_user IN ('anon', 'authenticated') -> BLOQUEADO (42501)
--     incluso si en el futuro alguien reasignara accidentalmente UPDATE(cupo_ocupado).
--   * RPC autorizada SECURITY DEFINER (propietario postgres) o servicio backend (service_role):
--     current_user = 'postgres' / 'service_role' -> PERMITIDO para incrementar/decrementar ocupación.
CREATE OR REPLACE FUNCTION public._guard_course_occupancy_direct_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.cupo_ocupado IS NULL THEN
      NEW.cupo_ocupado := 0;
    ELSIF NEW.cupo_ocupado <> 0 THEN
      RAISE EXCEPTION 'Operación denegada: todo curso nuevo debe iniciar con cupo_ocupado = 0.' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF current_user IN ('anon', 'authenticated')
       AND NEW.cupo_ocupado IS DISTINCT FROM OLD.cupo_ocupado THEN
      RAISE EXCEPTION 'Operación denegada: cupo_ocupado solo puede modificarse mediante operaciones autorizadas de inscripción.' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_course_occupancy_direct_write() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_guard_course_occupancy_direct_write ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_01_guard_course_occupancy_direct_write
  BEFORE INSERT OR UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._guard_course_occupancy_direct_write();

CREATE OR REPLACE FUNCTION public._enforce_course_integrity_and_active_language()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_lang_id VARCHAR(50);
  v_lang_name VARCHAR(80);
  v_lang_active BOOLEAN;
  v_requires_active_lang BOOLEAN := FALSE;
BEGIN
  IF NEW.cupo_maximo IS NULL OR NEW.cupo_maximo < 1 THEN
    RAISE EXCEPTION 'El cupo máximo del curso debe ser mayor o igual a 1.' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(NEW.cupo_ocupado, 0) < 0 OR COALESCE(NEW.cupo_ocupado, 0) > NEW.cupo_maximo THEN
    RAISE EXCEPTION 'El cupo ocupado no puede ser negativo ni exceder el cupo máximo.' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(NEW.costo_interno, -1) < 0 OR COALESCE(NEW.costo_externo, -1) < 0 THEN
    RAISE EXCEPTION 'Los costos del curso no pueden ser negativos.' USING ERRCODE = '22023';
  END IF;

  -- OBS-M05-01: Resolver y sincronizar idioma_id <-> idioma de manera consistente
  IF NEW.idioma_id IS NOT NULL THEN
    SELECT ic.id, ic.nombre, ic.activo
      INTO v_lang_id, v_lang_name, v_lang_active
    FROM public.idiomas_celex ic
    WHERE ic.id = NEW.idioma_id
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Operación denegada: el idioma_id (%) no existe en el catálogo.', NEW.idioma_id
        USING ERRCODE = '22023';
    END IF;
    NEW.idioma := pg_catalog.left(v_lang_name, 60);
  ELSE
    SELECT ic.id, ic.nombre, ic.activo
      INTO v_lang_id, v_lang_name, v_lang_active
    FROM public.idiomas_celex ic
    WHERE public._normalize_catalog_key(ic.nombre) = public._normalize_catalog_key(COALESCE(NEW.idioma, ''))
    LIMIT 1
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Operación denegada: el idioma (%) no existe en el catálogo.', COALESCE(NEW.idioma, '')
        USING ERRCODE = '22023';
    END IF;
    NEW.idioma_id := v_lang_id;
    NEW.idioma := pg_catalog.left(v_lang_name, 60);
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_requires_active_lang := (NEW.activa IS TRUE);
  ELSIF TG_OP = 'UPDATE' THEN
    -- Exigir idioma activo solo al activar un curso o al cambiarle idioma_id estando activo;
    -- jamás bloquear desactivaciones, renombrados de idioma ni ajustes históricos.
    v_requires_active_lang := (
      NEW.activa IS TRUE
      AND (
        OLD.activa IS DISTINCT FROM TRUE
        OR NEW.idioma_id IS DISTINCT FROM OLD.idioma_id
      )
    );
  END IF;

  IF v_requires_active_lang AND v_lang_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Operación denegada: el idioma (%) se encuentra inactivo en el catálogo.', v_lang_name
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._enforce_course_integrity_and_active_language() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_course_integrity_and_active_language ON public.cursos_idiomas_celex;
CREATE TRIGGER trg_enforce_course_integrity_and_active_language
  BEFORE INSERT OR UPDATE ON public.cursos_idiomas_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._enforce_course_integrity_and_active_language();

-- ============================================================================
-- 7. ASISTENCIAS DOCENTES (FASE D)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.asistencias_celex (
  id VARCHAR(120) PRIMARY KEY,
  curso_id VARCHAR(50) NOT NULL REFERENCES public.cursos_idiomas_celex(id) ON DELETE RESTRICT,
  inscripcion_id VARCHAR(50) NOT NULL REFERENCES public.inscripciones_acreditadas(id) ON DELETE RESTRICT,
  profesor_id VARCHAR(50) NOT NULL REFERENCES public.profesores_celex(id) ON DELETE RESTRICT,
  fecha DATE NOT NULL,
  estatus VARCHAR(20) NOT NULL,
  observaciones TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_asistencias_estatus CHECK (estatus IN ('PRESENTE', 'AUSENTE', 'RETARDO', 'JUSTIFICADO')),
  CONSTRAINT uq_asistencias_grupo_inscripcion_fecha UNIQUE (curso_id, inscripcion_id, fecha)
);

CREATE INDEX IF NOT EXISTS idx_asistencias_curso_fecha
  ON public.asistencias_celex(curso_id, fecha);

CREATE INDEX IF NOT EXISTS idx_asistencias_inscripcion
  ON public.asistencias_celex(inscripcion_id);

DROP TRIGGER IF EXISTS trg_asistencias_celex_timestamps ON public.asistencias_celex;
CREATE TRIGGER trg_asistencias_celex_timestamps
  BEFORE UPDATE ON public.asistencias_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._touch_operational_timestamps();

ALTER TABLE public.asistencias_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.asistencias_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, curso_id, inscripcion_id, profesor_id, fecha, estatus, observaciones, created_at, updated_at)
  ON public.asistencias_celex TO authenticated;
GRANT INSERT (id, curso_id, inscripcion_id, profesor_id, fecha, estatus, observaciones)
  ON public.asistencias_celex TO authenticated;
GRANT UPDATE (estatus, observaciones)
  ON public.asistencias_celex TO authenticated;

DROP POLICY IF EXISTS p_asistencias_select_scoped ON public.asistencias_celex;
CREATE POLICY p_asistencias_select_scoped
  ON public.asistencias_celex FOR SELECT TO authenticated
  USING (
    public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
    OR EXISTS (
      SELECT 1
      FROM public.cursos_idiomas_celex c
      WHERE c.id = asistencias_celex.curso_id
        AND c.profesor_id = public.current_authenticated_teacher_id()
    )
    OR EXISTS (
      SELECT 1
      FROM public.inscripciones_acreditadas i
      WHERE i.id = asistencias_celex.inscripcion_id
        AND i.alumno_id = public.current_authenticated_student_id()
    )
  );

CREATE OR REPLACE FUNCTION public._teacher_owns_active_enrollment(
  p_curso_id VARCHAR(50),
  p_inscripcion_id VARCHAR(50)
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.cursos_idiomas_celex c
    JOIN public.inscripciones_acreditadas i ON i.curso_id = c.id
    WHERE c.id = p_curso_id
      AND i.id = p_inscripcion_id
      AND i.estado IS DISTINCT FROM 'CANCELADO'
      AND c.profesor_id = public.current_authenticated_teacher_id()
  );
$$;

REVOKE ALL ON FUNCTION public._teacher_owns_active_enrollment(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._teacher_owns_active_enrollment(VARCHAR, VARCHAR) TO authenticated;

DROP POLICY IF EXISTS p_asistencias_teacher_insert ON public.asistencias_celex;
CREATE POLICY p_asistencias_teacher_insert
  ON public.asistencias_celex FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() = 'DOCENTE'
    AND profesor_id = public.current_authenticated_teacher_id()
    AND public._teacher_owns_active_enrollment(asistencias_celex.curso_id, asistencias_celex.inscripcion_id)
  );

DROP POLICY IF EXISTS p_asistencias_teacher_update ON public.asistencias_celex;
CREATE POLICY p_asistencias_teacher_update
  ON public.asistencias_celex FOR UPDATE TO authenticated
  USING (
    public.current_user_role() = 'DOCENTE'
    AND profesor_id = public.current_authenticated_teacher_id()
    AND public._teacher_owns_active_enrollment(asistencias_celex.curso_id, asistencias_celex.inscripcion_id)
  )
  WITH CHECK (
    public.current_user_role() = 'DOCENTE'
    AND profesor_id = public.current_authenticated_teacher_id()
    AND public._teacher_owns_active_enrollment(asistencias_celex.curso_id, asistencias_celex.inscripcion_id)
  );

-- ============================================================================
-- 8. NOTIFICACIONES Y ANUNCIOS INSTITUCIONALES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notificaciones_celex (
  id VARCHAR(64) PRIMARY KEY,
  destinatario_auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  destinatario_rol VARCHAR(30) NOT NULL,
  tipo VARCHAR(40) NOT NULL DEFAULT 'INFORMATIVA',
  titulo VARCHAR(160) NOT NULL,
  mensaje TEXT NOT NULL,
  leida BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_notificaciones_rol CHECK (destinatario_rol IN ('ALUMNO', 'DOCENTE', 'ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')),
  CONSTRAINT chk_notificaciones_titulo CHECK (pg_catalog.length(pg_catalog.btrim(titulo)) >= 2),
  CONSTRAINT chk_notificaciones_mensaje CHECK (pg_catalog.length(pg_catalog.btrim(mensaje)) >= 2)
);

CREATE INDEX IF NOT EXISTS idx_notificaciones_destinatario_fecha
  ON public.notificaciones_celex(destinatario_auth_user_id, created_at DESC);

ALTER TABLE public.notificaciones_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.notificaciones_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, destinatario_auth_user_id, destinatario_rol, tipo, titulo, mensaje, leida, metadata_json, created_at)
  ON public.notificaciones_celex TO authenticated;
GRANT UPDATE (leida)
  ON public.notificaciones_celex TO authenticated;

-- Exige cuenta efectiva activa (bloquea lectura y mutación a usuarios inactivos o baneados con JWT vigente)
DROP POLICY IF EXISTS p_notificaciones_select_own ON public.notificaciones_celex;
CREATE POLICY p_notificaciones_select_own
  ON public.notificaciones_celex FOR SELECT TO authenticated
  USING (
    destinatario_auth_user_id = auth.uid()
    AND public.current_user_role() IS NOT NULL
  );

DROP POLICY IF EXISTS p_notificaciones_update_own_read ON public.notificaciones_celex;
CREATE POLICY p_notificaciones_update_own_read
  ON public.notificaciones_celex FOR UPDATE TO authenticated
  USING (
    destinatario_auth_user_id = auth.uid()
    AND public.current_user_role() IS NOT NULL
  )
  WITH CHECK (
    destinatario_auth_user_id = auth.uid()
    AND public.current_user_role() IS NOT NULL
  );

CREATE TABLE IF NOT EXISTS public.anuncios_celex (
  id VARCHAR(50) PRIMARY KEY,
  titulo VARCHAR(180) NOT NULL,
  resumen TEXT NOT NULL,
  contenido TEXT NOT NULL,
  categoria VARCHAR(40) NOT NULL DEFAULT 'CONVOCATORIA',
  fecha_publicacion DATE NOT NULL DEFAULT CURRENT_DATE,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_anuncios_titulo CHECK (pg_catalog.length(pg_catalog.btrim(titulo)) >= 3),
  CONSTRAINT chk_anuncios_resumen CHECK (pg_catalog.length(pg_catalog.btrim(resumen)) >= 3),
  CONSTRAINT chk_anuncios_contenido CHECK (pg_catalog.length(pg_catalog.btrim(contenido)) >= 3)
);

DROP TRIGGER IF EXISTS trg_anuncios_celex_timestamps ON public.anuncios_celex;
CREATE TRIGGER trg_anuncios_celex_timestamps
  BEFORE UPDATE ON public.anuncios_celex
  FOR EACH ROW
  EXECUTE FUNCTION public._touch_operational_timestamps();

ALTER TABLE public.anuncios_celex ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.anuncios_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, titulo, resumen, contenido, categoria, fecha_publicacion, activo, created_at, updated_at)
  ON public.anuncios_celex TO anon, authenticated;
GRANT INSERT (id, titulo, resumen, contenido, categoria, fecha_publicacion, activo)
  ON public.anuncios_celex TO authenticated;
GRANT UPDATE (titulo, resumen, contenido, categoria, fecha_publicacion, activo)
  ON public.anuncios_celex TO authenticated;

DROP POLICY IF EXISTS p_anuncios_anon_select_active ON public.anuncios_celex;
CREATE POLICY p_anuncios_anon_select_active
  ON public.anuncios_celex FOR SELECT TO anon
  USING (activo = TRUE);

DROP POLICY IF EXISTS p_anuncios_authenticated_select ON public.anuncios_celex;
CREATE POLICY p_anuncios_authenticated_select
  ON public.anuncios_celex FOR SELECT TO authenticated
  USING (
    activo = TRUE
    OR public.current_user_role() IN ('COORDINADOR', 'ADMIN')
  );

DROP POLICY IF EXISTS p_anuncios_coord_admin_insert ON public.anuncios_celex;
CREATE POLICY p_anuncios_coord_admin_insert
  ON public.anuncios_celex FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

DROP POLICY IF EXISTS p_anuncios_coord_admin_update ON public.anuncios_celex;
CREATE POLICY p_anuncios_coord_admin_update
  ON public.anuncios_celex FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('COORDINADOR', 'ADMIN'))
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

-- ============================================================================
-- 9. INTEGRACIÓN DE CURSOS CON IDIOMAS ACTIVOS (POR idioma_id) Y PERMISOS OPERATIVOS
-- ============================================================================
DROP POLICY IF EXISTS p_cursos_anon_select_public_offer ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_anon_select_public_offer
  ON public.cursos_idiomas_celex FOR SELECT TO anon
  USING (
    activa = TRUE
    AND EXISTS (
      SELECT 1
      FROM public.idiomas_celex ic
      WHERE ic.id = cursos_idiomas_celex.idioma_id
        AND ic.activo = TRUE
    )
  );

DROP POLICY IF EXISTS p_cursos_authenticated_select ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_authenticated_select
  ON public.cursos_idiomas_celex FOR SELECT TO authenticated
  USING (
    (
      activa = TRUE
      AND EXISTS (
        SELECT 1
        FROM public.idiomas_celex ic
        WHERE ic.id = cursos_idiomas_celex.idioma_id
          AND ic.activo = TRUE
      )
    )
    OR profesor_id = public.current_authenticated_teacher_id()
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
    OR EXISTS (
      SELECT 1
      FROM public.inscripciones_acreditadas i
      WHERE i.curso_id = cursos_idiomas_celex.id
        AND i.alumno_id = public.current_authenticated_student_id()
    )
  );

GRANT SELECT (idioma_id) ON public.cursos_idiomas_celex TO anon, authenticated;

-- OBS-M05-02: cupo_ocupado EXCLUIDO tanto de INSERT como de UPDATE para authenticated
REVOKE INSERT (cupo_ocupado), UPDATE (cupo_ocupado) ON public.cursos_idiomas_celex FROM PUBLIC, anon, authenticated;

GRANT INSERT (
  id, nombre, idioma_id, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
  cupo_maximo, salon, dias_json, hora_inicio, hora_fin, turno,
  creditos_electiva, costo_interno, costo_externo, descripcion, requisitos,
  imagen_url, activa, semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico
) ON public.cursos_idiomas_celex TO authenticated;

GRANT UPDATE (
  nombre, idioma_id, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
  cupo_maximo, salon, dias_json, hora_inicio, hora_fin, turno,
  creditos_electiva, costo_interno, costo_externo, descripcion, requisitos,
  imagen_url, activa, semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico
) ON public.cursos_idiomas_celex TO authenticated;

DROP POLICY IF EXISTS p_cursos_coord_admin_insert ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_coord_admin_insert
  ON public.cursos_idiomas_celex FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

DROP POLICY IF EXISTS p_cursos_coord_admin_update ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_coord_admin_update
  ON public.cursos_idiomas_celex FOR UPDATE TO authenticated
  USING (public.current_user_role() IN ('COORDINADOR', 'ADMIN'))
  WITH CHECK (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

COMMIT;
