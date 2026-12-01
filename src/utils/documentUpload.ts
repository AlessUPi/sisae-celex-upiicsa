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
}

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024; // 5 MB

export const formatFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const validateSelectedDocument = (
  file: File
): { valid: true; typeLabel: DocumentTypeLabel; mimeType: string } | { valid: false; error: string } => {
  if (!file || file.size <= 0) {
    return { valid: false, error: 'El archivo seleccionado está vacío o no se puede leer.' };
  }

  if (file.size > MAX_DOCUMENT_BYTES) {
    return {
      valid: false,
      error: `El archivo "${file.name}" supera el tamaño máximo permitido de 5 MB (${formatFileSize(file.size)}).`
    };
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const mime = (file.type || '').toLowerCase();

  const isPdf = mime === 'application/pdf' || (ext === 'pdf' && (!mime || mime === 'application/octet-stream'));
  const isPng = mime === 'image/png' || (ext === 'png' && (!mime || mime === 'application/octet-stream'));
  const isJpeg =
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    ((ext === 'jpg' || ext === 'jpeg') && (!mime || mime === 'application/octet-stream'));

  if (!isPdf && !isPng && !isJpeg) {
    return {
      valid: false,
      error: `Formato no permitido para "${file.name}". Solo se aceptan archivos PDF, JPG, JPEG o PNG.`
    };
  }

  const typeLabel: DocumentTypeLabel = isPdf
    ? 'PDF'
    : isPng
    ? 'PNG'
    : ext === 'jpeg'
    ? 'JPEG'
    : 'JPG';

  const normalizedMime = isPdf ? 'application/pdf' : isPng ? 'image/png' : 'image/jpeg';

  return { valid: true, typeLabel, mimeType: normalizedMime };
};

export const buildLocalDocumentMetadata = (doc: Pick<SelectedDocument, 'name' | 'size'>): string =>
  `archivo-local://${encodeURIComponent(doc.name)} (${formatFileSize(doc.size)})`;

export const describeStoredDocument = (url?: string): { status: string; attached: boolean } => {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { status: 'No adjuntado', attached: false };
  }
  if (trimmed.startsWith('archivo-local://')) {
    const rawName = trimmed.slice('archivo-local://'.length);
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
