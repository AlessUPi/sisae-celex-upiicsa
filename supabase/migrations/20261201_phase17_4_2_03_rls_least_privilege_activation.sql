-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE 17.4.2.2-A.2 (PASO 3): CORTE ATÓMICO DE RLS, COLUMNAS INCREMENTALES Y RPCs
-- Requiere: Paso 1 y Paso 2 ejecutados.
-- ============================================================================
-- ORDEN INTERNO ATÓMICO (SIN VENTANA DE EXPOSICIÓN: BLOQUE C05):
--   1. REVOKE ALL + ENABLE ROW LEVEL SECURITY en las 6 tablas originales FIRST.
--   2. Incorporación explícita de columnas incrementales (incluyendo las 7 columnas
--      históricas ausentes en el esquema remoto de 111 columnas: C04).
--   3. Clasificación de auditoría histórica como LEGACY_UNVERIFIED (C05).
--   4. Concesión SELECT mínima por columna (excluyendo password_hash y notas crudas).
--   5. Creación de todas las políticas RLS y RPCs endurecidas (C02, C03, C07, C08).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. CERRAR PERMISOS HEREDADOS Y HABILITAR RLS ANTES DE AGREGAR COLUMNAS (C05)
-- ============================================================================
REVOKE ALL ON public.cursos_idiomas_celex FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.profesores_celex FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.alumnos_celex FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.solicitudes_preregistro FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.inscripciones_acreditadas FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.bitacora_auditoria_udi FROM PUBLIC, anon, authenticated;

ALTER TABLE public.cursos_idiomas_celex ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profesores_celex ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alumnos_celex ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solicitudes_preregistro ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inscripciones_acreditadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bitacora_auditoria_udi ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 2. COLUMNAS INCREMENTALES NO DESTRUCTIVAS (YA BAJO RLS Y REVOKE ALL: C04/C05)
-- ============================================================================
-- 2.1. solicitudes_preregistro
ALTER TABLE public.solicitudes_preregistro
  ADD COLUMN IF NOT EXISTS alumno_id VARCHAR(50) REFERENCES public.alumnos_celex(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fecha_reenvio TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS historial_correcciones JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_solicitudes_preregistro_alumno_id
  ON public.solicitudes_preregistro(alumno_id);

-- 2.2. inscripciones_acreditadas (incluye explícitamente las 7 columnas no presentes en el remoto de 111 cols + campos C03)
ALTER TABLE public.inscripciones_acreditadas
  ADD COLUMN IF NOT EXISTS calificacion_primer_ordinario INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calificacion_segundo_ordinario INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calificacion_actividades INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calificacion_final INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS calificacion_publicada BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS numero_oportunidad INT DEFAULT 1,
  ADD COLUMN IF NOT EXISTS observaciones_docente TEXT,
  ADD COLUMN IF NOT EXISTS profesor_id VARCHAR(50) REFERENCES public.profesores_celex(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS eval_record_mode VARCHAR(20) NOT NULL DEFAULT 'LEGACY_HISTORICAL',
  ADD COLUMN IF NOT EXISTS mt_publicada BOOLEAN DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS fn_publicada BOOLEAN DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS mt_calificacion NUMERIC,
  ADD COLUMN IF NOT EXISTS fn_calificacion NUMERIC,
  ADD COLUMN IF NOT EXISTS calificacion_final_exacta NUMERIC,
  ADD COLUMN IF NOT EXISTS esquema_eval_id VARCHAR(50),
  ADD COLUMN IF NOT EXISTS esquema_eval_version VARCHAR(20),
  ADD COLUMN IF NOT EXISTS evaluacion_json JSONB;

ALTER TABLE public.inscripciones_acreditadas
  ALTER COLUMN mt_calificacion TYPE NUMERIC,
  ALTER COLUMN fn_calificacion TYPE NUMERIC,
  ALTER COLUMN calificacion_final_exacta TYPE NUMERIC;

DO $$
BEGIN
  ALTER TABLE public.inscripciones_acreditadas DROP CONSTRAINT IF EXISTS chk_inscripciones_eval_mode;
  ALTER TABLE public.inscripciones_acreditadas DROP CONSTRAINT IF EXISTS chk_inscripciones_eval_bounds;

  ALTER TABLE public.inscripciones_acreditadas
    ADD CONSTRAINT chk_inscripciones_eval_mode
      CHECK (eval_record_mode IN ('MODERN_EXPLICIT', 'LEGACY_HISTORICAL')),
    ADD CONSTRAINT chk_inscripciones_eval_bounds
      CHECK (
        (mt_calificacion IS NULL OR (mt_calificacion >= 0 AND mt_calificacion <= 100))
        AND (fn_calificacion IS NULL OR (fn_calificacion >= 0 AND fn_calificacion <= 100))
        AND (calificacion_final_exacta IS NULL OR (calificacion_final_exacta >= 0 AND calificacion_final_exacta <= 100))
      );
END;
$$;

CREATE INDEX IF NOT EXISTS idx_inscripciones_profesor_id
  ON public.inscripciones_acreditadas(profesor_id);

-- 2.3. bitacora_auditoria_udi: eventos históricos quedan como LEGACY_UNVERIFIED (NUNCA SERVER_VERIFIED retroactivo: C05)
ALTER TABLE public.bitacora_auditoria_udi
  ADD COLUMN IF NOT EXISTS origen_evento VARCHAR(20) NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
  ADD COLUMN IF NOT EXISTS auth_user_id UUID;

DO $$
BEGIN
  ALTER TABLE public.bitacora_auditoria_udi DROP CONSTRAINT IF EXISTS chk_bitacora_origen_evento;
  ALTER TABLE public.bitacora_auditoria_udi
    ADD CONSTRAINT chk_bitacora_origen_evento
    CHECK (origen_evento IN ('SERVER_VERIFIED', 'CLIENT_INFO', 'LEGACY_UNVERIFIED'));
END;
$$;

-- 2.4. support_tickets (ya protegida con RLS desde Migración 02): conservar fecha original de actualización inmutable para idempotencia (M03-05 / C04)
ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS original_updated_at TIMESTAMPTZ;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.support_tickets, public.support_messages, public.support_status_history
  FROM PUBLIC, anon, authenticated;

-- Protección de inmutabilidad de metadatos originales de importación (C04 / M03-05):
-- impide alterar original_updated_at o import_source una vez fijados, incluso desde RPCs o actualizaciones posteriores.
CREATE OR REPLACE FUNCTION public._protect_support_ticket_import_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.original_updated_at IS NOT NULL AND NEW.original_updated_at IS DISTINCT FROM OLD.original_updated_at THEN
    RAISE EXCEPTION 'El campo inmutable original_updated_at no puede modificarse.' USING ERRCODE = '42501';
  END IF;
  IF OLD.import_source IS NOT NULL AND NEW.import_source IS DISTINCT FROM OLD.import_source THEN
    RAISE EXCEPTION 'El campo inmutable import_source no puede modificarse.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._protect_support_ticket_import_metadata() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_tickets_protect_import_metadata ON public.support_tickets;
CREATE TRIGGER trg_support_tickets_protect_import_metadata
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public._protect_support_ticket_import_metadata();

-- ============================================================================
-- 3. ESCRITOR INTERNO DE AUDITORÍA VERIFICADA EN SERVIDOR (NO INVOCABLE POR CLIENTES)
-- ============================================================================
CREATE OR REPLACE FUNCTION public._insert_server_audit_log(
  p_actor_label VARCHAR(150),
  p_actor_role VARCHAR(50),
  p_accion VARCHAR(100),
  p_detalles TEXT,
  p_modulo VARCHAR(50) DEFAULT 'CELEX',
  p_nivel_seguridad VARCHAR(20) DEFAULT 'INFO'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.bitacora_auditoria_udi (
    id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad, origen_evento, auth_user_id
  ) VALUES (
    'aud_' || pg_catalog.left(pg_catalog.replace(gen_random_uuid()::TEXT, '-', ''), 18),
    NOW(),
    pg_catalog.left(COALESCE(p_actor_label, 'SISTEMA'), 150),
    pg_catalog.left(COALESCE(p_actor_role, 'PUBLIC'), 50),
    pg_catalog.left(pg_catalog.btrim(COALESCE(p_accion, 'SERVER_EVENT')), 100),
    'server-rpc',
    pg_catalog.left(COALESCE(p_detalles, ''), 1000),
    CASE WHEN p_modulo IN ('CELEX', 'SEMINARIOS', 'DIPLOMADOS', 'UDI_SEGURIDAD') THEN p_modulo ELSE 'CELEX' END,
    CASE WHEN p_nivel_seguridad IN ('INFO', 'SUCCESS', 'WARNING', 'CRITICAL') THEN p_nivel_seguridad ELSE 'INFO' END,
    'SERVER_VERIFIED',
    auth.uid()
  );
END;
$$;

REVOKE ALL ON FUNCTION public._insert_server_audit_log(VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3B. FUNCIÓN INTERNA COMPARTIDA DE PROPIEDAD VERIFICADA DE SOLICITUDES (M03-02, M03-03)
-- ============================================================================
-- Justificación: Unifica la regla de propiedad entre p_solicitudes_select_own,
-- resubmit_own_preregistration_voucher y create_support_ticket_atomic.
-- - Recibe únicamente p_request_id y resuelve internamente al alumno autenticado
--   vía current_authenticated_student_id(), impidiendo consultas sobre terceros.
-- - El alumno_id explícito prevalece siempre sobre cualquier texto histórico.
-- - Para solicitudes con alumno_id IS NULL (prerregistro público o histórico sin
--   conciliación verificada): rechaza vacíos, detecta ambigüedades boleta/RFC y
--   deniega fail-closed al no existir procedencia verificada (sin auto-vincular).
-- - Devuelve estrictamente BOOLEAN no nulo (TRUE o FALSE).
CREATE OR REPLACE FUNCTION public.is_own_verified_preregistration(
  p_request_id VARCHAR(50)
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_clean_req_id VARCHAR(50);
  v_req_alumno_id VARCHAR(50);
  v_req_identificador TEXT;
  v_req_rfc TEXT;
  v_norm_ident TEXT;
  v_norm_rfc TEXT;
  v_match_count INT;
BEGIN
  v_student_id := public.current_authenticated_student_id();
  v_clean_req_id := NULLIF(pg_catalog.btrim(COALESCE(p_request_id, '')), '');

  IF v_student_id IS NULL OR v_clean_req_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT sr.alumno_id, sr.identificador, sr.rfc
    INTO v_req_alumno_id, v_req_identificador, v_req_rfc
  FROM public.solicitudes_preregistro sr
  WHERE sr.id = v_clean_req_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- Regla 1: El alumno_id explícito prevalece absolutamente
  IF v_req_alumno_id IS NOT NULL THEN
    RETURN (v_req_alumno_id IS NOT DISTINCT FROM v_student_id);
  END IF;

  -- Regla 2: Para alumno_id IS NULL, validar vacíos y ambigüedad, pero aplicar
  -- criterio fail-closed porque una coincidencia textual sin procedencia verificada
  -- NO constituye prueba inequívoca de propiedad (M03-02).
  v_norm_ident := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_req_identificador, ''))), '');
  v_norm_rfc := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_req_rfc, ''))), '');

  IF v_norm_ident IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT COUNT(*) INTO v_match_count
  FROM public.alumnos_celex ax
  WHERE pg_catalog.upper(pg_catalog.btrim(COALESCE(ax.boleta, ''))) = v_norm_ident
     OR (NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(ax.rfc, ''))), '') IS NOT NULL
         AND (pg_catalog.upper(pg_catalog.btrim(ax.rfc)) = v_norm_ident
              OR (v_norm_rfc IS NOT NULL AND pg_catalog.upper(pg_catalog.btrim(ax.rfc)) = v_norm_rfc)));

  IF v_match_count IS DISTINCT FROM 1 THEN
    RETURN FALSE;
  END IF;

  -- Procedencia no verificada (alumno_id IS NULL): denegación conservadora sin auto-vinculación
  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_own_verified_preregistration(VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_own_verified_preregistration(VARCHAR) TO authenticated;

-- ============================================================================
-- 4. CONCESIONES SELECT MÍNIMAS POR COLUMNA Y POLÍTICAS RLS EN LAS 6 TABLAS
-- ============================================================================

-- TABLA 1: cursos_idiomas_celex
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

-- TABLA 2: profesores_celex (sin correo ni teléfono para visitantes/alumnos)
GRANT SELECT (
  id, nombre_completo, especialidad, idiomas_json, certificaciones,
  semblanza, activo, avatar_url
) ON public.profesores_celex TO anon, authenticated;

DROP POLICY IF EXISTS p_profesores_anon_select_active ON public.profesores_celex;
CREATE POLICY p_profesores_anon_select_active
  ON public.profesores_celex FOR SELECT TO anon
  USING (activo = TRUE);

DROP POLICY IF EXISTS p_profesores_authenticated_select ON public.profesores_celex;
CREATE POLICY p_profesores_authenticated_select
  ON public.profesores_celex FOR SELECT TO authenticated
  USING (
    activo = TRUE
    OR id = public.current_authenticated_teacher_id()
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

-- TABLA 3: alumnos_celex (excluye password_hash)
GRANT SELECT (
  id, boleta, rfc, curp, tipo_aspirante, nombre_completo, correo, telefono,
  carrera, semestre, turno, creditos_acumulados, fecha_registro
) ON public.alumnos_celex TO authenticated;

DROP POLICY IF EXISTS p_alumnos_select_own ON public.alumnos_celex;
CREATE POLICY p_alumnos_select_own
  ON public.alumnos_celex FOR SELECT TO authenticated
  USING (
    id = public.current_authenticated_student_id()
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

-- TABLA 4: solicitudes_preregistro
GRANT SELECT (
  id, folio, alumno_id, aspirante_nombre, tipo_aspirante, identificador, rfc, curp,
  correo, telefono, carrera, curso_id, curso_nombre, idioma, nivel, modalidad,
  horario_deseado, numero_referencia_pago, monto_pago, banco_convenio,
  comprobante_pago_url, identificacion_url, fecha_registro, fecha_reenvio,
  estado, observaciones_admin, historial_correcciones,
  grupo_asignado, salon_asignado, profesor_asignado, horario_asignado
) ON public.solicitudes_preregistro TO authenticated;

DROP POLICY IF EXISTS p_solicitudes_select_own ON public.solicitudes_preregistro;
CREATE POLICY p_solicitudes_select_own
  ON public.solicitudes_preregistro FOR SELECT TO authenticated
  USING (
    public.is_own_verified_preregistration(id) IS TRUE
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

-- TABLA 5: inscripciones_acreditadas
-- M03-06: Excluye TODAS las columnas de evaluación cruda, calificacion_o_constancia
-- (campo histórico cuya publicación no puede verificarse) y observaciones_docente.
-- Los docentes NO consultan directamente esta tabla (evitando exposición de RFC,
-- CURP, referencia_bancaria_validada y monto_pagado); usan get_teacher_course_students().
GRANT SELECT (
  id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_curp, alumno_nombre,
  alumno_tipo, alumno_carrera, curso_id, curso_nombre, idioma, nivel, grupo,
  profesor_id, profesor_nombre, horario_texto, salon, fecha_inscripcion, estado,
  porcentaje_asistencia, numero_oportunidad,
  referencia_bancaria_validada, monto_pagado
) ON public.inscripciones_acreditadas TO authenticated;

DROP POLICY IF EXISTS p_inscripciones_select_scoped ON public.inscripciones_acreditadas;
CREATE POLICY p_inscripciones_select_scoped
  ON public.inscripciones_acreditadas FOR SELECT TO authenticated
  USING (
    alumno_id = public.current_authenticated_student_id()
    OR public.current_user_role() IN ('ADMINISTRATIVO', 'COORDINADOR', 'ADMIN')
  );

-- TABLA 6: bitacora_auditoria_udi
GRANT SELECT (
  id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad, origen_evento, auth_user_id
) ON public.bitacora_auditoria_udi TO authenticated;

DROP POLICY IF EXISTS p_auditoria_select_coord_admin ON public.bitacora_auditoria_udi;
CREATE POLICY p_auditoria_select_coord_admin
  ON public.bitacora_auditoria_udi FOR SELECT TO authenticated
  USING (public.current_user_role() IN ('COORDINADOR', 'ADMIN'));

-- ============================================================================
-- 5. RPCs ENDURECIDAS: CONTACTO, DOCENTE, EVALUACIONES (C03), PRERREGISTRO,
--    CORRECCIÓN, SOPORTE (C08) Y AUDITORÍA INFORMATIVA
-- ============================================================================

-- 5.1. Actualización segura de contacto del alumno
DROP FUNCTION IF EXISTS public.update_own_student_contact(VARCHAR, VARCHAR);
CREATE OR REPLACE FUNCTION public.update_own_student_contact(
  p_correo_contacto VARCHAR(100),
  p_telefono VARCHAR(50)
)
RETURNS TABLE (
  id VARCHAR(50),
  boleta VARCHAR(30),
  nombre_completo VARCHAR(150),
  correo_contacto VARCHAR(100),
  telefono VARCHAR(50)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_clean_email VARCHAR(100);
  v_clean_phone VARCHAR(50);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501'; END IF;
  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'Sesión sin rol ALUMNO activo.' USING ERRCODE = '42501'; END IF;

  v_clean_email := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo_contacto, '')));
  v_clean_phone := pg_catalog.btrim(COALESCE(p_telefono, ''));

  IF v_clean_email = '' OR v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Formato de correo de contacto inválido.' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(pg_catalog.regexp_replace(v_clean_phone, '\D', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'El teléfono debe contener al menos 10 dígitos.' USING ERRCODE = '22023';
  END IF;

  PERFORM public._insert_server_audit_log(v_student_id, 'ALUMNO', 'UPDATE_OWN_CONTACT', 'Actualización de contacto.', 'CELEX', 'SUCCESS');

  RETURN QUERY
  UPDATE public.alumnos_celex a
  SET correo = v_clean_email, telefono = v_clean_phone
  WHERE a.id = v_student_id
  RETURNING a.id, a.boleta, a.nombre_completo, a.correo AS correo_contacto, a.telefono;
END;
$$;
REVOKE ALL ON FUNCTION public.update_own_student_contact(VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_own_student_contact(VARCHAR, VARCHAR) TO authenticated;

-- 5.2. Acceso docente fail-closed por asignación verificada (inscripciones_acreditadas.profesor_id)
CREATE OR REPLACE FUNCTION public.teacher_can_view_student(p_student_id VARCHAR(50))
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.inscripciones_acreditadas i
    WHERE i.alumno_id = p_student_id
      AND i.profesor_id IS NOT NULL
      AND i.profesor_id = public.current_authenticated_teacher_id()
  );
$$;
REVOKE ALL ON FUNCTION public.teacher_can_view_student(VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_can_view_student(VARCHAR) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_teacher_course_students(p_curso_id VARCHAR(50))
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  student_id VARCHAR(50),
  boleta VARCHAR(30),
  nombre_completo VARCHAR(150),
  carrera VARCHAR(120),
  semestre INT,
  turno VARCHAR(30),
  grupo VARCHAR(30),
  estado VARCHAR(30),
  porcentaje_asistencia INT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    i.id AS enrollment_id, a.id AS student_id, a.boleta, a.nombre_completo,
    a.carrera, a.semestre, a.turno, i.grupo, i.estado, i.porcentaje_asistencia
  FROM public.inscripciones_acreditadas i
  JOIN public.alumnos_celex a ON a.id = i.alumno_id
  WHERE i.curso_id = p_curso_id
    AND i.estado IS DISTINCT FROM 'CANCELADO'
    AND i.profesor_id IS NOT NULL
    AND i.profesor_id = public.current_authenticated_teacher_id();
$$;
REVOKE ALL ON FUNCTION public.get_teacher_course_students(VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_teacher_course_students(VARCHAR) TO authenticated;

-- 5.3. RPC de evaluaciones publicadas del alumno (BLOQUE C03 + M03-01 + M03-06)
-- - Excluye inscripciones CANCELADO (conservándolas en BD).
-- - Banderas individuales mt_publicada / fn_publicada prevalecen SIEMPRE sobre calificacion_publicada.
-- - Distingue registros modernos vs históricos; NO asigna CELEX_EVAL_2026_V1 a históricos sin esquema.
-- - M03-01: Identificador o versión NULL, o eval_record_mode <> 'MODERN_EXPLICIT', producen
--   is_known_v1 = FALSE (NUNCA NULL) -> estado_evaluacion = 'ESQUEMA_DESCONOCIDO' sin exponer notas.
-- - Detecta inconsistencia entre calificación final almacenada y calculada -> 'INCONSISTENTE'.
-- - Exactitud NUMERIC sin redondeo aprobatorio (79.995 y 79.99999 -> acreditado = FALSE; 80 -> TRUE).
-- - M03-06: observaciones_docente se expone únicamente cuando la evaluación completa está
--   publicada y consistente (ACREDITADO / NO_ACREDITADO); nunca en PENDIENTE, PARCIAL,
--   ESQUEMA_DESCONOCIDO ni INCONSISTENTE.
DROP FUNCTION IF EXISTS public.get_own_student_published_evaluations();

CREATE OR REPLACE FUNCTION public.get_own_student_published_evaluations()
RETURNS TABLE (
  enrollment_id VARCHAR(50),
  curso_id VARCHAR(50),
  curso_nombre VARCHAR(150),
  idioma VARCHAR(50),
  nivel VARCHAR(50),
  grupo VARCHAR(30),
  estado VARCHAR(30),
  eval_record_mode VARCHAR(20),
  esquema_eval_id VARCHAR(50),
  esquema_eval_version VARCHAR(20),
  estado_evaluacion VARCHAR(30),
  mt_publicada BOOLEAN,
  fn_publicada BOOLEAN,
  mt_score NUMERIC,
  fn_score NUMERIC,
  final_score NUMERIC,
  acreditado BOOLEAN,
  inconsistencia_motivo TEXT,
  numero_oportunidad INT,
  observaciones_docente TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH base AS (
    SELECT
      i.id AS enrollment_id,
      i.curso_id,
      i.curso_nombre,
      i.idioma,
      i.nivel,
      i.grupo,
      i.estado,
      i.eval_record_mode,
      i.esquema_eval_id,
      i.esquema_eval_version,
      -- M03-01: Evaluación booleana estricta no nula (NULL en id o versión -> FALSE -> ESQUEMA_DESCONOCIDO)
      (
        i.eval_record_mode IS NOT DISTINCT FROM 'MODERN_EXPLICIT'
        AND i.esquema_eval_id IS NOT DISTINCT FROM 'CELEX_EVAL_2026_V1'
        AND i.esquema_eval_version IS NOT DISTINCT FROM '1.0.0'
      ) AS is_known_v1,
      -- Prioridad absoluta de banderas individuales sobre calificacion_publicada (C03)
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.mt_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_mt_pub,
      CASE
        WHEN i.mt_publicada IS NOT NULL OR i.fn_publicada IS NOT NULL THEN COALESCE(i.fn_publicada, FALSE)
        ELSE COALESCE(i.calificacion_publicada, FALSE)
      END AS eff_fn_pub,
      i.mt_calificacion AS raw_mt,
      i.fn_calificacion AS raw_fn,
      i.calificacion_final_exacta AS raw_stored_final,
      i.numero_oportunidad,
      i.observaciones_docente
    FROM public.inscripciones_acreditadas i
    WHERE i.alumno_id IS NOT NULL
      AND i.alumno_id = public.current_authenticated_student_id()
      AND i.estado IS DISTINCT FROM 'CANCELADO'
  ),
  calc AS (
    SELECT
      b.*,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE THEN b.raw_mt ELSE NULL END AS pub_mt,
      CASE WHEN b.is_known_v1 IS TRUE AND b.eff_fn_pub IS TRUE THEN b.raw_fn ELSE NULL END AS pub_fn,
      CASE
        WHEN b.is_known_v1 IS TRUE AND b.eff_mt_pub IS TRUE AND b.eff_fn_pub IS TRUE
             AND b.raw_mt IS NOT NULL AND b.raw_fn IS NOT NULL
        THEN (b.raw_mt * 0.5) + (b.raw_fn * 0.5)
        ELSE NULL
      END AS exact_calc_final
    FROM base b
  ),
  resolved AS (
    SELECT
      c.*,
      CASE
        WHEN c.is_known_v1 IS DISTINCT FROM TRUE THEN 'ESQUEMA_DESCONOCIDO'
        WHEN c.exact_calc_final IS NOT NULL AND c.raw_stored_final IS NOT NULL AND c.raw_stored_final IS DISTINCT FROM c.exact_calc_final THEN 'INCONSISTENTE'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final >= 80 THEN 'ACREDITADO'
        WHEN c.exact_calc_final IS NOT NULL AND c.exact_calc_final < 80 THEN 'NO_ACREDITADO'
        WHEN c.eff_mt_pub IS TRUE OR c.eff_fn_pub IS TRUE THEN 'PARCIAL'
        ELSE 'PENDIENTE'
      END AS eff_status
    FROM calc c
  )
  SELECT
    r.enrollment_id,
    r.curso_id,
    r.curso_nombre,
    r.idioma,
    r.nivel,
    r.grupo,
    r.estado,
    r.eval_record_mode,
    r.esquema_eval_id,
    r.esquema_eval_version,
    r.eff_status::VARCHAR(30) AS estado_evaluacion,
    r.eff_mt_pub AS mt_publicada,
    r.eff_fn_pub AS fn_publicada,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_mt END AS mt_score,
    CASE WHEN r.eff_status IN ('ESQUEMA_DESCONOCIDO', 'INCONSISTENTE') THEN NULL ELSE r.pub_fn END AS fn_score,
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.exact_calc_final ELSE NULL END AS final_score,
    CASE
      WHEN r.eff_status = 'ACREDITADO' THEN TRUE
      WHEN r.eff_status = 'NO_ACREDITADO' THEN FALSE
      ELSE NULL
    END AS acreditado,
    CASE
      WHEN r.eff_status = 'ESQUEMA_DESCONOCIDO' THEN 'Esquema o versión de evaluación no identificado o no soportado.'
      WHEN r.eff_status = 'INCONSISTENTE' THEN 'La calificación final almacenada no coincide con el cálculo exacto (MT*0.5 + FN*0.5).'
      ELSE NULL
    END AS inconsistencia_motivo,
    r.numero_oportunidad,
    -- M03-06: Criterio conservador; observaciones solo en evaluación completa, publicada y consistente
    CASE WHEN r.eff_status IN ('ACREDITADO', 'NO_ACREDITADO') THEN r.observaciones_docente ELSE NULL END AS observaciones_docente
  FROM resolved r;
$$;

REVOKE ALL ON FUNCTION public.get_own_student_published_evaluations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_own_student_published_evaluations() TO authenticated;

-- 5.4. Prerregistro atómico (público y autenticado; M03-04 validación estricta 4..50 chars sobre TEXT previo a VARCHAR(50))
DROP FUNCTION IF EXISTS public.submit_preregistration_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.submit_preregistration_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.submit_preregistration_atomic(
  p_aspirante_nombre VARCHAR(150),
  p_tipo_aspirante VARCHAR(30),
  p_identificador VARCHAR(30),
  p_rfc VARCHAR(13),
  p_curp VARCHAR(18),
  p_correo VARCHAR(100),
  p_telefono VARCHAR(50),
  p_carrera VARCHAR(120),
  p_curso_id VARCHAR(50),
  p_horario_deseado VARCHAR(100),
  p_numero_referencia_pago TEXT,
  p_comprobante_pago_url TEXT DEFAULT NULL,
  p_identificacion_url TEXT DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30),
  monto_pago DECIMAL(10,2),
  fecha_registro VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_course public.cursos_idiomas_celex;
  v_student public.alumnos_celex;
  v_student_id VARCHAR(50) := NULL;
  v_eff_nombre VARCHAR(150);
  v_eff_tipo VARCHAR(30);
  v_eff_identificador VARCHAR(30);
  v_eff_rfc VARCHAR(13);
  v_eff_curp VARCHAR(18);
  v_eff_correo VARCHAR(100);
  v_eff_telefono VARCHAR(50);
  v_eff_carrera VARCHAR(120);
  v_raw_ref TEXT;
  v_clean_ref VARCHAR(50);
  v_req_id VARCHAR(50);
  v_folio VARCHAR(40);
  v_alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_suffix TEXT;
  v_i INT;
  v_attempts INT := 0;
  v_monto DECIMAL(10,2);
  v_fecha VARCHAR(30);
  v_year TEXT;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_student_id := public.current_authenticated_student_id();
    IF v_student_id IS NULL THEN
      RAISE EXCEPTION 'Cuenta autenticada sin rol ALUMNO activo para realizar prerregistro.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_student FROM public.alumnos_celex a WHERE a.id = v_student_id LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Expediente de alumno no encontrado.' USING ERRCODE = '42501'; END IF;
    v_eff_nombre := v_student.nombre_completo;
    v_eff_tipo := v_student.tipo_aspirante;
    v_eff_identificador := pg_catalog.upper(pg_catalog.btrim(v_student.boleta));
    v_eff_rfc := pg_catalog.upper(pg_catalog.btrim(v_student.rfc));
    v_eff_curp := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(v_student.curp, ''))), '');
    v_eff_correo := pg_catalog.lower(pg_catalog.btrim(v_student.correo));
    v_eff_telefono := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_telefono, '')), ''), v_student.telefono, '');
    v_eff_carrera := v_student.carrera;
  ELSE
    v_student_id := NULL;
    v_eff_nombre := pg_catalog.btrim(COALESCE(p_aspirante_nombre, ''));
    v_eff_tipo := pg_catalog.btrim(COALESCE(p_tipo_aspirante, ''));
    v_eff_identificador := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_identificador, '')));
    v_eff_rfc := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_rfc, '')));
    v_eff_curp := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_curp, ''))), '');
    v_eff_correo := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_correo, '')));
    v_eff_telefono := pg_catalog.btrim(COALESCE(p_telefono, ''));
    v_eff_carrera := pg_catalog.btrim(COALESCE(p_carrera, ''));

    IF v_eff_tipo NOT IN ('INTERNO_IPN', 'EXTERNO') THEN RAISE EXCEPTION 'Tipo de aspirante inválido.' USING ERRCODE = '22023'; END IF;
    IF v_eff_tipo = 'INTERNO_IPN' AND v_eff_identificador !~ '^[0-9]{10}$' THEN RAISE EXCEPTION 'Boleta IPN inválida.' USING ERRCODE = '22023'; END IF;
    IF v_eff_rfc !~ '^[A-ZÑ&]{4}[0-9]{6}[A-Z0-9]{3}$' THEN RAISE EXCEPTION 'RFC inválido.' USING ERRCODE = '22023'; END IF;
    IF pg_catalog.char_length(v_eff_nombre) < 3 OR v_eff_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR v_eff_carrera = '' THEN
      RAISE EXCEPTION 'Faltan campos obligatorios válidos en el prerregistro.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- M03-04: Validar longitud (4..50, acorde a VARCHAR(50)) y caracteres ANTES de asignar a VARCHAR(50)
  v_raw_ref := pg_catalog.btrim(COALESCE(p_numero_referencia_pago, ''));
  IF pg_catalog.char_length(v_raw_ref) < 4 OR pg_catalog.char_length(v_raw_ref) > 50 THEN
    RAISE EXCEPTION 'La referencia bancaria debe tener entre 4 y 50 caracteres.' USING ERRCODE = '22023';
  END IF;
  IF v_raw_ref !~ '^[A-Za-z0-9\-_.\s]{4,50}$' THEN
    RAISE EXCEPTION 'La referencia bancaria contiene caracteres inválidos.' USING ERRCODE = '22023';
  END IF;
  v_clean_ref := v_raw_ref;

  SELECT * INTO v_course FROM public.cursos_idiomas_celex c WHERE c.id = pg_catalog.btrim(COALESCE(p_curso_id, '')) FOR UPDATE;
  IF NOT FOUND OR v_course.activa IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'El curso seleccionado no existe o no se encuentra activo.' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_course.cupo_ocupado, 0) >= v_course.cupo_maximo THEN
    RAISE EXCEPTION 'El cupo para este curso se encuentra temporalmente agotado.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('prereg::' || v_course.id || '::' || v_eff_identificador));

  IF EXISTS (
    SELECT 1 FROM public.inscripciones_acreditadas e
    WHERE e.curso_id = v_course.id AND e.estado IS DISTINCT FROM 'CANCELADO'
      AND ((v_student_id IS NOT NULL AND e.alumno_id = v_student_id)
           OR pg_catalog.upper(pg_catalog.btrim(e.alumno_boleta)) = v_eff_identificador
           OR (e.alumno_rfc IS NOT NULL AND pg_catalog.upper(pg_catalog.btrim(e.alumno_rfc)) = v_eff_rfc))
  ) THEN
    RAISE EXCEPTION 'Ya existe una inscripción vigente para este curso.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.solicitudes_preregistro r
    WHERE r.curso_id = v_course.id AND r.estado IN ('REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA')
      AND ((v_student_id IS NOT NULL AND r.alumno_id = v_student_id)
           OR pg_catalog.upper(pg_catalog.btrim(r.identificador)) = v_eff_identificador
           OR pg_catalog.upper(pg_catalog.btrim(r.rfc)) = v_eff_rfc)
  ) THEN
    RAISE EXCEPTION 'Ya existe una solicitud activa para este curso.' USING ERRCODE = '23505';
  END IF;

  v_monto := CASE WHEN v_eff_tipo = 'INTERNO_IPN' THEN v_course.costo_interno ELSE v_course.costo_externo END;
  v_req_id := 'req-' || gen_random_uuid()::TEXT;
  v_year := pg_catalog.to_char(NOW() AT TIME ZONE 'America/Mexico_City', 'YYYY');
  v_fecha := pg_catalog.to_char(NOW() AT TIME ZONE 'America/Mexico_City', 'YYYY-MM-DD HH24:MI');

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
        identificacion_url, fecha_registro, estado
      ) VALUES (
        v_req_id, v_folio, v_student_id, v_eff_nombre, v_eff_tipo,
        v_eff_identificador, v_eff_rfc, v_eff_curp,
        v_eff_correo, v_eff_telefono, v_eff_carrera, v_course.id, v_course.nombre, v_course.idioma,
        v_course.nivel, v_course.modalidad,
        COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_horario_deseado, '')), ''), v_course.hora_inicio || ' - ' || v_course.hora_fin),
        v_clean_ref, v_monto, p_comprobante_pago_url, p_identificacion_url, v_fecha, 'EN_REVISION'
      );
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempts >= 25 THEN RAISE EXCEPTION 'No fue posible generar un folio único para la solicitud.'; END IF;
    END;
  END LOOP;

  PERFORM public._insert_server_audit_log(
    COALESCE(v_student_id, v_eff_identificador),
    CASE WHEN v_student_id IS NOT NULL THEN 'ALUMNO' ELSE 'PUBLIC' END,
    'PREREGISTRATION_SUBMITTED', 'Solicitud ' || v_folio || ' registrada para curso ' || v_course.id, 'CELEX', 'SUCCESS'
  );

  RETURN QUERY SELECT v_req_id, v_folio, 'EN_REVISION'::VARCHAR(30), v_monto, v_fecha;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 5.5. Corrección de comprobantes (M03-02, M03-03, M03-04)
DROP FUNCTION IF EXISTS public.resubmit_own_preregistration_voucher(VARCHAR, VARCHAR, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.resubmit_own_preregistration_voucher(
  p_request_id VARCHAR(50),
  p_numero_referencia_pago TEXT DEFAULT NULL,
  p_comprobante_pago_url TEXT DEFAULT NULL,
  p_identificacion_url TEXT DEFAULT NULL
)
RETURNS TABLE (
  id VARCHAR(50),
  folio VARCHAR(40),
  estado VARCHAR(30),
  fecha_reenvio TIMESTAMPTZ,
  historial_correcciones JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_student public.alumnos_celex;
  v_req public.solicitudes_preregistro;
  v_raw_ref TEXT;
  v_next_ref VARCHAR(50);
  v_next_voucher TEXT;
  v_next_id_doc TEXT;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
  v_now TIMESTAMPTZ := NOW();
  v_entry JSONB;
  v_new_history JSONB;
  v_owned BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501'; END IF;
  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'Sesión sin rol ALUMNO activo.' USING ERRCODE = '42501'; END IF;

  -- MIG03-F01: Alias explícito 'a' evita ambigüedad con columna de salida RETURNS TABLE (id, ...)
  SELECT a.* INTO v_student FROM public.alumnos_celex a WHERE a.id = v_student_id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expediente de alumno no encontrado.' USING ERRCODE = '42501'; END IF;

  SELECT sr.* INTO v_req FROM public.solicitudes_preregistro sr WHERE sr.id = pg_catalog.btrim(COALESCE(p_request_id, '')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud no encontrada.' USING ERRCODE = '42501'; END IF;

  -- M03-02 & M03-03: Regla unificada y evaluación fail-closed frente a NULL
  v_owned := public.is_own_verified_preregistration(v_req.id);
  IF v_owned IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Sin autorización para corregir esta solicitud.' USING ERRCODE = '42501';
  END IF;
  IF v_req.estado IS DISTINCT FROM 'REQUIERE_CORRECCION' THEN
    RAISE EXCEPTION 'Solo solicitudes en REQUIERE_CORRECCION pueden reenviarse.' USING ERRCODE = '42501';
  END IF;

  -- M03-04: Validar longitud (4..50) y caracteres sobre TEXT antes de asignar a VARCHAR(50)
  IF p_numero_referencia_pago IS NOT NULL THEN
    v_raw_ref := pg_catalog.btrim(p_numero_referencia_pago);
    IF pg_catalog.char_length(v_raw_ref) < 4 OR pg_catalog.char_length(v_raw_ref) > 50 THEN
      RAISE EXCEPTION 'La referencia bancaria debe tener entre 4 y 50 caracteres.' USING ERRCODE = '22023';
    END IF;
    IF v_raw_ref !~ '^[A-Za-z0-9\-_.\s]{4,50}$' THEN
      RAISE EXCEPTION 'Referencia bancaria inválida.' USING ERRCODE = '22023';
    END IF;
    v_next_ref := v_raw_ref;
    IF v_next_ref IS DISTINCT FROM COALESCE(v_req.numero_referencia_pago, '') THEN
      v_changed_fields := pg_catalog.array_append(v_changed_fields, 'numeroReferenciaPago');
    END IF;
  ELSE
    v_next_ref := v_req.numero_referencia_pago;
  END IF;

  v_next_voucher := CASE WHEN p_comprobante_pago_url IS NOT NULL THEN pg_catalog.btrim(p_comprobante_pago_url) ELSE v_req.comprobante_pago_url END;
  v_next_id_doc := CASE WHEN p_identificacion_url IS NOT NULL THEN pg_catalog.btrim(p_identificacion_url) ELSE v_req.identificacion_url END;

  IF p_comprobante_pago_url IS NOT NULL THEN
    IF v_next_voucher = '' THEN RAISE EXCEPTION 'Metadatos del comprobante vacíos.' USING ERRCODE = '22023'; END IF;
    IF v_next_voucher IS DISTINCT FROM COALESCE(v_req.comprobante_pago_url, '') THEN v_changed_fields := pg_catalog.array_append(v_changed_fields, 'comprobantePagoUrl'); END IF;
  END IF;
  IF p_identificacion_url IS NOT NULL THEN
    IF v_next_id_doc = '' THEN RAISE EXCEPTION 'Metadatos de identificación vacíos.' USING ERRCODE = '22023'; END IF;
    IF v_next_id_doc IS DISTINCT FROM COALESCE(v_req.identificacion_url, '') THEN v_changed_fields := pg_catalog.array_append(v_changed_fields, 'identificacionUrl'); END IF;
  END IF;

  IF COALESCE(pg_catalog.array_length(v_changed_fields, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Debe existir al menos un cambio efectivo antes de reenviar.' USING ERRCODE = '22023';
  END IF;

  v_entry := pg_catalog.jsonb_build_object(
    'id', 'corr_' || gen_random_uuid()::TEXT, 'fechaReenvio', v_now,
    'camposCorregidos', to_jsonb(v_changed_fields), 'observacionAtendida', v_req.observaciones_admin,
    'estadoAnterior', 'REQUIERE_CORRECCION', 'estadoPosterior', 'EN_REVISION'
  );
  v_new_history := COALESCE(v_req.historial_correcciones, '[]'::jsonb) || pg_catalog.jsonb_build_array(v_entry);

  UPDATE public.solicitudes_preregistro
  SET numero_referencia_pago = v_next_ref, comprobante_pago_url = v_next_voucher,
      identificacion_url = v_next_id_doc, fecha_reenvio = v_now,
      historial_correcciones = v_new_history, estado = 'EN_REVISION'
  WHERE solicitudes_preregistro.id = v_req.id;

  PERFORM public._insert_server_audit_log(v_student_id, 'ALUMNO', 'PREREGISTRATION_VOUCHER_RESUBMITTED', 'Reenvío folio ' || v_req.folio, 'CELEX', 'SUCCESS');

  RETURN QUERY SELECT v_req.id, v_req.folio, 'EN_REVISION'::VARCHAR(30), v_now, v_new_history;
END;
$$;
REVOKE ALL ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT) TO authenticated;

-- 5.6. Soporte: creación atómica (con huella canónica JSONB + sha256 e idempotencia por propietario)
DROP FUNCTION IF EXISTS public.create_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR);
CREATE OR REPLACE FUNCTION public.create_support_ticket_atomic(
  p_category VARCHAR(40),
  p_subject VARCHAR(120),
  p_description VARCHAR(2000),
  p_idempotency_key VARCHAR(100),
  p_related_request_id VARCHAR(50) DEFAULT NULL,
  p_related_enrollment_id VARCHAR(50) DEFAULT NULL
)
RETURNS public.support_tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_student_boleta VARCHAR(30);
  v_student_rfc VARCHAR(13);
  v_student_name VARCHAR(150);
  v_clean_idempotency VARCHAR(100);
  v_clean_subject VARCHAR(120);
  v_clean_desc VARCHAR(2000);
  v_clean_req_id VARCHAR(50);
  v_clean_enr_id VARCHAR(50);
  v_canonical_payload TEXT;
  v_fingerprint VARCHAR(64);
  v_existing public.support_tickets;
  v_req_owned BOOLEAN := FALSE;
  v_ticket_id VARCHAR(80);
  v_folio VARCHAR(40);
  v_year TEXT;
  v_attempts INT := 0;
  v_now TIMESTAMPTZ := NOW();
  v_result public.support_tickets;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501'; END IF;
  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'Acceso denegado: se requiere rol ALUMNO activo.' USING ERRCODE = '42501'; END IF;

  SELECT pg_catalog.upper(pg_catalog.btrim(a.boleta)), NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(a.rfc, ''))), ''), a.nombre_completo
    INTO v_student_boleta, v_student_rfc, v_student_name
  FROM public.alumnos_celex a WHERE a.id = v_student_id LIMIT 1;
  IF NOT FOUND OR v_student_name IS NULL THEN RAISE EXCEPTION 'Expediente de alumno no encontrado.' USING ERRCODE = '42501'; END IF;

  v_clean_idempotency := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
  IF v_clean_idempotency IS NULL OR pg_catalog.char_length(v_clean_idempotency) < 8 OR pg_catalog.char_length(v_clean_idempotency) > 100 THEN
    RAISE EXCEPTION 'Clave de idempotencia obligatoria (8 a 100 caracteres).' USING ERRCODE = '22023';
  END IF;

  v_clean_subject := pg_catalog.btrim(COALESCE(p_subject, ''));
  v_clean_desc := pg_catalog.btrim(COALESCE(p_description, ''));
  v_clean_req_id := NULLIF(pg_catalog.btrim(COALESCE(p_related_request_id, '')), '');
  v_clean_enr_id := NULLIF(pg_catalog.btrim(COALESCE(p_related_enrollment_id, '')), '');

  v_canonical_payload := pg_catalog.jsonb_build_object(
    'category', COALESCE(p_category, ''), 'subject', v_clean_subject, 'description', v_clean_desc,
    'related_request_id', v_clean_req_id, 'related_enrollment_id', v_clean_enr_id
  )::TEXT;
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_canonical_payload, 'UTF8')), 'hex');

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_student_id || '::' || v_clean_idempotency));

  SELECT * INTO v_existing FROM public.support_tickets t
  WHERE t.student_id = v_student_id AND t.idempotency_key = v_clean_idempotency LIMIT 1;
  IF FOUND THEN
    IF v_existing.request_fingerprint IS NOT NULL AND v_existing.request_fingerprint = v_fingerprint THEN RETURN v_existing;
    ELSE RAISE EXCEPTION 'Conflicto de idempotencia: clave reutilizada con contenido diferente.' USING ERRCODE = '23505';
    END IF;
  END IF;

  -- M03-02 & M03-03: Regla unificada de propiedad verificada (fail-closed frente a NULL)
  IF v_clean_req_id IS NOT NULL THEN
    v_req_owned := public.is_own_verified_preregistration(v_clean_req_id);
    IF v_req_owned IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Solicitud vinculada no autorizada o sin propiedad verificada.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_clean_enr_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.inscripciones_acreditadas ia WHERE ia.id = v_clean_enr_id AND ia.alumno_id = v_student_id) THEN
      RAISE EXCEPTION 'Inscripción vinculada no autorizada.' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_ticket_id := 'sop_' || gen_random_uuid()::TEXT;
  v_year := pg_catalog.to_char(v_now AT TIME ZONE 'America/Mexico_City', 'YYYY');

  LOOP
    v_attempts := v_attempts + 1;
    v_folio := 'SISAE-SOP-' || v_year || '-' || pg_catalog.lpad((pg_catalog.floor(pg_catalog.random() * 1000000))::INT::TEXT, 6, '0');
    BEGIN
      INSERT INTO public.support_tickets (
        id, folio, student_id, category, subject, description, status,
        related_request_id, related_enrollment_id, idempotency_key, request_fingerprint, created_at, updated_at
      ) VALUES (
        v_ticket_id, v_folio, v_student_id, p_category, v_clean_subject, v_clean_desc, 'REGISTRADA',
        v_clean_req_id, v_clean_enr_id, v_clean_idempotency, v_fingerprint, v_now, v_now
      ) RETURNING * INTO v_result;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      SELECT * INTO v_existing FROM public.support_tickets t
      WHERE t.student_id = v_student_id AND t.idempotency_key = v_clean_idempotency LIMIT 1;
      IF FOUND THEN
        IF v_existing.request_fingerprint IS NOT NULL AND v_existing.request_fingerprint = v_fingerprint THEN RETURN v_existing;
        ELSE RAISE EXCEPTION 'Conflicto de idempotencia concurrente.' USING ERRCODE = '23505';
        END IF;
      END IF;
      IF v_attempts >= 20 THEN RAISE EXCEPTION 'No fue posible generar un folio único.'; END IF;
    END;
  END LOOP;

  INSERT INTO public.support_messages (id, ticket_id, author_id, author_role, author_label, content, created_at)
  VALUES ('msg_' || gen_random_uuid()::TEXT, v_ticket_id, v_student_id, 'ALUMNO', v_student_name, v_clean_desc, v_now);

  INSERT INTO public.support_status_history (id, ticket_id, from_status, to_status, changed_by, changed_at, note)
  VALUES ('hist_' || gen_random_uuid()::TEXT, v_ticket_id, NULL, 'REGISTRADA', v_student_id, v_now, 'Solicitud registrada por el alumno en el portal.');

  PERFORM public._insert_server_audit_log(v_student_id, 'ALUMNO', 'SUPPORT_TICKET_CREATED', 'Folio ' || v_result.folio, 'CELEX', 'SUCCESS');
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.create_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR) TO authenticated;

-- 5.7. Soporte: respuesta atómica del alumno (M03-03 fail-closed)
DROP FUNCTION IF EXISTS public.reply_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR);
CREATE OR REPLACE FUNCTION public.reply_support_ticket_atomic(
  p_ticket_id VARCHAR(80),
  p_content VARCHAR(2000),
  p_idempotency_key VARCHAR(100)
)
RETURNS public.support_tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_id VARCHAR(50);
  v_student_name VARCHAR(150);
  v_clean_content VARCHAR(2000);
  v_clean_key VARCHAR(100);
  v_ticket public.support_tickets;
  v_existing_msg public.support_messages;
  v_now TIMESTAMPTZ;
  v_result public.support_tickets;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501'; END IF;
  v_student_id := public.current_authenticated_student_id();
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'Sesión sin rol ALUMNO activo.' USING ERRCODE = '42501'; END IF;

  v_clean_key := NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '');
  IF v_clean_key IS NULL OR pg_catalog.char_length(v_clean_key) < 8 OR pg_catalog.char_length(v_clean_key) > 100 THEN
    RAISE EXCEPTION 'Clave de idempotencia de respuesta obligatoria (8 a 100 caracteres).' USING ERRCODE = '22023';
  END IF;
  v_clean_content := pg_catalog.btrim(COALESCE(p_content, ''));
  IF pg_catalog.char_length(v_clean_content) < 5 OR pg_catalog.char_length(v_clean_content) > 2000 THEN
    RAISE EXCEPTION 'La respuesta debe tener entre 5 y 2000 caracteres.' USING ERRCODE = '22023';
  END IF;

  SELECT a.nombre_completo INTO v_student_name FROM public.alumnos_celex a WHERE a.id = v_student_id LIMIT 1;
  IF NOT FOUND OR v_student_name IS NULL THEN RAISE EXCEPTION 'Expediente de alumno no encontrado.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v_ticket FROM public.support_tickets t WHERE t.id = pg_catalog.btrim(COALESCE(p_ticket_id, '')) AND t.student_id = v_student_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reporte no encontrado o sin autorización.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO v_existing_msg FROM public.support_messages m WHERE m.ticket_id = v_ticket.id AND m.reply_idempotency_key = v_clean_key LIMIT 1;
  IF FOUND THEN
    IF v_existing_msg.content IS NOT NULL AND v_existing_msg.content = v_clean_content THEN RETURN v_ticket;
    ELSE RAISE EXCEPTION 'Conflicto de idempotencia de respuesta.' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_ticket.status IS DISTINCT FROM 'REQUIERE_INFORMACION' THEN
    RAISE EXCEPTION 'Solo se permite responder en estado REQUIERE_INFORMACION.' USING ERRCODE = '42501';
  END IF;

  v_now := GREATEST(NOW(), v_ticket.updated_at);

  INSERT INTO public.support_messages (id, ticket_id, author_id, author_role, author_label, content, reply_idempotency_key, created_at)
  VALUES ('msg_' || gen_random_uuid()::TEXT, v_ticket.id, v_student_id, 'ALUMNO', v_student_name, v_clean_content, v_clean_key, v_now);

  UPDATE public.support_tickets SET status = 'EN_ATENCION', updated_at = v_now WHERE id = v_ticket.id RETURNING * INTO v_result;

  INSERT INTO public.support_status_history (id, ticket_id, from_status, to_status, changed_by, changed_at, note)
  VALUES ('hist_' || gen_random_uuid()::TEXT, v_ticket.id, 'REQUIERE_INFORMACION', 'EN_ATENCION', v_student_id, v_now, 'El alumno proporcionó información adicional.');

  PERFORM public._insert_server_audit_log(v_student_id, 'ALUMNO', 'SUPPORT_TICKET_REPLIED', 'Folio ' || v_ticket.folio, 'CELEX', 'INFO');
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.reply_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reply_support_ticket_atomic(VARCHAR, VARCHAR, VARCHAR) TO authenticated;

-- 5.8. Soporte: importación restringida (solo administrador BD; M03-05 idempotencia completa + M03-07 auditoría verificable)
DROP FUNCTION IF EXISTS public.admin_import_authorized_local_support_ticket(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR);
CREATE OR REPLACE FUNCTION public.admin_import_authorized_local_support_ticket(
  p_student_id VARCHAR(50),
  p_expected_boleta VARCHAR(30),
  p_id VARCHAR(80),
  p_folio VARCHAR(40),
  p_category VARCHAR(40),
  p_subject VARCHAR(120),
  p_description VARCHAR(2000),
  p_created_at TIMESTAMPTZ,
  p_updated_at TIMESTAMPTZ,
  p_import_source VARCHAR(60) DEFAULT 'localStorage:sisae_celex_soporte_v1'
)
RETURNS public.support_tickets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_name VARCHAR(150);
  v_clean_student_id VARCHAR(50) := pg_catalog.btrim(COALESCE(p_student_id, ''));
  v_clean_boleta VARCHAR(30) := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_expected_boleta, '')));
  v_clean_id VARCHAR(80) := pg_catalog.btrim(COALESCE(p_id, ''));
  v_clean_folio VARCHAR(40) := pg_catalog.btrim(COALESCE(p_folio, ''));
  v_clean_subject VARCHAR(120) := pg_catalog.btrim(COALESCE(p_subject, ''));
  v_clean_desc VARCHAR(2000) := pg_catalog.btrim(COALESCE(p_description, ''));
  v_clean_source VARCHAR(60);
  v_by_id public.support_tickets;
  v_by_folio public.support_tickets;
  v_now TIMESTAMPTZ := NOW();
  v_actor_uid UUID := auth.uid();
  v_actor_role VARCHAR(50);
  v_actor_label VARCHAR(150);
  v_result public.support_tickets;
BEGIN
  SELECT a.nombre_completo INTO v_student_name FROM public.alumnos_celex a
  WHERE a.id = v_clean_student_id AND pg_catalog.upper(pg_catalog.btrim(a.boleta)) = v_clean_boleta LIMIT 1;
  IF NOT FOUND OR v_student_name IS NULL THEN RAISE EXCEPTION 'Propietario no verificado.' USING ERRCODE = '22023'; END IF;

  v_clean_source := NULLIF(pg_catalog.btrim(COALESCE(p_import_source, '')), '');
  IF v_clean_source IS NULL THEN
    RAISE EXCEPTION 'Procedencia de importación obligatoria.' USING ERRCODE = '22023';
  END IF;

  IF p_created_at IS NULL OR p_updated_at IS NULL THEN RAISE EXCEPTION 'Fechas originales obligatorias.' USING ERRCODE = '22023'; END IF;
  IF p_created_at < '2025-01-01 00:00:00+00'::TIMESTAMPTZ OR p_created_at > v_now + INTERVAL '5 minutes' THEN RAISE EXCEPTION 'Fecha de creación fuera de rango.' USING ERRCODE = '22023'; END IF;
  IF p_updated_at < p_created_at OR p_updated_at > v_now + INTERVAL '5 minutes' THEN RAISE EXCEPTION 'Fecha de actualización incoherente.' USING ERRCODE = '22023'; END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('import_id::' || v_clean_id));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('import_folio::' || v_clean_folio));

  SELECT * INTO v_by_id FROM public.support_tickets WHERE id = v_clean_id;
  SELECT * INTO v_by_folio FROM public.support_tickets WHERE folio = v_clean_folio;

  IF v_by_id.id IS NOT NULL AND v_by_folio.id IS NOT NULL AND v_by_id.id <> v_by_folio.id THEN
    RAISE EXCEPTION 'Conflicto de importación: ID y folio pertenecen a registros distintos.' USING ERRCODE = '23505';
  END IF;
  IF v_by_id.id IS NOT NULL AND v_by_folio.id IS NULL THEN
    RAISE EXCEPTION 'Conflicto de importación: ID ya existe con otro folio.' USING ERRCODE = '23505';
  END IF;
  IF v_by_folio.id IS NOT NULL AND v_by_id.id IS NULL THEN
    RAISE EXCEPTION 'Conflicto de importación: folio ya existe con otro ID.' USING ERRCODE = '23505';
  END IF;

  -- M03-05: Equivalencia estricta sobre los 9 atributos originales inmutables
  -- (distinguiendo original_updated_at del updated_at mutable del ciclo de vida posterior;
  -- nunca sobrescribe ni modifica el estado actual del reporte)
  IF v_by_id.id IS NOT NULL AND v_by_folio.id IS NOT NULL THEN
    IF v_by_id.student_id IS DISTINCT FROM v_clean_student_id THEN
      RAISE EXCEPTION 'Conflicto de importación: propietario incompatible.' USING ERRCODE = '42501';
    END IF;
    IF v_by_id.category IS NOT DISTINCT FROM p_category
       AND v_by_id.subject IS NOT DISTINCT FROM v_clean_subject
       AND v_by_id.description IS NOT DISTINCT FROM v_clean_desc
       AND v_by_id.created_at IS NOT DISTINCT FROM p_created_at
       AND v_by_id.original_updated_at IS NOT DISTINCT FROM p_updated_at
       AND v_by_id.import_source IS NOT DISTINCT FROM v_clean_source THEN
      RETURN v_by_id;
    ELSE
      RAISE EXCEPTION 'Conflicto de importación: atributos originales o procedencia diferentes.' USING ERRCODE = '23505';
    END IF;
  END IF;

  INSERT INTO public.support_tickets (
    id, folio, student_id, category, subject, description, status,
    import_source, created_at, updated_at, original_updated_at, imported_at
  ) VALUES (
    v_clean_id, v_clean_folio, v_clean_student_id, p_category, v_clean_subject, v_clean_desc,
    'REGISTRADA', v_clean_source, p_created_at, p_updated_at, p_updated_at, v_now
  ) RETURNING * INTO v_result;

  INSERT INTO public.support_messages (id, ticket_id, author_id, author_role, author_label, content, created_at)
  VALUES ('msg_imp_' || gen_random_uuid()::TEXT, v_result.id, v_clean_student_id, 'ALUMNO', v_student_name, v_clean_desc, p_created_at);

  INSERT INTO public.support_status_history (id, ticket_id, from_status, to_status, changed_by, changed_at, note)
  VALUES ('hist_imp_' || gen_random_uuid()::TEXT, v_result.id, NULL, 'REGISTRADA', v_clean_student_id, p_created_at, 'Importación autorizada (' || v_clean_source || ').');

  -- M03-07 / C01: Auditoría con identidad técnica verificable del actor
  -- Usar palabras clave SQL estándar SESSION_USER y CURRENT_USER (NO pg_catalog.session_user/current_user).
  -- Distingue explícitamente auth.uid(), SESSION_USER (usuario de sesión), CURRENT_USER (efectivo SECURITY DEFINER),
  -- propietario del reporte (student_id) y actor técnico responsable.
  IF v_actor_uid IS NOT NULL THEN
    v_actor_role := COALESCE(public.current_user_role(), 'AUTH_SESSION');
    v_actor_label := 'auth_uid:' || v_actor_uid::TEXT || ' | session_user:' || SESSION_USER;
  ELSE
    v_actor_role := 'DB_ADMIN';
    v_actor_label := 'db_session:' || SESSION_USER || ' | definer_user:' || CURRENT_USER;
  END IF;

  PERFORM public._insert_server_audit_log(
    v_actor_label,
    v_actor_role,
    'SUPPORT_TICKET_AUTHORIZED_IMPORT',
    'actor=' || v_actor_label
      || ' | actor_role=' || v_actor_role
      || ' | auth_uid=' || COALESCE(v_actor_uid::TEXT, 'NULL')
      || ' | session_user=' || SESSION_USER
      || ' | current_user=' || CURRENT_USER
      || ' | student_id=' || v_clean_student_id
      || ' | folio=' || v_result.folio
      || ' | import_source=' || v_clean_source,
    'CELEX',
    'SUCCESS'
  );
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_import_authorized_local_support_ticket(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TIMESTAMPTZ, TIMESTAMPTZ, VARCHAR)
  FROM PUBLIC, anon, authenticated;

-- 5.9. Auditoría informativa reportada por el cliente (CLIENT_INFO)
CREATE OR REPLACE FUNCTION public.log_client_informational_event(
  p_accion VARCHAR(100),
  p_detalles TEXT,
  p_modulo VARCHAR(50) DEFAULT 'CELEX'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role VARCHAR(30);
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Autenticación requerida.' USING ERRCODE = '42501'; END IF;
  v_role := public.current_user_role();
  IF v_role IS NULL THEN RAISE EXCEPTION 'No autorizado para registrar eventos informativos.' USING ERRCODE = '42501'; END IF;

  INSERT INTO public.bitacora_auditoria_udi (
    id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad, origen_evento, auth_user_id
  ) VALUES (
    'aud_cli_' || pg_catalog.left(pg_catalog.replace(gen_random_uuid()::TEXT, '-', ''), 16),
    NOW(), v_uid::TEXT, v_role, pg_catalog.left(pg_catalog.btrim(COALESCE(p_accion, 'CLIENT_INFO')), 100),
    'client-reported', pg_catalog.left(COALESCE(p_detalles, ''), 500),
    CASE WHEN p_modulo IN ('CELEX', 'SEMINARIOS', 'DIPLOMADOS') THEN p_modulo ELSE 'CELEX' END,
    'INFO', 'CLIENT_INFO', v_uid
  );
END;
$$;
REVOKE ALL ON FUNCTION public.log_client_informational_event(VARCHAR, TEXT, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_client_informational_event(VARCHAR, TEXT, VARCHAR) TO authenticated;

COMMIT;
