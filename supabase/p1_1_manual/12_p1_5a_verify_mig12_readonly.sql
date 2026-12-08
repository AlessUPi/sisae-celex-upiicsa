-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- VERIFICACIÓN DE SOLO LECTURA POST-MIGRACIÓN 12 (FASE P1.5A — ANUNCIOS)
-- ============================================================================

-- 1. Confirmar columnas aditivas en public.anuncios_celex
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'anuncios_celex'
ORDER BY ordinal_position;

-- 2. Confirmar RLS activo y ausencia total de privilegios directos de escritura
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  (SELECT COUNT(*) FROM information_schema.role_table_grants g
   WHERE g.table_schema = 'public' AND g.table_name = 'anuncios_celex'
     AND g.grantee IN ('PUBLIC', 'anon', 'authenticated')
     AND g.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')) AS direct_table_write_grants,
  (SELECT COUNT(*) FROM information_schema.column_privileges cp
   WHERE cp.table_schema = 'public' AND cp.table_name = 'anuncios_celex'
     AND cp.grantee IN ('PUBLIC', 'anon', 'authenticated')
     AND cp.privilege_type IN ('INSERT', 'UPDATE')) AS direct_column_write_grants
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'anuncios_celex';

-- 3. Políticas activas en public.anuncios_celex y public.bitacora_auditoria_udi
SELECT tablename, policyname, cmd, roles, qual
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('anuncios_celex', 'bitacora_auditoria_udi')
ORDER BY tablename, policyname;

-- 4. RPCs de Migración 12: SECURITY DEFINER, search_path y privilegios EXECUTE
SELECT
  p.proname AS function_name,
  p.prosecdef AS security_definer,
  p.proconfig AS function_config,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_celex_mx_today',
    '_compute_announcement_effective_status',
    '_normalize_announcement_audience',
    '_resolve_announcement_actor_label',
    'save_announcement_atomic',
    'set_announcement_active_atomic',
    'get_announcements_admin_list',
    'get_my_segmented_announcements',
    'get_scoped_academic_audit_history'
  )
ORDER BY p.proname;

-- 5. Confirmar índices creados en public.anuncios_celex
SELECT indexname, indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public' AND tablename = 'anuncios_celex'
ORDER BY indexname;

-- 6. Confirmar preservación de registros académicos de referencia
SELECT id, subnivel, semestre_periodo, cupo_ocupado, cupo_maximo, activa
FROM public.cursos_idiomas_celex
WHERE subnivel IN ('CHI-B1-01', 'CHI-P14C-PRUEBA')
ORDER BY subnivel;
