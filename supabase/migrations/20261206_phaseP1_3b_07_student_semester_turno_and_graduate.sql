-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.3B — MIGRACIÓN 07 (INC-P1.3B-005):
-- VALIDACIÓN EN SERVIDOR DE SEMESTRE, TURNO Y CONDICIÓN DE EGRESADO IPN
-- ============================================================================
-- OBJETIVO:
--   1. Actualizar las tres RPCs de alta y edición de alumnos:
--      - `public.complete_own_student_registration`
--      - `public.admin_create_user_profile_atomic`
--      - `public.admin_update_user_profile_atomic`
--   2. Eliminar explícitamente las firmas anteriores (sobrecargas previas) para
--      que ninguna versión antigua quede accesible ni permita evadir las nuevas
--      validaciones en PostgreSQL.
--   3. Aplicar las reglas de negocio estrictas sin defaults silenciosos:
--      - Alumno IPN cursando (`INTERNO_IPN`, `es_egresado = FALSE`):
--          semestre obligatorio (`1..12`), turno obligatorio (`Matutino` o `Vespertino`
--          en autorregistro/alta; en edición permite conservar `Sabatino`/`Mixto`
--          histórico pero rechaza `No aplica` o vacío).
--      - Egresado IPN (`INTERNO_IPN`, `es_egresado = TRUE`):
--          semestre `NULL`, turno `'No aplica'`, `estado_administrativo = 'EGRESADO'`
--          en alta nueva (sin afectar la activación de la cuenta en `celex_user_roles`).
--      - Aspirante Externo (`EXTERNO`):
--          semestre `NULL`, turno `'No aplica'`, `estado_administrativo = 'ACTIVO'`
--          en alta nueva; rechaza semestre numérico o turno escolar contradictorio.
--      - Edición administrativa (`admin_update_user_profile_atomic`):
--          JAMÁS modifica automáticamente `estado_administrativo` de expedientes
--          existentes al editar otros campos (preserva `ACTIVO`, `EGRESADO`,
--          `BAJA_TEMPORAL`, `BAJA_DEFINITIVA`, `SUSPENDIDO`).
--   4. Preservar íntegramente los permisos de mínimo privilegio de Migración 06B
--      y el esquema existente (0 ALTER TABLE, 0 modificación de registros previos).
--   ESTADO: PREPARADA LOCALMENTE — NO EJECUTAR REMOTAMENTE SIN AUTORIZACIÓN.
-- ============================================================================

BEGIN;

-- 0. Verificar prerrequisitos estructurales
DO $$
BEGIN
  IF to_regclass('public.alumnos_celex') IS NULL
     OR to_regclass('public.celex_user_roles') IS NULL
     OR to_regclass('public.carreras_celex') IS NULL
     OR to_regclass('public.admin_auth_reconciliation_queue') IS NULL THEN
    RAISE EXCEPTION 'Prerrequisito faltante: ejecute Migraciones 01 a 06B antes de Migración 07.';
  END IF;
END;
$$;

-- 1. ELIMINAR FIRMAS ANTERIORES PARA IMPEDIR EVASIÓN POR SOBRECARGA EN POSTGRESQL
DROP FUNCTION IF EXISTS public.complete_own_student_registration(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR
);
DROP FUNCTION IF EXISTS public.complete_own_student_registration(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, BOOLEAN
);

DROP FUNCTION IF EXISTS public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR
);
DROP FUNCTION IF EXISTS public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR, BOOLEAN
);

DROP FUNCTION IF EXISTS public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ
);
DROP FUNCTION IF EXISTS public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ, BOOLEAN
);

-- ============================================================================
-- 2. RPC: public.complete_own_student_registration (autorregistro exclusivo ALUMNO)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.complete_own_student_registration(
  p_tipo_aspirante VARCHAR(30),
  p_boleta VARCHAR(30),
  p_rfc VARCHAR(13),
  p_nombre_completo VARCHAR(150),
  p_telefono VARCHAR(50),
  p_carrera VARCHAR(120),
  p_semestre INT DEFAULT NULL,
  p_turno VARCHAR(30) DEFAULT NULL,
  p_es_egresado BOOLEAN DEFAULT FALSE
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
  v_es_egresado BOOLEAN := COALESCE(p_es_egresado, FALSE);
  v_raw_turno VARCHAR(30);
  v_clean_semestre INT;
  v_clean_turno VARCHAR(30);
  v_initial_admin_status VARCHAR(30);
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
    pg_catalog.lower(pg_catalog.btrim(u.email)),
    COALESCE(u.banned_until > pg_catalog.now(), FALSE)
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

  v_clean_tipo := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_tipo_aspirante, '')));
  IF v_clean_tipo IS NULL OR v_clean_tipo NOT IN ('INTERNO_IPN', 'EXTERNO') THEN
    RAISE EXCEPTION 'Tipo de aspirante inválido. Valores permitidos: INTERNO_IPN o EXTERNO.' USING ERRCODE = '22023';
  END IF;

  v_clean_rfc := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, '')));
  IF v_clean_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' THEN
    RAISE EXCEPTION 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.' USING ERRCODE = '22023';
  END IF;

  v_input_carrera := pg_catalog.btrim(COALESCE(p_carrera, ''));
  v_raw_turno := NULLIF(pg_catalog.btrim(COALESCE(p_turno, '')), '');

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
       OR pg_catalog.upper(pg_catalog.btrim(cc.clave)) = pg_catalog.upper(v_input_carrera)
    LIMIT 1
    FOR SHARE;

    IF NOT FOUND OR v_career_active IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'La carrera seleccionada no existe o no se encuentra activa en el catálogo institucional.' USING ERRCODE = '22023';
    END IF;

    v_clean_carrera := pg_catalog.left(v_career_canonical, 120);

    IF v_es_egresado THEN
      -- Egresado IPN: semestre NULL, turno 'No aplica', estado_administrativo 'EGRESADO'
      IF p_semestre IS NOT NULL THEN
        RAISE EXCEPTION 'Para egresados IPN el semestre debe ser NULL.' USING ERRCODE = '22023';
      END IF;
      IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
        RAISE EXCEPTION 'Para egresados IPN el turno debe ser "No aplica".' USING ERRCODE = '22023';
      END IF;
      v_clean_semestre := NULL;
      v_clean_turno := 'No aplica';
      v_initial_admin_status := 'EGRESADO';
    ELSE
      -- Alumno IPN cursando: semestre (1..12) y turno ('Matutino' o 'Vespertino') obligatorios
      IF p_semestre IS NULL OR p_semestre < 1 OR p_semestre > 12 THEN
        RAISE EXCEPTION 'El semestre es obligatorio para alumnos IPN (entre 1 y 12) o debe indicarse condición de egresado.' USING ERRCODE = '22023';
      END IF;
      IF v_raw_turno IS NULL OR v_raw_turno NOT IN ('Matutino', 'Vespertino') THEN
        RAISE EXCEPTION 'El turno escolar es obligatorio para alumnos IPN (Matutino o Vespertino).' USING ERRCODE = '22023';
      END IF;
      v_clean_semestre := p_semestre;
      v_clean_turno := v_raw_turno;
      v_initial_admin_status := 'ACTIVO';
    END IF;
  ELSE
    -- Aspirante externo: semestre NULL, turno 'No aplica', estado_administrativo 'ACTIVO'
    IF v_es_egresado THEN
      RAISE EXCEPTION 'La condición de egresado IPN no aplica para aspirantes externos.' USING ERRCODE = '22023';
    END IF;
    IF p_semestre IS NOT NULL THEN
      RAISE EXCEPTION 'Los aspirantes externos no deben registrar semestre escolar.' USING ERRCODE = '22023';
    END IF;
    IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
      RAISE EXCEPTION 'Para aspirantes externos el turno debe ser "No aplica".' USING ERRCODE = '22023';
    END IF;

    v_clean_boleta := v_clean_rfc;
    v_clean_carrera := COALESCE(NULLIF(pg_catalog.left(v_input_carrera, 120), ''), 'Público Externo / Otra Institución');
    v_clean_semestre := NULL;
    v_clean_turno := 'No aplica';
    v_initial_admin_status := 'ACTIVO';
  END IF;

  v_clean_nombre := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo es obligatorio.' USING ERRCODE = '22023';
  END IF;

  v_clean_tel := pg_catalog.btrim(COALESCE(p_telefono, ''));

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_boleta::' || pg_catalog.upper(v_clean_boleta)));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_rfc::' || v_clean_rfc));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_email::' || v_auth_email));

  IF EXISTS (
    SELECT 1 FROM public.alumnos_celex a
    WHERE pg_catalog.upper(pg_catalog.btrim(a.boleta)) = pg_catalog.upper(v_clean_boleta)
       OR pg_catalog.lower(pg_catalog.btrim(a.correo)) = v_auth_email
       OR pg_catalog.upper(pg_catalog.btrim(a.rfc)) = v_clean_rfc
  ) THEN
    RAISE EXCEPTION 'Ya existe un expediente registrado con esa boleta, RFC o correo electrónico.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (SELECT 1 FROM public.celex_staff_profiles s WHERE pg_catalog.lower(s.correo) = v_auth_email)
     OR EXISTS (SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_auth_email) THEN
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
    v_clean_semestre,
    v_clean_turno,
    0,
    NULL,
    CURRENT_DATE,
    v_initial_admin_status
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
    'Alta controlada de expediente de alumno (' || v_clean_tipo || ', estado=' || v_initial_admin_status || ', turno=' || v_clean_turno || ').',
    'UDI_SEGURIDAD',
    'INFO'
  );

  RETURN v_new_student_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_own_student_registration(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, BOOLEAN
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_own_student_registration(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, BOOLEAN
) TO authenticated;

-- ============================================================================
-- 3. RPC: public.admin_create_user_profile_atomic (service_role exclusivo)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_create_user_profile_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_role VARCHAR(30),
  p_nombre_completo VARCHAR(150),
  p_correo VARCHAR(120),
  p_telefono VARCHAR(50) DEFAULT NULL,
  p_rfc VARCHAR(13) DEFAULT NULL,
  p_cargo VARCHAR(150) DEFAULT NULL,
  p_area VARCHAR(150) DEFAULT NULL,
  p_extension VARCHAR(30) DEFAULT NULL,
  p_horario_atencion VARCHAR(120) DEFAULT NULL,
  p_especialidad VARCHAR(200) DEFAULT NULL,
  p_idiomas_json JSONB DEFAULT NULL,
  p_certificaciones TEXT DEFAULT NULL,
  p_semblanza TEXT DEFAULT NULL,
  p_tipo_aspirante VARCHAR(30) DEFAULT NULL,
  p_boleta VARCHAR(30) DEFAULT NULL,
  p_carrera VARCHAR(120) DEFAULT NULL,
  p_semestre INT DEFAULT NULL,
  p_turno VARCHAR(30) DEFAULT NULL,
  p_link_existing_profile_id VARCHAR(50) DEFAULT NULL,
  p_es_egresado BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_clean_role VARCHAR(30) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_role, '')));
  v_clean_nombre VARCHAR(150) := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  v_clean_correo VARCHAR(120) := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo, '')));
  v_clean_rfc VARCHAR(13) := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), '');
  v_clean_boleta VARCHAR(30) := NULLIF(pg_catalog.btrim(COALESCE(p_boleta, '')), '');
  v_clean_link_id VARCHAR(50) := NULLIF(pg_catalog.btrim(COALESCE(p_link_existing_profile_id, '')), '');
  v_clean_tipo VARCHAR(30);
  v_input_carrera TEXT;
  v_clean_carrera VARCHAR(120);
  v_career_active BOOLEAN;
  v_career_canonical VARCHAR(160);
  v_es_egresado BOOLEAN := COALESCE(p_es_egresado, FALSE);
  v_raw_turno VARCHAR(30);
  v_clean_semestre INT;
  v_clean_turno VARCHAR(30);
  v_initial_admin_status VARCHAR(30);
  v_teacher_id VARCHAR(50) := NULL;
  v_student_id VARCHAR(50) := NULL;
  v_linked_existing BOOLEAN := FALSE;
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  IF p_target_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'target_auth_user_id es obligatorio.' USING ERRCODE = '22023';
  END IF;

  IF v_clean_role NOT IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR', 'DOCENTE', 'ALUMNO') THEN
    RAISE EXCEPTION 'Rol institucional no permitido: %', v_clean_role USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo es obligatorio (mínimo 3 caracteres).' USING ERRCODE = '22023';
  END IF;

  IF v_clean_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Correo electrónico inválido.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::user_mgmt_uid::' || p_target_auth_user_id::TEXT));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::user_mgmt_email::' || v_clean_correo));

  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_target_auth_user_id) THEN
    RAISE EXCEPTION 'La identidad de Supabase Auth no existe.' USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.celex_user_roles r WHERE r.auth_user_id = p_target_auth_user_id) THEN
    RAISE EXCEPTION 'Esta cuenta de Supabase Auth ya está vinculada a un rol institucional.' USING ERRCODE = '23505';
  END IF;

  IF v_clean_role IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR') THEN
    IF EXISTS (
      SELECT 1 FROM public.celex_staff_profiles sp
      WHERE pg_catalog.lower(pg_catalog.btrim(sp.correo)) = v_clean_correo
    ) THEN
      RAISE EXCEPTION 'Ya existe un perfil de personal registrado con ese correo.' USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, v_clean_role, NULL, NULL, TRUE
    );

    INSERT INTO public.celex_staff_profiles (
      auth_user_id, nombre_completo, correo, telefono, rfc,
      cargo, area, extension, horario_atencion, origen, updated_by
    ) VALUES (
      p_target_auth_user_id,
      v_clean_nombre,
      v_clean_correo,
      NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      v_clean_rfc,
      NULLIF(pg_catalog.btrim(COALESCE(p_cargo, '')), ''),
      COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_area, '')), ''), 'CELEX UPIICSA'),
      NULLIF(pg_catalog.btrim(COALESCE(p_extension, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_horario_atencion, '')), ''),
      'GESTION_USUARIOS',
      p_actor_auth_user_id
    );

  ELSIF v_clean_role = 'DOCENTE' THEN
    IF v_clean_link_id IS NOT NULL THEN
      SELECT p.id INTO v_teacher_id
      FROM public.profesores_celex p
      WHERE p.id = v_clean_link_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El perfil docente especificado para vinculación no existe.' USING ERRCODE = '22023';
      END IF;

      IF EXISTS (SELECT 1 FROM public.celex_user_roles r WHERE r.teacher_id = v_teacher_id) THEN
        RAISE EXCEPTION 'El perfil docente seleccionado ya está vinculado a otra cuenta de acceso.' USING ERRCODE = '23505';
      END IF;

      UPDATE public.profesores_celex
      SET
        nombre_completo = v_clean_nombre,
        correo = v_clean_correo,
        telefono = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''), telefono),
        especialidad = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_especialidad, '')), ''), especialidad),
        idiomas_json = COALESCE(p_idiomas_json, idiomas_json),
        certificaciones = COALESCE(p_certificaciones, certificaciones),
        semblanza = COALESCE(p_semblanza, semblanza),
        activo = TRUE
      WHERE id = v_teacher_id;

      v_linked_existing := TRUE;
    ELSE
      IF EXISTS (
        SELECT 1 FROM public.profesores_celex p
        WHERE pg_catalog.lower(pg_catalog.btrim(p.correo)) = v_clean_correo
      ) THEN
        RAISE EXCEPTION 'Ya existe un docente registrado con ese correo; requiere vinculación explícita o un correo distinto.' USING ERRCODE = '23505';
      END IF;

      v_teacher_id := 'prof-' || pg_catalog.substr(pg_catalog.replace(p_target_auth_user_id::TEXT, '-', ''), 1, 16);

      INSERT INTO public.profesores_celex (
        id, nombre_completo, especialidad, idiomas_json, certificaciones,
        correo, telefono, semblanza, activo
      ) VALUES (
        v_teacher_id,
        v_clean_nombre,
        COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_especialidad, '')), ''), 'Docente CELEX UPIICSA'),
        COALESCE(p_idiomas_json, '["Inglés"]'::jsonb),
        COALESCE(p_certificaciones, ''),
        v_clean_correo,
        NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
        COALESCE(p_semblanza, ''),
        TRUE
      );
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, 'DOCENTE', NULL, v_teacher_id, TRUE
    );

  ELSIF v_clean_role = 'ALUMNO' THEN
    IF v_clean_link_id IS NOT NULL THEN
      SELECT a.id INTO v_student_id
      FROM public.alumnos_celex a
      WHERE a.id = v_clean_link_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'El expediente de alumno especificado para vinculación no existe.' USING ERRCODE = '22023';
      END IF;

      IF EXISTS (SELECT 1 FROM public.celex_user_roles r WHERE r.student_id = v_student_id) THEN
        RAISE EXCEPTION 'El expediente de alumno seleccionado ya está vinculado a otra cuenta de acceso.' USING ERRCODE = '23505';
      END IF;

      -- Al vincular un expediente existente, preserva su estado_administrativo, semestre y turno previos
      UPDATE public.alumnos_celex
      SET
        nombre_completo = v_clean_nombre,
        correo = v_clean_correo,
        telefono = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''), telefono)
      WHERE id = v_student_id;

      v_linked_existing := TRUE;
    ELSE
      IF v_clean_rfc IS NULL OR v_clean_rfc !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' THEN
        RAISE EXCEPTION 'RFC inválido para alumno (debe tener 12 o 13 caracteres válidos).' USING ERRCODE = '22023';
      END IF;

      v_clean_tipo := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_tipo_aspirante, 'INTERNO_IPN')));
      IF v_clean_tipo NOT IN ('INTERNO_IPN', 'EXTERNO') THEN
        RAISE EXCEPTION 'Tipo de aspirante inválido (INTERNO_IPN o EXTERNO).' USING ERRCODE = '22023';
      END IF;

      v_input_carrera := pg_catalog.btrim(COALESCE(p_carrera, ''));
      v_raw_turno := NULLIF(pg_catalog.btrim(COALESCE(p_turno, '')), '');

      IF v_clean_tipo = 'INTERNO_IPN' THEN
        IF v_clean_boleta IS NULL OR v_clean_boleta !~ '^[0-9]{10}$' THEN
          RAISE EXCEPTION 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' USING ERRCODE = '22023';
        END IF;
        IF v_input_carrera = '' THEN
          RAISE EXCEPTION 'La carrera activa es obligatoria para alumnos internos del IPN.' USING ERRCODE = '22023';
        END IF;

        SELECT cc.nombre, cc.activo
          INTO v_career_canonical, v_career_active
        FROM public.carreras_celex cc
        WHERE public._normalize_catalog_key(cc.nombre) = public._normalize_catalog_key(v_input_carrera)
           OR pg_catalog.upper(pg_catalog.btrim(cc.clave)) = pg_catalog.upper(v_input_carrera)
        LIMIT 1
        FOR SHARE;

        IF NOT FOUND OR v_career_active IS DISTINCT FROM TRUE THEN
          RAISE EXCEPTION 'La carrera seleccionada no existe o no se encuentra activa en el catálogo institucional.' USING ERRCODE = '22023';
        END IF;

        v_clean_carrera := pg_catalog.left(v_career_canonical, 120);

        IF v_es_egresado THEN
          IF p_semestre IS NOT NULL THEN
            RAISE EXCEPTION 'Para egresados IPN el semestre debe ser NULL.' USING ERRCODE = '22023';
          END IF;
          IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
            RAISE EXCEPTION 'Para egresados IPN el turno debe ser "No aplica".' USING ERRCODE = '22023';
          END IF;
          v_clean_semestre := NULL;
          v_clean_turno := 'No aplica';
          v_initial_admin_status := 'EGRESADO';
        ELSE
          IF p_semestre IS NULL OR p_semestre < 1 OR p_semestre > 12 THEN
            RAISE EXCEPTION 'El semestre es obligatorio para alumnos IPN (entre 1 y 12) o debe indicarse condición de egresado.' USING ERRCODE = '22023';
          END IF;
          IF v_raw_turno IS NULL OR v_raw_turno NOT IN ('Matutino', 'Vespertino') THEN
            RAISE EXCEPTION 'El turno escolar es obligatorio para alumnos IPN (Matutino o Vespertino).' USING ERRCODE = '22023';
          END IF;
          v_clean_semestre := p_semestre;
          v_clean_turno := v_raw_turno;
          v_initial_admin_status := 'ACTIVO';
        END IF;
      ELSE
        IF v_es_egresado THEN
          RAISE EXCEPTION 'La condición de egresado IPN no aplica para aspirantes externos.' USING ERRCODE = '22023';
        END IF;
        IF p_semestre IS NOT NULL THEN
          RAISE EXCEPTION 'Los aspirantes externos no deben registrar semestre escolar.' USING ERRCODE = '22023';
        END IF;
        IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
          RAISE EXCEPTION 'Para aspirantes externos el turno debe ser "No aplica".' USING ERRCODE = '22023';
        END IF;
        v_clean_boleta := v_clean_rfc;
        v_clean_carrera := COALESCE(NULLIF(pg_catalog.left(v_input_carrera, 120), ''), 'Público Externo / Otra Institución');
        v_clean_semestre := NULL;
        v_clean_turno := 'No aplica';
        v_initial_admin_status := 'ACTIVO';
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_boleta::' || pg_catalog.upper(v_clean_boleta)));
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('sisae_celex::student_reg_rfc::' || v_clean_rfc));

      IF EXISTS (
        SELECT 1 FROM public.alumnos_celex a
        WHERE pg_catalog.upper(pg_catalog.btrim(a.boleta)) = pg_catalog.upper(v_clean_boleta)
           OR pg_catalog.lower(pg_catalog.btrim(a.correo)) = v_clean_correo
           OR pg_catalog.upper(pg_catalog.btrim(a.rfc)) = v_clean_rfc
      ) OR EXISTS (
        SELECT 1 FROM public.profesores_celex p WHERE pg_catalog.lower(p.correo) = v_clean_correo
      ) THEN
        RAISE EXCEPTION 'Ya existe un expediente con esa boleta, RFC o correo; requiere vinculación explícita o datos distintos.' USING ERRCODE = '23505';
      END IF;

      v_student_id := 'alu-' || pg_catalog.substr(pg_catalog.replace(p_target_auth_user_id::TEXT, '-', ''), 1, 16);

      INSERT INTO public.alumnos_celex (
        id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono,
        carrera, semestre, turno, creditos_acumulados, password_hash,
        fecha_registro, estado_administrativo
      ) VALUES (
        v_student_id,
        v_clean_boleta,
        v_clean_rfc,
        v_clean_tipo,
        v_clean_nombre,
        v_clean_correo,
        NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
        v_clean_carrera,
        v_clean_semestre,
        v_clean_turno,
        0,
        NULL,
        CURRENT_DATE,
        v_initial_admin_status
      );
    END IF;

    INSERT INTO public.celex_user_roles (
      auth_user_id, role, student_id, teacher_id, is_active
    ) VALUES (
      p_target_auth_user_id, 'ALUMNO', v_student_id, NULL, TRUE
    );
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    CASE WHEN v_linked_existing THEN 'USER_PROFILE_LINKED' ELSE 'USER_ACCOUNT_CREATED' END,
    'Cuenta ' || v_clean_correo || ' (' || v_clean_role || ', UID ' || p_target_auth_user_id::TEXT || ') ' ||
      CASE WHEN v_linked_existing THEN 'vinculada explícitamente a perfil preexistente.' ELSE 'creada y vinculada en Supabase.' END,
    'SUCCESS'
  );

  RETURN pg_catalog.jsonb_build_object(
    'auth_user_id', p_target_auth_user_id,
    'role', v_clean_role,
    'student_id', v_student_id,
    'teacher_id', v_teacher_id,
    'linked_existing', v_linked_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, INT, VARCHAR, VARCHAR, BOOLEAN
) TO service_role;

-- ============================================================================
-- 4. RPC: public.admin_update_user_profile_atomic (service_role exclusivo)
--    Preserva SIEMPRE `estado_administrativo` existente al editar otros campos.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_update_user_profile_atomic(
  p_actor_auth_user_id UUID,
  p_actor_email VARCHAR(150),
  p_target_auth_user_id UUID,
  p_nombre_completo VARCHAR(150),
  p_correo VARCHAR(120),
  p_telefono VARCHAR(50) DEFAULT NULL,
  p_rfc VARCHAR(13) DEFAULT NULL,
  p_cargo VARCHAR(150) DEFAULT NULL,
  p_area VARCHAR(150) DEFAULT NULL,
  p_extension VARCHAR(30) DEFAULT NULL,
  p_horario_atencion VARCHAR(120) DEFAULT NULL,
  p_especialidad VARCHAR(200) DEFAULT NULL,
  p_idiomas_json JSONB DEFAULT NULL,
  p_certificaciones TEXT DEFAULT NULL,
  p_semblanza TEXT DEFAULT NULL,
  p_carrera VARCHAR(120) DEFAULT NULL,
  p_semestre INT DEFAULT NULL,
  p_turno VARCHAR(30) DEFAULT NULL,
  p_next_role VARCHAR(30) DEFAULT NULL,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL,
  p_es_egresado BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_cur_role VARCHAR(30);
  v_cur_updated_at TIMESTAMPTZ;
  v_student_id VARCHAR(50);
  v_teacher_id VARCHAR(50);
  v_clean_nombre VARCHAR(150) := pg_catalog.btrim(COALESCE(p_nombre_completo, ''));
  v_clean_correo VARCHAR(120) := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo, '')));
  v_next_role VARCHAR(30) := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_next_role, ''))), '');
  v_role_changed BOOLEAN := FALSE;
  v_cur_tipo VARCHAR(30);
  v_cur_semestre INT;
  v_cur_turno VARCHAR(30);
  v_cur_admin_status VARCHAR(30);
  v_next_semestre INT;
  v_next_turno VARCHAR(30);
  v_raw_turno VARCHAR(30);
BEGIN
  PERFORM public._assert_active_admin_actor(p_actor_auth_user_id);

  IF pg_catalog.length(v_clean_nombre) < 3 THEN
    RAISE EXCEPTION 'El nombre completo es obligatorio.' USING ERRCODE = '22023';
  END IF;
  IF v_clean_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RAISE EXCEPTION 'Correo electrónico inválido.' USING ERRCODE = '22023';
  END IF;

  SELECT r.role, r.student_id, r.teacher_id, r.updated_at
    INTO v_cur_role, v_student_id, v_teacher_id, v_cur_updated_at
  FROM public.celex_user_roles r
  WHERE r.auth_user_id = p_target_auth_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe una cuenta institucional vinculada a ese UID.' USING ERRCODE = '22023';
  END IF;

  IF p_expected_updated_at IS NOT NULL AND v_cur_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Conflicto de edición concurrente: el usuario fue actualizado por otro administrador.'
      USING ERRCODE = '40001';
  END IF;

  IF v_next_role IS NOT NULL AND v_next_role <> v_cur_role THEN
    IF v_cur_role NOT IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR')
       OR v_next_role NOT IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR') THEN
      RAISE EXCEPTION 'Transición de rol no permitida entre perfiles académicos (DOCENTE/ALUMNO) y personal institucional.'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.celex_user_roles
    SET role = v_next_role, updated_at = pg_catalog.now()
    WHERE auth_user_id = p_target_auth_user_id;

    v_cur_role := v_next_role;
    v_role_changed := TRUE;
  ELSE
    UPDATE public.celex_user_roles
    SET updated_at = pg_catalog.now()
    WHERE auth_user_id = p_target_auth_user_id;
  END IF;

  IF v_cur_role IN ('ADMIN', 'ADMINISTRATIVO', 'COORDINADOR') THEN
    UPDATE public.celex_staff_profiles
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      rfc = NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), ''),
      cargo = NULLIF(pg_catalog.btrim(COALESCE(p_cargo, '')), ''),
      area = NULLIF(pg_catalog.btrim(COALESCE(p_area, '')), ''),
      extension = NULLIF(pg_catalog.btrim(COALESCE(p_extension, '')), ''),
      horario_atencion = NULLIF(pg_catalog.btrim(COALESCE(p_horario_atencion, '')), ''),
      updated_at = pg_catalog.now(),
      updated_by = p_actor_auth_user_id
    WHERE auth_user_id = p_target_auth_user_id;

  ELSIF v_cur_role = 'DOCENTE' AND v_teacher_id IS NOT NULL THEN
    UPDATE public.profesores_celex
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      especialidad = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_especialidad, '')), ''), especialidad),
      idiomas_json = COALESCE(p_idiomas_json, idiomas_json),
      certificaciones = COALESCE(p_certificaciones, certificaciones),
      semblanza = COALESCE(p_semblanza, semblanza)
    WHERE id = v_teacher_id;

  ELSIF v_cur_role = 'ALUMNO' AND v_student_id IS NOT NULL THEN
    SELECT a.tipo_aspirante, a.semestre, a.turno, a.estado_administrativo
      INTO v_cur_tipo, v_cur_semestre, v_cur_turno, v_cur_admin_status
    FROM public.alumnos_celex a
    WHERE a.id = v_student_id
    FOR UPDATE;

    v_raw_turno := NULLIF(pg_catalog.btrim(COALESCE(p_turno, '')), '');
    v_next_semestre := v_cur_semestre;
    v_next_turno := v_cur_turno;

    IF v_cur_tipo = 'EXTERNO' THEN
      -- Externo: semestre NULL y turno 'No aplica'; rechaza valores contradictorios
      IF p_es_egresado IS TRUE THEN
        RAISE EXCEPTION 'La condición de egresado IPN no aplica para aspirantes externos.' USING ERRCODE = '22023';
      END IF;
      IF p_semestre IS NOT NULL THEN
        RAISE EXCEPTION 'Los aspirantes externos no deben registrar semestre escolar.' USING ERRCODE = '22023';
      END IF;
      IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
        RAISE EXCEPTION 'Para aspirantes externos el turno debe ser "No aplica".' USING ERRCODE = '22023';
      END IF;
      v_next_semestre := NULL;
      v_next_turno := COALESCE(v_raw_turno, v_cur_turno, 'No aplica');
    ELSE
      -- Alumno IPN: validar si se solicita actualización de semestre/egresado o turno
      IF p_es_egresado IS TRUE THEN
        IF p_semestre IS NOT NULL THEN
          RAISE EXCEPTION 'Para egresados IPN el semestre debe ser NULL.' USING ERRCODE = '22023';
        END IF;
        IF v_raw_turno IS NOT NULL AND v_raw_turno <> 'No aplica' THEN
          RAISE EXCEPTION 'Para egresados IPN el turno debe ser "No aplica".' USING ERRCODE = '22023';
        END IF;
        v_next_semestre := NULL;
        v_next_turno := 'No aplica';
      ELSIF p_es_egresado IS FALSE THEN
        IF p_semestre IS NULL OR p_semestre < 1 OR p_semestre > 12 THEN
          RAISE EXCEPTION 'El semestre es obligatorio para alumnos IPN cursando (entre 1 y 12).' USING ERRCODE = '22023';
        END IF;
        IF v_raw_turno IS NULL OR v_raw_turno NOT IN ('Matutino', 'Vespertino', 'Sabatino', 'Mixto') THEN
          RAISE EXCEPTION 'El turno escolar es obligatorio para alumnos IPN cursando (Matutino o Vespertino).' USING ERRCODE = '22023';
        END IF;
        v_next_semestre := p_semestre;
        v_next_turno := v_raw_turno;
      ELSE
        -- Edición parcial sin bandera p_es_egresado: validar solo si se proporcionaron valores explícitos
        IF p_semestre IS NOT NULL THEN
          IF p_semestre < 1 OR p_semestre > 12 THEN
            RAISE EXCEPTION 'Semestre inválido (debe estar entre 1 y 12).' USING ERRCODE = '22023';
          END IF;
          v_next_semestre := p_semestre;
        END IF;
        IF v_raw_turno IS NOT NULL THEN
          IF v_raw_turno NOT IN ('Matutino', 'Vespertino', 'Sabatino', 'Mixto', 'No aplica') THEN
            RAISE EXCEPTION 'Turno inválido.' USING ERRCODE = '22023';
          END IF;
          IF v_next_semestre IS NOT NULL AND v_raw_turno = 'No aplica' THEN
            RAISE EXCEPTION 'Un alumno IPN con semestre asignado no puede tener turno "No aplica".' USING ERRCODE = '22023';
          END IF;
          v_next_turno := v_raw_turno;
        END IF;
      END IF;
    END IF;

    -- IMPORTANTE (INC-P1.3B-005):
    -- NO modificar automáticamente `estado_administrativo` de expedientes existentes
    -- al editar otros campos (preserva ACTIVO, EGRESADO, BAJA_TEMPORAL, BAJA_DEFINITIVA, SUSPENDIDO).
    UPDATE public.alumnos_celex
    SET
      nombre_completo = v_clean_nombre,
      correo = v_clean_correo,
      telefono = NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''),
      rfc = COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, ''))), ''), rfc),
      carrera = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_carrera, '')), ''), carrera),
      semestre = v_next_semestre,
      turno = v_next_turno
    WHERE id = v_student_id;
  END IF;

  PERFORM public.admin_record_user_audit_event(
    p_actor_auth_user_id,
    p_actor_email,
    'ADMIN',
    CASE WHEN v_role_changed THEN 'USER_ROLE_CHANGED' ELSE 'USER_ACCOUNT_UPDATED' END,
    'Actualización autorizada de cuenta ' || v_clean_correo || ' (' || v_cur_role || ', UID ' || p_target_auth_user_id::TEXT || ').',
    'INFO'
  );

  RETURN pg_catalog.jsonb_build_object(
    'auth_user_id', p_target_auth_user_id,
    'role', v_cur_role,
    'role_changed', v_role_changed
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_profile_atomic(
  UUID, VARCHAR, UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
  VARCHAR, JSONB, TEXT, TEXT, VARCHAR, INT, VARCHAR, VARCHAR, TIMESTAMPTZ, BOOLEAN
) TO service_role;

-- 5. Garantía anti-evasión: confirmar que existe EXACTAMENTE UNA firma por cada RPC actualizada
DO $$
DECLARE
  v_cnt INT;
  v_fn TEXT;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'complete_own_student_registration',
    'admin_create_user_profile_atomic',
    'admin_update_user_profile_atomic'
  ] LOOP
    SELECT COUNT(*) INTO v_cnt
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_fn;

    IF v_cnt <> 1 THEN
      RAISE EXCEPTION 'Invariante violada en Migración 07: se esperaba exactamente 1 firma para public.% y se encontraron %.', v_fn, v_cnt;
    END IF;
  END LOOP;
END;
$$;

COMMIT;
