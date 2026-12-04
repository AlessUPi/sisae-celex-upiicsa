# SISAE – CELEX UPIICSA IPN: Procedimiento de Respaldo, Transición Segura, Validación Local y Recuperación (Fase 17.4.2.2-A.2)

Este documento define el procedimiento reproducible para:
1. Ejecutar las pruebas locales aisladas del **Bloque A** en `C:\Users\Aless\SISAE-Sandbox` (`supabase_db_SISAE-Sandbox`) **solo tras recibir autorización expresa**.
2. Ejecutar posteriormente la transición segura en producción/remoto **eliminando cualquier ventana temporal** en la que existan usuarios vinculados mientras permisos antiguos (`GRANT ALL` / RLS deshabilitado) sigan activos.

> **Advertencia crítica sobre alcance de pruebas SQL (C10):**
> La simulación mediante `set_config('request.jwt.claim.sub', ...)` en PostgreSQL valida las políticas RLS, funciones `SECURITY DEFINER` y privilegios mínimos dentro de la base de datos, **pero NO demuestra por sí sola la emisión, firma, expiración ni verificación real de tokens JWT de Supabase Auth**. Las pruebas de autenticación JWT reales corresponden al **Bloque B** y al **Bloque E**.

---

## 1. Herramientas y restricciones de entorno (Windows)

- **Shell:** Windows PowerShell (sin modificar `ExecutionPolicy`; usar `npm.cmd` y `npx.cmd` en lugar de `npm.ps1`/`npx.ps1`).
- **Entorno local autorizado:** `C:\Users\Aless\SISAE-Sandbox` / contenedor `supabase_db_SISAE-Sandbox` (`PostgreSQL 17.12`, puertos `127.0.0.1:54321–54324`).
- **Prohibiciones permanentes de recuperación:**
  - **PROHIBIDO** utilizar reinicios destructivos automáticos (`DROP TABLE` automático o `supabase db reset` sin intervención manual autorizada).
  - **PROHIBIDO** desactivar RLS, restaurar `GRANT ALL` a `anon`/`authenticated` o reactivar contraseñas en texto plano como mecanismo de recuperación.
  - **PROHIBIDO** respaldar o registrar tokens JWT, `sisae_celex_auth_session` o credenciales reales en archivos de evidencia.

---

## 2. Inventario y dependencias de ejecución local (Solo tras autorización)

| Orden | Archivo | Precondiciones / Dependencias | Operación |
|---:|---|---|---|
| 1 | `nuevo-proyecto/supabase/tests/verify_sandbox_guard.mjs` (`--mode=DIAGNOSTIC --stage=EMPTY_PUBLIC`) | Contenedor `supabase_db_SISAE-Sandbox` activo, sin `.temp/project-ref` | Solo lectura: valida identidad local, firewall vivo y `isolation_evidence.json` |
| 2 | `nuevo-proyecto/supabase/tests/run_sandbox_prepare_and_migrate_local.mjs` (`--step=all --authorized`) | Esquema `public` vacío (`0` tablas), aislamiento `VERIFIED` y autorización expresa | Ejecuta con guardia `EXECUTION` por etapa: `00_base_schema_sanitized.sql` (`EMPTY_PUBLIC`), `00b_synthetic_seed.sql` (`BASE_SCHEMA_EMPTY_DATA`) y las 3 migraciones (`PRE_MIGRATION_SEEDED` → `POST_MIGRATION_01` → `POST_MIGRATION_02` → `POST_MIGRATION`) |
| 3 | `nuevo-proyecto/supabase/tests/run_security_tests_local.mjs` (`--authorized`) | Etapa `POST_MIGRATION` verificada + aislamiento `VERIFIED` | Ejecuta `phase_17_4_2_2_A_security_tests.sql` en `BEGIN...ROLLBACK` mediante `spawnSync` y reporta `#01`–`#48` diferenciando `#34` delegado |
| 4 | `nuevo-proyecto/supabase/tests/run_concurrency_tests_local.mjs` (`--authorized`) | Etapa `POST_MIGRATION` verificada + aislamiento `VERIFIED` | Ejecuta escenarios concurrentes multi-sesión con barrera `pg_advisory_lock`, cancelación acotada y limpieza verificada `try/finally` |

---

## 3. Secuencia exacta para ejecución local autorizada (Windows PowerShell)

> **NO ejecutar hasta recibir autorización expresa del propietario.** Los overrides de aislamiento están prohibidos y fueron eliminados (`VF-11`).

```powershell
# 1. Verificar aislamiento, firewall vivo y estado EMPTY_PUBLIC (solo lectura)
node c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto\supabase\tests\verify_sandbox_guard.mjs --mode=DIAGNOSTIC --stage=EMPTY_PUBLIC

# 2. (Solo tras autorización expresa) Ejecutar preparación ordenada (esquema base + semilla + 3 migraciones)
#    También puede ejecutarse paso a paso con --step=base-schema | synthetic-seed | migration-01 | migration-02 | migration-03
node c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto\supabase\tests\run_sandbox_prepare_and_migrate_local.mjs --step=all --authorized

# 3. Verificar estado estructural POST_MIGRATION mediante guardia (solo lectura)
node c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto\supabase\tests\verify_sandbox_guard.mjs --mode=DIAGNOSTIC --stage=POST_MIGRATION

# 4. Ejecutar la suite secuencial de los 48 criterios (#01-#48 con #34 delegado)
node c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto\supabase\tests\run_security_tests_local.mjs --authorized --batch-id=BATCH_A3_01

# 5. Ejecutar el arnés real de concurrencia (cubre #34 con sesiones independientes y limpieza verificada)
node c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto\supabase\tests\run_concurrency_tests_local.mjs --authorized --batch-id=BATCH_A3_01

# 6. Comprobar build y lint de la aplicación (compatible con Windows PowerShell)
Set-Location c:\Users\Aless\Downloads\proanda-main\nuevo-proyecto
npm.cmd run build
npm.cmd run lint

# 7. Verificar ausencia de residuos y sesiones activas de prueba en el sandbox
docker --context desktop-linux exec supabase_db_SISAE-Sandbox psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -X -c "SELECT count(*) AS residuals FROM public.support_tickets WHERE idempotency_key LIKE 'idem_run_%';"
```

---

## 4. Transición segura en entorno remoto (Futuro — Solo tras aprobación de Bloques A–E)

1. **Verificación previa:** Ejecutar `git status`, exportar respaldo lógico completo (`pg_dump --schema=public --no-owner`) y exportar respaldo local JSON **únicamente** de `localStorage['sisae_celex_soporte_v1']` (preservando `SISAE-SOP-2026-491373`, **nunca** `sisae_celex_auth_session`).
2. **Ventana de mantenimiento breve:** Mantener frontend en `DEMO_ISOLATED` (sin escrituras remotas).
3. **Aplicación ordenada (sin atomicidad asumida entre transacciones separadas):**
   - Aplicar `01`, `02` y `03` secuencialmente con `ON_ERROR_STOP=1`.
   - Dado que `01` y `02` crean únicamente tablas nuevas que nacen bloqueadas con RLS + `REVOKE ALL` y **no agregan ninguna columna** a las 6 tablas base, un fallo en `01` o `02` no expone columnas nuevas ni debilita el estado previo; y en `03`, la primera instrucción dentro de `BEGIN...COMMIT` revoca los permisos heredados y habilita RLS antes de agregar columnas incrementales.
   - **Impacto en el frontend actual:** Una vez aplicado `03`, las consultas antiguas `select('*')` sobre `alumnos_celex` o `inscripciones_acreditadas` fallarán por privilegios de columna hasta desplegar las adaptaciones de los Bloques B y C. Por ello el frontend debe permanecer en `DEMO_ISOLATED` durante el cambio.
4. **Verificación de permisos efectivos** antes de crear/vincular cuentas reales en `auth.users` ↔ `public.celex_user_roles`.
5. **Vinculación independiente:** `alu-1795787422431` (`2022600790`) y `alu-02` (`2022601144`) corresponden a dos personas distintas y nunca deben fusionarse.
6. **Importación autorizada de `SISAE-SOP-2026-491373`** mediante `admin_import_authorized_local_support_ticket` en un bloque posterior autorizado.
7. **Eliminación diferida de `alumnos_celex.password_hash`** mediante `supabase/manual_post_transition/01_drop_password_hash_manual_only.sql` solo tras autorización independiente.

---

## 5. Estrategia de recuperación ante fallos parciales (Rollback seguro)

- **Fallo en `01`, `02` o `03`:** Cada archivo ejecuta en `BEGIN ... COMMIT`, por lo que PostgreSQL revierte automáticamente el paso fallido. **No** aplicar reinicios destructivos automáticos: diagnosticar el error exacto, corregir el script y validar primero en `SISAE-Sandbox`.
- **Fallo tras activar `03` y antes de poblar usuarios:** El sistema queda en estado cerrado seguro (RLS activo, sin cuentas reales vinculadas). Corregir hacia adelante (`FORWARD FIX`) o restaurar respaldo lógico manual manteniendo RLS y permisos mínimos.
- **Protección histórica de `ON DELETE CASCADE` (propuesta futura — C04):** El esquema heredado `supabase_schema.sql` declara `ON DELETE CASCADE` en `inscripciones_acreditadas(alumno_id)` y `inscripciones_acreditadas(curso_id)`, lo cual conlleva riesgo de borrado accidental de historial académico. **No** se modifica silenciosamente en esta fase; se propone para una migración futura expresamente autorizada sustituirlo por `ON DELETE RESTRICT` combinado con bajas lógicas (`estado = 'CANCELADO'` / `activa = FALSE`).
