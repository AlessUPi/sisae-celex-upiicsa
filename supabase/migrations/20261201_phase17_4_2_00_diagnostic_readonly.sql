-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE 17.4.2 (PASO 0): DIAGNÓSTICO DE SOLO LECTURA DE LA BASE DE DATOS REMOTA
-- Ejecutar en Supabase SQL Editor ANTES de aplicar cualquier migración.
-- NO realiza modificaciones de esquema ni de datos.
-- ============================================================================

-- 1. Tablas existentes en el esquema public
SELECT table_name, table_type
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- 2. Columnas, tipos de dato y nulabilidad (compatibilidad con modelos TypeScript)
SELECT table_name, column_name, data_type, character_maximum_length, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
ORDER BY table_name, ordinal_position;

-- 3. Restricciones (PK, FK, UNIQUE, CHECK)
SELECT
  conrelid::regclass AS tabla,
  conname AS restriccion,
  contype AS tipo,
  pg_get_constraintdef(oid) AS definicion
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
ORDER BY conrelid::regclass::text, contype, conname;

-- 4. Estado actual de Row Level Security (RLS) por tabla
SELECT schemaname, tablename, rowsecurity AS rls_habilitado
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 5. Políticas RLS existentes
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 6. Permisos actuales para anon y authenticated sobre tablas
SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
ORDER BY table_name, grantee, privilege_type;

-- 7. Permisos actuales sobre funciones en public
SELECT routine_name, grantee, privilege_type
FROM information_schema.routine_privileges
WHERE specific_schema = 'public'
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
ORDER BY routine_name, grantee;

-- 8. Diagnóstico de identidades inconsistentes o duplicadas en alumnos_celex
SELECT boleta, COUNT(*) AS total
FROM public.alumnos_celex
GROUP BY boleta
HAVING COUNT(*) > 1;

SELECT LOWER(correo) AS correo_normalizado, COUNT(*) AS total
FROM public.alumnos_celex
GROUP BY LOWER(correo)
HAVING COUNT(*) > 1;

SELECT rfc, COUNT(*) AS total
FROM public.alumnos_celex
WHERE rfc IS NOT NULL
GROUP BY rfc
HAVING COUNT(*) > 1;

-- 9. Verificación específica de las boletas 2022601144 y 2022600790
SELECT id, boleta, rfc, nombre_completo, correo
FROM public.alumnos_celex
WHERE boleta IN ('2022601144', '2022600790');

-- 10. Detección de inscripciones huérfanas sin alumno válido
SELECT i.id, i.folio, i.alumno_id, i.alumno_boleta
FROM public.inscripciones_acreditadas i
LEFT JOIN public.alumnos_celex a ON a.id = i.alumno_id
WHERE a.id IS NULL;
