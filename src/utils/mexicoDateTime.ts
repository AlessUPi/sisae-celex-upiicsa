// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// UTILIDAD CANÓNICA DE FECHAS Y ZONA HORARIA (America/Mexico_City — F.2-R1)
// ============================================================================
// Reglas:
// 1. Todo registro nuevo almacena marca temporal canónica ISO-8601 UTC (`...Z`).
// 2. Toda marca temporal con zona horaria explícita (`Z` o `±HH:MM`) se presenta
//    al usuario en `America/Mexico_City`.
// 3. Fechas históricas ambiguas sin zona horaria (ej. "21/01/2026" o "2026-01-21 14:15")
//    se conservan tal como fueron registradas sin reinterpretar su zona horaria.
// ============================================================================

export const MEXICO_CITY_TIMEZONE = 'America/Mexico_City';

const EXPLICIT_TZ_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i;

const LEGACY_NAIVE_UTC_SECONDS_REGEX =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/;

const EPOCH_MS_AUDIT_ID_REGEX = /^aud-(\d{13})(?:-|$)/;

export function toCanonicalIsoTimestamp(date: Date = new Date()): string {
  return date.toISOString();
}

export function hasExplicitTimezone(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return EXPLICIT_TZ_ISO_REGEX.test(raw.trim());
}

/**
 * Resuelve a ISO-8601 UTC únicamente cuando existe prueba determinista de origen UTC:
 * 1. La marca ya incluye zona horaria explícita (`Z` o `±HH:MM`).
 * 2. Es un registro de auditoría local heredado (`YYYY-MM-DD HH:mm:ss`) cuyo ID
 *    `aud-<epochMs>-...` coincide con el instante UTC dentro de un margen <= 2000 ms.
 *
 * Para registros históricos ambiguos sin zona explícita (p. ej. "21/01/2026" o
 * "2026-01-21 14:15" o semillas "aud-01") devuelve null y nunca asume zona horaria.
 */
export function resolveVerifiableUtcTimestamp(
  raw: string | null | undefined,
  recordId?: string
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (hasExplicitTimezone(trimmed)) {
    return trimmed;
  }

  const secMatch = LEGACY_NAIVE_UTC_SECONDS_REGEX.exec(trimmed);
  if (secMatch && recordId) {
    const idMatch = EPOCH_MS_AUDIT_ID_REGEX.exec(recordId.trim());
    if (idMatch) {
      const idEpochMs = Number(idMatch[1]);
      const candidateIso = `${secMatch[1]}T${secMatch[2]}.000Z`;
      const candidateMs = Date.parse(candidateIso);
      if (Number.isFinite(idEpochMs) && Number.isFinite(candidateMs)) {
        if (Math.abs(candidateMs - idEpochMs) <= 2000) {
          return candidateIso;
        }
      }
    }
  }

  return null;
}

/**
 * Obtiene una marca comparable en milisegundos para ordenamiento cronológico seguro.
 * Prioriza instantes UTC verificables y cae de forma estable en fechas calendario
 * únicamente para ordenamiento relativo (sin modificar valores almacenados).
 */
export function parseComparableTimestampMs(
  raw: string | null | undefined,
  recordId?: string
): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const verifiableUtc = resolveVerifiableUtcTimestamp(trimmed, recordId);
  if (verifiableUtc) {
    const ms = Date.parse(verifiableUtc);
    return Number.isFinite(ms) ? ms : null;
  }

  const ymdTime = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (ymdTime) {
    const ms = Date.parse(`${ymdTime[1]}T${ymdTime[2]}:${ymdTime[3] || '00'}-06:00`);
    return Number.isFinite(ms) ? ms : null;
  }

  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (dmy) {
    const ms = Date.parse(`${dmy[3]}-${dmy[2]}-${dmy[1]}T12:00:00-06:00`);
    return Number.isFinite(ms) ? ms : null;
  }

  const fallback = Date.parse(trimmed);
  return Number.isFinite(fallback) ? fallback : null;
}

/**
 * Formatea marcas temporales con origen UTC verificable en `America/Mexico_City`.
 * No reinterpreta ni altera fechas históricas ambiguas sin indicador de zona horaria.
 * Es idempotente: nunca aplica conversiones dobles sobre cadenas ya formateadas.
 */
export function formatMexicoCityDateTime(
  raw: string | null | undefined,
  options?: { recordId?: string }
): string {
  if (!raw || typeof raw !== 'string') return '—';
  const trimmed = raw.trim();
  if (!trimmed) return '—';

  const verifiableUtc = resolveVerifiableUtcTimestamp(trimmed, options?.recordId);
  if (!verifiableUtc) {
    return trimmed;
  }

  const parsed = new Date(verifiableUtc);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }

  try {
    const formatted = new Intl.DateTimeFormat('es-MX', {
      timeZone: MEXICO_CITY_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(parsed);
    return `${formatted} (CDMX)`;
  } catch {
    return trimmed;
  }
}

/**
 * Formatea solo la fecha en `America/Mexico_City` cuando la cadena tiene zona explícita;
 * conserva fechas históricas ambiguas sin alteración.
 */
export function formatMexicoCityDateOnly(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '—';
  const trimmed = raw.trim();
  if (!trimmed) return '—';

  if (!hasExplicitTimezone(trimmed)) {
    return trimmed.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(trimmed)
      ? trimmed.slice(0, 10)
      : trimmed;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }

  try {
    return new Intl.DateTimeFormat('es-MX', {
      timeZone: MEXICO_CITY_TIMEZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(parsed);
  } catch {
    return trimmed.slice(0, 10);
  }
}

/**
 * Devuelve la fecha calendario actual (o de un objeto Date) en formato DD/MM/AAAA
 * estrictamente en la zona horaria America/Mexico_City (evita dependencia de TZ del navegador).
 */
export function formatMexicoCityCalendarDate(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('es-MX', {
      timeZone: MEXICO_CITY_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(date);
  } catch {
    const iso = date.toISOString().slice(0, 10);
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
}
