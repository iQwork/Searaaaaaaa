import type {
  ExpenseCategory,
  OrderStatus,
  ProductAvailability,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
} from '../types/commerce';

export const IRAQI_GOVERNORATES = [
  'بغداد',
  'البصرة',
  'نينوى',
  'أربيل',
  'السليمانية',
  'دهوك',
  'النجف',
  'كربلاء',
  'بابل',
  'الأنبار',
  'كركوك',
  'ديالى',
  'صلاح الدين',
  'ذي قار',
  'ميسان',
  'واسط',
  'المثنى',
  'القادسية',
] as const;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'جديد — بانتظار المراجعة',
  under_review: 'قيد المراجعة',
  approved: 'معتمد',
  confirmed: 'مؤكد',
  preparing: 'قيد التجهيز',
  ready: 'جاهز للاستلام / الشحن',
  shipped: 'تم الشحن',
  delivered: 'مكتمل — تم التسليم',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
};

export const ORDER_STATUS_LIST: OrderStatus[] = [
  'pending',
  'under_review',
  'approved',
  'confirmed',
  'preparing',
  'ready',
  'shipped',
  'delivered',
  'rejected',
  'cancelled',
];

export const AVAILABILITY_LABELS: Record<ProductAvailability, string> = {
  in_stock: 'متوفر في المعرض',
  low_stock: 'كمية محدودة',
  out_of_stock: 'نفذت الكمية',
  pre_order: 'حجز مسبق',
};

export const SALE_UNIT_LABELS: Record<SaleUnit, string> = {
  carton: 'كارتون',
  sqm: 'متر مربع (م²)',
  piece: 'قطعة',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  salaries: 'رواتب',
  rent: 'إيجار',
  transport: 'نقل',
  loading: 'تحميل وتفريغ',
  maintenance: 'صيانة',
  other: 'مصروفات أخرى',
};

export function formatIQD(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('en-US').format(safe)} د.ع`;
}

export function formatCurrencyAmount(amount: number, currency = 'IQD'): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = new Intl.NumberFormat('en-US').format(safe);
  if (!currency || currency === 'IQD') return `${formatted} د.ع`;
  if (currency === 'USD') return `$${formatted}`;
  return `${formatted} ${currency}`;
}

export function formatDate(value?: { toDate?: () => Date } | Date | null): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : typeof value.toDate === 'function' ? value.toDate() : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ar-IQ', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function formatDateTime(value?: { toDate?: () => Date } | Date | null): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : typeof value.toDate === 'function' ? value.toDate() : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-IQ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function sanitizeHexColor(raw: string | undefined | null, fallback = '#1E1D1B'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

export function sanitizeImageUrl(url: string | undefined | null): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/images/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function sanitizeDocId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

export function generateOrderNumber(): string {
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(100000 + Math.random() * 899999));
  return `ORD-${year}-${suffix}`;
}

export function generateInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(100000 + Math.random() * 899999));
  return `INV-${year}-${suffix}`;
}

export interface CeramicPackPreset {
  id: string;
  label: string;
  dimensions: string;
  sqmPerCarton: number;
  piecesPerCarton: number;
}

/**
 * Famous real-world ceramic & porcelain box specifications:
 * - 30x50 cm × 12 pcs = 1.80 m² (0.15 m²/piece)
 * - 30x60 cm × 10 pcs = 1.80 m² (0.18 m²/piece)
 * - 30x60 cm × 8 pcs  = 1.44 m² (0.18 m²/piece)
 * - 60x60 cm × 4 pcs  = 1.44 m² (0.36 m²/piece)
 * - 60x120 cm × 2 pcs = 1.44 m² (0.72 m²/piece)
 * - 120x120 cm × 1 pc = 1.44 m² (1.44 m²/piece)
 */
export const CERAMIC_PACK_PRESETS: CeramicPackPreset[] = [
  { id: '30x50_12', label: '30×50 سم · 1.80 م² / 12 قطعة', dimensions: '30×50 سم', sqmPerCarton: 1.8, piecesPerCarton: 12 },
  { id: '30x60_10', label: '30×60 سم · 1.80 م² / 10 قطع', dimensions: '30×60 سم', sqmPerCarton: 1.8, piecesPerCarton: 10 },
  { id: '30x60_8', label: '30×60 سم · 1.44 م² / 8 قطع', dimensions: '30×60 سم', sqmPerCarton: 1.44, piecesPerCarton: 8 },
  { id: '60x60_4', label: '60×60 سم · 1.44 م² / 4 قطع', dimensions: '60×60 سم', sqmPerCarton: 1.44, piecesPerCarton: 4 },
  { id: '60x120_2', label: '60×120 سم · 1.44 م² / قطعتان', dimensions: '60×120 سم', sqmPerCarton: 1.44, piecesPerCarton: 2 },
  { id: '120x120_1', label: '120×120 سم · 1.44 م² / قطعة', dimensions: '120×120 سم', sqmPerCarton: 1.44, piecesPerCarton: 1 },
];

export interface CeramicCalculationResult {
  /** Legacy / whole-box count for warehouse reservation or summary display */
  cartons: number;
  /** Exact full sealed cartons required */
  fullCartons: number;
  /** Exact remaining loose pieces beyond full cartons */
  loosePieces: number;
  /** Coverage of one single piece in square meters */
  sqmPerPiece: number;
  /** Actual covered area in square meters for the exact pieces */
  sqm: number;
  /** Total exact individual pieces */
  pieces: number;
  unitPrice: number;
  subtotal: number;
  /** Short breakdown e.g. "3 كارتون + 6 قطع" */
  breakdownShort: string;
  /** Clear customer-facing recommendation e.g. "يجب شراء 3 كارتون و 6 قطع فقط (6.3 م²)" */
  recommendationText: string;
}

function formatCartonsArabic(n: number): string {
  return `${n} كارتون`;
}

function formatPiecesArabic(n: number): string {
  if (n === 1) return 'قطعة واحدة';
  if (n === 2) return 'قطعتين';
  if (n >= 3 && n <= 10) return `${n} قطع`;
  return `${n} قطعة`;
}

/**
 * Exact ceramic domain calculation:
 * Respects sqmPerCarton and piecesPerCarton uniquely per product.
 * Example: 1.80 m²/carton with 12 pcs/carton (0.15 m²/pc):
 * Ordering 6.3 m² (= 42 pieces) yields: 3 full cartons + 6 loose pieces ("يجب شراء 3 كارتون و 6 قطع فقط").
 */
export function calculateCeramicQuantity(
  product: Pick<ProductRecord, 'sqmPerCarton' | 'piecesPerCarton'>,
  pricing: Pick<ProductPricingRecord, 'pricePerCarton' | 'pricePerMeter' | 'pricePerPiece'> | null,
  saleUnit: SaleUnit,
  rawQty: number
): CeramicCalculationResult {
  const qty = Math.max(0.01, Number.isFinite(rawQty) ? rawQty : 1);
  const sqmPerCarton = product.sqmPerCarton > 0 ? product.sqmPerCarton : 1;
  const piecesPerCarton = Math.max(1, Math.round(product.piecesPerCarton > 0 ? product.piecesPerCarton : 1));
  const sqmPerPiece = Number((sqmPerCarton / piecesPerCarton).toFixed(4));

  const effectiveCartonPrice =
    pricing && pricing.pricePerCarton > 0
      ? pricing.pricePerCarton
      : pricing && pricing.pricePerMeter > 0
      ? Math.round(pricing.pricePerMeter * sqmPerCarton)
      : 0;

  const effectiveMeterPrice =
    pricing && pricing.pricePerMeter > 0
      ? pricing.pricePerMeter
      : effectiveCartonPrice > 0
      ? Math.round(effectiveCartonPrice / sqmPerCarton)
      : 0;

  const effectivePiecePrice =
    pricing && pricing.pricePerPiece > 0
      ? pricing.pricePerPiece
      : effectiveCartonPrice > 0
      ? Math.round(effectiveCartonPrice / piecesPerCarton)
      : 0;

  let fullCartons = 0;
  let loosePieces = 0;
  let cartons = 1;
  let sqm = sqmPerCarton;
  let pieces = piecesPerCarton;
  let unitPrice = 0;
  let subtotal = 0;

  if (saleUnit === 'carton') {
    fullCartons = Math.max(1, Math.ceil(qty - 1e-9));
    loosePieces = 0;
    cartons = fullCartons;
    pieces = Math.round(fullCartons * piecesPerCarton);
    sqm = Number((fullCartons * sqmPerCarton).toFixed(2));
    unitPrice = effectiveCartonPrice;
    subtotal = Math.round(fullCartons * unitPrice);
  } else if (saleUnit === 'sqm') {
    const rawPieces = qty / (sqmPerCarton / piecesPerCarton);
    pieces = Math.max(1, Math.ceil(rawPieces - 1e-9));
    fullCartons = Math.floor(pieces / piecesPerCarton);
    loosePieces = pieces % piecesPerCarton;
    cartons = Math.max(1, Math.ceil(pieces / piecesPerCarton));
    sqm = Number((pieces * (sqmPerCarton / piecesPerCarton)).toFixed(2));
    unitPrice = effectiveMeterPrice;
    if (pricing) {
      subtotal =
        loosePieces === 0
          ? Math.round(fullCartons * effectiveCartonPrice)
          : Math.round(fullCartons * effectiveCartonPrice + loosePieces * effectivePiecePrice);
    }
  } else {
    pieces = Math.max(1, Math.ceil(qty - 1e-9));
    fullCartons = Math.floor(pieces / piecesPerCarton);
    loosePieces = pieces % piecesPerCarton;
    cartons = Math.max(1, Math.ceil(pieces / piecesPerCarton));
    sqm = Number((pieces * (sqmPerCarton / piecesPerCarton)).toFixed(2));
    unitPrice = effectivePiecePrice;
    if (pricing) {
      subtotal =
        loosePieces === 0 && fullCartons > 0
          ? Math.round(fullCartons * effectiveCartonPrice)
          : Math.round(fullCartons * effectiveCartonPrice + loosePieces * effectivePiecePrice);
    }
  }

  let breakdownShort = '';
  let recommendationText = '';
  if (fullCartons > 0 && loosePieces > 0) {
    breakdownShort = `${fullCartons} كارتون و ${formatPiecesArabic(loosePieces)}`;
    recommendationText = `يجب شراء ${formatCartonsArabic(fullCartons)} و ${formatPiecesArabic(loosePieces)} فقط (${sqm} م²)`;
  } else if (fullCartons > 0) {
    breakdownShort = `${fullCartons} كارتون`;
    recommendationText = `يجب شراء ${formatCartonsArabic(fullCartons)} فقط (${pieces} قطعة · ${sqm} م²)`;
  } else {
    breakdownShort = formatPiecesArabic(loosePieces);
    recommendationText = `يجب شراء ${formatPiecesArabic(loosePieces)} فقط (${sqm} م²)`;
  }

  return {
    cartons,
    fullCartons,
    loosePieces,
    sqmPerPiece,
    sqm,
    pieces,
    unitPrice,
    subtotal,
    breakdownShort,
    recommendationText,
  };
}

export function normalizeIraqPhoneForWhatsApp(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('964')) return digits;
  if (digits.startsWith('0')) return `964${digits.slice(1)}`;
  return `964${digits}`;
}

export function buildWhatsAppInquiryUrl(
  whatsappNumber: string,
  product: Pick<ProductRecord, 'name' | 'sku' | 'dimensions' | 'origin' | 'sqmPerCarton'>,
  branchLabel?: string
): string {
  const target = normalizeIraqPhoneForWhatsApp(whatsappNumber || '07737734961');
  const lines = [
    'السلام عليكم، أرغب بالاستفسار عن السعر والتوفر للمنتج التالي:',
    `المنتج: ${product.name}`,
    `رمز SKU: ${product.sku}`,
    `القياس: ${product.dimensions}`,
    `المنشأ: ${product.origin}`,
    `مساحة الكارتون: ${product.sqmPerCarton} م²`,
  ];
  if (branchLabel) {
    lines.push(`المصدر / الفرع: ${branchLabel}`);
  }
  const encoded = encodeURIComponent(lines.join('\n'));
  return `https://wa.me/${target}?text=${encoded}`;
}

export function validateSafeHref(url: string | undefined): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return '#';
  } catch {
    return '#';
  }
}

export function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function emailToInviteId(email: string): string {
  const normalized = email
    .trim()
    .toLowerCase()
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 118);
  return `inv_${normalized}`;
}

export function buildAppUrl(routePath: string): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${window.location.origin}${base}${normalized}`;
}

/**
 * Displays empty string instead of annoying default "0" inside numeric inputs.
 */
export function numInputValue(val: number | undefined | null): string | number {
  if (val === undefined || val === null || !Number.isFinite(val) || val === 0) return '';
  return val;
}

export function parseNumInput(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export interface InternalCostBreakdown {
  baseCostPerCarton: number;
  shippingPerCarton: number;
  landedCostPerCarton: number;
  landedCostPerMeter: number;
  landedCostPerPiece: number;
}

export function calculateInternalCostBreakdown(
  costPerCarton: number,
  shippingPerCarton: number,
  sqmPerCarton: number,
  piecesPerCarton: number,
): InternalCostBreakdown {
  const safeSqm = sqmPerCarton > 0 ? sqmPerCarton : 1;
  const safePieces = piecesPerCarton > 0 ? piecesPerCarton : 1;
  const base = Math.max(0, Number(costPerCarton) || 0);
  const ship = Math.max(0, Number(shippingPerCarton) || 0);
  const landed = base + ship;
  return {
    baseCostPerCarton: Math.round(base),
    shippingPerCarton: Math.round(ship),
    landedCostPerCarton: Math.round(landed),
    landedCostPerMeter: Math.round(landed / safeSqm),
    landedCostPerPiece: Math.round(landed / safePieces),
  };
}

