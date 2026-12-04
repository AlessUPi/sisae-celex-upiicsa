// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// RECURSOS VISUALES LOCALES DE BANDERAS Y RESPALDO GENÉRICO DE IDIOMAS
// (P0 — TRAMO A.5: SIN DEPENDENCIAS DE SERVIDORES EXTERNOS)
// ============================================================================
// Todos los recursos son SVG geométricos locales embebidos como data URI
// (dominio público / licencia libre), eliminando enlaces externos rotos,
// atributos src vacíos y fallos de red en demostración local.
// ============================================================================

export type LanguageFlagAssetId =
  | 'gb'
  | 'fr'
  | 'de'
  | 'it'
  | 'cn'
  | 'br'
  | 'jp'
  | 'kr'
  | 'es'
  | 'ru'
  | 'generic';

export interface LanguageVisualOption {
  id: LanguageFlagAssetId;
  label: string;
  country: string;
  imageUri: string;
}

function svgToDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(compact)}`;
}

// Bandera Reino Unido (Inglés)
const FLAG_GB_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="36" fill="#012169"/>
  <path d="M0,0 L60,36 M60,0 L0,36" stroke="#FFFFFF" stroke-width="7"/>
  <path d="M0,0 L60,36 M60,0 L0,36" stroke="#C8102E" stroke-width="3.6"/>
  <path d="M30,0 V36 M0,18 H60" stroke="#FFFFFF" stroke-width="11"/>
  <path d="M30,0 V36 M0,18 H60" stroke="#C8102E" stroke-width="6.5"/>
</svg>
`);

// Bandera Francia (Francés)
const FLAG_FR_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="20" height="36" x="0" fill="#002395"/>
  <rect width="20" height="36" x="20" fill="#FFFFFF"/>
  <rect width="20" height="36" x="40" fill="#ED2939"/>
</svg>
`);

// Bandera Alemania (Alemán)
const FLAG_DE_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="12" y="0" fill="#111111"/>
  <rect width="60" height="12" y="12" fill="#DD0000"/>
  <rect width="60" height="12" y="24" fill="#FFCE00"/>
</svg>
`);

// Bandera Italia (Italiano)
const FLAG_IT_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="20" height="36" x="0" fill="#009246"/>
  <rect width="20" height="36" x="20" fill="#FFFFFF"/>
  <rect width="20" height="36" x="40" fill="#CE2B37"/>
</svg>
`);

// Bandera China (Chino mandarín)
const FLAG_CN_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="36" fill="#DE2910"/>
  <polygon points="10,4.5 11.4,8.6 15.7,8.6 12.2,11.1 13.5,15.2 10,12.7 6.5,15.2 7.8,11.1 4.3,8.6 8.6,8.6" fill="#FFDE00"/>
  <circle cx="19.5" cy="4.5" r="1.4" fill="#FFDE00"/>
  <circle cx="22.8" cy="8.2" r="1.4" fill="#FFDE00"/>
  <circle cx="22.8" cy="13.2" r="1.4" fill="#FFDE00"/>
  <circle cx="19.5" cy="16.8" r="1.4" fill="#FFDE00"/>
</svg>
`);

// Bandera Brasil (Portugués)
const FLAG_BR_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="36" fill="#009B3A"/>
  <polygon points="30,4 54,18 30,32 6,18" fill="#FEDF00"/>
  <circle cx="30" cy="18" r="7.5" fill="#002776"/>
  <path d="M22.8,16.5 Q30,13.5 37.2,19.2" fill="none" stroke="#FFFFFF" stroke-width="1.6"/>
</svg>
`);

// Bandera Japón (Japonés)
const FLAG_JP_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="36" fill="#FFFFFF"/>
  <circle cx="30" cy="18" r="9.5" fill="#BC002D"/>
</svg>
`);

// Bandera Corea del Sur (Coreano)
const FLAG_KR_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="36" fill="#FFFFFF"/>
  <circle cx="30" cy="18" r="8" fill="#CD2E3A"/>
  <path d="M22,18 A8,8 0 0,0 38,18 A4,4 0 0,0 30,18 A4,4 0 0,1 22,18 Z" fill="#0047A0"/>
  <g stroke="#111111" stroke-width="1.4">
    <line x1="10" y1="8" x2="16" y2="12"/>
    <line x1="8" y1="11" x2="14" y2="15"/>
    <line x1="44" y1="12" x2="50" y2="8"/>
    <line x1="46" y1="15" x2="52" y2="11"/>
    <line x1="10" y1="28" x2="16" y2="24"/>
    <line x1="8" y1="25" x2="14" y2="21"/>
    <line x1="44" y1="24" x2="50" y2="28"/>
    <line x1="46" y1="21" x2="52" y2="25"/>
  </g>
</svg>
`);

// Bandera España (Español)
const FLAG_ES_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="9" y="0" fill="#AA151B"/>
  <rect width="60" height="18" y="9" fill="#F1BF00"/>
  <rect width="60" height="9" y="27" fill="#AA151B"/>
</svg>
`);

// Bandera Rusia (Ruso)
const FLAG_RU_SVG = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 36" preserveAspectRatio="xMidYMid slice">
  <rect width="60" height="12" y="0" fill="#FFFFFF"/>
  <rect width="60" height="12" y="12" fill="#0039A6"/>
  <rect width="60" height="12" y="24" fill="#D52B1E"/>
</svg>
`);

// Recurso gráfico genérico institucional CELEX (fallback seguro sin red)
export const GENERIC_LANGUAGE_VISUAL_URI = svgToDataUri(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 360" preserveAspectRatio="xMidYMid slice">
  <defs>
    <linearGradient id="celexBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#59152F"/>
      <stop offset="60%" stop-color="#6C1D45"/>
      <stop offset="100%" stop-color="#2B1020"/>
    </linearGradient>
  </defs>
  <rect width="600" height="360" fill="url(#celexBg)"/>
  <circle cx="485" cy="85" r="115" fill="#916733" opacity="0.22"/>
  <circle cx="115" cy="295" r="140" fill="#FFFFFF" opacity="0.06"/>
  <g transform="translate(300,155)" fill="none" stroke="#F8E7C8" stroke-opacity="0.85" stroke-width="5">
    <circle cx="0" cy="0" r="62"/>
    <ellipse cx="0" cy="0" rx="30" ry="62"/>
    <line x1="-62" y1="0" x2="62" y2="0"/>
    <path d="M-52,-30 Q0,-18 52,-30"/>
    <path d="M-52,30 Q0,18 52,30"/>
  </g>
  <text x="300" y="262" text-anchor="middle" fill="#FDE68A" font-family="Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="4">CELEX · UPIICSA · IPN</text>
</svg>
`);

export const LANGUAGE_VISUAL_OPTIONS: readonly LanguageVisualOption[] = [
  { id: 'gb', label: 'Reino Unido (Inglés)', country: 'Reino Unido', imageUri: FLAG_GB_SVG },
  { id: 'fr', label: 'Francia (Francés)', country: 'Francia', imageUri: FLAG_FR_SVG },
  { id: 'de', label: 'Alemania (Alemán)', country: 'Alemania', imageUri: FLAG_DE_SVG },
  { id: 'it', label: 'Italia (Italiano)', country: 'Italia', imageUri: FLAG_IT_SVG },
  { id: 'cn', label: 'China (Chino mandarín)', country: 'China', imageUri: FLAG_CN_SVG },
  { id: 'br', label: 'Brasil (Portugués)', country: 'Brasil', imageUri: FLAG_BR_SVG },
  { id: 'jp', label: 'Japón (Japonés)', country: 'Japón', imageUri: FLAG_JP_SVG },
  { id: 'kr', label: 'Corea del Sur (Coreano)', country: 'Corea del Sur', imageUri: FLAG_KR_SVG },
  { id: 'es', label: 'España (Español / Internacional)', country: 'España', imageUri: FLAG_ES_SVG },
  { id: 'ru', label: 'Rusia (Ruso)', country: 'Rusia', imageUri: FLAG_RU_SVG },
  { id: 'generic', label: 'Genérico institucional CELEX', country: 'CELEX IPN', imageUri: GENERIC_LANGUAGE_VISUAL_URI },
] as const;

const OPTION_BY_ID: ReadonlyMap<string, LanguageVisualOption> = new Map(
  LANGUAGE_VISUAL_OPTIONS.map((opt) => [opt.id, opt])
);

function normalizeKey(value: string | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function isValidLanguageFlagAssetId(value: unknown): value is LanguageFlagAssetId {
  return typeof value === 'string' && OPTION_BY_ID.has(value);
}

export function getLanguageVisualOption(assetId: string | undefined): LanguageVisualOption {
  if (assetId && OPTION_BY_ID.has(assetId)) {
    return OPTION_BY_ID.get(assetId)!;
  }
  return OPTION_BY_ID.get('generic')!;
}

/**
 * Resuelve el recurso visual local para un idioma a partir de:
 * 1) `flagAssetId` configurado explícitamente en el catálogo dinámico de idiomas.
 * 2) Coincidencia determinista por código o nombre normalizado.
 * 3) Recurso gráfico genérico institucional CELEX si no existe coincidencia.
 */
export function resolveLanguageVisual(params: {
  nombre?: string;
  codigo?: string;
  flagAssetId?: string;
}): LanguageVisualOption {
  if (params.flagAssetId && OPTION_BY_ID.has(params.flagAssetId)) {
    return OPTION_BY_ID.get(params.flagAssetId)!;
  }

  const code = (params.codigo || '').trim().toUpperCase();
  const name = normalizeKey(params.nombre);

  if (code === 'EN' || code === 'ING' || name.includes('ingles') || name.includes('english')) {
    return OPTION_BY_ID.get('gb')!;
  }
  if (code === 'FR' || code === 'FRA' || name.includes('frances') || name.includes('french')) {
    return OPTION_BY_ID.get('fr')!;
  }
  if (code === 'DE' || code === 'ALE' || name.includes('aleman') || name.includes('german')) {
    return OPTION_BY_ID.get('de')!;
  }
  if (code === 'IT' || code === 'ITA' || name.includes('italiano') || name.includes('italian')) {
    return OPTION_BY_ID.get('it')!;
  }
  if (
    code === 'ZH' ||
    code === 'CN' ||
    code === 'CHI' ||
    code === 'CMN' ||
    name.includes('chino') ||
    name.includes('mandarin')
  ) {
    return OPTION_BY_ID.get('cn')!;
  }
  if (code === 'PT' || code === 'POR' || name.includes('portugues')) {
    return OPTION_BY_ID.get('br')!;
  }
  if (code === 'JA' || code === 'JP' || code === 'JAP' || name.includes('japones')) {
    return OPTION_BY_ID.get('jp')!;
  }
  if (code === 'KO' || code === 'KR' || code === 'COR' || name.includes('coreano')) {
    return OPTION_BY_ID.get('kr')!;
  }
  if (code === 'ES' || code === 'ESP' || name.includes('espanol')) {
    return OPTION_BY_ID.get('es')!;
  }
  if (code === 'RU' || code === 'RUS' || name.includes('ruso')) {
    return OPTION_BY_ID.get('ru')!;
  }

  return OPTION_BY_ID.get('generic')!;
}
