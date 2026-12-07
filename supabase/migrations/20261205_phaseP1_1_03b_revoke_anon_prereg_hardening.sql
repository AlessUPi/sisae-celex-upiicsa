-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (PASO 3B CORRECTIVO): REVOCACIÓN DE EXECUTE A ANON EN PRERREGISTRO
-- ============================================================================
-- OBJETIVO:
--   Alinear public.submit_preregistration_atomic(...) con el requisito vigente
--   de autenticación obligatoria para realizar prerregistros, revocando EXECUTE
--   a PUBLIC y anon sin modificar el archivo protegido de Migración 03 ni
--   alterar ninguno de los 201 registros existentes.
--
-- CARACTERÍSTICAS:
--   - Independiente, transaccional (BEGIN ... COMMIT), idempotente y no destructivo.
--   - Mantiene EXECUTE exclusivamente para authenticated (donde la RPC exige
--     auth.uid() IS NOT NULL y rol ALUMNO activo vía current_authenticated_student_id()).
--   - No modifica public.rls_auto_enable() (función nativa event_trigger de Supabase).
-- ============================================================================

BEGIN;

REVOKE EXECUTE ON FUNCTION public.submit_preregistration_atomic(
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  TEXT,
  TEXT,
  TEXT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.submit_preregistration_atomic(
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  VARCHAR,
  TEXT,
  TEXT,
  TEXT
) TO authenticated;

-- Verificación defensiva intra-transacción
DO $$
DECLARE
  v_oid OID;
BEGIN
  v_oid := 'public.submit_preregistration_atomic(varchar,varchar,varchar,varchar,varchar,varchar,varchar,varchar,varchar,varchar,text,text,text)'::regprocedure;

  IF pg_catalog.has_function_privilege('public', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Fallo de endurecimiento: PUBLIC conserva EXECUTE sobre submit_preregistration_atomic.';
  END IF;

  IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Fallo de endurecimiento: anon conserva EXECUTE sobre submit_preregistration_atomic.';
  END IF;

  IF NOT pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Fallo de endurecimiento: authenticated perdió EXECUTE sobre submit_preregistration_atomic.';
  END IF;
END;
$$;

COMMIT;
