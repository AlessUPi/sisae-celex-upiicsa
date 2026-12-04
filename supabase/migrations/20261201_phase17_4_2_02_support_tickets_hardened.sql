-- ============================================================================
-- SISAE – MÓDULO CELEX UPIICSA IPN
-- FASE 17.4.2.2-A.2 (PASO 2): TABLAS Y POLÍTICAS RLS DE SOPORTE (BLOQUE C08)
-- Requiere: Paso 1 ejecutado.
-- ============================================================================
-- NOTA DE TRANSICIÓN SIN VENTANA EXPUESTA (C05):
--   Este paso crea únicamente las 3 tablas nuevas de soporte ya protegidas con
--   RLS y sin permisos de escritura directa para clientes.
--   Las RPCs atómicas de soporte que integran auditoría SERVER_VERIFIED y
--   solicitudes_preregistro.alumno_id se crean en el Paso 3 inmediatamente
--   después de cerrar los permisos heredados de las 6 tablas originales.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id VARCHAR(80) PRIMARY KEY,
  folio VARCHAR(40) NOT NULL UNIQUE,
  student_id VARCHAR(50) NOT NULL REFERENCES public.alumnos_celex(id) ON DELETE RESTRICT,
  category VARCHAR(40) NOT NULL,
  subject VARCHAR(120) NOT NULL,
  description VARCHAR(2000) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'REGISTRADA',
  related_request_id VARCHAR(50) REFERENCES public.solicitudes_preregistro(id) ON DELETE SET NULL,
  related_enrollment_id VARCHAR(50) REFERENCES public.inscripciones_acreditadas(id) ON DELETE SET NULL,
  idempotency_key VARCHAR(100),
  request_fingerprint VARCHAR(64),
  import_source VARCHAR(60),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  imported_at TIMESTAMPTZ
);

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS request_fingerprint VARCHAR(64),
  ADD COLUMN IF NOT EXISTS import_source VARCHAR(60),
  ADD COLUMN IF NOT EXISTS imported_at TIMESTAMPTZ;

-- Reconciliación exacta de constraints en support_tickets (sin LIKE ambiguo: C02)
DO $$
BEGIN
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_idempotency_key_key;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS uq_support_tickets_student_idempotency;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_folio_format;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_category;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_status;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_subject_len;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_description_len;
  ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS chk_support_tickets_dates_order;

  ALTER TABLE public.support_tickets
    ADD CONSTRAINT uq_support_tickets_student_idempotency UNIQUE (student_id, idempotency_key),
    ADD CONSTRAINT chk_support_tickets_folio_format CHECK (folio ~ '^SISAE-SOP-[0-9]{4}-[0-9]{6}$'),
    ADD CONSTRAINT chk_support_tickets_category CHECK (category IN (
      'PROBLEMAS_ACCESO', 'INSCRIPCIONES_PRERREGISTRO', 'PAGOS_DOCUMENTOS',
      'CURSOS_HORARIOS', 'CALIFICACIONES_HISTORIAL', 'PROBLEMAS_TECNICOS', 'OTROS'
    )),
    ADD CONSTRAINT chk_support_tickets_status CHECK (status IN (
      'REGISTRADA', 'EN_ATENCION', 'REQUIERE_INFORMACION', 'RESUELTA', 'CERRADA'
    )),
    ADD CONSTRAINT chk_support_tickets_subject_len CHECK (pg_catalog.char_length(pg_catalog.btrim(subject)) BETWEEN 5 AND 120),
    ADD CONSTRAINT chk_support_tickets_description_len CHECK (pg_catalog.char_length(pg_catalog.btrim(description)) BETWEEN 20 AND 2000),
    ADD CONSTRAINT chk_support_tickets_dates_order CHECK (updated_at >= created_at);
END;
$$;

CREATE INDEX IF NOT EXISTS idx_support_tickets_student_updated
  ON public.support_tickets(student_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status
  ON public.support_tickets(status);

CREATE TABLE IF NOT EXISTS public.support_messages (
  id VARCHAR(80) PRIMARY KEY,
  ticket_id VARCHAR(80) NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  author_id VARCHAR(50) NOT NULL,
  author_role VARCHAR(20) NOT NULL,
  author_label VARCHAR(150) NOT NULL,
  content VARCHAR(2000) NOT NULL,
  reply_idempotency_key VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.support_messages
  ADD COLUMN IF NOT EXISTS reply_idempotency_key VARCHAR(100);

DO $$
BEGIN
  ALTER TABLE public.support_messages DROP CONSTRAINT IF EXISTS chk_support_messages_role;
  ALTER TABLE public.support_messages DROP CONSTRAINT IF EXISTS chk_support_messages_content_len;
  ALTER TABLE public.support_messages DROP CONSTRAINT IF EXISTS uq_support_messages_ticket_idempotency;

  ALTER TABLE public.support_messages
    ADD CONSTRAINT chk_support_messages_role CHECK (author_role IN ('ALUMNO', 'PERSONAL')),
    ADD CONSTRAINT chk_support_messages_content_len CHECK (pg_catalog.char_length(pg_catalog.btrim(content)) BETWEEN 1 AND 2000),
    ADD CONSTRAINT uq_support_messages_ticket_idempotency UNIQUE (ticket_id, reply_idempotency_key);
END;
$$;

CREATE INDEX IF NOT EXISTS idx_support_messages_ticket_created
  ON public.support_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.support_status_history (
  id VARCHAR(80) PRIMARY KEY,
  ticket_id VARCHAR(80) NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  from_status VARCHAR(30),
  to_status VARCHAR(30) NOT NULL,
  changed_by VARCHAR(50) NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note TEXT
);

DO $$
BEGIN
  ALTER TABLE public.support_status_history DROP CONSTRAINT IF EXISTS chk_support_history_from_status;
  ALTER TABLE public.support_status_history DROP CONSTRAINT IF EXISTS chk_support_history_to_status;

  ALTER TABLE public.support_status_history
    ADD CONSTRAINT chk_support_history_from_status CHECK (from_status IS NULL OR from_status IN (
      'REGISTRADA', 'EN_ATENCION', 'REQUIERE_INFORMACION', 'RESUELTA', 'CERRADA'
    )),
    ADD CONSTRAINT chk_support_history_to_status CHECK (to_status IN (
      'REGISTRADA', 'EN_ATENCION', 'REQUIERE_INFORMACION', 'RESUELTA', 'CERRADA'
    ));
END;
$$;

CREATE INDEX IF NOT EXISTS idx_support_status_history_ticket_changed
  ON public.support_status_history(ticket_id, changed_at ASC);

-- RLS estricta y revocación total de escrituras directas desde el nacimiento de las tablas
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_status_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_tickets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.support_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.support_status_history FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.support_tickets TO authenticated;
GRANT SELECT ON public.support_messages TO authenticated;
GRANT SELECT ON public.support_status_history TO authenticated;

DROP POLICY IF EXISTS p_support_tickets_select_own ON public.support_tickets;
CREATE POLICY p_support_tickets_select_own
  ON public.support_tickets
  FOR SELECT
  TO authenticated
  USING (student_id = public.current_authenticated_student_id());

DROP POLICY IF EXISTS p_support_messages_select_own ON public.support_messages;
CREATE POLICY p_support_messages_select_own
  ON public.support_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.support_tickets t
      WHERE t.id = support_messages.ticket_id
        AND t.student_id = public.current_authenticated_student_id()
    )
  );

DROP POLICY IF EXISTS p_support_history_select_own ON public.support_status_history;
CREATE POLICY p_support_history_select_own
  ON public.support_status_history
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.support_tickets t
      WHERE t.id = support_status_history.ticket_id
        AND t.student_id = public.current_authenticated_student_id()
    )
  );

COMMIT;
