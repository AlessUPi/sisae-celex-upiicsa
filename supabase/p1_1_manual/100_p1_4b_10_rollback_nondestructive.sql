-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- ROLLBACK 100 FUNCIONAL Y NO DESTRUCTIVO DE MIGRACIÓN 10 (FASE P1.4B.2)
-- ============================================================================
-- ESTRATEGIA DE RECUPERACIÓN OPERATIVA (OBS-M10-01, OBS-M10-07, OBS-M10-08):
--   Diferencia explícitamente dos escenarios en tiempo de ejecución:
--
--   ESCENARIO A — PRE-OPERACIÓN NUEVA (0 solicitudes/documentos/inscripciones P1.4B):
--     * Retira vista diagnóstica, RPC de diagnóstico, trigger trg_z_03,
--       índices parciales nuevos y políticas permisivas de Storage de Migración 10.
--     * Mantiene políticas RESTRICTIVE cerradas sobre el bucket `celex-prereg-docs`
--       para impedir cualquier acceso/escritura incluso ante políticas permisivas
--       alternativas, sin afectar otros buckets.
--     * Conserva el módulo en pausa segura fail-closed para escrituras de
--       prerregistro/ventanilla (JAMÁS reactiva las firmas obsoletas de
--       Migraciones 03/03B que eluden la validación documental en Storage).
--     * MANTIENE `p_auditoria_select_admin_only` y `get_scoped_academic_audit_history`
--       SIN restaurar acceso general a la bitácora para COORDINADOR (OBS-M10-07).
--
--   ESCENARIO B — POST-OPERACIÓN NUEVA (>= 1 operación P1.4B persistida):
--     * PRESERVA íntegramente documentos, solicitudes, inscripciones, auditoría
--       y TODAS las garantías estructurales de integridad:
--         - `uq_inscripciones_active_alumno_curso`
--         - `uq_solicitudes_active_alumno_curso`
--         - `uq_solicitudes_alumno_idempotency`
--         - `uq_solicitudes_confirm_op_id`
--         - `idx_solicitudes_curso_estado_reserva`
--         - `public.solicitudes_preregistro_documentos` (unicidad de archivo)
--         - `trg_z_03_guard_course_capacity_with_reservations` (no sobrecupo)
--     * Pausa las nuevas cargas en Storage retirando `p_storage_prereg_docs_student_insert`
--       y cerrando `p_storage_prereg_docs_restrict_auth_insert` (`bucket_id IS DISTINCT FROM 'celex-prereg-docs'`),
--       pero CONSERVA `p_storage_prereg_docs_scoped_select` + las políticas RESTRICTIVE
--       (`restrict_public_guard`, `restrict_auth_select`, `restrict_update`, `restrict_delete`)
--       para que expedientes ya cargados sigan siendo auditables y aislados frente a
--       cualquier política permisiva externa (OBS-M10-08).
--     * Pausa todas las RPCs de escritura P1.4B con stubs fail-closed controlados
--       (sin reactivar funciones viejas inseguras y sin provocar 42883).
--     * MANTIENE `p_auditoria_select_admin_only` y conserva `get_scoped_academic_audit_history`,
--       `get_public_course_reservation_counts` y `get_course_occupancy_diagnostics`.
--
--   GARANTÍA NO DESTRUCTIVA:
--     * Jamás ejecuta borrado de tablas, truncado ni eliminación física de filas
--       ni de archivos en `storage.objects`.
--     * Permite reaplicar Migración 10 en cualquier momento para reanudar P1.4B.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_has_new_ops BOOLEAN := FALSE;
  v_new_req_count BIGINT := 0;
  v_new_doc_count BIGINT := 0;
BEGIN
  IF to_regclass('public.solicitudes_preregistro') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_new_req_count
    FROM public.solicitudes_preregistro s
    WHERE s.idempotency_key IS NOT NULL
       OR s.inscripcion_id IS NOT NULL
       OR s.confirmacion_operation_id IS NOT NULL
       OR (s.alumno_id IS NOT NULL AND COALESCE(s.documento_version, '') <> '');
  END IF;

  IF to_regclass('public.solicitudes_preregistro_documentos') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_new_doc_count
    FROM public.solicitudes_preregistro_documentos;
  END IF;

  v_has_new_ops := (v_new_req_count > 0 OR v_new_doc_count > 0);

  -- Verificación de solo lectura (sin ALTER TABLE sobre tabla gestionada): aborta si RLS de storage.objects no está activo
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage'
      AND c.relname = 'objects'
      AND c.relrowsecurity IS TRUE
  ) THEN
    RAISE EXCEPTION 'Rollback 100 abortado (fail-closed): storage.objects no tiene Row Level Security habilitado.'
      USING ERRCODE = '42501';
  END IF;

  -- Siempre pausar nuevas subidas en Storage durante rollback (permisiva + restrictiva estructural, OBS-M10-08)
  EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_student_insert ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_auth_insert ON storage.objects';
  EXECUTE $pol$
    CREATE POLICY p_storage_prereg_docs_restrict_auth_insert
      ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
  $pol$;

  -- Reafirmar guardas RESTRICTIVE de no mutación / bloqueo no-authenticated sobre celex-prereg-docs (sin afectar otros buckets)
  EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_public_guard ON storage.objects';
  EXECUTE $pol$
    CREATE POLICY p_storage_prereg_docs_restrict_public_guard
      ON storage.objects AS RESTRICTIVE FOR ALL TO PUBLIC
      USING (
        bucket_id IS DISTINCT FROM 'celex-prereg-docs'
        OR current_user = 'authenticated'
      )
      WITH CHECK (
        bucket_id IS DISTINCT FROM 'celex-prereg-docs'
        OR current_user = 'authenticated'
      )
  $pol$;

  EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_update ON storage.objects';
  EXECUTE $pol$
    CREATE POLICY p_storage_prereg_docs_restrict_update
      ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC
      USING (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
      WITH CHECK (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
  $pol$;

  EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_delete ON storage.objects';
  EXECUTE $pol$
    CREATE POLICY p_storage_prereg_docs_restrict_delete
      ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC
      USING (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
  $pol$;

  -- Pausar RPCs de escritura P1.4B en modo mantenimiento fail-closed (SIN restaurar firmas viejas inseguras de Mig 03/03B)
  EXECUTE $fn$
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
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Módulo de prerregistro en pausa controlada por rollback P1.4B; no se admiten nuevos envíos hasta reaplicar Migración 10.'
        USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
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
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Módulo de reenvío documental en pausa controlada por rollback P1.4B; tus registros previos se conservan íntegros.'
        USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.cancel_own_preregistration_atomic(
      p_request_id VARCHAR(50),
      p_reason TEXT
    )
    RETURNS TABLE (id VARCHAR(50), folio VARCHAR(40), estado VARCHAR(30))
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Cancelación remota en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.admin_review_preregistration_document_atomic(
      p_request_id VARCHAR(50),
      p_decision VARCHAR(30),
      p_observation TEXT,
      p_expected_version VARCHAR(120)
    )
    RETURNS TABLE (id VARCHAR(50), folio VARCHAR(40), documento_estado VARCHAR(30), documento_revisado_en TIMESTAMPTZ, documento_version VARCHAR(120))
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Ventanilla documental en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.admin_review_preregistration_payment_atomic(
      p_request_id VARCHAR(50),
      p_decision VARCHAR(30),
      p_observation TEXT,
      p_expected_version VARCHAR(120)
    )
    RETURNS TABLE (id VARCHAR(50), folio VARCHAR(40), pago_estado VARCHAR(30), pago_revisado_en TIMESTAMPTZ, pago_version VARCHAR(120))
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Acreditación de pagos en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.admin_update_preregistration_status_atomic(
      p_request_id VARCHAR(50),
      p_next_status VARCHAR(30),
      p_observation TEXT DEFAULT NULL
    )
    RETURNS TABLE (id VARCHAR(50), folio VARCHAR(40), estado VARCHAR(30), observaciones_admin TEXT)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Gestión de solicitudes en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.admin_confirm_enrollment_atomic(
      p_request_id VARCHAR(50),
      p_operation_id VARCHAR(100)
    )
    RETURNS TABLE (enrollment_id VARCHAR(50), request_id VARCHAR(50), folio VARCHAR(40), curso_id VARCHAR(50), cupo_ocupado_nuevo INT, idempotent_replay BOOLEAN)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Confirmación de inscripciones en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  EXECUTE $fn$
    CREATE OR REPLACE FUNCTION public.admin_cancel_enrollment_atomic(
      p_enrollment_id VARCHAR(50),
      p_reason TEXT
    )
    RETURNS TABLE (enrollment_id VARCHAR(50), estado VARCHAR(30), curso_id VARCHAR(50), cupo_ocupado_nuevo INT)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $body$
    BEGIN
      RAISE EXCEPTION 'Cancelación de inscripciones en pausa controlada por rollback P1.4B.' USING ERRCODE = '55000';
    END;
    $body$;
  $fn$;

  -- Conservar privilegios mínimos (PUBLIC/anon revocados en todas las RPCs pausadas)
  REVOKE ALL ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.submit_preregistration_atomic(VARCHAR, VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR, VARCHAR, VARCHAR) TO authenticated;
  REVOKE ALL ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.resubmit_own_preregistration_voucher(VARCHAR, TEXT, TEXT, TEXT, VARCHAR, VARCHAR) TO authenticated;
  REVOKE ALL ON FUNCTION public.cancel_own_preregistration_atomic(VARCHAR, TEXT) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.cancel_own_preregistration_atomic(VARCHAR, TEXT) TO authenticated;
  REVOKE ALL ON FUNCTION public.admin_review_preregistration_document_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.admin_review_preregistration_document_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) TO authenticated;
  REVOKE ALL ON FUNCTION public.admin_review_preregistration_payment_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.admin_review_preregistration_payment_atomic(VARCHAR, VARCHAR, TEXT, VARCHAR) TO authenticated;
  REVOKE ALL ON FUNCTION public.admin_update_preregistration_status_atomic(VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.admin_update_preregistration_status_atomic(VARCHAR, VARCHAR, TEXT) TO authenticated;
  REVOKE ALL ON FUNCTION public.admin_confirm_enrollment_atomic(VARCHAR, VARCHAR) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.admin_confirm_enrollment_atomic(VARCHAR, VARCHAR) TO authenticated;
  REVOKE ALL ON FUNCTION public.admin_cancel_enrollment_atomic(VARCHAR, TEXT) FROM PUBLIC, anon, service_role;
  GRANT EXECUTE ON FUNCTION public.admin_cancel_enrollment_atomic(VARCHAR, TEXT) TO authenticated;

  -- OBS-M10-07: Mantener estrictamente `p_auditoria_select_admin_only` en PRE_OPERATION y POST_OPERATION;
  -- JAMÁS restaurar `p_auditoria_select_coord_admin` ni acceso general a la bitácora para COORDINADOR.
  -- P1.4A/P1.3C continúan consumiendo `get_scoped_academic_audit_history()` para historiales acotados.
  EXECUTE 'DROP POLICY IF EXISTS p_auditoria_select_coord_admin ON public.bitacora_auditoria_udi';
  EXECUTE 'DROP POLICY IF EXISTS p_auditoria_select_admin_only ON public.bitacora_auditoria_udi';
  EXECUTE 'CREATE POLICY p_auditoria_select_admin_only ON public.bitacora_auditoria_udi FOR SELECT TO authenticated USING (public.current_user_role() = ''ADMIN'')';

  IF NOT v_has_new_ops THEN
    -- ESCENARIO A (PRE-OPERACIÓN NUEVA): retirar índices, trigger y vistas/políticas permisivas nuevas sin afectar P1.4A
    RAISE NOTICE 'ROLLBACK_100_MODE=PRE_OPERATION: 0 operaciones nuevas detectadas; revirtiendo objetos de Migración 10 sin regresión de privilegios y con políticas RESTRICTIVE cerradas sobre celex-prereg-docs.';

    EXECUTE 'DROP FUNCTION IF EXISTS public.get_course_occupancy_diagnostics()';
    EXECUTE 'DROP VIEW IF EXISTS public.v_cursos_ocupacion_diagnostico';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_z_03_guard_course_capacity_with_reservations ON public.cursos_idiomas_celex';
    EXECUTE 'DROP FUNCTION IF EXISTS public._guard_course_capacity_with_reservations()';
    EXECUTE 'DROP FUNCTION IF EXISTS public.admin_list_abandoned_prereg_storage_objects(INT)';
    EXECUTE 'DROP FUNCTION IF EXISTS public._assert_administrative_ventanilla_actor()';
    EXECUTE 'DROP FUNCTION IF EXISTS public._assert_valid_prereg_storage_object(TEXT, TEXT, UUID, INT)';
    EXECUTE 'DROP FUNCTION IF EXISTS public._acquire_course_occupancy_lock(VARCHAR)';

    EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_scoped_select ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS p_storage_prereg_docs_restrict_auth_select ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY p_storage_prereg_docs_restrict_auth_select
        ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
        USING (bucket_id IS DISTINCT FROM 'celex-prereg-docs')
    $pol$;
    EXECUTE 'DROP FUNCTION IF EXISTS public._is_storage_object_linked_to_preregistration(TEXT)';
    EXECUTE 'DROP FUNCTION IF EXISTS public._storage_object_is_linked_internal(TEXT)';
    EXECUTE 'DROP FUNCTION IF EXISTS public._is_active_student_session()';

    EXECUTE 'DROP INDEX IF EXISTS public.idx_solicitudes_curso_estado_reserva';
    EXECUTE 'DROP INDEX IF EXISTS public.uq_solicitudes_confirm_op_id';
    EXECUTE 'DROP INDEX IF EXISTS public.uq_solicitudes_alumno_idempotency';
    EXECUTE 'DROP INDEX IF EXISTS public.uq_solicitudes_active_alumno_curso';
    EXECUTE 'DROP INDEX IF EXISTS public.uq_inscripciones_active_alumno_curso';
  ELSE
    -- ESCENARIO B (POST-OPERACIÓN NUEVA): conservar TODOS los índices de integridad, trg_z_03, tabla documental,
    -- lectura segura Storage + políticas RESTRICTIVE estructurales (OBS-M10-08) y auditoría acotada (OBS-M10-07).
    RAISE NOTICE 'ROLLBACK_100_MODE=POST_OPERATION: % solicitudes nuevas y % documentos detectados; escrituras pausadas fail-closed preservando integridad, índices, lectura documental protegida, auditoría solo ADMIN y diagnóstico.',
      v_new_req_count, v_new_doc_count;
  END IF;
END;
$$;

COMMIT;
