import type { ProductRecord } from '../types/commerce';

export interface ParsedTileDimensions {
  /** Exact tile width in centimeters (e.g. 60) */
  widthCm: number;
  /** Exact tile height in centimeters (e.g. 120) */
  heightCm: number;
  /** Human-readable source label indicating exact parsed vs derived */
  source: 'dimensions' | 'carton_area' | 'default';
  /** Formatted short label like "60×120 سم" */
  label: string;
}

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '٫': '.',
  '،': '.',
};

function normalizeDigits(raw: string): string {
  return raw
    .split('')
    .map((ch) => ARABIC_DIGIT_MAP[ch] ?? ch)
    .join('');
}

function toCentimeters(value: number, unitHint: string): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const u = unitHint.toLowerCase();
  if (u.includes('mm') || u.includes('مم') || u.includes('ملم')) {
    return value / 10;
  }
  if ((u === 'm' || u === 'م' || u.includes('متر')) && value <= 5) {
    return value * 100;
  }
  // Heuristic: values like 0.6 or 1.2 without explicit cm are meters
  if (value > 0 && value <= 3.5 && !u.includes('cm') && !u.includes('سم')) {
    return value * 100;
  }
  // Heuristic: values >= 200 without explicit unit (e.g. 600x1200) are millimeters
  if (value >= 200 && !u.includes('cm') && !u.includes('سم')) {
    return value / 10;
  }
  return value;
}

function clampDim(cm: number): number {
  if (!Number.isFinite(cm) || cm <= 0) return 60;
  return Math.round(Math.max(5, Math.min(350, cm)) * 10) / 10;
}

/**
 * Parses real physical ceramic tile dimensions (width × height in cm)
 * from product metadata. Supports Arabic digits, decimals, and ×, x, * separators,
 * cm/mm/m units, single square dimensions (e.g. "80 cm"), and falls back cleanly
 * to deriving square side length from sqmPerCarton / piecesPerCarton.
 */
export function parseTileDimensionsCm(
  product: Pick<ProductRecord, 'dimensions' | 'sqmPerCarton' | 'piecesPerCarton'>
): ParsedTileDimensions {
  const raw = normalizeDigits(String(product.dimensions || '')).trim();
  const unitHint = raw;

  if (raw) {
    // Match two numbers separated by ×, x, X, *, by, or /
    const pairMatch = raw.match(
      /(\d+(?:\.\d+)?)\s*(?:cm|mm|m|سم|مم|ملم|م)?\s*[×xX*\/]\s*(\d+(?:\.\d+)?)\s*(cm|mm|m|سم|مم|ملم|م)?/i
    );
    if (pairMatch) {
      const a = Number(pairMatch[1]);
      const b = Number(pairMatch[2]);
      const explicitUnit = pairMatch[3] || unitHint;
      const w = clampDim(toCentimeters(a, explicitUnit));
      const h = clampDim(toCentimeters(b, explicitUnit));
      if (w >= 5 && h >= 5) {
        return {
          widthCm: w,
          heightCm: h,
          source: 'dimensions',
          label: `${w}×${h} سم`,
        };
      }
    }

    // Match single dimension (square tile e.g. "80 cm" or "60")
    const singleMatch = raw.match(/(\d+(?:\.\d+)?)\s*(cm|mm|m|سم|مم|ملم|م)?/i);
    if (singleMatch) {
      const val = Number(singleMatch[1]);
      const explicitUnit = singleMatch[2] || unitHint;
      const side = clampDim(toCentimeters(val, explicitUnit));
      if (side >= 5) {
        return {
          widthCm: side,
          heightCm: side,
          source: 'dimensions',
          label: `${side}×${side} سم`,
        };
      }
    }
  }

  // Exact fallback from piece coverage inside carton (sqmPerCarton / piecesPerCarton)
  const sqmPerCarton = Number(product.sqmPerCarton || 0);
  const piecesPerCarton = Number(product.piecesPerCarton || 0);
  if (sqmPerCarton > 0 && piecesPerCarton > 0) {
    const pieceSqm = sqmPerCarton / piecesPerCarton;
    const sideCm = clampDim(Math.sqrt(pieceSqm) * 100);
    return {
      widthCm: sideCm,
      heightCm: sideCm,
      source: 'carton_area',
      label: `${sideCm}×${sideCm} سم`,
    };
  }

  return {
    widthCm: 60,
    heightCm: 60,
    source: 'default',
    label: '60×60 سم',
  };
}

/**
 * Infers realistic surface gloss (0..10) for WebGL2 specular & floor reflections.
 */
export function inferTileGloss(
  product: Pick<ProductRecord, 'finish' | 'design' | 'name' | 'usage'>
): number {
  const txt = `${product.finish || ''} ${product.design || ''} ${product.name || ''} ${product.usage || ''}`.toLowerCase();

  if (
    txt.includes('شديد اللمعان') ||
    txt.includes('مرايا') ||
    txt.includes('high gloss') ||
    txt.includes('polished') ||
    txt.includes('بوليشد') ||
    txt.includes('مصقول')
  ) {
    return 8.5;
  }
  if (txt.includes('نصف لامع') || txt.includes('لاباتو') || txt.includes('lappato') || txt.includes('ساتان') || txt.includes('satin')) {
    return 5.5;
  }
  if (
    txt.includes('مطفي') ||
    txt.includes('مات') ||
    txt.includes('matte') ||
    txt.includes('خشن') ||
    txt.includes('مانع') ||
    txt.includes('anti-slip') ||
    txt.includes('حجر')
  ) {
    return 1.8;
  }
  if (txt.includes('لامع') || txt.includes('glossy') || txt.includes('جليز')) {
    return 7.5;
  }
  return 5;
}

/**
 * Suggests the most natural default room surface for a product based on its usage label.
 */
export function suggestDefaultSurface(
  product: Pick<ProductRecord, 'usage' | 'name'>
): 'floor' | 'walls' {
  const txt = `${product.usage || ''} ${product.name || ''}`.toLowerCase();
  const mentionsWall = txt.includes('جدار') || txt.includes('جدران') || txt.includes('حائط') || txt.includes('حيطان') || txt.includes('wall');
  const mentionsFloor = txt.includes('أرض') || txt.includes('ارض') || txt.includes('floor');
  if (mentionsWall && !mentionsFloor) return 'walls';
  return 'floor';
}
