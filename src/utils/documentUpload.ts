// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// UTILIDAD DE VALIDACIÓN Y METADATOS DOCUMENTALES (SOLO PROTOTIPO LOCAL)
// ============================================================================

export type DocumentTypeLabel = 'PDF' | 'JPG' | 'JPEG' | 'PNG';

export interface SelectedDocument {
  file: File;
  name: string;
  size: number;
  mimeType: string;
  typeLabel: DocumentTypeLabel;
  objectUrl: string;
  sha256?: string;
}

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_EXTENSION_MIMES: Record<'pdf' | 'png' | 'jpg' | 'jpeg', string[]> = {
  pdf: ['application/pdf'],
  png: ['image/png'],
  jpg: ['image/jpeg', 'image/jpg'],
  jpeg: ['image/jpeg', 'image/jpg']
};

export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/**
 * Valida extensión permitida, tamaño (> 0 y <= 5 MB) y compatibilidad estricta
 * entre extensión y tipo MIME declarado.
 */
export const validateSelectedDocument = (
  file: File
): { valid: true; typeLabel: DocumentTypeLabel; mimeType: string } | { valid: false; error: string } => {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, error: 'El archivo seleccionado está vacío o no se puede leer.' };
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      valid: false,
      error: `El archivo "${file.name}" supera el tamaño máximo permitido de 5 MB (${formatFileSize(file.size)}).`
    };
  }

  const parts = file.name.split('.');
  if (parts.length < 2) {
    return {
      valid: false,
      error: `El archivo "${file.name}" no cuenta con una extensión válida (PDF, JPG, JPEG o PNG).`
    };
  }

  const ext = (parts.pop() || '').toLowerCase();
  if (ext !== 'pdf' && ext !== 'png' && ext !== 'jpg' && ext !== 'jpeg') {
    return {
      valid: false,
      error: `Extensión no permitida para "${file.name}". Solo se aceptan archivos PDF, JPG, JPEG o PNG.`
    };
  }

  const mime = (file.type || '').trim().toLowerCase();
  const compatibleMimes = ALLOWED_EXTENSION_MIMES[ext];

  // Si el navegador reporta un MIME distinto a octet-stream, debe corresponder estrictamente a la extensión
  if (mime && mime !== 'application/octet-stream' && !compatibleMimes.includes(mime)) {
    return {
      valid: false,
      error: `El tipo de archivo declarado (${mime}) no coincide con la extensión .${ext} de "${file.name}".`
    };
  }

  const typeLabel: DocumentTypeLabel =
    ext === 'pdf' ? 'PDF' : ext === 'png' ? 'PNG' : ext === 'jpeg' ? 'JPEG' : 'JPG';

  const normalizedMime =
    ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg';

  return { valid: true, typeLabel, mimeType: normalizedMime };
};

/**
 * Calcula la huella SHA-256 del archivo usando Web Crypto API y verifica firma binaria básica
 * cuando el navegador proporciona lectura de bytes.
 */
export const computeDocumentFingerprint = async (
  file: File,
  expectedType: DocumentTypeLabel
): Promise<{ valid: true; sha256?: string } | { valid: false; error: string }> => {
  try {
    if (typeof file.arrayBuffer !== 'function') {
      return { valid: true };
    }
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length === 0) {
      return { valid: false, error: 'El contenido del archivo está vacío.' };
    }

    // Validación básica de firma binaria para formatos autorizados
    if (expectedType === 'PDF') {
      const isPdfSig =
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d;
      if (!isPdfSig) {
        return { valid: false, error: `El contenido de "${file.name}" no corresponde a un documento PDF válido.` };
      }
    } else if (expectedType === 'PNG') {
      const isPngSig =
        bytes.length >= 4 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;
      if (!isPngSig) {
        return { valid: false, error: `El contenido de "${file.name}" no corresponde a una imagen PNG válida.` };
      }
    } else {
      const isJpegSig = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      if (!isJpegSig) {
        return { valid: false, error: `El contenido de "${file.name}" no corresponde a una imagen JPG/JPEG válida.` };
      }
    }

    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      const sha256 = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
      return { valid: true, sha256 };
    }

    return { valid: true };
  } catch {
    return {
      valid: false,
      error: `No fue posible leer el contenido del archivo "${file.name}".`
    };
  }
};

export const buildLocalDocumentMetadata = (
  doc: Pick<SelectedDocument, 'name' | 'size' | 'sha256'>
): string => {
  const base = `archivo-local://${encodeURIComponent(doc.name)} (${formatFileSize(doc.size)})`;
  return doc.sha256 ? `${base}#sha256:${doc.sha256}` : base;
};

export const extractDocumentFingerprint = (url?: string): string | null => {
  if (!url) return null;
  const match = /#sha256:([a-f0-9]{64})$/i.exec(url.trim());
  return match ? match[1].toLowerCase() : null;
};

export const isSameDocumentMetadata = (currentUrl?: string, nextUrl?: string): boolean => {
  const curr = (currentUrl || '').trim();
  const next = (nextUrl || '').trim();
  if (!curr || !next) return curr === next;

  const currHash = extractDocumentFingerprint(curr);
  const nextHash = extractDocumentFingerprint(next);

  // Si ambos registros tienen huella SHA-256, comparar el contenido real
  if (currHash && nextHash) {
    return currHash === nextHash;
  }

  // Si el registro histórico carece de huella, no es posible verificar igualdad de contenido:
  // solo se considera igual si la cadena exacta coincide (sin sustitución explícita)
  return curr === next;
};

export const describeStoredDocument = (url?: string): { status: string; attached: boolean } => {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { status: 'No adjuntado', attached: false };
  }
  const withoutHash = trimmed.replace(/#sha256:[a-f0-9]{64}$/i, '');
  if (withoutHash.startsWith('archivo-local://')) {
    const rawName = withoutHash.slice('archivo-local://'.length);
    try {
      const decoded = decodeURIComponent(rawName);
      return {
        status: `Archivo registrado (solo metadatos): ${decoded}`,
        attached: true
      };
    } catch {
      return {
        status: `Archivo registrado (solo metadatos): ${rawName}`,
        attached: true
      };
    }
  }
  return {
    status: 'Archivo registrado (solo metadatos)',
    attached: true
  };
};
