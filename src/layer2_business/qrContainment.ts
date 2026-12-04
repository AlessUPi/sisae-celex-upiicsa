// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CONTENCIÓN INMEDIATA DEL SERVICIO QR EXTERNO (FASE 17.4.2.2-B.3.7 / RB2-13)
// ============================================================================
// - Bloquea en ambos modos (DEMO_ISOLATED y SUPABASE_AUTH) la construcción y
//   renderización de URLs QR externas (en particular api.qrserver.com y
//   cualquier otro proveedor externo HTTP/HTTPS).
// - Contención no destructiva: jamás elimina ni modifica registros históricos
//   persistidos con un qrCodeUrl externo previo.
// - No sustituye el servicio por otro proveedor externo ni instala aún una
//   biblioteca QR (reservado a Fase B.9 y decisión pendiente DR-B2-01).
// ============================================================================

export const DISALLOWED_EXTERNAL_QR_HOSTS: readonly string[] = Object.freeze([
  'api.qrserver.com',
]);

export interface ReceiptQrDisplayResolution {
  readonly mode: 'LOCAL_CONTAINED_PLACEHOLDER';
  readonly renderExternalImage: false;
  readonly blockedPersistedExternalUrl: boolean;
  readonly validationFolio: string;
  readonly title: string;
  readonly notice: string;
}

/**
 * Determina si una cadena `qrCodeUrl` corresponde a un servicio QR externo
 * no permitido (incluyendo api.qrserver.com o cualquier origen HTTP/HTTPS/
 * protocol-relative externo).
 */
export function isDisallowedExternalQrUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const lower = trimmed.toLowerCase();

  // Cualquier referencia explícita a api.qrserver.com o URL remota externa
  if (DISALLOWED_EXTERNAL_QR_HOSTS.some((host) => lower.includes(host))) {
    return true;
  }

  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('//')) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return true;
    }
  } catch {
    // No es URL absoluta
  }

  return false;
}

/**
 * Resuelve la representación local segura del bloque de verificación del
 * comprobante sin emitir solicitudes de red ni mutar el objeto recibido.
 */
export function resolveReceiptQrDisplay(enrollment: {
  readonly folio: string;
  readonly qrCodeUrl?: string;
}): ReceiptQrDisplayResolution {
  const blockedPersistedExternalUrl = isDisallowedExternalQrUrl(enrollment.qrCodeUrl);

  return {
    mode: 'LOCAL_CONTAINED_PLACEHOLDER',
    renderExternalImage: false,
    blockedPersistedExternalUrl,
    validationFolio: enrollment.folio,
    title: 'Validación Local Activa',
    notice: blockedPersistedExternalUrl
      ? 'QR externo bloqueado por política de privacidad institucional. Generación QR local programada en Fase B.9.'
      : 'Verificación documental mediante folio y sello UDI. Generación QR local programada en Fase B.9.',
  };
}
