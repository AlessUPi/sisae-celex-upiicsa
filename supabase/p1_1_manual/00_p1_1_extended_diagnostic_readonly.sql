-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE P1.1 (PASO 0): DIAGNÓSTICO AMPLIADO CONSOLIDADO DE SOLO LECTURA (JSON)
-- Proyecto objetivo: AlessUPi's Project (Supabase Cloud - Plan Free)
-- ============================================================================
-- INSTRUCCIONES:
--   1. Copiar y ejecutar COMPLETO en Supabase Dashboard -> SQL Editor.
--   2. Devuelve UNA SOLA salida estructurada en JSON (diagnostico_p1_1_json).
--   3. Este script es ESTRICTAMENTE DE SOLO LECTURA: no modifica esquema,
--      datos, permisos, políticas, funciones ni usuarios.
--   4. No devuelve password_hash, valores literales de defaults sensibles,
--      tokens, contraseñas, correos completos, boletas, RFC ni folios.
--
-- ADVERTENCIA DE ALCANCE:
--   Este diagnóstico NO certifica por sí mismo que los registros almacenados
--   en public.* o auth.users correspondan exclusivamente a datos ficticios.
--   La confirmación de ausencia de datos personales reales requiere revisión
--   manual directa por parte del responsable del proyecto en Supabase Dashboard.
-- ============================================================================

SELECT pg_catalog.jsonb_pretty(
  pg_catalog.jsonb_build_object(
    -- Metadatos y aclaración explícita de alcance
    'meta', pg_catalog.jsonb_build_object(
      'fase', 'P1.1-Paso-0',
      'modo', 'SOLO_LECTURA',
      'ejecutado_en_utc', pg_catalog.to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'version_postgresql', pg_catalog.current_setting('server_version'),
      'alcance_verificacion_datos_ficticios',
        'Este diagnóstico NO certifica por sí mismo que los datos existentes sean ficticios; requiere verificación manual directa en Supabase Dashboard.'
    ),

    -- 1. Inventario de tablas y vistas en public
    'seccion_1_tablas_y_vistas', (
      SELECT COALESCE(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'esquema', t.table_schema,
            'nombre', t.table_name,
            'tipo', t.table_type
          )
          ORDER BY t.table_type, t.table_name
        ),
        '[]'::jsonb
      )
      FROM information_schema.tables t
      WHERE t.table_schema = 'public'
    ),

    -- 2. Inventario completo de columnas (con clasificación segura de defaults para evitar exponer secretos)
    'seccion_2_columnas', (
      SELECT COALESCE(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'tabla', col.table_name,
            'posicion', col.ordinal_position,
            'columna', col.column_name,
            'tipo_dato', col.data_type,
            'longitud_maxima', col.character_maximum_length,
            'admite_null', (col.is_nullable = 'YES'),
            'tiene_default', (col.column_default IS NOT NULL),
            'clasificacion_default', CASE
              WHEN col.column_default IS NULL THEN 'NONE'
              WHEN col.column_name ~* '(password|passwd|secret|token|hash|key|pin)' THEN 'REDACTED_SENSITIVE_COLUMN'
              WHEN col.column_default ~* 'nextval\(' THEN 'SEQUENCE'
              WHEN col.column_default ~* '^(now\(\)|current_timestamp|current_date|to_char\(now\(\))' THEN 'TIMESTAMP_OR_DATE_EXPR'
              WHEN col.column_default ~* '^(true|false|null|[0-9]+(\.[0-9]+)?)$' THEN 'SCALAR_NON_SECRET'
              WHEN col.column_default ~* '^''(\[\]|\{\})''::jsonb$' THEN 'EMPTY_JSONB'
              ELSE 'REDACTED_OR_OTHER_EXPR'
            END
          )
          ORDER BY col.table_name, col.ordinal_position
        ),
        '[]'::jsonb
      )
      FROM information_schema.columns col
      WHERE col.table_schema = 'public'
    ),

    -- 3. Restricciones completas (PK, FK, UNIQUE, CHECK) con redacción defensiva
    'seccion_3_restricciones', (
      SELECT COALESCE(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'tabla', con.conrelid::regclass::text,
            'restriccion', con.conname,
            'tipo', con.contype::text,
            'definicion', CASE
              WHEN con.contype = 'c'
                   AND pg_catalog.pg_get_constraintdef(con.oid) ~* '(password|passwd|secret|token|hash|key)'
                THEN '[REDACTED_CHECK_DEF]'
              ELSE pg_catalog.pg_get_constraintdef(con.oid)
            END
          )
          ORDER BY con.conrelid::regclass::text, con.contype::text, con.conname
        ),
        '[]'::jsonb
      )
      FROM pg_catalog.pg_constraint con
      WHERE con.connamespace = 'public'::regnamespace
    ),

    -- 4. Índices existentes en public (con redacción defensiva en predicados sensibles)
    'seccion_4_indices', (
      SELECT COALESCE(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'tabla', idx.tablename,
            'indice', idx.indexname,
            'definicion', CASE
              WHEN idx.indexdef ~* '(password|passwd|secret|token|hash|key)'
                THEN '[REDACTED_INDEX_DEF]'
              ELSE idx.indexdef
            END
          )
          ORDER BY idx.tablename, idx.indexname
        ),
        '[]'::jsonb
      )
      FROM pg_catalog.pg_indexes idx
      WHERE idx.schemaname = 'public'
    ),

    -- 5. Estado de RLS (c.relrowsecurity y c.relforcerowsecurity) y políticas en public
    'seccion_5_rls_y_politicas', pg_catalog.jsonb_build_object(
      'estado_tablas', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'esquema', n.nspname,
              'tabla', c.relname,
              'rls_habilitado', c.relrowsecurity,
              'rls_forzado', c.relforcerowsecurity
            )
            ORDER BY c.relname
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
      ),
      'politicas', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'esquema', pol.schemaname,
              'tabla', pol.tablename,
              'politica', pol.policyname,
              'permisiva', pol.permissive,
              'roles', pol.roles,
              'comando', pol.cmd,
              'tiene_using', (pol.qual IS NOT NULL),
              'tiene_with_check', (pol.with_check IS NOT NULL)
            )
            ORDER BY pol.tablename, pol.policyname
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_policies pol
        WHERE pol.schemaname = 'public'
      )
    ),

    -- 6. Permisos efectivos (has_table_privilege / has_column_privilege incluyendo PUBLIC)
    --    y resumen de concesiones explícitas (role_table_grants)
    'seccion_6_permisos_efectivos_y_explicitos', pg_catalog.jsonb_build_object(
      'privilegios_efectivos_tablas', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'tabla', c.relname,
              'rol_evaluado', r.role_name,
              'select', pg_catalog.has_table_privilege(r.role_name, c.oid, 'SELECT'),
              'insert', pg_catalog.has_table_privilege(r.role_name, c.oid, 'INSERT'),
              'update', pg_catalog.has_table_privilege(r.role_name, c.oid, 'UPDATE'),
              'delete', pg_catalog.has_table_privilege(r.role_name, c.oid, 'DELETE'),
              'truncate', pg_catalog.has_table_privilege(r.role_name, c.oid, 'TRUNCATE'),
              'references', pg_catalog.has_table_privilege(r.role_name, c.oid, 'REFERENCES'),
              'trigger', pg_catalog.has_table_privilege(r.role_name, c.oid, 'TRIGGER')
            )
            ORDER BY c.relname, r.role_name
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated')) AS r(role_name)
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p', 'v', 'm')
          AND (
            r.role_name = 'public'
            OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = r.role_name)
          )
      ),
      'privilegios_efectivos_password_hash', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'tabla', c.relname,
              'columna', a.attname,
              'rol_evaluado', r.role_name,
              'select', pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'SELECT'),
              'insert', pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'INSERT'),
              'update', pg_catalog.has_column_privilege(r.role_name, c.oid, a.attname::text, 'UPDATE')
            )
            ORDER BY r.role_name
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
        CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated')) AS r(role_name)
        WHERE n.nspname = 'public'
          AND c.relname = 'alumnos_celex'
          AND a.attname = 'password_hash'
          AND NOT a.attisdropped
          AND (
            r.role_name = 'public'
            OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = r.role_name)
          )
      ),
      'concesiones_explicitas_role_table_grants', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'tabla', g.table_name,
              'grantee', g.grantee,
              'privilegios', g.privilegios
            )
            ORDER BY g.table_name, g.grantee
          ),
          '[]'::jsonb
        )
        FROM (
          SELECT
            rtg.table_name,
            rtg.grantee,
            pg_catalog.jsonb_agg(rtg.privilege_type ORDER BY rtg.privilege_type) AS privilegios
          FROM information_schema.role_table_grants rtg
          WHERE rtg.table_schema = 'public'
            AND rtg.grantee IN ('PUBLIC', 'anon', 'authenticated')
          GROUP BY rtg.table_name, rtg.grantee
        ) g
      )
    ),

    -- 7. Funciones, SECURITY DEFINER, search_path, event_triggers y permisos efectivos EXECUTE
    'seccion_7_funciones_y_event_triggers', pg_catalog.jsonb_build_object(
      'funciones_public', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'funcion', p.proname,
              'argumentos', pg_catalog.pg_get_function_identity_arguments(p.oid),
              'security_definer', p.prosecdef,
              'configuracion_sanitizada', (
                SELECT COALESCE(
                  pg_catalog.jsonb_agg(
                    CASE
                      WHEN cfg ~* '^search_path=' THEN cfg
                      ELSE '[REDACTED_PROCONFIG_ENTRY]'
                    END
                  ),
                  '[]'::jsonb
                )
                FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
              ),
              'execute_public', pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE'),
              'execute_anon', CASE
                WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = 'anon')
                  THEN pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
                ELSE FALSE
              END,
              'execute_authenticated', CASE
                WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = 'authenticated')
                  THEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
                ELSE FALSE
              END
            )
            ORDER BY p.proname
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
      ),
      'event_triggers', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'nombre', et.evtname,
              'evento', et.evtevent,
              'habilitado', et.evtenabled::text,
              'funcion', et.evtfoid::regprocedure::text
            )
            ORDER BY et.evtname
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_event_trigger et
      )
    ),

    -- 8. Permisos heredados de esquemas y privilegios por defecto en public
    'seccion_8_esquemas_y_default_acl', pg_catalog.jsonb_build_object(
      'privilegios_esquema_public', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'rol_evaluado', r.role_name,
              'usage', pg_catalog.has_schema_privilege(r.role_name, 'public', 'USAGE'),
              'create', pg_catalog.has_schema_privilege(r.role_name, 'public', 'CREATE')
            )
            ORDER BY r.role_name
          ),
          '[]'::jsonb
        )
        FROM (VALUES ('public'), ('anon'), ('authenticated')) AS r(role_name)
        WHERE r.role_name = 'public'
          OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles pr WHERE pr.rolname = r.role_name)
      ),
      'acl_esquemas', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'esquema', n.nspname,
              'acl', pg_catalog.array_to_string(n.nspacl, ', ')
            )
            ORDER BY n.nspname
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_namespace n
        WHERE n.nspname IN ('public', 'storage', 'auth')
      ),
      'default_acl_public', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'propietario', d.defaclrole::regrole::text,
              'tipo_objeto', d.defaclobjtype::text,
              'acl', pg_catalog.array_to_string(d.defaclacl, ', ')
            )
            ORDER BY d.defaclrole::regrole::text, d.defaclobjtype::text
          ),
          '[]'::jsonb
        )
        FROM pg_catalog.pg_default_acl d
        WHERE d.defaclnamespace = 'public'::regnamespace
      )
    ),

    -- 9. Conteo de registros académicos actuales (línea base a preservar al 100%)
    'seccion_9_conteo_registros_base', pg_catalog.jsonb_build_object(
      'alumnos_celex', (SELECT COUNT(*) FROM public.alumnos_celex),
      'profesores_celex', (SELECT COUNT(*) FROM public.profesores_celex),
      'cursos_idiomas_celex', (SELECT COUNT(*) FROM public.cursos_idiomas_celex),
      'solicitudes_preregistro', (SELECT COUNT(*) FROM public.solicitudes_preregistro),
      'inscripciones_acreditadas', (SELECT COUNT(*) FROM public.inscripciones_acreditadas),
      'bitacora_auditoria_udi', (SELECT COUNT(*) FROM public.bitacora_auditoria_udi)
    ),

    -- 10. Integridad referencial y duplicados EXCLUSIVAMENTE en conteos agregados (CERO PII/valores)
    'seccion_10_integridad_agregada_sin_pii', pg_catalog.jsonb_build_object(
      'alumnos_boleta_grupos_duplicados', (
        SELECT COUNT(*)
        FROM (
          SELECT 1
          FROM public.alumnos_celex a
          WHERE a.boleta IS NOT NULL
          GROUP BY UPPER(pg_catalog.btrim(a.boleta))
          HAVING COUNT(*) > 1
        ) d
      ),
      'alumnos_boleta_filas_excedentes', (
        SELECT COALESCE(SUM(d.cnt - 1), 0)
        FROM (
          SELECT COUNT(*) AS cnt
          FROM public.alumnos_celex a
          WHERE a.boleta IS NOT NULL
          GROUP BY UPPER(pg_catalog.btrim(a.boleta))
          HAVING COUNT(*) > 1
        ) d
      ),
      'alumnos_correo_grupos_duplicados', (
        SELECT COUNT(*)
        FROM (
          SELECT 1
          FROM public.alumnos_celex a
          WHERE a.correo IS NOT NULL
          GROUP BY LOWER(pg_catalog.btrim(a.correo))
          HAVING COUNT(*) > 1
        ) d
      ),
      'alumnos_correo_filas_excedentes', (
        SELECT COALESCE(SUM(d.cnt - 1), 0)
        FROM (
          SELECT COUNT(*) AS cnt
          FROM public.alumnos_celex a
          WHERE a.correo IS NOT NULL
          GROUP BY LOWER(pg_catalog.btrim(a.correo))
          HAVING COUNT(*) > 1
        ) d
      ),
      'alumnos_rfc_grupos_duplicados', (
        SELECT COUNT(*)
        FROM (
          SELECT 1
          FROM public.alumnos_celex a
          WHERE a.rfc IS NOT NULL
          GROUP BY UPPER(pg_catalog.btrim(a.rfc))
          HAVING COUNT(*) > 1
        ) d
      ),
      'alumnos_rfc_filas_excedentes', (
        SELECT COALESCE(SUM(d.cnt - 1), 0)
        FROM (
          SELECT COUNT(*) AS cnt
          FROM public.alumnos_celex a
          WHERE a.rfc IS NOT NULL
          GROUP BY UPPER(pg_catalog.btrim(a.rfc))
          HAVING COUNT(*) > 1
        ) d
      ),
      'profesores_correo_grupos_duplicados', (
        SELECT COUNT(*)
        FROM (
          SELECT 1
          FROM public.profesores_celex p
          WHERE p.correo IS NOT NULL
          GROUP BY LOWER(pg_catalog.btrim(p.correo))
          HAVING COUNT(*) > 1
        ) d
      ),
      'profesores_correo_filas_excedentes', (
        SELECT COALESCE(SUM(d.cnt - 1), 0)
        FROM (
          SELECT COUNT(*) AS cnt
          FROM public.profesores_celex p
          WHERE p.correo IS NOT NULL
          GROUP BY LOWER(pg_catalog.btrim(p.correo))
          HAVING COUNT(*) > 1
        ) d
      ),
      'inscripciones_huerfanas_sin_alumno', (
        SELECT COUNT(*)
        FROM public.inscripciones_acreditadas i
        LEFT JOIN public.alumnos_celex a ON a.id = i.alumno_id
        WHERE a.id IS NULL
      ),
      'solicitudes_con_curso_inexistente', (
        SELECT COUNT(*)
        FROM public.solicitudes_preregistro s
        LEFT JOIN public.cursos_idiomas_celex c ON c.id = s.curso_id
        WHERE s.curso_id IS NOT NULL
          AND c.id IS NULL
      ),
      'cursos_por_idioma', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'idioma', g.idioma,
              'total_cursos', g.total_cursos
            )
            ORDER BY g.idioma
          ),
          '[]'::jsonb
        )
        FROM (
          SELECT c.idioma, COUNT(*) AS total_cursos
          FROM public.cursos_idiomas_celex c
          GROUP BY c.idioma
        ) g
      )
    ),

    -- 11. Inventario sanitizado de Supabase Auth (sin correos completos, contraseñas ni tokens)
    'seccion_11_auth_users_sanitizado', pg_catalog.jsonb_build_object(
      'total_usuarios', (SELECT COUNT(*) FROM auth.users),
      'cuentas', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'indice_cuenta', s.idx,
              'es_admin_objetivo', s.es_admin_objetivo,
              'dominio_correo', s.dominio_correo,
              'proveedor', s.proveedor,
              'correo_confirmado', s.correo_confirmado,
              'bloqueo_activo', s.bloqueo_activo,
              'created_at', s.created_at,
              'last_sign_in_at', s.last_sign_in_at
            )
            ORDER BY s.idx
          ),
          '[]'::jsonb
        )
        FROM (
          SELECT
            ROW_NUMBER() OVER (ORDER BY u.created_at, u.id) AS idx,
            (LOWER(COALESCE(u.email, '')) = 'admin.celex@ipn.mx') AS es_admin_objetivo,
            LOWER(pg_catalog.split_part(COALESCE(u.email, ''), '@', 2)) AS dominio_correo,
            u.raw_app_meta_data ->> 'provider' AS proveedor,
            (u.email_confirmed_at IS NOT NULL) AS correo_confirmado,
            COALESCE(u.banned_until > NOW(), FALSE) AS bloqueo_activo,
            u.created_at,
            u.last_sign_in_at
          FROM auth.users u
        ) s
      )
    ),

    -- 12. Inventario de Storage (buckets y conteo agregado de objetos)
    'seccion_12_storage', pg_catalog.jsonb_build_object(
      'buckets', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'id', b.id,
              'nombre', b.name,
              'es_publico', b.public,
              'created_at', b.created_at
            )
            ORDER BY b.name
          ),
          '[]'::jsonb
        )
        FROM storage.buckets b
      ),
      'objetos_por_bucket', (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'bucket_id', g.bucket_id,
              'total_objetos', g.total_objetos
            )
            ORDER BY g.bucket_id
          ),
          '[]'::jsonb
        )
        FROM (
          SELECT o.bucket_id, COUNT(*) AS total_objetos
          FROM storage.objects o
          GROUP BY o.bucket_id
        ) g
      )
    )
  )
) AS diagnostico_p1_1_json;
