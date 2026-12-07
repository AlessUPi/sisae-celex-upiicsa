-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (OBS-M05-04): REVERSIÓN NO DESTRUCTIVA DE MIGRACIÓN 05
-- ============================================================================
-- CARACTERÍSTICAS:
--   - 100% ejecutable y transaccional (BEGIN ... COMMIT).
--   - CERO DROP TABLE, CERO TRUNCATE, CERO DELETE.
--   - Conserva íntegramente los 201 registros base Y cualquier dato operativo
--     ya registrado en idiomas_celex, carreras_celex, asistencias_celex,
--     notificaciones_celex y anuncios_celex (pasan a cuarentena fail-closed:
--     RLS activa, 0 políticas y REVOKE ALL para PUBLIC, anon y authenticated).
--   - Revoca explícitamente todos los privilegios de tabla y columna concedidos
--     por Migración 05 sobre cursos_idiomas_celex (incluyendo INSERT, UPDATE y
--     SELECT(idioma_id)) y restaura las concesiones exactas de Migración 03.
--   - Restaura de forma ejecutable complete_own_student_registration() a su
--     definición íntegra de Migración 04 (independiente de carreras_celex).
--   - Permite reaplicar Migración 05 posteriormente de manera idempotente.
-- ============================================================================

BEGIN;

-- 1. Eliminar triggers y funciones operativas introducidas por Migración 05
DROP TRIGGER IF EXISTS trg_enforce_active_language_on_prereg ON public.solicitudes_preregistro;
DROP TRIGGER IF EXISTS trg_01_guard_course_occupancy_direct_write ON public.cursos_idiomas_celex;
DROP TRIGGER IF EXISTS trg_enforce_course_integrity_and_active_language ON public.cursos_idiomas_celex;
DROP TRIGGER IF EXISTS trg_idiomas_celex_sync_course_name ON public.idiomas_celex;
DROP TRIGGER IF EXISTS trg_idiomas_celex_guard_direct_rename ON public.idiomas_celex;

DROP FUNCTION IF EXISTS public._enforce_active_language_on_prereg();
DROP FUNCTION IF EXISTS public._guard_course_occupancy_direct_write();
DROP FUNCTION IF EXISTS public._enforce_course_integrity_and_active_language();
DROP FUNCTION IF EXISTS public._sync_course_language_name();
DROP FUNCTION IF EXISTS public._guard_language_direct_rename();
DROP FUNCTION IF EXISTS public.rename_language_atomic(VARCHAR, VARCHAR);

-- Relajar NOT NULL de cursos_idiomas_celex.idioma_id sin eliminar la columna ni sus datos
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'cursos_idiomas_celex'
      AND column_name = 'idioma_id'
  ) THEN
    ALTER TABLE public.cursos_idiomas_celex
      ALTER COLUMN idioma_id DROP NOT NULL;
  END IF;
END;
$$;

-- 2. Revocar TODOS los privilegios de tabla/columna en cursos_idiomas_celex y restaurar
--    exactamente las concesiones SELECT de Migración 03 (0 INSERT/UPDATE, sin idioma_id)
DROP POLICY IF EXISTS p_cursos_coord_admin_insert ON public.cursos_idiomas_celex;
DROP POLICY IF EXISTS p_cursos_coord_admin_update ON public.cursos_idiomas_celex;

REVOKE ALL ON public.cursos_idiomas_celex FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, nombre, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
  cupo_maximo, cupo_ocupado, salon, dias_json, hora_inicio, hora_fin, turno,
  creditos_electiva, costo_interno, costo_externo, descripcion, requisitos,
  imagen_url, activa, semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico
) ON public.cursos_idiomas_celex TO anon, authenticated;

DROP POLICY IF EXISTS p_cursos_anon_select_public_offer ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_anon_select_public_offer
  ON public.cursos_idiomas_celex FOR SELECT TO anon
  USING (activa = TRUE);

DROP POLICY IF EXISTS p_cursos_authenticated_select ON public.cursos_idiomas_celex;
CREATE POLICY p_cursos_authenticated_select
  ON public.cursos_idiomas_celex FOR SELECT TO authenticated
  USING (
    activa = TRUE
    OR profesor_id = public.current_authenticated_teacher_id()
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

-- 3. Cuarentena fail-closed NO DESTRUCTIVA de las 5 tablas nuevas de Migración 05:
--    se conservan 100% de los registros, se eliminan sus políticas y se revocan todos
--    los permisos de tabla y columna para PUBLIC, anon y authenticated.
DROP POLICY IF EXISTS p_idiomas_anon_select_active ON public.idiomas_celex;
DROP POLICY IF EXISTS p_idiomas_authenticated_select ON public.idiomas_celex;
DROP POLICY IF EXISTS p_idiomas_coord_admin_insert ON public.idiomas_celex;
DROP POLICY IF EXISTS p_idiomas_coord_admin_update ON public.idiomas_celex;
REVOKE ALL ON public.idiomas_celex FROM PUBLIC, anon, authenticated;
ALTER TABLE public.idiomas_celex ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_carreras_anon_select_active ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_authenticated_select ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_coord_admin_insert ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_coord_admin_update ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_admin_insert ON public.carreras_celex;
DROP POLICY IF EXISTS p_carreras_admin_update ON public.carreras_celex;
REVOKE ALL ON public.carreras_celex FROM PUBLIC, anon, authenticated;
ALTER TABLE public.carreras_celex ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_asistencias_select_scoped ON public.asistencias_celex;
DROP POLICY IF EXISTS p_asistencias_teacher_insert ON public.asistencias_celex;
DROP POLICY IF EXISTS p_asistencias_teacher_update ON public.asistencias_celex;
REVOKE ALL ON public.asistencias_celex FROM PUBLIC, anon, authenticated;
ALTER TABLE public.asistencias_celex ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_notificaciones_select_own ON public.notificaciones_celex;
DROP POLICY IF EXISTS p_notificaciones_update_own_read ON public.notificaciones_celex;
REVOKE ALL ON public.notificaciones_celex FROM PUBLIC, anon, authenticated;
ALTER TABLE public.notificaciones_celex ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_anuncios_anon_select_active ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_authenticated_select ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_coord_admin_insert ON public.anuncios_celex;
DROP POLICY IF EXISTS p_anuncios_coord_admin_update ON public.anuncios_celex;
REVOKE ALL ON public.anuncios_celex FROM PUBLIC, anon, authenticated;
ALTER TABLE public.anuncios_celex ENABLE ROW LEVEL SECURITY;

-- Eliminar helper exclusivo de políticas de asistencias y revocar EXECUTE en _normalize_catalog_key
-- (_normalize_catalog_key se conserva solo porque respalda los índices únicos de idiomas/carreras)
DROP FUNCTION IF EXISTS public._teacher_owns_active_enrollment(VARCHAR, VARCHAR);
REVOKE ALL ON FUNCTION public._normalize_catalog_key(TEXT) FROM PUBLIC, anon, authenticated;

-- 4. Restauración EJECUTABLE de complete_own_student_registration() a su versión de Migración 04
--    (independiente de carreras_celex, manteniendo intactas todas las validaciones de Migración 04)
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
    id, boleta, rfc, tipo_aspirante, nombre_completo, correo, telefono,
    carrera, semestre, turno, creditos_acumulados, password_hash,
    fecha_registro, estado_administrativo
  ) VALUES (
    v_new_student_id, v_clean_boleta, v_clean_rfc, v_clean_tipo, v_clean_nombre,
    v_auth_email, v_clean_tel, v_clean_carrera,
    GREATEST(1, LEAST(COALESCE(p_semestre, 1), 12)), v_clean_turno,
    0, NULL, CURRENT_DATE, 'ACTIVO'
  );

  INSERT INTO public.celex_user_roles (
    auth_user_id, role, student_id, teacher_id, is_active
  ) VALUES (
    v_uid, 'ALUMNO', v_new_student_id, NULL, TRUE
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

-- 5. Garantía defensiva final: password_hash inaccesible y Paso 3B intacto
REVOKE ALL (password_hash) ON public.alumnos_celex FROM PUBLIC, anon, authenticated;

COMMIT;
