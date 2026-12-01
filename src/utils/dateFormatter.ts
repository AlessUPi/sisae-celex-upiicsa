// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// UTILIDAD DE FORMATEO DE FECHAS Y HORAS (es-MX / America/Mexico_City)
// ============================================================================

const MEXICO_CITY_TIMEZONE = 'America/Mexico_City';

const dateTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  timeZone: MEXICO_CITY_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

const dateOnlyFormatter = new Intl.DateTimeFormat('es-MX', {
  timeZone: MEXICO_CITY_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

/**
 * Parsea de manera segura una cadena de fecha evitando conversiones dobles.
 * - Si contiene 'Z' o desplazamiento explícito (+HH:MM / -HH:MM), se interpreta tal cual.
 * - Si proviene del formato previo sin 'Z' generado por submitPreRegistration()
 *   ('YYYY-MM-DD HH:mm' cuando `assumeUtcForNaiveServiceFormat` es true), se interpreta como UTC.
 * - Si es un registro histórico sin zona horaria ('YYYY-MM-DD HH:mm' o 'YYYY-MM-DD'),
 *   se interpreta directamente en horario local de Ciudad de México (-06:00).
 */
export function parseInstitutionDate(
  rawDate?: string,
  options?: { assumeUtcForNaiveServiceFormat?: boolean }
): Date | null {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  // 1. ISO 8601 con zona horaria explícita (Z u offset)
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 2. Formato 'YYYY-MM-DD HH:mm' o 'YYYY-MM-DDTHH:mm' sin zona horaria
  const dateTimeMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (dateTimeMatch) {
    const [, datePart, timePart, secPart] = dateTimeMatch;
    const secs = secPart || '00';
    const suffix = options?.assumeUtcForNaiveServiceFormat ? 'Z' : '-06:00';
    const d = new Date(`${datePart}T${timePart}:${secs}${suffix}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 3. Formato solo fecha 'YYYY-MM-DD'
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T12:00:00-06:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 4. Formato institucional 'DD/MM/AAAA' (ej. '10/02/2026')
  const dmyMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const [, dayStr, monthStr, yearStr] = dmyMatch;
    const day = Number(dayStr);
    const month = Number(monthStr);
    const year = Number(yearStr);
    const d = new Date(`${yearStr}-${monthStr}-${dayStr}T12:00:00-06:00`);
    if (
      !Number.isNaN(d.getTime()) &&
      d.getUTCFullYear() === year &&
      d.getUTCMonth() + 1 === month &&
      d.getUTCDate() === day
    ) {
      return d;
    }
    return null;
  }

  // 5. Respaldo general
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * Determina si una solicitud proviene del servicio previo que omitía el sufijo 'Z' en toISOString().
 * Los registros semilla históricos tienen IDs cortos ('req-01', 'req-02', 'req-03').
 */
export function isLegacyServiceUtcFormat(requestId?: string, rawDate?: string): boolean {
  if (!rawDate || /(Z|[+-]\d{2}:\d{2})$/i.test(rawDate.trim())) return false;
  if (!requestId) return false;
  // Los registros creados por el servicio tienen IDs tipo req-<timestamp> o req-<uuid>
  return /^req-(?:\d{10,}|[0-9a-f]{8}-)/i.test(requestId);
}

/**
 * Formatea fecha y hora en DD/MM/AAAA HH:mm (24 horas, es-MX, America/Mexico_City).
 */
export function formatDateTimeMexicoCity(
  rawDate?: string,
  options?: { assumeUtcForNaiveServiceFormat?: boolean }
): string {
  const date = parseInstitutionDate(rawDate, options);
  if (!date) return 'No disponible';
  return dateTimeFormatter.format(date).replace(',', '');
}

/**
 * Formatea únicamente la fecha en DD/MM/AAAA (es-MX, America/Mexico_City).
 */
export function formatDateOnlyMexicoCity(
  rawDate?: string,
  options?: { assumeUtcForNaiveServiceFormat?: boolean }
): string {
  const date = parseInstitutionDate(rawDate, options);
  if (!date) return 'No disponible';
  return dateOnlyFormatter.format(date);
}

/**
 * Obtiene la clave YYYY-MM-DD en zona America/Mexico_City para filtros por intervalo de fechas.
 */
export function getMexicoCityDateKey(
  rawDate?: string,
  options?: { assumeUtcForNaiveServiceFormat?: boolean }
): string | null {
  const date = parseInstitutionDate(rawDate, options);
  if (!date) return null;
  const parts = dateOnlyFormatter.formatToParts(date);
  const day = parts.find(p => p.type === 'day')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const year = parts.find(p => p.type === 'year')?.value;
  if (!day || !month || !year) return null;
  return `${year}-${month}-${day}`;
}

export interface CourseTemporalProgress {
  available: boolean;
  percentage: number | null;
  phase: 'UPCOMING' | 'IN_PROGRESS' | 'FINISHED' | 'UNAVAILABLE';
  startKey: string | null;
  endKey: string | null;
  todayKey: string | null;
}

/**
 * Calcula el avance temporal del curso (0 a 100%) utilizando fechas reales en America/Mexico_City.
 * - Antes de fechaInicio: 0%
 * - Durante el periodo: proporción de tiempo transcurrido
 * - Después de fechaFin: 100%
 * - Sin fechas válidas o intervalo negativo: available = false, percentage = null
 */
export function calculateCourseTemporalProgress(
  fechaInicio?: string,
  fechaFin?: string,
  referenceDate: Date = new Date()
): CourseTemporalProgress {
  const startKey = getMexicoCityDateKey(fechaInicio);
  const endKey = getMexicoCityDateKey(fechaFin);
  const todayKey = getMexicoCityDateKey(referenceDate.toISOString());

  if (!startKey || !endKey || !todayKey || startKey > endKey) {
    return {
      available: false,
      percentage: null,
      phase: 'UNAVAILABLE',
      startKey,
      endKey,
      todayKey
    };
  }

  if (todayKey < startKey) {
    return {
      available: true,
      percentage: 0,
      phase: 'UPCOMING',
      startKey,
      endKey,
      todayKey
    };
  }

  if (todayKey >= endKey) {
    return {
      available: true,
      percentage: 100,
      phase: 'FINISHED',
      startKey,
      endKey,
      todayKey
    };
  }

  const startMs = new Date(`${startKey}T00:00:00-06:00`).getTime();
  const endMs = new Date(`${endKey}T23:59:59-06:00`).getTime();
  const nowMs = referenceDate.getTime();
  const totalSpan = endMs - startMs;

  if (!Number.isFinite(totalSpan) || totalSpan <= 0) {
    return {
      available: false,
      percentage: null,
      phase: 'UNAVAILABLE',
      startKey,
      endKey,
      todayKey
    };
  }

  const rawRatio = ((nowMs - startMs) / totalSpan) * 100;
  const clamped = Math.min(100, Math.max(0, Math.round(rawRatio)));

  return {
    available: true,
    percentage: clamped,
    phase: 'IN_PROGRESS',
    startKey,
    endKey,
    todayKey
  };
}
