-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN (FASE 17.4.2.2-A.4.4.3 — BLOQUES C01..C04)
-- SUITE SQL DEFINITIVA: 48 CRITERIOS ORIGINALES + 7 REGRESIONES M03-R01..R07 + EXTRA
-- ============================================================================
-- GARANTÍAS DE FIABILIDAD (C02, C03, C04):
--   - 100% datos sintéticos (alu-syn-001/2099000001, alu-syn-002/2099000002).
--     NUNCA utiliza 2022600790, 2022601144 ni SISAE-SOP-2026-491373.
--   - Correos sintéticos 100% únicos usando UUID completo (ST-01).
--   - Limpieza explícita de request.jwt.claim.sub, request.jwt.claim.role y
--     request.jwt.claims en cada transición de rol/sesión + verificación de
--     auth.uid() y CURRENT_USER (ST-02).
--   - Cero comparaciones inseguras con NULL (solo IS NULL / IS DISTINCT FROM /
--     IS NOT DISTINCT FROM) y verificación explícita de FOUND y SQLSTATE exacto.
--   - Cero bloques PASS agrupados: 47 PASS #XX + 1 DELEGATED #34 = 48 exactos,
--     separados de las 7 regresiones M03-R01..M03-R07 y de las pruebas EXTRA-*.
--   - NOTA (C10): El uso de claims JWT simulados valida RLS/RPC en PostgreSQL,
--     pero NO sustituye pruebas de emisión/verificación de JWT reales de Supabase Auth.
-- ============================================================================

BEGIN;

-- ============================================================================
-- HELPERS TEMPORALES DE CONTEXTO JWT (pg_temp — EXCLUSIVOS DE ESTA TRANSACCIÓN)
-- ============================================================================
CREATE TEMP TABLE pg_temp.test_state (
  k TEXT PRIMARY KEY,
  v TEXT
);

-- ST-F02: Permisos mínimos temporales únicamente sobre pg_temp.test_state (cero permisos sobre tablas permanentes)
GRANT SELECT, INSERT, UPDATE ON TABLE pg_temp.test_state TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.clear_jwt_context()
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.role', '', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claims', '', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.set_jwt_context(p_uid UUID, p_role TEXT DEFAULT 'authenticated')
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_temp.clear_jwt_context();
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_uid::TEXT, TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.role', p_role, TRUE);
  PERFORM pg_catalog.set_config(
    'request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', p_uid::TEXT, 'role', p_role)::TEXT,
    TRUE
  );
END;
$$;

-- ============================================================================
-- 0. PREPARACIÓN SINTÉTICA (LOS 5 ROLES + INACTIVO + SIN ROL + 18 ESCENARIOS C03)
-- ============================================================================
SELECT pg_temp.clear_jwt_context();

DO $$
DECLARE
  v_uids UUID[] := ARRAY[
    '11111111-1111-4111-8111-111111111111'::UUID, -- alu-syn-001 (ALUMNO)
    '22222222-2222-4222-8222-222222222222'::UUID, -- alu-syn-002 (ALUMNO)
    '33333333-3333-4333-8333-333333333333'::UUID, -- alu-syn-inact (ALUMNO inactivo)
    '44444444-4444-4444-8444-444444444444'::UUID, -- prof-syn-01 (DOCENTE)
    '55555555-5555-4555-8555-555555555555'::UUID, -- prof-syn-02 (DOCENTE)
    '66666666-6666-4666-8666-666666666666'::UUID, -- COORDINADOR
    '66666666-6666-4666-8666-666666666667'::UUID, -- ADMINISTRATIVO
    '66666666-6666-4666-8666-666666666668'::UUID, -- ADMIN
    '77777777-7777-4777-8777-777777777777'::UUID, -- Negativo CHECK incompatible
    '88888888-8888-4888-8888-888888888888'::UUID, -- Negativo UNIQUE student_id
    '99999999-9999-4999-8999-999999999999'::UUID, -- Negativo rol desconocido
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::UUID  -- Autenticado sin rol
  ];
  v_cnt INT;
  v_distinct_emails INT;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (ST-02): auth.uid() debe ser NULL en preparación.';
  END IF;

  -- Verificar marcador sandbox antes de insertar registros de prueba
  SELECT COUNT(*) INTO v_cnt FROM sandbox_meta.environment_marker
  WHERE singleton = TRUE AND marker_token = 'SISAE_LOCAL_SANDBOX_ONLY_V1';
  IF v_cnt IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: Marcador de sandbox no presente.';
  END IF;

  -- ST-01: Correos inequívocamente únicos usando UUID completo (sin colisión de prefijo 66666666)
  INSERT INTO auth.users (id, email)
  SELECT u, 'syn.' || u::TEXT || '@example.invalid'
  FROM unnest(v_uids) AS u
  ON CONFLICT (id) DO NOTHING;

  SELECT COUNT(*), COUNT(DISTINCT email)
    INTO v_cnt, v_distinct_emails
  FROM auth.users WHERE id = ANY(v_uids);
  IF v_cnt IS DISTINCT FROM 12 OR v_distinct_emails IS DISTINCT FROM 12 THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (ST-01): esperadas 12 cuentas y 12 correos únicos, encontrados cnt=%, emails=%', v_cnt, v_distinct_emails;
  END IF;

  INSERT INTO public.celex_user_roles (auth_user_id, role, student_id, teacher_id, is_active) VALUES
    ('11111111-1111-4111-8111-111111111111', 'ALUMNO',         'alu-syn-001',   NULL,          TRUE),
    ('22222222-2222-4222-8222-222222222222', 'ALUMNO',         'alu-syn-002',   NULL,          TRUE),
    ('33333333-3333-4333-8333-333333333333', 'ALUMNO',         'alu-syn-inact', NULL,          FALSE),
    ('44444444-4444-4444-8444-444444444444', 'DOCENTE',        NULL,            'prof-syn-01', TRUE),
    ('55555555-5555-4555-8555-555555555555', 'DOCENTE',        NULL,            'prof-syn-02', TRUE),
    ('66666666-6666-4666-8666-666666666666', 'COORDINADOR',    NULL,            NULL,          TRUE),
    ('66666666-6666-4666-8666-666666666667', 'ADMINISTRATIVO', NULL,            NULL,          TRUE),
    ('66666666-6666-4666-8666-666666666668', 'ADMIN',          NULL,            NULL,          TRUE);

  -- Solicitudes sintéticas (propias de alu-syn-001 y ajena de alu-syn-002)
  INSERT INTO public.solicitudes_preregistro (
    id, folio, alumno_id, aspirante_nombre, tipo_aspirante, identificador, rfc, correo, telefono,
    carrera, curso_id, curso_nombre, idioma, nivel, modalidad, horario_deseado,
    numero_referencia_pago, monto_pago, comprobante_pago_url, identificacion_url,
    fecha_registro, estado, observaciones_admin
  ) VALUES
    ('req-syn-01-corr', 'SISAE-CELEX-2026-SYN001', 'alu-syn-001', 'Alumno Sintético Uno', 'INTERNO_IPN', '2099000001', 'SYNA010101A01', 'alu.syn.01@example.invalid', '5510000001',
     'Ingeniería en Informática', 'cur-syn-ing-2', 'Inglés Básico 2 Sintético', 'Inglés', 'Básico', 'Regular', 'Mar-Jue 11:00-13:00',
     'REF-SYN-ORIG-1', 850.00, 'archivo-local://voucher-orig.pdf', 'archivo-local://id-orig.pdf',
     '2026-02-01 10:00', 'REQUIERE_CORRECCION', 'Comprobante ilegible.'),
    ('req-syn-01-rev', 'SISAE-CELEX-2026-SYN002', 'alu-syn-001', 'Alumno Sintético Uno', 'INTERNO_IPN', '2099000001', 'SYNA010101A01', 'alu.syn.01@example.invalid', '5510000001',
     'Ingeniería en Informática', 'cur-syn-fra-1', 'Francés Básico 1 Sintético', 'Francés', 'Básico', 'Regular', 'Lun-Mie 14:00-16:00',
     'REF-SYN-REV-1', 850.00, 'archivo-local://voucher-rev.pdf', NULL,
     '2026-02-02 10:00', 'EN_REVISION', NULL),
    ('req-syn-02-corr', 'SISAE-CELEX-2026-SYN003', 'alu-syn-002', 'Alumno Sintético Dos', 'INTERNO_IPN', '2099000002', 'SYNB020202B02', 'alu.syn.02@example.invalid', '5510000002',
     'Ingeniería en Inteligencia Artificial', 'cur-syn-ing-2', 'Inglés Básico 2 Sintético', 'Inglés', 'Básico', 'Regular', 'Mar-Jue 11:00-13:00',
     'REF-SYN-B-1', 850.00, 'archivo-local://voucher-b.pdf', NULL,
     '2026-02-01 11:00', 'REQUIERE_CORRECCION', 'Referencia incorrecta.');

  -- Inscripciones sintéticas cubriendo TODOS los escenarios obligatorios de C03
  INSERT INTO public.inscripciones_acreditadas (
    id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_nombre, alumno_tipo, alumno_carrera,
    curso_id, curso_nombre, idioma, nivel, grupo, profesor_id, profesor_nombre, horario_texto, salon,
    estado, calificacion_publicada, eval_record_mode, mt_publicada, fn_publicada,
    mt_calificacion, fn_calificacion, calificacion_final_exacta, esquema_eval_id, esquema_eval_version,
    observaciones_docente, referencia_bancaria_validada, monto_pagado
  ) VALUES
    ('enr-c03-none',    'SISAE-CELEX-2026-C03001', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-01', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', FALSE, FALSE, 95, 85, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Privada', 'REF-C1', 850.00),
    ('enr-c03-mt',      'SISAE-CELEX-2026-C03002', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-02', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, FALSE, 90, 70, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Solo MT', 'REF-C2', 850.00),
    ('enr-c03-fn',      'SISAE-CELEX-2026-C03003', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-03', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', FALSE, TRUE, 60, 88, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Solo FN', 'REF-C3', 850.00),
    ('enr-c03-override','SISAE-CELEX-2026-C03004', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-04', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', TRUE,  'MODERN_EXPLICIT', FALSE, FALSE, 91, 93, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Debe ocultarse', 'REF-C4', 850.00),
    ('enr-c03-zero',    'SISAE-CELEX-2026-C03005', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-05', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 0, 0, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Cero real', 'REF-C5', 850.00),
    ('enr-c03-null',    'SISAE-CELEX-2026-C03006', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-06', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, NULL, NULL, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C6', 850.00),
    ('enr-c03-hist',    'SISAE-CELEX-2026-C03007', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-07', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'ACREDITADO', TRUE, 'LEGACY_HISTORICAL', NULL, NULL, 9, 8, NULL, NULL, NULL, 'Histórica 0-10', 'REF-C7', 850.00),
    ('enr-c03-ver',     'SISAE-CELEX-2026-C03008', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-08', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 90, 90, NULL, 'CELEX_EVAL_2026_V1', '9.9.9', NULL, 'REF-C8', 850.00),
    ('enr-c03-incons',  'SISAE-CELEX-2026-C03009', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-09', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 70, 70, 95, 'CELEX_EVAL_2026_V1', '1.0.0', 'Obs inconsistente', 'REF-C9', 850.00),
    ('enr-c03-cancel',  'SISAE-CELEX-2026-C03010', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-10', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'CANCELADO', TRUE, 'MODERN_EXPLICIT', TRUE, TRUE, 100, 100, 100, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C10', 850.00),
    ('enr-c03-79995',   'SISAE-CELEX-2026-C03011', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-11', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 79.99, 80.00, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C11', 850.00),
    ('enr-c03-799999',  'SISAE-CELEX-2026-C03012', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-12', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 79.99998, 80.00, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C12', 850.00),
    ('enr-c03-80',      'SISAE-CELEX-2026-C03013', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-13', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'ACREDITADO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 80, 80, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C13', 850.00),
    ('enr-c03-91',      'SISAE-CELEX-2026-C03014', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'G-14', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'ACREDITADO', FALSE, 'MODERN_EXPLICIT', TRUE, TRUE, 90, 92, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', NULL, 'REF-C14', 850.00),
    ('enr-syn-02',      'SISAE-CELEX-2026-C03015', 'alu-syn-002', '2099000002', 'SYNB020202B02', 'Alumno Sintético Dos', 'INTERNO_IPN', 'Ingeniería en Inteligencia Artificial',
     'cur-syn-fra-1', 'Francés Básico 1 Sintético', 'Francés', 'Básico', 'G-B1', NULL, 'Docente Sintético Dos', 'Lun-Mie 14:00-16:00', 'Aula S-201',
     'EN_CURSO', TRUE, 'MODERN_EXPLICIT', TRUE, TRUE, 88, 92, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Nota B', 'REF-CB1', 850.00);
END;
$$;

-- ============================================================================
-- BLOQUE 1: CRITERIOS #01–#03, #06, #08 + C03 NEGATIVOS DE RANGO
-- ============================================================================
DO $$
DECLARE v_constraint TEXT; v_cnt INT;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Bloque 1): auth.uid() no es NULL'; END IF;

  -- [CRITERIO #01]
  SELECT COUNT(DISTINCT auth_user_id) INTO v_cnt FROM public.celex_user_roles WHERE student_id IN ('alu-syn-001', 'alu-syn-002');
  IF v_cnt IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'FALLO #01'; END IF;
  RAISE NOTICE 'PASS #01';

  -- [CRITERIO #02]
  BEGIN
    INSERT INTO public.celex_user_roles (auth_user_id, role, student_id, teacher_id)
    VALUES ('77777777-7777-4777-8777-777777777777', 'ALUMNO', 'alu-syn-ext', 'prof-syn-01');
    RAISE EXCEPTION 'FALLO #02';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'chk_celex_user_roles_exclusive_link' THEN RAISE EXCEPTION 'FALLO #02 (%)', v_constraint; END IF;
  END;
  RAISE NOTICE 'PASS #02';

  -- [CRITERIO #03]
  BEGIN
    INSERT INTO public.celex_user_roles (auth_user_id, role, student_id)
    VALUES ('88888888-8888-4888-8888-888888888888', 'ALUMNO', 'alu-syn-001');
    RAISE EXCEPTION 'FALLO #03';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  RAISE NOTICE 'PASS #03';

  -- [CRITERIO #06]
  BEGIN
    INSERT INTO public.celex_user_roles (auth_user_id, role)
    VALUES ('99999999-9999-4999-8999-999999999999', 'SUPERADMIN');
    RAISE EXCEPTION 'FALLO #06';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS NULL OR v_constraint NOT IN (
      'chk_celex_user_roles_valid_role',
      'chk_celex_user_roles_exclusive_link'
    ) THEN
      RAISE EXCEPTION 'FALLO #06 (%)', v_constraint;
    END IF;
  END;
  RAISE NOTICE 'PASS #06';

  -- [CRITERIO #08]
  IF pg_catalog.pg_get_functiondef('public.current_authenticated_student_id()'::regprocedure) ILIKE '%COALESCE%' THEN
    RAISE EXCEPTION 'FALLO #08';
  END IF;
  RAISE NOTICE 'PASS #08';

  -- [EXTRA-C03-RANGE] Valores negativos y > 100 rechazados por CHECK (SQLSTATE 23514)
  BEGIN
    UPDATE public.inscripciones_acreditadas SET mt_calificacion = -1 WHERE id = 'enr-c03-none';
    RAISE EXCEPTION 'FALLO EXTRA-C03-NEG';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'chk_inscripciones_eval_bounds' THEN RAISE EXCEPTION 'FALLO EXTRA-C03-NEG (%)', v_constraint; END IF;
  END;
  BEGIN
    UPDATE public.inscripciones_acreditadas SET fn_calificacion = 100.01 WHERE id = 'enr-c03-none';
    RAISE EXCEPTION 'FALLO EXTRA-C03-OVER100';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'chk_inscripciones_eval_bounds' THEN RAISE EXCEPTION 'FALLO EXTRA-C03-OVER100 (%)', v_constraint; END IF;
  END;
  RAISE NOTICE 'PASS EXTRA-C03-RANGE';

  -- [EXTRA-C05-LEGACY-AUDIT] Registro histórico pre-migración quedó como LEGACY_UNVERIFIED
  SELECT COUNT(*) INTO v_cnt FROM public.bitacora_auditoria_udi WHERE id = 'aud-syn-legacy-01' AND origen_evento = 'LEGACY_UNVERIFIED';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO EXTRA-C05-LEGACY-AUDIT'; END IF;
  RAISE NOTICE 'PASS EXTRA-C05-LEGACY-AUDIT';
END;
$$;

-- ============================================================================
-- BLOQUE 2: CRITERIOS #09–#12 + PRERREGISTRO PÚBLICO (anon, auth.uid() IS NULL)
-- ============================================================================
SELECT pg_temp.clear_jwt_context();
SET LOCAL ROLE anon;
DO $$
DECLARE v_cnt INT; v_pub RECORD;
BEGIN
  IF CURRENT_USER IS DISTINCT FROM 'anon' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Bloque 2): rol=%, uid=%', CURRENT_USER, auth.uid();
  END IF;

  -- [CRITERIO #09]
  SELECT COUNT(*) INTO v_cnt FROM public.cursos_idiomas_celex WHERE id = 'cur-syn-ing-1';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #09 (activo)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.cursos_idiomas_celex WHERE id = 'cur-syn-inact';
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #09 (inactivo)'; END IF;
  RAISE NOTICE 'PASS #09';

  -- [CRITERIO #10]
  BEGIN EXECUTE 'SELECT id FROM public.alumnos_celex LIMIT 1'; RAISE EXCEPTION 'FALLO #10';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #10';

  -- [CRITERIO #11]
  BEGIN EXECUTE 'SELECT password_hash FROM public.alumnos_celex LIMIT 1'; RAISE EXCEPTION 'FALLO #11';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #11';

  -- [CRITERIO #12]
  BEGIN EXECUTE 'SELECT id FROM public.support_tickets LIMIT 1'; RAISE EXCEPTION 'FALLO #12';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #12';

  -- [EXTRA-C07-PUBLIC-PREREG] ST-03: Verificación NULL-safe de folio + cuota externa autorizada
  SELECT * INTO v_pub FROM public.submit_preregistration_atomic(
    'Visitante Público Sintético', 'EXTERNO', 'EXT-PUB990101X01', 'PUBX990101X01', NULL,
    'visitante.pub@example.invalid', '5599001122', 'Público Externo / Otra Institución',
    'cur-syn-ing-2', 'Mar-Jue 11:00-13:00', 'REF-PUB-0001', 'archivo-local://pub.pdf', NULL
  );
  IF NOT FOUND
     OR v_pub.id IS NULL
     OR v_pub.folio IS NULL
     OR v_pub.folio !~ '^SISAE-CELEX-[0-9]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'
     OR v_pub.monto_pago IS DISTINCT FROM 1450.00
     OR v_pub.estado IS DISTINCT FROM 'EN_REVISION' THEN
    RAISE EXCEPTION 'FALLO EXTRA-C07-PUBLIC-PREREG';
  END IF;
  RAISE NOTICE 'PASS EXTRA-C07-PUBLIC-PREREG';
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();

-- ============================================================================
-- BLOQUE 3: CRITERIOS #04, #05, #07, #13–#38 (ALUMNO, INACTIVO, DOCENTE, STAFF)
-- ============================================================================
SET LOCAL ROLE authenticated;

-- [CRITERIO #05] Cuenta inactiva bloqueada
SELECT pg_temp.set_jwt_context('33333333-3333-4333-8333-333333333333'::UUID);
DO $$
BEGIN
  IF CURRENT_USER IS DISTINCT FROM 'authenticated' OR auth.uid() IS DISTINCT FROM '33333333-3333-4333-8333-333333333333'::UUID THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#05)';
  END IF;
  IF public.current_authenticated_student_id() IS NOT NULL THEN RAISE EXCEPTION 'FALLO #05'; END IF;
  BEGIN
    PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000099','SYND040404D04',NULL,'x@example.invalid','5544444444','Ing','cur-syn-ing-2',NULL,'REF-IN-1');
    RAISE EXCEPTION 'FALLO #05 (degradación a público)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #05';
END;
$$;

-- [CRITERIO #19] Cuenta sin rol rechazada por RPC
SELECT pg_temp.set_jwt_context('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::UUID);
DO $$
BEGIN
  IF auth.uid() IS DISTINCT FROM 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#19)'; END IF;
  BEGIN PERFORM * FROM public.update_own_student_contact('x@example.invalid','5512345678'); RAISE EXCEPTION 'FALLO #19';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #19';
END;
$$;

-- [CRITERIO #18 + EXTRA-C02-DOCENTE-POS] Docente 1 ve asignados; Docente 2 bloqueado en ajeno y profesor_id NULL
SELECT pg_temp.set_jwt_context('44444444-4444-4444-8444-444444444444'::UUID);
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '44444444-4444-4444-8444-444444444444'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Docente 1)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.get_teacher_course_students('cur-syn-ing-1');
  IF v_cnt < 1 THEN RAISE EXCEPTION 'FALLO EXTRA-C02-DOCENTE-POS: Docente 1 no vio sus alumnos asignados'; END IF;
  RAISE NOTICE 'PASS EXTRA-C02-DOCENTE-POS';
END;
$$;

SELECT pg_temp.set_jwt_context('55555555-5555-4555-8555-555555555555'::UUID);
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '55555555-5555-4555-8555-555555555555'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#18)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.get_teacher_course_students('cur-syn-ing-1');
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #18 (ajeno)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.get_teacher_course_students('cur-syn-fra-1');
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #18 (profesor_id NULL)'; END IF;
  RAISE NOTICE 'PASS #18';
END;
$$;

-- Alumno 1 autenticado (alu-syn-001 / 2099000001)
SELECT pg_temp.set_jwt_context('11111111-1111-4111-8111-111111111111'::UUID);
DO $$
DECLARE
  v_cnt INT; v_row RECORD; v_prereg RECORD; v_persisted_req RECORD; v_corr RECORD;
  v_t1 public.support_tickets; v_t2 public.support_tickets;
BEGIN
  IF auth.uid() IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::UUID THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Alumno 1)';
  END IF;

  -- [CRITERIO #04]
  BEGIN INSERT INTO public.celex_user_roles (auth_user_id, role) VALUES ('11111111-1111-4111-8111-111111111111','ADMIN'); RAISE EXCEPTION 'FALLO #04';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #04';

  -- [CRITERIO #13]
  SELECT COUNT(*) INTO v_cnt FROM public.alumnos_celex WHERE id = 'alu-syn-001';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #13'; END IF;
  RAISE NOTICE 'PASS #13';

  -- [CRITERIO #14]
  SELECT COUNT(*) INTO v_cnt FROM public.alumnos_celex WHERE id = 'alu-syn-002';
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #14'; END IF;
  RAISE NOTICE 'PASS #14';

  -- [CRITERIO #15]
  BEGIN UPDATE public.celex_user_roles SET role = 'ADMIN'; RAISE EXCEPTION 'FALLO #15';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #15';

  -- [CRITERIO #16]
  BEGIN UPDATE public.celex_user_roles SET student_id = 'alu-syn-002'; RAISE EXCEPTION 'FALLO #16';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #16';

  -- [CRITERIO #17]
  BEGIN UPDATE public.alumnos_celex SET creditos_acumulados = 999 WHERE id = 'alu-syn-001'; RAISE EXCEPTION 'FALLO #17';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT * INTO v_row FROM public.update_own_student_contact('upd.alu01@example.invalid','5510009999');
  IF NOT FOUND OR v_row.correo_contacto IS DISTINCT FROM 'upd.alu01@example.invalid' THEN RAISE EXCEPTION 'FALLO #17 (RPC)'; END IF;
  RAISE NOTICE 'PASS #17';

  -- [CRITERIO #30 + TODOS LOS ESCENARIOS C03]
  BEGIN EXECUTE 'SELECT mt_calificacion FROM public.inscripciones_acreditadas LIMIT 1'; RAISE EXCEPTION 'FALLO #30';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  SELECT COUNT(*) INTO v_cnt FROM public.get_own_student_published_evaluations();
  IF v_cnt IS DISTINCT FROM 13 THEN RAISE EXCEPTION 'FALLO #30/C03: esperadas 13 filas activas, obtenidas %', v_cnt; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-none';
  IF NOT FOUND OR v_row.mt_score IS NOT NULL OR v_row.fn_score IS NOT NULL OR v_row.estado_evaluacion IS DISTINCT FROM 'PENDIENTE' THEN RAISE EXCEPTION 'FALLO C03-none'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-mt';
  IF NOT FOUND OR v_row.mt_score IS DISTINCT FROM 90 OR v_row.fn_score IS NOT NULL OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-mt'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-fn';
  IF NOT FOUND OR v_row.fn_score IS DISTINCT FROM 88 OR v_row.mt_score IS NOT NULL OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-fn'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-override';
  IF NOT FOUND OR v_row.mt_score IS NOT NULL OR v_row.fn_score IS NOT NULL OR v_row.estado_evaluacion IS DISTINCT FROM 'PENDIENTE' THEN RAISE EXCEPTION 'FALLO C03-override'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-zero';
  IF NOT FOUND OR v_row.mt_score IS DISTINCT FROM 0 OR v_row.fn_score IS DISTINCT FROM 0 OR v_row.final_score IS DISTINCT FROM 0 OR v_row.acreditado IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'FALLO C03-zero'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-null';
  IF NOT FOUND OR v_row.mt_score IS NOT NULL OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-null'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-hist';
  IF NOT FOUND OR v_row.estado_evaluacion IS DISTINCT FROM 'ESQUEMA_DESCONOCIDO' OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-hist'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-ver';
  IF NOT FOUND OR v_row.estado_evaluacion IS DISTINCT FROM 'ESQUEMA_DESCONOCIDO' OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-ver'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-incons';
  IF NOT FOUND OR v_row.estado_evaluacion IS DISTINCT FROM 'INCONSISTENTE' OR v_row.final_score IS NOT NULL THEN RAISE EXCEPTION 'FALLO C03-incons'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-79995';
  IF NOT FOUND OR v_row.final_score IS DISTINCT FROM 79.995 OR v_row.acreditado IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'FALLO C03-79995'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-799999';
  IF NOT FOUND OR v_row.final_score IS DISTINCT FROM 79.99999 OR v_row.acreditado IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'FALLO C03-799999'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-80';
  IF NOT FOUND OR v_row.final_score IS DISTINCT FROM 80 OR v_row.acreditado IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'FALLO C03-80'; END IF;

  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-91';
  IF NOT FOUND OR v_row.final_score IS DISTINCT FROM 91 OR v_row.acreditado IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'FALLO C03-91'; END IF;
  RAISE NOTICE 'PASS #30';

  -- [CRITERIO #07] Identificadores ajenos o históricos no verificados no autorizan acceso
  SELECT COUNT(*) INTO v_cnt FROM public.solicitudes_preregistro WHERE id = 'req-syn-02-corr';
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #07 (solicitud ajena visible)'; END IF;
  RAISE NOTICE 'PASS #07';

  -- [CRITERIO #21 y #26] ST-03 y ST-07: Verificación NULL-safe de folio + identidad y propiedad realmente persistidas + cuota interna
  SELECT * INTO v_prereg FROM public.submit_preregistration_atomic(
    'Nombre Manipulado', 'EXTERNO', '9999999999', 'XXXX990101X01', NULL, 'fake@example.invalid',
    '5510000001', 'Otra Carrera', 'cur-syn-last1', NULL, 'REF-AUTH-OK-1', 'archivo-local://ok.pdf', NULL
  );
  IF NOT FOUND
     OR v_prereg.id IS NULL
     OR v_prereg.folio IS NULL
     OR v_prereg.folio !~ '^SISAE-CELEX-[0-9]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' THEN
    RAISE EXCEPTION 'FALLO #21 (folio nulo o formato inválido)';
  END IF;
  SELECT * INTO v_persisted_req FROM public.solicitudes_preregistro WHERE id = v_prereg.id;
  IF NOT FOUND
     OR v_persisted_req.alumno_id IS DISTINCT FROM 'alu-syn-001'
     OR v_persisted_req.aspirante_nombre IS DISTINCT FROM 'Alumno Sintético Uno'
     OR v_persisted_req.tipo_aspirante IS DISTINCT FROM 'INTERNO_IPN'
     OR v_persisted_req.identificador IS DISTINCT FROM '2099000001'
     OR v_persisted_req.estado IS DISTINCT FROM 'EN_REVISION' THEN
    RAISE EXCEPTION 'FALLO #21 (identidad o propiedad persistida alterada)';
  END IF;
  RAISE NOTICE 'PASS #21';
  IF v_prereg.monto_pago IS DISTINCT FROM 850.00 OR v_persisted_req.monto_pago IS DISTINCT FROM 850.00 THEN
    RAISE EXCEPTION 'FALLO #26: cuota alterada (%)', v_prereg.monto_pago;
  END IF;
  RAISE NOTICE 'PASS #26';

  -- [EXTRA-C07-EXISTING-ENROLL] Inscripción activa existente en cur-syn-ing-1 bloquea nuevo prerregistro (SQLSTATE 23505)
  BEGIN
    PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-ing-1',NULL,'REF-ENREXIST');
    RAISE EXCEPTION 'FALLO EXTRA-C07-EXISTING-ENROLL';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS EXTRA-C07-EXISTING-ENROLL';

  -- [CRITERIO #23 (secuencial)] Duplicado activo en cur-syn-last1 rechazado (SQLSTATE 23505)
  BEGIN
    PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-last1',NULL,'REF-DUP-2');
    RAISE EXCEPTION 'FALLO #23';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS #23';

  -- [CRITERIO #24] Curso inactivo rechazado (SQLSTATE exacto 22023)
  BEGIN
    PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-inact',NULL,'REF-INACT');
    RAISE EXCEPTION 'FALLO #24';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RAISE NOTICE 'PASS #24';

  -- [CRITERIO #25] Curso lleno rechazado (SQLSTATE exacto 22023)
  BEGIN
    PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-lleno',NULL,'REF-FULL');
    RAISE EXCEPTION 'FALLO #25';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RAISE NOTICE 'PASS #25';

  -- [CRITERIO #27] Solicitud ajena rechazada (SQLSTATE 42501)
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-syn-02-corr','REF-HACK',NULL,NULL); RAISE EXCEPTION 'FALLO #27';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #27';

  -- [CRITERIO #28] Estado distinto a REQUIERE_CORRECCION rechazado (SQLSTATE 42501)
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-syn-01-rev','REF-NEW',NULL,NULL); RAISE EXCEPTION 'FALLO #28';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #28';

  -- [CRITERIO #29] ST-09: Sin cambio efectivo falla (22023); con cambio efectivo conserva ÍNTEGRAMENTE históricos
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-syn-01-corr','REF-SYN-ORIG-1',NULL,NULL); RAISE EXCEPTION 'FALLO #29 (sin cambio)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  SELECT * INTO v_corr FROM public.resubmit_own_preregistration_voucher('req-syn-01-corr','REF-SYN-CORR-2','archivo-local://v2.pdf','archivo-local://id2.pdf');
  IF NOT FOUND OR v_corr.estado IS DISTINCT FROM 'EN_REVISION' OR v_corr.folio IS DISTINCT FROM 'SISAE-CELEX-2026-SYN001'
     OR v_corr.fecha_reenvio IS NULL OR pg_catalog.jsonb_array_length(v_corr.historial_correcciones) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FALLO #29 (retorno RPC)';
  END IF;
  SELECT * INTO v_persisted_req FROM public.solicitudes_preregistro WHERE id = 'req-syn-01-corr';
  IF NOT FOUND
     OR v_persisted_req.folio IS DISTINCT FROM 'SISAE-CELEX-2026-SYN001'
     OR v_persisted_req.alumno_id IS DISTINCT FROM 'alu-syn-001'
     OR v_persisted_req.curso_id IS DISTINCT FROM 'cur-syn-ing-2'
     OR v_persisted_req.identificador IS DISTINCT FROM '2099000001'
     OR v_persisted_req.monto_pago IS DISTINCT FROM 850.00
     OR v_persisted_req.fecha_registro IS DISTINCT FROM '2026-02-01 10:00'
     OR v_persisted_req.observaciones_admin IS DISTINCT FROM 'Comprobante ilegible.'
     OR v_persisted_req.fecha_reenvio IS NULL
     OR (v_persisted_req.historial_correcciones -> 0 ->> 'observacionAtendida') IS DISTINCT FROM 'Comprobante ilegible.' THEN
    RAISE EXCEPTION 'FALLO #29 (pérdida de información histórica)';
  END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.solicitudes_preregistro WHERE folio = 'SISAE-CELEX-2026-SYN001';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #29 (duplicó solicitud)'; END IF;
  RAISE NOTICE 'PASS #29';

  -- [CRITERIO #36] Vínculo a solicitud e inscripción ajena rechazado (SQLSTATE 42501)
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('PAGOS_DOCUMENTOS','Ajeno req','Descripción suficientemente larga para prueba.','idem_ajeno_req_1','req-syn-02-corr',NULL); RAISE EXCEPTION 'FALLO #36 (req)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('CURSOS_HORARIOS','Ajeno enr','Descripción suficientemente larga para prueba.','idem_ajeno_enr_1',NULL,'enr-syn-02'); RAISE EXCEPTION 'FALLO #36 (enr)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #36';

  -- [CRITERIO #31] ST-03: Folio no nulo + creación atómica ticket/mensaje/historial + bloqueo UPDATE directo
  SELECT * INTO v_t1 FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Asunto | prueba','Descripción con | separadores para huella canónica JSONB.','idem_key_syn_001','req-syn-01-rev','enr-c03-none');
  IF NOT FOUND OR v_t1.id IS NULL OR v_t1.folio IS NULL OR v_t1.folio !~ '^SISAE-SOP-[0-9]{4}-[0-9]{6}$' THEN
    RAISE EXCEPTION 'FALLO #31';
  END IF;
  INSERT INTO pg_temp.test_state (k, v) VALUES ('alu1_ticket_id', v_t1.id)
    ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  SELECT COUNT(*) INTO v_cnt FROM public.support_messages WHERE ticket_id = v_t1.id;
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #31 (mensajes propios)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_status_history WHERE ticket_id = v_t1.id;
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #31 (historial propio)'; END IF;
  BEGIN UPDATE public.support_tickets SET status = 'RESUELTA' WHERE id = v_t1.id; RAISE EXCEPTION 'FALLO #31 (update directo)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #31';

  -- [CRITERIO #32] ST-10: Idempotencia idéntica sin duplicar tickets, mensajes NI historial
  SELECT * INTO v_t2 FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Asunto | prueba','Descripción con | separadores para huella canónica JSONB.','idem_key_syn_001','req-syn-01-rev','enr-c03-none');
  IF NOT FOUND OR v_t1.id IS DISTINCT FROM v_t2.id OR v_t1.folio IS DISTINCT FROM v_t2.folio THEN RAISE EXCEPTION 'FALLO #32'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_tickets WHERE idempotency_key = 'idem_key_syn_001';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #32 (duplicó ticket)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_messages WHERE ticket_id = v_t1.id;
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #32 (duplicó mensajes)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_status_history WHERE ticket_id = v_t1.id;
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #32 (duplicó historial)'; END IF;
  RAISE NOTICE 'PASS #32';

  -- [CRITERIO #33] Conflicto con contenido distinto (SQLSTATE 23505)
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('PROBLEMAS_TECNICOS','Asunto diferente','Descripción diferente misma clave de idempotencia.','idem_key_syn_001','req-syn-01-rev','enr-c03-none'); RAISE EXCEPTION 'FALLO #33';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS #33';

  -- [CRITERIO #37] Respuesta en estado REGISTRADA y bloqueo de importación a alumno (SQLSTATE 42501)
  BEGIN PERFORM * FROM public.reply_support_ticket_atomic(v_t1.id,'Intento en REGISTRADA','reply_key_001'); RAISE EXCEPTION 'FALLO #37';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket('alu-syn-001','2099000001','sop_no_auth','SISAE-SOP-2026-999001','PROBLEMAS_TECNICOS','No auth','Descripción larga de prueba no autorizada.','2026-12-01T18:00:00Z'::TIMESTAMPTZ,'2026-12-01T18:30:00Z'::TIMESTAMPTZ);
    RAISE EXCEPTION 'FALLO #37 (import por alumno)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS #37';
END;
$$;

-- [CRITERIO #35 + EXTRA-C08-IDEM-OWNER] Alumno 2 no ve tickets/mensajes/historial de Alumno 1 y puede usar la misma clave
SELECT pg_temp.set_jwt_context('22222222-2222-4222-8222-222222222222'::UUID);
DO $$
DECLARE v_cnt INT; v_t_other public.support_tickets;
BEGIN
  IF auth.uid() IS DISTINCT FROM '22222222-2222-4222-8222-222222222222'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#35)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_tickets;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #35 (tickets)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_messages;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #35 (messages)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_status_history;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #35 (history)'; END IF;
  SELECT * INTO v_t_other FROM public.create_support_ticket_atomic('OTROS','Ticket Alumno 2','Descripción propia del alumno dos con misma clave.','idem_key_syn_001',NULL,NULL);
  IF NOT FOUND OR v_t_other.id IS NULL OR v_t_other.folio IS NULL THEN RAISE EXCEPTION 'FALLO EXTRA-C08-IDEM-OWNER'; END IF;
  RAISE NOTICE 'PASS #35';
  RAISE NOTICE 'PASS EXTRA-C08-IDEM-OWNER';
END;
$$;

-- [EXTRA-C02-COORD, EXTRA-C02-ADMINISTRATIVO, EXTRA-C02-ADMIN]
SELECT pg_temp.set_jwt_context('66666666-6666-4666-8666-666666666666'::UUID); -- COORDINADOR
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '66666666-6666-4666-8666-666666666666'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (COORDINADOR)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.bitacora_auditoria_udi WHERE id = 'aud-syn-legacy-01';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO EXTRA-C02-COORD-AUDIT'; END IF;
  BEGIN UPDATE public.alumnos_celex SET telefono = '5500000000' WHERE id = 'alu-syn-001'; RAISE EXCEPTION 'FALLO EXTRA-C02-COORD-WRITE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'SELECT password_hash FROM public.alumnos_celex LIMIT 1'; RAISE EXCEPTION 'FALLO EXTRA-C02-COORD-PWD';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS EXTRA-C02-COORD';
END;
$$;

SELECT pg_temp.set_jwt_context('66666666-6666-4666-8666-666666666667'::UUID); -- ADMINISTRATIVO
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '66666666-6666-4666-8666-666666666667'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (ADMINISTRATIVO)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.bitacora_auditoria_udi;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO EXTRA-C02-ADM-AUDIT'; END IF;
  BEGIN DELETE FROM public.support_tickets; RAISE EXCEPTION 'FALLO EXTRA-C02-ADM-SUP';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS EXTRA-C02-ADMINISTRATIVO';
END;
$$;

SELECT pg_temp.set_jwt_context('66666666-6666-4666-8666-666666666668'::UUID); -- ADMIN
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '66666666-6666-4666-8666-666666666668'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (ADMIN)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.bitacora_auditoria_udi WHERE id = 'aud-syn-legacy-01';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO EXTRA-C02-ADMIN-AUDIT'; END IF;
  BEGIN INSERT INTO public.celex_user_roles (auth_user_id, role) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ADMIN'); RAISE EXCEPTION 'FALLO EXTRA-C02-ADMIN-ESCAL';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS EXTRA-C02-ADMIN';
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();

-- [CRITERIO #38 + EXTRA-C08-REPLY-FOREIGN (ST-06: probar ticket EXISTENTE de otro alumno + ticket inexistente)]
UPDATE public.support_tickets SET status = 'REQUIERE_INFORMACION' WHERE student_id = 'alu-syn-001' AND idempotency_key = 'idem_key_syn_001';
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_context('22222222-2222-4222-8222-222222222222'::UUID);
DO $$
DECLARE v_alu1_tid VARCHAR(80);
BEGIN
  IF auth.uid() IS DISTINCT FROM '22222222-2222-4222-8222-222222222222'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (EXTRA-C08-REPLY-FOREIGN)'; END IF;
  SELECT v INTO v_alu1_tid FROM pg_temp.test_state WHERE k = 'alu1_ticket_id';
  IF v_alu1_tid IS NULL THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA: alu1_ticket_id ausente'; END IF;

  -- ST-06: Intento de Alumno 2 sobre ticket EXISTENTE de Alumno 1 en REQUIERE_INFORMACION -> 42501
  BEGIN PERFORM * FROM public.reply_support_ticket_atomic(v_alu1_tid, 'Intento ajeno sobre ticket real existente', 'reply_ajeno_real_001'); RAISE EXCEPTION 'FALLO EXTRA-C08-REPLY-FOREIGN (existente)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- También sobre ticket inexistente -> 42501
  BEGIN PERFORM * FROM public.reply_support_ticket_atomic('sop_inexistente_999', 'Intento sobre inexistente', 'reply_ajeno_inex_001'); RAISE EXCEPTION 'FALLO EXTRA-C08-REPLY-FOREIGN (inexistente)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS EXTRA-C08-REPLY-FOREIGN';
END;
$$;

SELECT pg_temp.set_jwt_context('11111111-1111-4111-8111-111111111111'::UUID);
DO $$
DECLARE v_tid VARCHAR(80); v_rep public.support_tickets; v_cnt_m INT; v_cnt_h INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#38)'; END IF;
  SELECT id INTO v_tid FROM public.support_tickets WHERE idempotency_key = 'idem_key_syn_001' LIMIT 1;
  IF NOT FOUND OR v_tid IS NULL THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#38 ticket)'; END IF;
  SELECT * INTO v_rep FROM public.reply_support_ticket_atomic(v_tid, 'Aclaración solicitada por soporte.', 'reply_valid_001');
  IF NOT FOUND OR v_rep.status IS DISTINCT FROM 'EN_ATENCION' THEN RAISE EXCEPTION 'FALLO #38'; END IF;
  SELECT COUNT(*) INTO v_cnt_m FROM public.support_messages WHERE ticket_id = v_tid;
  SELECT COUNT(*) INTO v_cnt_h FROM public.support_status_history WHERE ticket_id = v_tid;
  IF v_cnt_m IS DISTINCT FROM 2 OR v_cnt_h IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'FALLO #38 (m=%, h=%)', v_cnt_m, v_cnt_h; END IF;
  RAISE NOTICE 'PASS #38';
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();

-- ============================================================================
-- BLOQUE 4: CRITERIOS #39–#42 + ROLLBACK ATÓMICO C08 (auth.uid() IS NULL OBLIGATORIO)
-- ============================================================================
DO $$
DECLARE
  v_imp public.support_tickets;
  v_imp2 public.support_tickets;
  v_cnt INT;
BEGIN
  -- ST-02: Verificar explícitamente que la sesión administrativa directa tiene auth.uid() IS NULL
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Bloque 4 / ST-02): auth.uid() residual=%', auth.uid();
  END IF;

  -- [CRITERIO #40] Propietario incompatible rechazado (SQLSTATE 22023)
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000002', 'sop_syn_imp_1', 'SISAE-SOP-2026-880001',
      'PROBLEMAS_TECNICOS', 'Import prueba', 'Descripción suficientemente larga para prueba.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ
    );
    RAISE EXCEPTION 'FALLO #40';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RAISE NOTICE 'PASS #40';

  -- [CRITERIO #41] Fecha updated < created y fecha futura rechazadas (SQLSTATE 22023)
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_2', 'SISAE-SOP-2026-880002',
      'PROBLEMAS_TECNICOS', 'Import prueba', 'Descripción suficientemente larga para prueba.',
      '2026-12-01T19:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:00:00Z'::TIMESTAMPTZ
    );
    RAISE EXCEPTION 'FALLO #41 (updated < created)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_fut', 'SISAE-SOP-2026-880009',
      'PROBLEMAS_TECNICOS', 'Import futuro', 'Descripción suficientemente larga para prueba.',
      NOW() + INTERVAL '10 days', NOW() + INTERVAL '11 days'
    );
    RAISE EXCEPTION 'FALLO #41 (fecha futura)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RAISE NOTICE 'PASS #41';

  -- [CRITERIO #42] Importación autorizada: estado REGISTRADA, procedencia, autoría ALUMNO, historial inicial y repetición idempotente
  SELECT * INTO v_imp FROM public.admin_import_authorized_local_support_ticket(
    'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
    'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
    '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
    'AUTHORIZED_SANDBOX_TEST_IMPORT'
  );
  IF NOT FOUND OR v_imp.status IS DISTINCT FROM 'REGISTRADA' OR v_imp.imported_at IS NULL
     OR v_imp.import_source IS DISTINCT FROM 'AUTHORIZED_SANDBOX_TEST_IMPORT'
     OR v_imp.created_at IS DISTINCT FROM '2026-12-01T18:00:00Z'::TIMESTAMPTZ
     OR v_imp.original_updated_at IS DISTINCT FROM '2026-12-01T18:30:00Z'::TIMESTAMPTZ THEN
    RAISE EXCEPTION 'FALLO #42';
  END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_messages WHERE ticket_id = 'sop_syn_imp_ok' AND author_role = 'ALUMNO';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #42 (autoría mensaje)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.support_status_history WHERE ticket_id = 'sop_syn_imp_ok' AND to_status = 'REGISTRADA';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #42 (historial inicial)'; END IF;
  SELECT * INTO v_imp2 FROM public.admin_import_authorized_local_support_ticket(
    'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
    'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
    '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
    'AUTHORIZED_SANDBOX_TEST_IMPORT'
  );
  IF NOT FOUND OR v_imp2.id IS DISTINCT FROM v_imp.id THEN RAISE EXCEPTION 'FALLO #42 (repetición idempotente)'; END IF;
  RAISE NOTICE 'PASS #42';

  -- [CRITERIO #39] Conflictos independientes de folio, ID y contenido incompatible (SQLSTATE 23505)
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_OTRO_ID', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO #39 (folio)';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880099',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO #39 (id)';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Contenido incompatible', 'Descripción distinta para el mismo id y folio.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO #39 (contenido incompatible)';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RAISE NOTICE 'PASS #39';
END;
$$;

-- [CRITERIO #44 + EXTRA-C08-ATOMIC-ROLLBACK] ST-F03: Comprobaciones pre y post fallo inducido en tickets, mensajes, historial y auditoría
DO $$
DECLARE v_pre_t INT; v_pre_m INT; v_pre_h INT; v_pre_aud INT;
BEGIN
  SELECT COUNT(*) INTO v_pre_t FROM public.support_tickets;
  SELECT COUNT(*) INTO v_pre_m FROM public.support_messages;
  SELECT COUNT(*) INTO v_pre_h FROM public.support_status_history;
  SELECT COUNT(*) INTO v_pre_aud FROM public.bitacora_auditoria_udi;
  INSERT INTO pg_temp.test_state (k, v) VALUES
    ('pre_44_tickets', v_pre_t::TEXT),
    ('pre_44_messages', v_pre_m::TEXT),
    ('pre_44_history', v_pre_h::TEXT),
    ('pre_44_audit', v_pre_aud::TEXT)
  ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.sandbox_fail_on_history_insert()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.note LIKE '%INDUCE_SANDBOX_ROLLBACK%' OR EXISTS (
    SELECT 1 FROM public.support_tickets t WHERE t.id = NEW.ticket_id AND t.idempotency_key = 'idem_rollback_test_001'
  ) THEN
    RAISE EXCEPTION 'SANDBOX_CONTROLLED_MID_TX_FAILURE' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sandbox_fail_history
  BEFORE INSERT ON public.support_status_history
  FOR EACH ROW EXECUTE FUNCTION pg_temp.sandbox_fail_on_history_insert();

SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_context('11111111-1111-4111-8111-111111111111'::UUID);
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.create_support_ticket_atomic(
      'PROBLEMAS_TECNICOS', 'Prueba rollback intermedio',
      'Descripción para provocar fallo controlado en support_status_history.',
      'idem_rollback_test_001', NULL, NULL
    );
    RAISE EXCEPTION 'FALLO #44 (no falló en paso intermedio)';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM IS DISTINCT FROM 'SANDBOX_CONTROLLED_MID_TX_FAILURE' THEN
      RAISE EXCEPTION 'FALLO #44 (error inesperado: %)', SQLERRM;
    END IF;
  END;
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();

DROP TRIGGER trg_sandbox_fail_history ON public.support_status_history;

DO $$
DECLARE
  v_pre_t INT; v_pre_m INT; v_pre_h INT; v_pre_aud INT;
  v_post_t INT; v_post_m INT; v_post_h INT; v_post_aud INT;
  v_cnt_t INT; v_cnt_m INT; v_cnt_h INT;
BEGIN
  SELECT v::INT INTO v_pre_t FROM pg_temp.test_state WHERE k = 'pre_44_tickets';
  SELECT v::INT INTO v_pre_m FROM pg_temp.test_state WHERE k = 'pre_44_messages';
  SELECT v::INT INTO v_pre_h FROM pg_temp.test_state WHERE k = 'pre_44_history';
  SELECT v::INT INTO v_pre_aud FROM pg_temp.test_state WHERE k = 'pre_44_audit';

  SELECT COUNT(*) INTO v_post_t FROM public.support_tickets;
  SELECT COUNT(*) INTO v_post_m FROM public.support_messages;
  SELECT COUNT(*) INTO v_post_h FROM public.support_status_history;
  SELECT COUNT(*) INTO v_post_aud FROM public.bitacora_auditoria_udi;

  SELECT COUNT(*) INTO v_cnt_t FROM public.support_tickets WHERE idempotency_key = 'idem_rollback_test_001';
  SELECT COUNT(*) INTO v_cnt_m FROM public.support_messages m WHERE NOT EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = m.ticket_id);
  SELECT COUNT(*) INTO v_cnt_h FROM public.support_status_history h WHERE NOT EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = h.ticket_id);

  IF v_cnt_t IS DISTINCT FROM 0 OR v_cnt_m IS DISTINCT FROM 0 OR v_cnt_h IS DISTINCT FROM 0
     OR v_post_t IS DISTINCT FROM v_pre_t
     OR v_post_m IS DISTINCT FROM v_pre_m
     OR v_post_h IS DISTINCT FROM v_pre_h
     OR v_post_aud IS DISTINCT FROM v_pre_aud THEN
    RAISE EXCEPTION 'FALLO #44: efectos secundarios persistidos tras rollback (t:%->%, m:%->%, h:%->%, aud:%->%)',
      v_pre_t, v_post_t, v_pre_m, v_post_m, v_pre_h, v_post_h, v_pre_aud, v_post_aud;
  END IF;
  RAISE NOTICE 'PASS #44';
  RAISE NOTICE 'PASS EXTRA-C08-ATOMIC-ROLLBACK';
END;
$$;

-- ============================================================================
-- BLOQUE 5: CRITERIOS #20, #22 (REINTENTO REAL CON SECUENCIA TEMP), #34, #43, #45–#48
-- ============================================================================
-- ST-F01: Secuencia temporal no transaccional (nextval sobrevive rollback de subtransacción y desaparece con el ROLLBACK final)
CREATE TEMP SEQUENCE pg_temp.folio_retry_seq START WITH 1 INCREMENT BY 1;
GRANT USAGE, SELECT ON SEQUENCE pg_temp.folio_retry_seq TO anon;

CREATE OR REPLACE FUNCTION pg_temp.sandbox_induce_folio_collision()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_att BIGINT;
BEGIN
  IF NEW.numero_referencia_pago = 'REF-FOLIO-RETRY-22' THEN
    v_att := pg_catalog.nextval('pg_temp.folio_retry_seq');
    IF v_att <= 2 THEN
      RAISE EXCEPTION 'SANDBOX_SIMULATED_FOLIO_COLLISION_%', v_att
        USING ERRCODE = '23505', CONSTRAINT = 'solicitudes_preregistro_folio_key';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sandbox_folio_collision
  BEFORE INSERT ON public.solicitudes_preregistro
  FOR EACH ROW EXECUTE FUNCTION pg_temp.sandbox_induce_folio_collision();

SET LOCAL ROLE anon;
DO $$
DECLARE v_retry_res RECORD;
BEGIN
  IF CURRENT_USER IS DISTINCT FROM 'anon' OR auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (#22)'; END IF;
  SELECT * INTO v_retry_res FROM public.submit_preregistration_atomic(
    'Prueba Reintento Folio', 'EXTERNO', 'EXT-RTY990101X01', 'RTYX990101X01', NULL,
    'retry.folio@example.invalid', '5599001133', 'Público Externo / Otra Institución',
    'cur-syn-ing-2', 'Mar-Jue 11:00-13:00', 'REF-FOLIO-RETRY-22', 'archivo-local://rty.pdf', NULL
  );
  IF NOT FOUND OR v_retry_res.folio IS NULL OR v_retry_res.folio !~ '^SISAE-CELEX-[0-9]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' THEN
    RAISE EXCEPTION 'FALLO #22 (reintento no produjo folio válido)';
  END IF;
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();
DROP TRIGGER trg_sandbox_folio_collision ON public.solicitudes_preregistro;

DO $$
DECLARE
  v_expected_tables TEXT[] := ARRAY[
    'alumnos_celex','profesores_celex','cursos_idiomas_celex','solicitudes_preregistro',
    'inscripciones_acreditadas','bitacora_auditoria_udi','celex_user_roles',
    'support_tickets','support_messages','support_status_history'
  ];
  v_restricted_inscr_cols TEXT[] := ARRAY[
    'mt_calificacion','fn_calificacion','calificacion_final','calificacion_final_exacta',
    'calificacion_primer_ordinario','calificacion_segundo_ordinario','calificacion_actividades',
    'calificacion_o_constancia','observaciones_docente'
  ];
  v_tbl TEXT; v_col TEXT; v_cnt INT; v_bad TEXT := ''; v_attempts BIGINT; v_constraint TEXT;
BEGIN
  -- [CRITERIO #22] ST-F01: nextval demuestra 2 colisiones 23505 y éxito en intento 3 + UNIQUE real de folio
  SELECT last_value INTO v_attempts FROM pg_temp.folio_retry_seq;
  IF NOT FOUND OR v_attempts IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'FALLO #22 (se esperaban 3 intentos con 2 colisiones simuladas, registrados: %)', v_attempts;
  END IF;
  DROP SEQUENCE pg_temp.folio_retry_seq;

  BEGIN
    INSERT INTO public.solicitudes_preregistro (
      id, folio, aspirante_nombre, tipo_aspirante, identificador, rfc, correo, telefono,
      carrera, curso_id, curso_nombre, idioma, nivel, modalidad, horario_deseado, numero_referencia_pago, monto_pago, fecha_registro
    ) VALUES (
      'req-syn-folio-col', 'SISAE-CELEX-2026-SYN001', 'Colisión Folio', 'EXTERNO', 'EXT-COL', 'COLX990101X01',
      'col@example.invalid', '5500000001', 'Ext', 'cur-syn-ing-2', 'Inglés', 'Inglés', 'Básico', 'Regular',
      'Mar-Jue 11:00-13:00', 'REF-COL-1', 1450.00, '2026-02-05'
    );
    RAISE EXCEPTION 'FALLO #22 (UNIQUE folio ausente)';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'solicitudes_preregistro_folio_key' THEN
      RAISE EXCEPTION 'FALLO #22 (constraint inesperada: %)', v_constraint;
    END IF;
  END;
  RAISE NOTICE 'PASS #22';

  -- [CRITERIO #34] Concurrencia real delegada explícitamente al arnés multi-sesión
  RAISE NOTICE 'DELEGATED #34 (validado con sesiones independientes en run_concurrency_tests_local.mjs)';

  -- [CRITERIO #20] Existencia exacta de las 10 tablas + RLS habilitado en todas
  SELECT COUNT(*) INTO v_cnt FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = ANY(v_expected_tables);
  IF v_cnt IS DISTINCT FROM 10 THEN RAISE EXCEPTION 'FALLO #20: faltan tablas esperadas (%)', v_cnt; END IF;

  SELECT COUNT(*) INTO v_cnt FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = ANY(v_expected_tables) AND rowsecurity IS DISTINCT FROM TRUE;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #20: % tablas sin RLS', v_cnt; END IF;
  RAISE NOTICE 'PASS #20';

  -- [CRITERIO #45] ST-04: Auditoría exhaustiva de privilegios efectivos (PUBLIC, anon, authenticated, columnas privadas, CREATE, EXECUTE, BYPASSRLS)
  FOREACH v_tbl IN ARRAY v_expected_tables LOOP
    IF pg_catalog.has_table_privilege('public', 'public.' || v_tbl, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR pg_catalog.has_table_privilege('anon', 'public.' || v_tbl, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR pg_catalog.has_table_privilege('authenticated', 'public.' || v_tbl, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
      v_bad := v_bad || v_tbl || ' ';
    END IF;
  END LOOP;
  IF v_bad <> '' THEN RAISE EXCEPTION 'FALLO #45: privilegios indebidos en %', v_bad; END IF;

  IF pg_catalog.has_column_privilege('public', 'public.profesores_celex', 'correo', 'SELECT')
     OR pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'correo', 'SELECT')
     OR pg_catalog.has_column_privilege('authenticated', 'public.profesores_celex', 'correo', 'SELECT')
     OR pg_catalog.has_column_privilege('public', 'public.profesores_celex', 'telefono', 'SELECT')
     OR pg_catalog.has_column_privilege('anon', 'public.profesores_celex', 'telefono', 'SELECT')
     OR pg_catalog.has_column_privilege('authenticated', 'public.profesores_celex', 'telefono', 'SELECT') THEN
    RAISE EXCEPTION 'FALLO #45: correo o telefono de profesores_celex expuestos';
  END IF;

  IF pg_catalog.has_schema_privilege('public', 'public', 'CREATE')
     OR pg_catalog.has_schema_privilege('anon', 'public', 'CREATE')
     OR pg_catalog.has_schema_privilege('authenticated', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'FALLO #45: PUBLIC, anon o authenticated tienen CREATE en schema public';
  END IF;

  IF pg_catalog.has_function_privilege('public', 'public._insert_server_audit_log(character varying,character varying,character varying,text,character varying,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._insert_server_audit_log(character varying,character varying,character varying,text,character varying,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public._insert_server_audit_log(character varying,character varying,character varying,text,character varying,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.admin_import_authorized_local_support_ticket(character varying,character varying,character varying,character varying,character varying,character varying,character varying,timestamp with time zone,timestamp with time zone,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.admin_import_authorized_local_support_ticket(character varying,character varying,character varying,character varying,character varying,character varying,character varying,timestamp with time zone,timestamp with time zone,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.admin_import_authorized_local_support_ticket(character varying,character varying,character varying,character varying,character varying,character varying,character varying,timestamp with time zone,timestamp with time zone,character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public._protect_support_ticket_import_metadata()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public._protect_support_ticket_import_metadata()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public._protect_support_ticket_import_metadata()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('public', 'public.is_own_verified_preregistration(character varying)', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.is_own_verified_preregistration(character varying)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALLO #45: funciones internas/administrativas ejecutables por cliente no autorizado';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated') AND rolbypassrls = TRUE) THEN
    RAISE EXCEPTION 'FALLO #45: anon o authenticated tiene BYPASSRLS';
  END IF;
  RAISE NOTICE 'PASS #45';

  -- [CRITERIO #46] search_path exacto 'search_path=pg_catalog, public, pg_temp' en TODAS las SECURITY DEFINER en public
  SELECT COUNT(*) INTO v_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef = TRUE
    AND (p.proconfig IS NULL OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY(p.proconfig)));
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO #46: % funciones SECURITY DEFINER sin search_path exacto', v_cnt; END IF;
  RAISE NOTICE 'PASS #46';

  -- [CRITERIO #43] ST-12: Verificación ampliada de restricciones críticas exactas en catálogo PostgreSQL
  SELECT COUNT(*) INTO v_cnt FROM pg_catalog.pg_constraint
  WHERE (conrelid = 'public.celex_user_roles'::regclass AND conname IN ('chk_celex_user_roles_valid_role', 'chk_celex_user_roles_exclusive_link'))
     OR (conrelid = 'public.support_tickets'::regclass AND conname IN ('uq_support_tickets_student_idempotency', 'chk_support_tickets_folio_format', 'chk_support_tickets_category', 'chk_support_tickets_status', 'chk_support_tickets_dates_order'))
     OR (conrelid = 'public.support_messages'::regclass AND conname IN ('chk_support_messages_role', 'uq_support_messages_ticket_idempotency'))
     OR (conrelid = 'public.support_status_history'::regclass AND conname IN ('chk_support_history_from_status', 'chk_support_history_to_status'))
     OR (conrelid = 'public.inscripciones_acreditadas'::regclass AND conname IN ('chk_inscripciones_eval_mode', 'chk_inscripciones_eval_bounds'))
     OR (conrelid = 'public.bitacora_auditoria_udi'::regclass AND conname = 'chk_bitacora_origen_evento');
  IF v_cnt IS DISTINCT FROM 14 THEN
    RAISE EXCEPTION 'FALLO #43: esperadas 14 restricciones críticas exactas, encontradas %', v_cnt;
  END IF;
  SELECT COUNT(*) INTO v_cnt FROM pg_catalog.pg_constraint
  WHERE conrelid = 'public.support_tickets'::regclass
    AND conname = 'uq_support_tickets_student_idempotency'
    AND pg_catalog.pg_get_constraintdef(oid) = 'UNIQUE (student_id, idempotency_key)';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO #43 (definición uq_support_tickets_student_idempotency)'; END IF;
  RAISE NOTICE 'PASS #43';

  -- [CRITERIO #47] password_hash sigue existiendo pero bloqueado a PUBLIC, anon y authenticated
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='alumnos_celex' AND column_name='password_hash')
     OR pg_catalog.has_column_privilege('public','public.alumnos_celex','password_hash','SELECT')
     OR pg_catalog.has_column_privilege('anon','public.alumnos_celex','password_hash','SELECT')
     OR pg_catalog.has_column_privilege('authenticated','public.alumnos_celex','password_hash','SELECT') THEN
    RAISE EXCEPTION 'FALLO #47';
  END IF;
  RAISE NOTICE 'PASS #47';

  -- [CRITERIO #48] ST-15: Verificación de privilegios efectivos finales por columna en inscripciones_acreditadas
  -- (Complementa —sin sustituir— el análisis estático del orden transaccional BEGIN; REVOKE ALL; ENABLE RLS; ADD COLUMN; COMMIT)
  FOREACH v_col IN ARRAY v_restricted_inscr_cols LOOP
    IF pg_catalog.has_column_privilege('public', 'public.inscripciones_acreditadas', v_col, 'SELECT')
       OR pg_catalog.has_column_privilege('anon', 'public.inscripciones_acreditadas', v_col, 'SELECT')
       OR pg_catalog.has_column_privilege('authenticated', 'public.inscripciones_acreditadas', v_col, 'SELECT') THEN
      RAISE EXCEPTION 'FALLO #48: columna restringida expuesta: %', v_col;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS #48';
END;
$$;

-- ============================================================================
-- BLOQUE 6: PRUEBAS DE REGRESIÓN FOCALIZADAS DE MIGRACIÓN 03 (M03-R01 a M03-R07)
-- Separadas estrictamente de los 48 criterios originales (no los sustituyen).
-- Limpieza garantizada por el ROLLBACK de la transacción contenedora.
-- ============================================================================
DO $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Bloque 6): auth.uid() no es NULL'; END IF;

  -- Cursos temporales exclusivos de la transacción ROLLBACK para fronteras M03-R04
  INSERT INTO public.cursos_idiomas_celex (
    id, nombre, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
    cupo_maximo, cupo_ocupado, salon, dias_json, hora_inicio, hora_fin, turno, costo_interno, costo_externo, activa
  ) VALUES
    ('cur-syn-m03-ref4',  'Curso Sintético Ref 4 M03',  'Inglés', 'Intermedio', 'I1', 'Regular',
     'prof-syn-01', 'Docente Sintético Uno', 20, 0, 'Aula S-401', '["Lunes"]'::jsonb, '10:00', '12:00', 'Matutino', 850.00, 1450.00, TRUE),
    ('cur-syn-m03-ref50', 'Curso Sintético Ref 50 M03', 'Inglés', 'Intermedio', 'I2', 'Regular',
     'prof-syn-01', 'Docente Sintético Uno', 20, 0, 'Aula S-402', '["Martes"]'::jsonb, '10:00', '12:00', 'Matutino', 850.00, 1450.00, TRUE);

  -- M03-R01: Evaluaciones con esquema NULL, versión NULL, esquema desconocido y LEGACY con etiqueta V1
  INSERT INTO public.inscripciones_acreditadas (
    id, folio, alumno_id, alumno_boleta, alumno_rfc, alumno_nombre, alumno_tipo, alumno_carrera,
    curso_id, curso_nombre, idioma, nivel, grupo, profesor_id, profesor_nombre, horario_texto, salon,
    estado, calificacion_publicada, eval_record_mode, mt_publicada, fn_publicada,
    mt_calificacion, fn_calificacion, calificacion_final_exacta, esquema_eval_id, esquema_eval_version,
    observaciones_docente, referencia_bancaria_validada, monto_pagado
  ) VALUES
    ('enr-m03-null-id',  'SISAE-CELEX-2026-M03001', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'GM-1', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', TRUE, 'MODERN_EXPLICIT', TRUE, TRUE, 95, 95, NULL, NULL, '1.0.0', 'No debe verse', 'REF-M03-1', 850.00),
    ('enr-m03-null-ver', 'SISAE-CELEX-2026-M03002', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'GM-2', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', TRUE, 'MODERN_EXPLICIT', TRUE, TRUE, 90, 90, NULL, 'CELEX_EVAL_2026_V1', NULL, 'No debe verse', 'REF-M03-2', 850.00),
    ('enr-m03-unk-id',   'SISAE-CELEX-2026-M03003', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'GM-3', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'EN_CURSO', TRUE, 'MODERN_EXPLICIT', TRUE, TRUE, 88, 92, NULL, 'OTRO_ESQUEMA', '1.0.0', 'No debe verse', 'REF-M03-3', 850.00),
    ('enr-m03-leg-v1',   'SISAE-CELEX-2026-M03004', 'alu-syn-001', '2099000001', 'SYNA010101A01', 'Alumno Sintético Uno', 'INTERNO_IPN', 'Ingeniería en Informática',
     'cur-syn-ing-1', 'Inglés Básico 1 Sintético', 'Inglés', 'Básico', 'GM-4', 'prof-syn-01', 'Docente Sintético Uno', 'Lun-Mie 09:00-11:00', 'Aula S-101',
     'ACREDITADO', TRUE, 'LEGACY_HISTORICAL', TRUE, TRUE, 9, 10, NULL, 'CELEX_EVAL_2026_V1', '1.0.0', 'Histórica', 'REF-M03-4', 850.00);

  -- M03-R02 / M03-R03 / M03-R04: Solicitudes sintéticas de propiedad y fronteras
  INSERT INTO public.solicitudes_preregistro (
    id, folio, alumno_id, aspirante_nombre, tipo_aspirante, identificador, rfc, correo, telefono,
    carrera, curso_id, curso_nombre, idioma, nivel, modalidad, horario_deseado,
    numero_referencia_pago, monto_pago, comprobante_pago_url, fecha_registro, estado
  ) VALUES
    ('req-m03-explicit-other', 'SISAE-CELEX-2026-M03A01', 'alu-syn-002', 'Ajena con boleta spoofeada', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.02@example.invalid', '5510000002', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-M03-A1', 850.00, 'archivo-local://a1.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-null-owner',     'SISAE-CELEX-2026-M03A02', NULL, 'Sin alumno_id texto alu-01', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-M03-A2', 850.00, 'archivo-local://a2.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-null-empty',     'SISAE-CELEX-2026-M03A03', NULL, 'Sin alumno_id vacío', 'EXTERNO', '   ', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ext', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-M03-A3', 1450.00, 'archivo-local://a3.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-null-ambig',     'SISAE-CELEX-2026-M03A06', NULL, 'Sin alumno_id ambiguo boleta/RFC', 'INTERNO_IPN', '2099000001', 'SYNB020202B02',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-M03-A6', 850.00, 'archivo-local://a6.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-null-estado',    'SISAE-CELEX-2026-M03A04', 'alu-syn-001', 'Propia estado NULL', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-M03-A4', 850.00, 'archivo-local://a4.pdf', '2026-02-05', NULL),
    ('req-m03-ref-corr50',     'SISAE-CELEX-2026-M03A05', 'alu-syn-001', 'Propia pruebas M03-R04 (50)', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-ORIG-M04', 850.00, 'archivo-local://a5.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-ref-corr4',      'SISAE-CELEX-2026-M03A07', 'alu-syn-001', 'Propia pruebas M03-R04 (4)', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-ORIG-M07', 850.00, 'archivo-local://a7.pdf', '2026-02-05', 'REQUIERE_CORRECCION'),
    ('req-m03-ref-nullkeep',   'SISAE-CELEX-2026-M03A08', 'alu-syn-001', 'Propia ref NULL conserva', 'INTERNO_IPN', '2099000001', 'SYNA010101A01',
     'alu.syn.01@example.invalid', '5510000001', 'Ing', 'cur-syn-ing-2', 'Inglés Básico 2', 'Inglés', 'Básico', 'Regular', 'Mar-Jue', 'REF-KEEP-008', 850.00, 'archivo-local://a8.pdf', '2026-02-05', 'REQUIERE_CORRECCION');
END;
$$;

-- [M03-R01, M03-R02, M03-R03, M03-R04, M03-R06 como ALUMNO alu-syn-001]
SET LOCAL ROLE authenticated;
SELECT pg_temp.set_jwt_context('11111111-1111-4111-8111-111111111111'::UUID);
DO $$
DECLARE
  v_row RECORD;
  v_cnt INT;
  v_ref50 TEXT := pg_catalog.repeat('R', 50);
  v_ref51 TEXT := pg_catalog.repeat('R', 51);
  v_corr RECORD;
  v_prereg RECORD;
  v_kept_ref VARCHAR(50);
BEGIN
  IF auth.uid() IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::UUID THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (Bloque 6 Alumno 1)';
  END IF;

  -- [M03-R01] NULL en esquema_eval_id, NULL en esquema_eval_version, esquema desconocido y LEGACY -> ESQUEMA_DESCONOCIDO sin notas
  FOR v_row IN
    SELECT * FROM public.get_own_student_published_evaluations()
    WHERE enrollment_id IN ('enr-m03-null-id', 'enr-m03-null-ver', 'enr-m03-unk-id', 'enr-m03-leg-v1')
  LOOP
    IF v_row.estado_evaluacion IS DISTINCT FROM 'ESQUEMA_DESCONOCIDO'
       OR v_row.mt_score IS NOT NULL OR v_row.fn_score IS NOT NULL
       OR v_row.final_score IS NOT NULL OR v_row.acreditado IS NOT NULL
       OR v_row.observaciones_docente IS NOT NULL THEN
      RAISE EXCEPTION 'FALLO M03-R01 en %: estado=%, mt=%, fn=%', v_row.enrollment_id, v_row.estado_evaluacion, v_row.mt_score, v_row.fn_score;
    END IF;
  END LOOP;
  SELECT COUNT(*) INTO v_cnt FROM public.get_own_student_published_evaluations()
  WHERE enrollment_id IN ('enr-m03-null-id', 'enr-m03-null-ver', 'enr-m03-unk-id', 'enr-m03-leg-v1');
  IF v_cnt IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'FALLO M03-R01 (cardinalidad %)', v_cnt; END IF;
  RAISE NOTICE 'PASS M03-R01';

  -- [M03-R02] ST-13: Propia explícita accesible; ajena explícita y alumno_id NULL (vacío/ambiguo/no verificado) denegadas en SELECT, resubmit y soporte
  SELECT COUNT(*) INTO v_cnt FROM public.solicitudes_preregistro WHERE id = 'req-syn-01-rev';
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLO M03-R02 (solicitud propia explícita no visible)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.solicitudes_preregistro
  WHERE id IN ('req-m03-explicit-other', 'req-m03-null-owner', 'req-m03-null-empty', 'req-m03-null-ambig');
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO M03-R02 (SELECT vio % filas no autorizadas)', v_cnt; END IF;

  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-explicit-other', 'REF-NEW-1', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R02 (resubmit explicit-other)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-null-owner', 'REF-NEW-2', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R02 (resubmit null-owner)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-null-ambig', 'REF-NEW-3', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R02 (resubmit null-ambig)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('PAGOS_DOCUMENTOS', 'Ticket null owner', 'Descripción suficientemente larga para prueba M03-R02.', 'idem_m03_r02_null', 'req-m03-null-owner', NULL); RAISE EXCEPTION 'FALLO M03-R02 (soporte null-owner)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('PAGOS_DOCUMENTOS', 'Ticket null ambig', 'Descripción suficientemente larga para prueba M03-R02.', 'idem_m03_r02_ambig', 'req-m03-null-ambig', NULL); RAISE EXCEPTION 'FALLO M03-R02 (soporte null-ambig)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM public.create_support_ticket_atomic('PAGOS_DOCUMENTOS', 'Ticket explicit other', 'Descripción suficientemente larga para prueba M03-R02.', 'idem_m03_r02_other', 'req-m03-explicit-other', NULL); RAISE EXCEPTION 'FALLO M03-R02 (soporte explicit-other)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS M03-R02';

  -- [M03-R03] Fail-closed frente a NULL (is_own_verified_preregistration(NULL)=FALSE y estado NULL rechazado con 42501)
  IF public.is_own_verified_preregistration(NULL) IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'FALLO M03-R03 (NULL devolvió valor distinto de FALSE)';
  END IF;
  IF public.is_own_verified_preregistration('') IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'FALLO M03-R03 (vacío devolvió valor distinto de FALSE)';
  END IF;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-null-estado', 'REF-NULL-EST', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R03 (estado NULL autorizado)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS M03-R03';

  -- [M03-R04] ST-13: Fronteras 4..50 chars, NULL, '', '   ', 3 chars, 51 chars, charset inválido en submit y resubmit (sin 22001)
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', '', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R04 (cadena vacía resubmit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', '   ', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R04 (espacios resubmit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', 'ABC', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R04 (3 chars resubmit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', v_ref51, NULL, NULL); RAISE EXCEPTION 'FALLO M03-R04 (51 chars resubmit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', 'REF$1234!;', NULL, NULL); RAISE EXCEPTION 'FALLO M03-R04 (charset resubmit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  BEGIN PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref4',NULL,NULL); RAISE EXCEPTION 'FALLO M03-R04 (NULL submit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref4',NULL,''); RAISE EXCEPTION 'FALLO M03-R04 (vacío submit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref4',NULL,v_ref51); RAISE EXCEPTION 'FALLO M03-R04 (51 chars submit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM * FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref4',NULL,'REF$BAD!@'); RAISE EXCEPTION 'FALLO M03-R04 (charset submit)';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- Positivos frontera: 50 chars y 4 chars exactos en resubmit y submit + NULL ref en resubmit conserva referencia previa
  SELECT * INTO v_corr FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr50', v_ref50, NULL, NULL);
  IF NOT FOUND OR v_corr.estado IS DISTINCT FROM 'EN_REVISION' THEN RAISE EXCEPTION 'FALLO M03-R04 (50 chars resubmit)'; END IF;
  SELECT * INTO v_corr FROM public.resubmit_own_preregistration_voucher('req-m03-ref-corr4', 'WXYZ', NULL, NULL);
  IF NOT FOUND OR v_corr.estado IS DISTINCT FROM 'EN_REVISION' THEN RAISE EXCEPTION 'FALLO M03-R04 (4 chars resubmit)'; END IF;
  SELECT * INTO v_corr FROM public.resubmit_own_preregistration_voucher('req-m03-ref-nullkeep', NULL, 'archivo-local://a8-new.pdf', NULL);
  SELECT numero_referencia_pago INTO v_kept_ref FROM public.solicitudes_preregistro WHERE id = 'req-m03-ref-nullkeep';
  IF NOT FOUND OR v_corr.estado IS DISTINCT FROM 'EN_REVISION' OR v_kept_ref IS DISTINCT FROM 'REF-KEEP-008' THEN
    RAISE EXCEPTION 'FALLO M03-R04 (NULL ref en resubmit no conservó referencia previa)';
  END IF;
  SELECT * INTO v_prereg FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref4',NULL,'ABCD');
  IF NOT FOUND OR v_prereg.estado IS DISTINCT FROM 'EN_REVISION' THEN RAISE EXCEPTION 'FALLO M03-R04 (4 chars submit)'; END IF;
  SELECT * INTO v_prereg FROM public.submit_preregistration_atomic('X','INTERNO_IPN','2099000001','SYNA010101A01',NULL,'a@example.invalid','5510000001','Ing','cur-syn-m03-ref50',NULL,v_ref50);
  IF NOT FOUND OR v_prereg.estado IS DISTINCT FROM 'EN_REVISION' THEN RAISE EXCEPTION 'FALLO M03-R04 (50 chars submit)'; END IF;
  RAISE NOTICE 'PASS M03-R04';

  -- [M03-R06 parte ALUMNO] ST-13: calificacion_o_constancia bloqueada, observaciones ocultas en PENDIENTE/PARCIAL/DESCONOCIDO/INCONSISTENTE, sin filas de otro alumno
  BEGIN EXECUTE 'SELECT calificacion_o_constancia FROM public.inscripciones_acreditadas LIMIT 1'; RAISE EXCEPTION 'FALLO M03-R06 (calificacion_o_constancia expuesta)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT COUNT(*) INTO v_cnt FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-syn-02';
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO M03-R06 (evaluación ajena visible)'; END IF;
  FOR v_row IN
    SELECT * FROM public.get_own_student_published_evaluations()
    WHERE enrollment_id IN ('enr-c03-none', 'enr-c03-override', 'enr-c03-mt', 'enr-c03-fn', 'enr-c03-hist', 'enr-c03-incons')
  LOOP
    IF v_row.observaciones_docente IS NOT NULL THEN
      RAISE EXCEPTION 'FALLO M03-R06 (observaciones filtradas en %)', v_row.enrollment_id;
    END IF;
  END LOOP;
  SELECT * INTO v_row FROM public.get_own_student_published_evaluations() WHERE enrollment_id = 'enr-c03-zero';
  IF NOT FOUND OR v_row.observaciones_docente IS DISTINCT FROM 'Cero real' THEN RAISE EXCEPTION 'FALLO M03-R06 (observaciones válidas en NO_ACREDITADO)'; END IF;
END;
$$;

-- [M03-R06 parte DOCENTE] Docente NO lee directamente inscripciones_acreditadas (RFC/CURP/montos/referencias), solo vía get_teacher_course_students (sin CANCELADO)
SELECT pg_temp.set_jwt_context('44444444-4444-4444-8444-444444444444'::UUID);
DO $$
DECLARE v_cnt INT;
BEGIN
  IF auth.uid() IS DISTINCT FROM '44444444-4444-4444-8444-444444444444'::UUID THEN RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (M03-R06 Docente)'; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.inscripciones_acreditadas;
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO M03-R06 (docente leyó % filas directas con datos financieros)', v_cnt; END IF;
  SELECT COUNT(*) INTO v_cnt FROM public.get_teacher_course_students('cur-syn-ing-1') WHERE estado = 'CANCELADO';
  IF v_cnt IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'FALLO M03-R06 (docente vio inscripciones CANCELADO)'; END IF;
  RAISE NOTICE 'PASS M03-R06';
END;
$$;
RESET ROLE;
SELECT pg_temp.clear_jwt_context();

-- [M03-R05 & M03-R07] ST-02, ST-11, ST-14, C01: Inmutabilidad de original_updated_at, idempotencia completa y auditoría exacta
DO $$
DECLARE
  v_imp public.support_tickets;
  v_aud RECORD;
  v_after RECORD;
  v_cnt_m INT;
  v_cnt_h INT;
  v_expected_actor TEXT;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'PRECONDICIÓN FALLIDA (M03-R05/R07): auth.uid() debe ser NULL';
  END IF;

  -- Simular avance legítimo del ciclo de vida del ticket importado 'sop_syn_imp_ok' (sin tocar original_updated_at)
  UPDATE public.support_tickets
  SET status = 'EN_ATENCION', updated_at = '2026-12-01T21:00:00Z'::TIMESTAMPTZ
  WHERE id = 'sop_syn_imp_ok';

  -- ST-11 / C04: Intentar alterar original_updated_at o import_source debe ser rechazado por el trigger de inmutabilidad (42501)
  BEGIN
    UPDATE public.support_tickets SET original_updated_at = '2026-12-01T22:00:00Z'::TIMESTAMPTZ WHERE id = 'sop_syn_imp_ok';
    RAISE EXCEPTION 'FALLO M03-R05 (original_updated_at fue modificado)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.support_tickets SET import_source = 'ALTERADO' WHERE id = 'sop_syn_imp_ok';
    RAISE EXCEPTION 'FALLO M03-R05 (import_source fue modificado)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Reintento idempotente con los 9 atributos originales exactos -> devuelve el ticket SIN alterar status, updated_at, original_updated_at, mensajes ni historial
  SELECT * INTO v_imp FROM public.admin_import_authorized_local_support_ticket(
    'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
    'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
    '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
    'AUTHORIZED_SANDBOX_TEST_IMPORT'
  );
  IF NOT FOUND OR v_imp.status IS DISTINCT FROM 'EN_ATENCION'
     OR v_imp.updated_at IS DISTINCT FROM '2026-12-01T21:00:00Z'::TIMESTAMPTZ
     OR v_imp.original_updated_at IS DISTINCT FROM '2026-12-01T18:30:00Z'::TIMESTAMPTZ THEN
    RAISE EXCEPTION 'FALLO M03-R05 (reintento idempotente alteró estado o fechas)';
  END IF;

  -- Conflictos: created_at (23505), original_updated_at (23505), import_source (23505), propietario (42501)
  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:05:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO M03-R05 (conflicto created_at)';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:45:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO M03-R05 (conflicto original_updated_at)';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-001', '2099000001', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'OTRA_PROCEDENCIA'
    );
    RAISE EXCEPTION 'FALLO M03-R05 (conflicto import_source)';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  BEGIN
    PERFORM * FROM public.admin_import_authorized_local_support_ticket(
      'alu-syn-002', '2099000002', 'sop_syn_imp_ok', 'SISAE-SOP-2026-880003',
      'PROBLEMAS_TECNICOS', 'Import válido', 'Descripción suficientemente larga para prueba válida.',
      '2026-12-01T18:00:00Z'::TIMESTAMPTZ, '2026-12-01T18:30:00Z'::TIMESTAMPTZ,
      'AUTHORIZED_SANDBOX_TEST_IMPORT'
    );
    RAISE EXCEPTION 'FALLO M03-R05 (conflicto propietario)';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- ST-F04: Verificar FOUND inmediatamente después de SELECT INTO v_after (antes de los COUNT)
  SELECT status, updated_at, original_updated_at, import_source INTO v_after FROM public.support_tickets WHERE id = 'sop_syn_imp_ok';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FALLO M03-R05 (ticket sop_syn_imp_ok no encontrado)';
  END IF;
  SELECT COUNT(*) INTO v_cnt_m FROM public.support_messages WHERE ticket_id = 'sop_syn_imp_ok';
  SELECT COUNT(*) INTO v_cnt_h FROM public.support_status_history WHERE ticket_id = 'sop_syn_imp_ok';
  IF v_after.status IS DISTINCT FROM 'EN_ATENCION'
     OR v_after.updated_at IS DISTINCT FROM '2026-12-01T21:00:00Z'::TIMESTAMPTZ
     OR v_after.original_updated_at IS DISTINCT FROM '2026-12-01T18:30:00Z'::TIMESTAMPTZ
     OR v_after.import_source IS DISTINCT FROM 'AUTHORIZED_SANDBOX_TEST_IMPORT'
     OR v_cnt_m IS DISTINCT FROM 1
     OR v_cnt_h IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FALLO M03-R05 (registro o hijos alterados tras conflictos)';
  END IF;
  RAISE NOTICE 'PASS M03-R05';

  -- [M03-R07] C01 & ST-14: Valores no nulos, identidad exacta del actor (SESSION_USER / CURRENT_USER), origen SERVER_VERIFIED y auth_user_id IS NULL
  v_expected_actor := 'db_session:' || SESSION_USER || ' | definer_user:' || CURRENT_USER;

  SELECT * INTO v_aud
  FROM public.bitacora_auditoria_udi
  WHERE accion = 'SUPPORT_TICKET_AUTHORIZED_IMPORT'
    AND detalles LIKE '%folio=SISAE-SOP-2026-880003%'
  ORDER BY timestamp DESC LIMIT 1;

  IF NOT FOUND
     OR v_aud.id IS NULL
     OR v_aud.usuario IS NULL
     OR v_aud.rol IS NULL
     OR v_aud.detalles IS NULL
     OR v_aud.auth_user_id IS NOT NULL
     OR v_aud.origen_evento IS DISTINCT FROM 'SERVER_VERIFIED'
     OR v_aud.usuario IS DISTINCT FROM v_expected_actor
     OR v_aud.usuario = 'alu-syn-001'
     OR v_aud.rol IS DISTINCT FROM 'DB_ADMIN'
     OR v_aud.detalles NOT LIKE '%actor_role=DB_ADMIN%'
     OR v_aud.detalles NOT LIKE '%auth_uid=NULL%'
     OR v_aud.detalles NOT LIKE ('%session_user=' || SESSION_USER || '%')
     OR v_aud.detalles NOT LIKE ('%current_user=' || CURRENT_USER || '%')
     OR v_aud.detalles NOT LIKE '%student_id=alu-syn-001%'
     OR v_aud.detalles NOT LIKE '%import_source=AUTHORIZED_SANDBOX_TEST_IMPORT%' THEN
    RAISE EXCEPTION 'FALLO M03-R07: auditoría inválida (usuario=%, esperado=%, rol=%, auth_uid=%, detalles=%)',
      v_aud.usuario, v_expected_actor, v_aud.rol, v_aud.auth_user_id, v_aud.detalles;
  END IF;
  RAISE NOTICE 'PASS M03-R07';
END;
$$;

ROLLBACK;
