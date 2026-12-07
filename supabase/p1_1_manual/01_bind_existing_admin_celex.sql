-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (PROCEDIMIENTO MANUAL): VINCULACIÓN DEL PRIMER ADMINISTRADOR REMOTO
-- ============================================================================
-- OBJETIVO:
--   Reutilizar la cuenta EXISTENTE `admin.celex@ipn.mx` en `auth.users`
--   (sin eliminarla ni duplicarla y sin almacenar contraseñas en SQL),
--   asignándole el rol `ADMIN` en `public.celex_user_roles` y su perfil
--   institucional en `public.celex_staff_profiles`.
--
-- PRERREQUISITOS:
--   1. Respaldo lógico completo verificado fuera de Git.
--   2. Rotación manual previa de la contraseña de `admin.celex@ipn.mx` desde
--      Supabase Dashboard -> Authentication -> Users (o flujo seguro).
--   3. Migraciones 01, 02, 03, 04 y 05 aplicadas sin errores.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin_uid UUID;
  v_confirmed_at TIMESTAMPTZ;
  v_banned_until TIMESTAMPTZ;
  v_existing_role VARCHAR(30);
BEGIN
  SELECT u.id, u.email_confirmed_at, u.banned_until
    INTO v_admin_uid, v_confirmed_at, v_banned_until
  FROM auth.users u
  WHERE LOWER(u.email) = 'admin.celex@ipn.mx'
  LIMIT 1;

  IF v_admin_uid IS NULL THEN
    RAISE EXCEPTION 'No se encontró la cuenta existente admin.celex@ipn.mx en auth.users.';
  END IF;

  IF v_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'La cuenta admin.celex@ipn.mx no tiene correo confirmado en auth.users.';
  END IF;

  IF v_banned_until IS NOT NULL AND v_banned_until > NOW() THEN
    RAISE EXCEPTION 'La cuenta admin.celex@ipn.mx presenta bloqueo activo hasta %.', v_banned_until;
  END IF;

  SELECT role INTO v_existing_role
  FROM public.celex_user_roles
  WHERE auth_user_id = v_admin_uid;

  IF v_existing_role IS NOT NULL AND v_existing_role <> 'ADMIN' THEN
    RAISE EXCEPTION 'Conflicto: la cuenta admin.celex@ipn.mx ya tiene rol % asignado.', v_existing_role;
  END IF;

  INSERT INTO public.celex_user_roles (
    auth_user_id,
    role,
    student_id,
    teacher_id,
    is_active
  ) VALUES (
    v_admin_uid,
    'ADMIN',
    NULL,
    NULL,
    TRUE
  )
  ON CONFLICT (auth_user_id) DO UPDATE
    SET role = 'ADMIN',
        student_id = NULL,
        teacher_id = NULL,
        is_active = TRUE,
        updated_at = NOW();

  INSERT INTO public.celex_staff_profiles (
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
    updated_by
  ) VALUES (
    v_admin_uid,
    'Administrador del Sistema SISAE CELEX',
    'admin.celex@ipn.mx',
    '55 5624 2000',
    NULL,
    'Administrador del Sistema SISAE CELEX',
    'Unidad de Informática / Coordinación CELEX UPIICSA',
    '70200',
    'Lunes a Viernes 09:00 - 18:00',
    'BOOTSTRAP_REMOTO',
    v_admin_uid
  )
  ON CONFLICT (auth_user_id) DO UPDATE
    SET correo = EXCLUDED.correo,
        updated_at = NOW(),
        updated_by = v_admin_uid;

  INSERT INTO public.bitacora_auditoria_udi (
    id,
    usuario,
    rol,
    accion,
    ip_origen,
    detalles,
    modulo,
    nivel_seguridad,
    origen_evento,
    auth_user_id
  ) VALUES (
    'aud-bootstrap-admin-' || pg_catalog.to_char(NOW(), 'YYYYMMDDHH24MISS'),
    'admin.celex@ipn.mx',
    'ADMIN',
    'BOOTSTRAP_ADMIN_REMOTO_VINCULADO',
    'SUPABASE_SQL_EDITOR',
    'Vinculación idempotente del primer administrador remoto en celex_user_roles y celex_staff_profiles.',
    'SEGURIDAD',
    'WARNING',
    'SERVER_VERIFIED',
    v_admin_uid
  );
END;
$$;

COMMIT;

-- Verificación inmediata posterior (solo lectura, sin contraseñas)
SELECT
  r.auth_user_id,
  r.role,
  r.is_active,
  sp.nombre_completo,
  sp.correo,
  sp.cargo,
  sp.area,
  sp.origen
FROM public.celex_user_roles r
JOIN public.celex_staff_profiles sp ON sp.auth_user_id = r.auth_user_id
WHERE LOWER(sp.correo) = 'admin.celex@ipn.mx';
