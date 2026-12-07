-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (OBS-M05-05): PLANTILLA MANUAL DE CONCILIACIÓN CONTROLADA
-- DESDE DEMO_ISOLATED (localStorage) HACIA SUPABASE REMOTO
-- ============================================================================
-- ADVERTENCIA OPERATIVA:
--   - Este archivo ES UNA PLANTILLA OPCIONAL Y MANUAL. NO se ejecuta
--     automáticamente con la Migración 05.
--   - Usar ÚNICAMENTE si decides trasladar registros demostrativos creados en
--     localStorage durante pruebas de DEMO_ISOLATED (por ejemplo, Chino mandarín
--     o cursos de demostración seleccionados).
--   - NUNCA importa credenciales locales (password, password_hash,
--     sisae_celex_local_credentials_v1, sisae_celex_managed_accounts_v1).
--   - NUNCA reactiva idiomas o carreras que ya existan con activo = FALSE
--     (ON CONFLICT DO NOTHING + WHERE NOT EXISTS preservan el estado remoto).
--   - Todo curso trasladado inicia obligatoriamente con cupo_ocupado = 0 y
--     vinculado a su idioma_id estable en public.idiomas_celex.
-- ============================================================================
-- PROCEDIMIENTO PREVIO DE EXPORTACIÓN SEGURA EN NAVEGADOR (SOLO LECTURA):
--   1. En DevTools (Console) del navegador donde se creó la demo local:
--        JSON.parse(localStorage.getItem('sisae_celex_catalog_languages_v1') || '[]')
--        JSON.parse(localStorage.getItem('sisae_celex_catalog_careers_v1') || '[]')
--        JSON.parse(localStorage.getItem('sisae_celex_activities') || '[]')
--   2. Seleccionar manualmente SOLO los registros ficticios deseados (descartar
--      cualquier dato de prueba descartable y JAMÁS exportar contraseñas).
--   3. Completar únicamente las filas aprobadas en los CTEs de abajo y ejecutar
--      en SQL Editor dentro de una transacción revisada.
-- ============================================================================

BEGIN;

-- 1. Traslado controlado de idiomas adicionales seleccionados (ej. Chino mandarín)
--    - Si el idioma ya existe por id, código o nombre normalizado (activo o INACTIVO),
--      SE OMITE sin duplicar y SIN reactivar idiomas desactivados.
WITH idiomas_seleccionados(id, nombre, codigo, descripcion, flag_asset_id, activo) AS (
  VALUES
    -- Ejemplo descomentable SOLO si el administrador decide incluirlo:
    -- ('lang-zh', 'Chino mandarín', 'ZH', 'Idioma demostrativo CELEX UPIICSA con introducción fonética y caracteres.', 'cn', TRUE)
    (NULL::VARCHAR(50), NULL::VARCHAR(80), NULL::VARCHAR(16), NULL::TEXT, NULL::VARCHAR(40), NULL::BOOLEAN)
)
INSERT INTO public.idiomas_celex (id, nombre, codigo, descripcion, flag_asset_id, activo)
SELECT s.id, pg_catalog.btrim(s.nombre), UPPER(pg_catalog.btrim(s.codigo)), s.descripcion, s.flag_asset_id, s.activo
FROM idiomas_seleccionados s
WHERE s.id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.idiomas_celex ic
    WHERE ic.id = s.id
       OR UPPER(pg_catalog.btrim(ic.codigo)) = UPPER(pg_catalog.btrim(s.codigo))
       OR public._normalize_catalog_key(ic.nombre) = public._normalize_catalog_key(s.nombre)
  )
ON CONFLICT DO NOTHING;

-- 2. Traslado controlado de carreras adicionales seleccionadas (sin duplicar ni reactivar inactivas)
WITH carreras_seleccionadas(id, clave, nombre, tipo_programa, unidad_academica, activo) AS (
  VALUES
    (NULL::VARCHAR(50), NULL::VARCHAR(20), NULL::VARCHAR(160), NULL::VARCHAR(40), NULL::VARCHAR(80), NULL::BOOLEAN)
)
INSERT INTO public.carreras_celex (id, clave, nombre, tipo_programa, unidad_academica, activo)
SELECT s.id, UPPER(pg_catalog.btrim(s.clave)), pg_catalog.btrim(s.nombre), s.tipo_programa, s.unidad_academica, s.activo
FROM carreras_seleccionadas s
WHERE s.id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.carreras_celex cc
    WHERE cc.id = s.id
       OR UPPER(pg_catalog.btrim(cc.clave)) = UPPER(pg_catalog.btrim(s.clave))
       OR public._normalize_catalog_key(cc.nombre) = public._normalize_catalog_key(s.nombre)
  )
ON CONFLICT DO NOTHING;

-- 3. Traslado controlado de cursos demostrativos seleccionados
--    - Resuelve idioma_id desde public.idiomas_celex (solo si existe y, cuando activa=TRUE, si el idioma está activo).
--    - Fuerza cupo_ocupado = 0 (OBS-M05-02) y nunca sobrescribe cursos remotos existentes (ON CONFLICT DO NOTHING).
WITH cursos_seleccionados(
  id, nombre, idioma_nombre, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
  cupo_maximo, salon, dias_json, hora_inicio, hora_fin, turno, creditos_electiva,
  costo_interno, costo_externo, descripcion, requisitos, imagen_url, activa,
  semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico
) AS (
  VALUES
    (
      NULL::VARCHAR(50), NULL::VARCHAR(150), NULL::VARCHAR(60), NULL::VARCHAR(30), NULL::VARCHAR(30),
      NULL::VARCHAR(30), NULL::VARCHAR(50), NULL::VARCHAR(150), NULL::INT, NULL::VARCHAR(100),
      NULL::JSONB, NULL::VARCHAR(20), NULL::VARCHAR(20), NULL::VARCHAR(30), NULL::INT,
      NULL::DECIMAL(10,2), NULL::DECIMAL(10,2), NULL::TEXT, NULL::TEXT, NULL::TEXT,
      NULL::BOOLEAN, NULL::VARCHAR(20), NULL::VARCHAR(30), NULL::VARCHAR(30), NULL::VARCHAR(30)
    )
)
INSERT INTO public.cursos_idiomas_celex (
  id, nombre, idioma_id, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre,
  cupo_maximo, cupo_ocupado, salon, dias_json, hora_inicio, hora_fin, turno,
  creditos_electiva, costo_interno, costo_externo, descripcion, requisitos,
  imagen_url, activa, semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico
)
SELECT
  s.id, s.nombre, ic.id, pg_catalog.left(ic.nombre, 60), s.nivel, s.subnivel, s.modalidad,
  s.profesor_id, s.profesor_nombre, s.cupo_maximo, 0, s.salon, s.dias_json,
  s.hora_inicio, s.hora_fin, s.turno, s.creditos_electiva, s.costo_interno, s.costo_externo,
  s.descripcion, s.requisitos, s.imagen_url, s.activa, s.semestre_periodo,
  s.fecha_inicio, s.fecha_fin, s.fecha_examen_diagnostico
FROM cursos_seleccionados s
JOIN public.idiomas_celex ic
  ON public._normalize_catalog_key(ic.nombre) = public._normalize_catalog_key(s.idioma_nombre)
WHERE s.id IS NOT NULL
  AND (s.activa IS DISTINCT FROM TRUE OR ic.activo = TRUE)
ON CONFLICT (id) DO NOTHING;

COMMIT;
