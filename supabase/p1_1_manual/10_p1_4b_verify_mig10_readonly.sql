-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN INTEGRAL DE SOLO LECTURA POST-MIGRACIÓN 10 (FASE P1.4B.2)
-- ============================================================================
-- Comprueba (OBS-M10-11):
--   1. Conteo exacto de sobrecargas (1), SECURITY DEFINER y `search_path`
--      explícito en TODAS las RPCs y funciones auxiliares de Migración 10 (21).
--   2. Matriz integral de privilegios EXECUTE para PUBLIC, anon, authenticated
--      y service_role sobre TODAS las RPCs y funciones auxiliares.
--   3. Matriz integral de privilegios SELECT, INSERT, UPDATE, DELETE y TRUNCATE
--      para PUBLIC, anon, authenticated y service_role sobre tablas/vista internas:
--        - public.cursos_ocupacion_concurrency_locks
--        - public.solicitudes_preregistro_documentos
--        - public.v_cursos_ocupacion_diagnostico
--   4. Bucket privado `celex-prereg-docs`, políticas RESTRICTIVE (5) y PERMISSIVE
--      efectivas en `storage.objects` y ausencia total de acceso general a
--      `public.bitacora_auditoria_udi` para COORDINADOR.
--   5. Validez (`indisvalid`, `indisready`) de los 7 índices/PK de Migración 10.
--   6. Estado habilitado (`tgenabled = 'O'`) de `trg_z_03_guard_course_capacity_with_reservations`.
--   7. RLS activo en tablas internas y `storage.objects` + `security_invoker=true`
--      en `v_cursos_ocupacion_diagnostico`.
-- ============================================================================

-- 1. Conteo de sobrecargas, SECURITY DEFINER y search_path en las 21 funciones de Migración 10
SELECT
  p.proname AS function_name,
  COUNT(*) AS overload_count,
  BOOL_AND(p.prosecdef) AS all_security_definer,
  BOOL_AND(
    EXISTS (
      SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) cfg
      WHERE cfg LIKE 'search_path=%'
    )
  ) AS all_have_search_path
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'submit_preregistration_atomic',
    'resubmit_own_preregistration_voucher',
    'cancel_own_preregistration_atomic',
    'admin_review_preregistration_document_atomic',
    'admin_review_preregistration_payment_atomic',
    'admin_update_preregistration_status_atomic',
    'admin_confirm_enrollment_atomic',
    'admin_cancel_enrollment_atomic',
    'get_public_course_reservation_counts',
    'get_scoped_academic_audit_history',
    'get_course_occupancy_diagnostics',
    'admin_list_abandoned_prereg_storage_objects',
    '_acquire_course_occupancy_lock',
    '_guard_course_capacity_with_reservations',
    '_is_legacy_non_operable_preregistration',
    '_is_current_jwt_session_valid',
    '_is_active_student_session',
    '_storage_object_is_linked_internal',
    '_is_storage_object_linked_to_preregistration',
    '_assert_valid_prereg_storage_object',
    '_assert_administrative_ventanilla_actor'
  )
GROUP BY p.proname
ORDER BY p.proname;

-- 2. Matriz completa de privilegios EXECUTE (PUBLIC, anon, authenticated, service_role) en las 21 funciones
WITH fn_targets(fn_name, fn_sig) AS (
  VALUES
    ('submit_preregistration_atomic', 'public.submit_preregistration_atomic(varchar,varchar,text,text,text,varchar,varchar,varchar,varchar)'),
    ('resubmit_own_preregistration_voucher', 'public.resubmit_own_preregistration_voucher(varchar,text,text,text,varchar,varchar)'),
    ('cancel_own_preregistration_atomic', 'public.cancel_own_preregistration_atomic(varchar,text)'),
    ('admin_review_preregistration_document_atomic', 'public.admin_review_preregistration_document_atomic(varchar,varchar,text,varchar)'),
    ('admin_review_preregistration_payment_atomic', 'public.admin_review_preregistration_payment_atomic(varchar,varchar,text,varchar)'),
    ('admin_update_preregistration_status_atomic', 'public.admin_update_preregistration_status_atomic(varchar,varchar,text)'),
    ('admin_confirm_enrollment_atomic', 'public.admin_confirm_enrollment_atomic(varchar,varchar)'),
    ('admin_cancel_enrollment_atomic', 'public.admin_cancel_enrollment_atomic(varchar,text)'),
    ('get_scoped_academic_audit_history', 'public.get_scoped_academic_audit_history(varchar,int)'),
    ('get_course_occupancy_diagnostics', 'public.get_course_occupancy_diagnostics()'),
    ('get_public_course_reservation_counts', 'public.get_public_course_reservation_counts()'),
    ('admin_list_abandoned_prereg_storage_objects', 'public.admin_list_abandoned_prereg_storage_objects(int)'),
    ('_acquire_course_occupancy_lock', 'public._acquire_course_occupancy_lock(varchar)'),
    ('_guard_course_capacity_with_reservations', 'public._guard_course_capacity_with_reservations()'),
    ('_is_legacy_non_operable_preregistration', 'public._is_legacy_non_operable_preregistration(public.solicitudes_preregistro)'),
    ('_is_current_jwt_session_valid', 'public._is_current_jwt_session_valid(timestamptz)'),
    ('_is_active_student_session', 'public._is_active_student_session()'),
    ('_storage_object_is_linked_internal', 'public._storage_object_is_linked_internal(text)'),
    ('_is_storage_object_linked_to_preregistration', 'public._is_storage_object_linked_to_preregistration(text)'),
    ('_assert_valid_prereg_storage_object', 'public._assert_valid_prereg_storage_object(text,text,uuid,int)'),
    ('_assert_administrative_ventanilla_actor', 'public._assert_administrative_ventanilla_actor()')
)
SELECT
  'FN_PRIV' AS section,
  fn_name,
  pg_catalog.has_function_privilege('public', fn_sig, 'EXECUTE') AS pub_exec,
  pg_catalog.has_function_privilege('anon', fn_sig, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', fn_sig, 'EXECUTE') AS auth_exec,
  pg_catalog.has_function_privilege('service_role', fn_sig, 'EXECUTE') AS svc_exec
FROM fn_targets
ORDER BY fn_name;

-- 3. Matriz completa de privilegios SELECT, INSERT, UPDATE, DELETE y TRUNCATE en tablas/vista internas (PUBLIC, anon, authenticated, service_role)
WITH rel_targets(rel_name) AS (
  VALUES
    ('public.cursos_ocupacion_concurrency_locks'),
    ('public.solicitudes_preregistro_documentos'),
    ('public.v_cursos_ocupacion_diagnostico')
),
roles_list(role_name) AS (
  VALUES ('public'), ('anon'), ('authenticated'), ('service_role')
)
SELECT
  'REL_PRIV' AS section,
  t.rel_name,
  r.role_name,
  pg_catalog.has_table_privilege(r.role_name, t.rel_name, 'SELECT') AS can_select,
  pg_catalog.has_table_privilege(r.role_name, t.rel_name, 'INSERT') AS can_insert,
  pg_catalog.has_table_privilege(r.role_name, t.rel_name, 'UPDATE') AS can_update,
  pg_catalog.has_table_privilege(r.role_name, t.rel_name, 'DELETE') AS can_delete,
  pg_catalog.has_table_privilege(r.role_name, t.rel_name, 'TRUNCATE') AS can_truncate
FROM rel_targets t
CROSS JOIN roles_list r
ORDER BY t.rel_name, r.role_name;

-- 4. Bucket privado `celex-prereg-docs`, políticas RESTRICTIVE/PERMISSIVE efectivas e invariantes de auditoría
SELECT id, public, file_size_limit, allowed_mime_types
FROM storage.buckets
WHERE id = 'celex-prereg-docs';

SELECT
  'POLICY_INVARIANT' AS section,
  (
    SELECT COUNT(*)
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
      )
  ) AS storage_restrictive_count,
  (
    SELECT COUNT(*)
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'bitacora_auditoria_udi'
      AND p.cmd IN ('SELECT', 'ALL')
      AND (
        p.policyname = 'p_auditoria_select_coord_admin'
        OR COALESCE(p.qual, '') ILIKE '%COORDINADOR%'
      )
  ) AS audit_coord_general_access_policies,
  (
    SELECT COUNT(*)
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'bitacora_auditoria_udi'
      AND p.policyname = 'p_auditoria_select_admin_only'
      AND p.permissive = 'PERMISSIVE'
      AND p.cmd = 'SELECT'
  ) AS audit_admin_only_policy_count;

SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  cmd,
  roles,
  COALESCE(qual, '') AS using_predicate,
  COALESCE(with_check, '') AS with_check_predicate
FROM pg_catalog.pg_policies
WHERE (schemaname = 'storage' AND tablename = 'objects')
   OR (schemaname = 'public' AND tablename = 'bitacora_auditoria_udi')
ORDER BY schemaname, tablename, permissive DESC, policyname;

-- 5. Validez de índices únicos/parciales y PK de registro documental
SELECT
  ic.relname AS index_name,
  tc.relname AS table_name,
  i.indisunique,
  i.indisvalid,
  i.indisready
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
JOIN pg_catalog.pg_class tc ON tc.oid = i.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = tc.relnamespace
WHERE n.nspname = 'public'
  AND ic.relname IN (
    'uq_inscripciones_active_alumno_curso',
    'uq_solicitudes_active_alumno_curso',
    'uq_solicitudes_alumno_idempotency',
    'uq_solicitudes_confirm_op_id',
    'idx_solicitudes_curso_estado_reserva',
    'solicitudes_preregistro_documentos_pkey',
    'idx_solicitudes_prereg_docs_request_id'
  )
ORDER BY ic.relname;

-- 6. Estado habilitado del trigger de capacidad con reservas (`tgenabled = 'O'`)
SELECT
  t.tgname,
  p.proname,
  t.tgenabled
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
WHERE c.relname = 'cursos_idiomas_celex'
  AND t.tgname = 'trg_z_03_guard_course_capacity_with_reservations';

-- 7. RLS en tablas internas y storage.objects + opciones de vista diagnóstica (`security_invoker=true`)
SELECT
  n.nspname || '.' || c.relname AS relation_name,
  c.relkind,
  c.relrowsecurity,
  COALESCE(array_to_string(c.reloptions, ','), '') AS reloptions
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE (n.nspname = 'public' AND c.relname IN (
    'cursos_ocupacion_concurrency_locks',
    'solicitudes_preregistro_documentos',
    'v_cursos_ocupacion_diagnostico'
  ))
   OR (n.nspname = 'storage' AND c.relname = 'objects')
ORDER BY relation_name;
