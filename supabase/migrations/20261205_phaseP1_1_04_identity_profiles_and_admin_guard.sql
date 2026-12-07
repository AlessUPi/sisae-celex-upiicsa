-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (MIGRACIÓN 04): PERFILES DE PERSONAL, PROTECCIÓN DE ÚLTIMO ADMIN,
-- RESOLUCIÓN DE IDENTIDAD CONTEXTUAL Y AUTORREGISTRO SEGURO DE ALUMNOS
-- ============================================================================
-- PRERREQUISITOS:
--   Ejecutar DESPUÉS de las Migraciones 01, 02 y 03 de Fase 17.4.2.
--   NO ejecuta DROP TABLE, TRUNCATE ni eliminaciones masivas.
--   Conserva 100% de registros existentes y mantiene alumnos_celex.password_hash
--   inaccesible para PUBLIC, anon y authenticated.
--   Compatible con el event_trigger rls_auto_enable de Supabase Cloud.
-- ============================================================================

BEGIN;

-- 1. Validar prerrequisitos de Migraciones 01, 02 y 03 antes de avanzar
DO $$
DECLARE
  v_missing TEXT;
  v_rls_off TEXT;
BEGIN
  SELECT pg_catalog.string_agg(tbl, ', ')
    INTO v_missing
  FROM (VALUES
    ('celex_user_roles'),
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
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: faltan tablas obligatorias (%). Aplique primero Migraciones 01, 02 y 03.', v_missing;
  END IF;

  SELECT pg_catalog.string_agg(c.relname, ', ')
    INTO v_rls_off
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname IN (
      'celex_user_roles',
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
    RAISE EXCEPTION 'Prerrequisito P1.1 incumplido: RLS desactivado en (%). Aplique primero Migración 03.', v_rls_off;
  END IF;
END;
$$;

-- 2. Endurecimiento de esquema public: revocar privilegios heredados de PUBLIC sobre funciones sensibles
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 3. Columnas incrementales de ciclo de vida del alumno (Fase F.4, no destructivas)
--    Nota: alumnos_celex ya tiene RLS activo y REVOKE ALL desde Migración 03.
--    password_hash permanece excluida de toda concesión SELECT.
ALTER TABLE public.alumnos_celex
  ADD COLUMN IF NOT EXISTS estado_administrativo VARCHAR(30) NOT NULL DEFAULT 'ACTIVO',
  ADD COLUMN IF NOT EXISTS motivo_estado TEXT,
  ADD COLUMN IF NOT EXISTS fecha_actualizacion_estado TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS historial_estados_json JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  ALTER TABLE public.alumnos_celex DROP CONSTRAINT IF EXISTS chk_alumnos_estado_administrativo;
  ALTER TABLE public.alumnos_celex
    ADD CONSTRAINT chk_alumnos_estado_administrativo
    CHECK (estado_administrativo IN ('ACTIVO', 'BAJA_TEMPORAL', 'BAJA_DEFINITIVA', 'EGRESADO', 'SUSPENDIDO'));
END;
$$;

GRANT SELECT (
  estado_administrativo,
  motivo_estado,
  fecha_actualizacion_estado,
  historial_estados_json
) ON public.alumnos_celex TO authenticated;

-- Garantía defensiva: asegurar que password_hash jamás tenga permisos para PUBLIC, anon ni authenticated
REVOKE ALL (password_hash) ON public.alumnos_celex FROM PUBLIC, anon, authenticated;

-- 4. Tabla de perfiles institucionales para personal (ADMIN, COORDINADOR, ADMINISTRATIVO)
--    Soporta Tramos A.1, A.2 y A.4 (diferenciación visual e institucional sin heredar valores).
CREATE TABLE IF NOT EXISTS public.celex_staff_profiles (
  auth_user_id UUID PRIMARY KEY REFERENCES public.celex_user_roles(auth_user_id) ON DELETE CASCADE,
  nombre_completo VARCHAR(150) NOT NULL,
  correo VARCHAR(120) NOT NULL,
  telefono VARCHAR(50),
  rfc VARCHAR(13),
  cargo VARCHAR(150),
  area VARCHAR(150),
  extension VARCHAR(30),
  horario_atencion VARCHAR(120),
  origen VARCHAR(30) NOT NULL DEFAULT 'GESTION_USUARIOS',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  CONSTRAINT chk_celex_staff_profiles_origen
    CHECK (origen IN ('BOOTSTRAP_REMOTO', 'GESTION_USUARIOS', 'MIGRACION_DEMO')),
  CONSTRAINT chk_celex_staff_profiles_correo_no_vacio
    CHECK (pg_catalog.length(pg_catalog.btrim(correo)) >= 5),
  CONSTRAINT chk_celex_staff_profiles_nombre_no_vacio
    CHECK (pg_catalog.length(pg_catalog.btrim(nombre_completo)) >= 3)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_celex_staff_profiles_correo_lower
  ON public.celex_staff_profiles (LOWER(correo));

ALTER TABLE public.celex_staff_profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.celex_staff_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  auth_user_id,
  nombre_completo,
  correo,
  telefono,
  rfc,
  cargo,
  area,
  extension,
  horario_atencion,
  origen,
  created_at,
  updated_at
) ON public.celex_staff_profiles TO authenticated;

DROP POLICY IF EXISTS p_celex_staff_profiles_select_scoped ON public.celex_staff_profiles;
CREATE POLICY p_celex_staff_profiles_select_scoped
  ON public.celex_staff_profiles
  FOR SELECT
  TO authenticated
  USING (
    (
      auth_user_id = auth.uid()
      AND public.current_user_role() IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO')
    )
    OR public.current_user_role() = 'ADMIN'
  );

-- 4B. Endurecimiento de funciones auxiliares de identidad (consistencia auth.users.banned_until + is_active)
--     Garantiza revocación inmediata en PostgreSQL ante cuentas inactivadas o bloqueadas en Supabase Auth
--     incluso mientras un JWT previamente emitido siga vigente (sin modificar el archivo de Migración 01).
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS VARCHAR(30)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.role
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_authenticated_student_id()
RETURNS VARCHAR(50)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.student_id
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
    AND r.role = 'ALUMNO'
    AND r.student_id IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_authenticated_student_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_authenticated_student_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.current_authenticated_teacher_id()
RETURNS VARCHAR(50)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT r.teacher_id
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  WHERE r.auth_user_id = auth.uid()
    AND r.is_active = TRUE
    AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
    AND r.role = 'DOCENTE'
    AND r.teacher_id IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_authenticated_teacher_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_authenticated_teacher_id() TO authenticated;

-- 5. Protección a nivel de base de datos contra desactivación/degradación/borrado del último ADMIN efectivo
--    en public.celex_user_roles:
--    - Cruza celex_user_roles con auth.users para exigir que permanezca al menos otro ADMIN con
--      is_active = TRUE y sin bloqueo vigente (banned_until).
--    - Combina bloqueo transaccional (pg_advisory_xact_lock) para serializar READ COMMITTED con
--      FOR UPDATE OF r sobre las filas restantes de celex_user_roles para detectar conflictos MVCC
--      (SQLSTATE 40001) y cerrar anomalías de write skew bajo REPEATABLE READ y SERIALIZABLE.
--    - Alcance explícito: protege mutaciones sobre public.celex_user_roles; NO intercepta bloqueos
--      directos ejecutados fuera de flujo sobre auth.users (esquema administrado por supabase_auth_admin).
CREATE OR REPLACE FUNCTION public._guard_last_active_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_remaining_admins INT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'ADMIN' AND OLD.is_active = TRUE THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::guard_last_active_admin'));

      SELECT COUNT(*) INTO v_remaining_admins
      FROM (
        SELECT r.auth_user_id
        FROM public.celex_user_roles r
        JOIN auth.users u ON u.id = r.auth_user_id
        WHERE r.role = 'ADMIN'
          AND r.is_active = TRUE
          AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
          AND r.auth_user_id <> OLD.auth_user_id
        ORDER BY r.auth_user_id
        FOR UPDATE OF r
      ) AS remaining_effective_admins;

      IF v_remaining_admins = 0 THEN
        RAISE EXCEPTION 'Operación denegada: no se puede eliminar la última cuenta ADMIN activa del sistema.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := NOW();

    IF OLD.role = 'ADMIN' AND OLD.is_active = TRUE
       AND (NEW.role IS DISTINCT FROM 'ADMIN' OR NEW.is_active IS DISTINCT FROM TRUE) THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::guard_last_active_admin'));

      SELECT COUNT(*) INTO v_remaining_admins
      FROM (
        SELECT r.auth_user_id
        FROM public.celex_user_roles r
        JOIN auth.users u ON u.id = r.auth_user_id
        WHERE r.role = 'ADMIN'
          AND r.is_active = TRUE
          AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
          AND r.auth_user_id <> OLD.auth_user_id
        ORDER BY r.auth_user_id
        FOR UPDATE OF r
      ) AS remaining_effective_admins;

      IF v_remaining_admins = 0 THEN
        RAISE EXCEPTION 'Operación denegada: debe permanecer al menos una cuenta ADMIN activa en el sistema.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._guard_last_active_admin() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_last_active_admin ON public.celex_user_roles;
CREATE TRIGGER trg_guard_last_active_admin
  BEFORE UPDATE OR DELETE ON public.celex_user_roles
  FOR EACH ROW
  EXECUTE FUNCTION public._guard_last_active_admin();

-- 6. RPC autoritativo de contexto de sesión autenticada (soporta los 5 roles y 4 portales sin exponer password_hash)
--    Refleja el estado efectivo combinado (celex_user_roles.is_active AND sin banned_until activo en auth.users)
--    y suprime datos de perfil cuando la cuenta está inactiva o bloqueada.
CREATE OR REPLACE FUNCTION public.get_my_authenticated_context()
RETURNS TABLE (
  auth_user_id UUID,
  role VARCHAR(30),
  is_active BOOLEAN,
  student_id VARCHAR(50),
  teacher_id VARCHAR(50),
  nombre_completo VARCHAR(150),
  correo VARCHAR(120),
  telefono VARCHAR(50),
  rfc VARCHAR(13),
  boleta VARCHAR(30),
  carrera VARCHAR(120),
  tipo_aspirante VARCHAR(30),
  cargo VARCHAR(150),
  area VARCHAR(150),
  extension VARCHAR(30),
  horario_atencion VARCHAR(120)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    r.auth_user_id,
    r.role,
    (r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE) AS is_active,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN r.student_id ELSE NULL END AS student_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN r.teacher_id ELSE NULL END AS teacher_id,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
      THEN COALESCE(sp.nombre_completo, p.nombre_completo, a.nombre_completo, '')::VARCHAR(150)
      ELSE ''::VARCHAR(150)
    END AS nombre_completo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
      THEN COALESCE(sp.correo, p.correo, a.correo, '')::VARCHAR(120)
      ELSE ''::VARCHAR(120)
    END AS correo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
      THEN COALESCE(sp.telefono, p.telefono, a.telefono)::VARCHAR(50)
      ELSE NULL::VARCHAR(50)
    END AS telefono,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE
      THEN COALESCE(sp.rfc, a.rfc)::VARCHAR(13)
      ELSE NULL::VARCHAR(13)
    END AS rfc,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN a.boleta ELSE NULL END AS boleta,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN a.carrera ELSE NULL END AS carrera,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN a.tipo_aspirante ELSE NULL END AS tipo_aspirante,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN sp.cargo ELSE NULL END AS cargo,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN sp.area ELSE NULL END AS area,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN sp.extension ELSE NULL END AS extension,
    CASE WHEN r.is_active AND COALESCE(u.banned_until > NOW(), FALSE) = FALSE THEN sp.horario_atencion ELSE NULL END AS horario_atencion
  FROM public.celex_user_roles r
  JOIN auth.users u ON u.id = r.auth_user_id
  LEFT JOIN public.celex_staff_profiles sp ON sp.auth_user_id = r.auth_user_id
  LEFT JOIN public.profesores_celex p ON p.id = r.teacher_id
  LEFT JOIN public.alumnos_celex a ON a.id = r.student_id
  WHERE r.auth_user_id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_authenticated_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_authenticated_context() TO authenticated;

-- 7. RPC para actualización segura de datos de contacto del propio perfil institucional (ADMIN/COORDINADOR/ADMINISTRATIVO)
--    Validación explícita fail-closed contra v_role IS NULL (evita bypass por lógica trivaluada SQL),
--    cuentas inactivas en celex_user_roles y cuentas bloqueadas en auth.users con JWT vigente.
CREATE OR REPLACE FUNCTION public.update_own_staff_contact(
  p_telefono VARCHAR(50) DEFAULT NULL,
  p_extension VARCHAR(30) DEFAULT NULL,
  p_horario_atencion VARCHAR(120) DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role VARCHAR(30) := public.current_user_role();
  v_correo TEXT;
BEGIN
  IF v_uid IS NULL
     OR v_role IS NULL
     OR v_role NOT IN ('ADMIN', 'COORDINADOR', 'ADMINISTRATIVO') THEN
    RAISE EXCEPTION 'Acceso denegado: requiere cuenta institucional activa.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.celex_staff_profiles
  SET
    telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
    extension = NULLIF(pg_catalog.btrim(COALESCE(p_extension, '')), ''),
    horario_atencion = NULLIF(pg_catalog.btrim(COALESCE(p_horario_atencion, '')), ''),
    updated_at = NOW(),
    updated_by = v_uid
  WHERE auth_user_id = v_uid
  RETURNING correo INTO v_correo;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe perfil institucional registrado para esta cuenta.' USING ERRCODE = '42501';
  END IF;

  PERFORM public._insert_server_audit_log(
    COALESCE(v_correo, v_uid::text),
    v_role,
    'ACTUALIZACION_PERFIL_STAFF',
    'Actualización autorizada de contacto/horario en perfil propio.',
    'UDI_SEGURIDAD',
    'INFO'
  );

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.update_own_staff_contact(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_own_staff_contact(VARCHAR, VARCHAR, VARCHAR) TO authenticated;

-- 8. RPC de finalización segura de autorregistro público EXCLUSIVAMENTE para ALUMNO
--    - Impide escalación de privilegios (fuerza role = 'ALUMNO').
--    - Impide apropiarse de cuentas existentes (rechaza boleta, RFC o correo ya registrados).
--    - Jamás escribe contraseñas en alumnos_celex.password_hash.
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
  v_clean_carrera VARCHAR(120);
  v_clean_turno VARCHAR(30);
  v_new_student_id VARCHAR(50);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión de Supabase Auth requerida para completar el registro.' USING ERRCODE = '42501';
  END IF;

  -- Serializar registros concurrentes para el mismo usuario autenticado
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_uid::' || v_uid::text));

  -- Impedir cambio de rol o doble vinculación sobre una identidad ya registrada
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

  IF v_clean_tipo = 'INTERNO_IPN' THEN
    v_clean_boleta := pg_catalog.btrim(COALESCE(p_boleta, ''));
    IF v_clean_boleta !~ '^[0-9]{10}$' THEN
      RAISE EXCEPTION 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_clean_boleta := v_clean_rfc;
  END IF;

  v_clean_nombre := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo es obligatorio.' USING ERRCODE = '22023';
  END IF;

  v_clean_tel := pg_catalog.btrim(COALESCE(p_telefono, ''));
  v_clean_carrera := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_carrera, '')), ''), 'Público Externo / Otra Institución');
  v_clean_turno := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_turno, '')), ''), 'Matutino');

  -- Serializar colisiones concurrentes por boleta, RFC y correo
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_boleta::' || UPPER(v_clean_boleta)));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_rfc::' || v_clean_rfc));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_email::' || v_auth_email));

  -- Bloquear apropiación de perfiles existentes (boleta, RFC o correo ya ocupados)
  IF EXISTS (
    SELECT 1 FROM public.alumnos_celex a
    WHERE UPPER(pg_catalog.btrim(a.boleta)) = UPPER(v_clean_boleta)
       OR LOWER(pg_catalog.btrim(a.correo)) = v_auth_email
       OR UPPER(pg_catalog.btrim(a.rfc)) = v_clean_rfc
  ) THEN
    RAISE EXCEPTION 'Ya existe un expediente registrado con esa boleta, RFC o correo electrónico.' USING ERRCODE = '23505';
  END IF;

  -- Evitar colisión con correos del personal o docentes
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
    'Alta controlada de expediente de alumno vinculada a Supabase Auth.',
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

-- 9. Permitir que ADMIN consulte el listado consolidado de roles (solo lectura desde celex_user_roles)
DROP POLICY IF EXISTS p_celex_user_roles_select_own ON public.celex_user_roles;
CREATE POLICY p_celex_user_roles_select_own
  ON public.celex_user_roles
  FOR SELECT
  TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR public.current_user_role() = 'ADMIN'
  );

COMMIT;
