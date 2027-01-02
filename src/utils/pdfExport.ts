import type {
  InvoiceRecord,
  OrderRecord,
  ProductRecord,
  SystemSettingsRecord,
} from '../types/commerce';
import { buildAppUrl } from './ceramic';

export type InvoicePdfTemplate = 'classic' | 'modern' | 'professional';

export interface PdfColumn {
  headerAr: string;
  headerEn: string;
  align?: 'right' | 'left' | 'center';
  width?: string;
}

export interface PdfSummaryCard {
  labelAr: string;
  labelEn: string;
  value: string;
  accent?: boolean;
}

export interface ExportTablePdfOptions {
  titleAr: string;
  titleEn: string;
  subtitle?: string;
  storeName: string;
  storeLogoUrl?: string;
  accentColor?: string;
  columns: PdfColumn[];
  rows: (string | number)[][];
  summaryCards?: PdfSummaryCard[];
  footerNote?: string;
  filename: string;
  orientation?: 'portrait' | 'landscape';
}

export interface ExportBarcodeLabelOptions {
  storeName: string;
  productName: string;
  sku?: string;
  barcodeValue: string;
  qrValue: string;
  dimensionsText?: string;
  priceText?: string;
  showPrice?: boolean;
  filename: string;
}

/* -------------------------------------------------------------------------- */
/*  Exact Color Palettes from github.com/vishal-04-singh/Arabic_invoice_Gen   */
/* -------------------------------------------------------------------------- */
const PALETTE = {
  classic: {
    primary: '#2E4057',
    secondary: '#048A81',
    lightGray: '#F8F9FA',
    lighterGray: '#F1F1F1',
    darkGray: '#6C757D',
  },
  modern: {
    header: '#1F487E',
    accent: '#FF914D',
    gray: '#E8E8E8',
    dark: '#555555',
  },
  professional: {
    darkBlue: '#1E3D58',
    softGray: '#F5F5F5',
    strongGray: '#6B7280',
  },
} as const;

const FONT_AMIRI = "'Amiri', 'IBM Plex Sans Arabic', 'Tahoma', serif";
const FONT_UI = "'IBM Plex Sans Arabic', 'Tahoma', 'Arial', sans-serif";
const FONT_MONO = "'IBM Plex Mono', 'Consolas', 'Courier New', monospace";

// Unified horizontal margin for crisp consistent alignment across all sheets
const SHEET_W = 794; // A4 portrait at 96dpi
const SHEET_PAD_X = 42;
const RESET = 'box-sizing:border-box;letter-spacing:0;word-spacing:normal;';

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function ltrSpan(content: string | number, extraStyle = ''): string {
  return `<span dir="ltr" style="direction:ltr;unicode-bidi:isolate;font-family:${FONT_MONO};letter-spacing:0;white-space:nowrap;${extraStyle}">${esc(content)}</span>`;
}

function ltrBlock(content: string | number, extraStyle = ''): string {
  return `<div dir="ltr" style="direction:ltr;unicode-bidi:isolate;font-family:${FONT_MONO};letter-spacing:0;line-height:1.45;${extraStyle}">${esc(content)}</div>`;
}

function normalizeDate(input?: unknown): Date {
  if (!input) return new Date();
  if (input instanceof Date) return input;
  if (
    typeof input === 'object' &&
    input !== null &&
    'toDate' in input &&
    typeof (input as { toDate?: () => Date }).toDate === 'function'
  ) {
    return (input as { toDate: () => Date }).toDate();
  }
  const parsed = new Date(String(input));
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function formatDateEn(dateInput?: unknown): string {
  const d = normalizeDate(dateInput);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateTimeEn(dateInput?: unknown): string {
  const d = normalizeDate(dateInput);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function formatMoney(value: number, currency = 'IQD'): string {
  const num = Number.isFinite(value) ? value : 0;
  const formatted = num.toLocaleString('en-US', {
    maximumFractionDigits: currency === 'USD' ? 2 : 0,
  });
  return `${formatted} ${currency}`;
}

function sanitizeBarcodeText(raw: string, fallback = 'ITEM-0001'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, '-');
  return cleaned.length > 0 ? cleaned.slice(0, 32) : fallback;
}

function safeHttpUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function paymentMethodAr(method?: string): string {
  if (method === 'showroom_cash') return 'نقداً في المعرض';
  if (method === 'bank_transfer') return 'تحويل بنكي';
  if (method === 'cash_on_delivery') return 'الدفع عند الاستلام';
  return 'نقداً / تحويل بنكي';
}

/* -------------------------------------------------------------------------- */
/*  Embed Google Fonts as base64 data URIs for crisp Arabic shaping in SVG    */
/* -------------------------------------------------------------------------- */
let cachedFontCssPromise: Promise<string> | null = null;

function getEmbeddedFontCss(): Promise<string> {
  if (cachedFontCssPromise) return cachedFontCssPromise;
  cachedFontCssPromise = (async () => {
    try {
      const sheetUrl =
        'https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';
      const res = await fetch(sheetUrl, { mode: 'cors' });
      if (!res.ok) return '';
      let css = await res.text();
      const urlMatches = Array.from(
        new Set(
          Array.from(
            css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g),
            (m) => m[1],
          ),
        ),
      );
      const inlined = await Promise.all(
        urlMatches.map(async (url) => {
          try {
            const fRes = await fetch(url, { mode: 'cors' });
            if (!fRes.ok) return [url, ''] as const;
            const blob = await fRes.blob();
            const dataUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () =>
                resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.onerror = () => resolve('');
              reader.readAsDataURL(blob);
            });
            return [url, dataUrl] as const;
          } catch {
            return [url, ''] as const;
          }
        }),
      );
      for (const [remote, local] of inlined) {
        if (local) css = css.split(remote).join(local);
      }
      return css;
    } catch {
      return '';
    }
  })();
  return cachedFontCssPromise;
}

async function ensurePdfFontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('700 28px "Amiri"'),
        document.fonts.load('400 14px "Amiri"'),
        document.fonts.load('400 12px "IBM Plex Sans Arabic"'),
        document.fonts.load('700 12px "IBM Plex Sans Arabic"'),
        document.fonts.load('600 11px "IBM Plex Mono"'),
        document.fonts.ready,
      ]),
      new Promise((resolve) => setTimeout(resolve, 1800)),
    ]);
  } catch {
    // continue gracefully
  }
}

/* -------------------------------------------------------------------------- */
/*  Real scannable CODE128 Barcode & QR Code PNG generators                   */
/* -------------------------------------------------------------------------- */
async function generateBarcodePng(
  rawValue: string,
  options?: { height?: number; width?: number; lineColor?: string },
): Promise<string> {
  const code = sanitizeBarcodeText(rawValue);
  try {
    const mod = await import('jsbarcode');
    const JsBarcode = (mod.default || mod) as unknown as (
      element: HTMLCanvasElement,
      data: string,
      opts?: Record<string, unknown>,
    ) => void;
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, code, {
      format: 'CODE128',
      lineColor: options?.lineColor || '#2E4057',
      background: '#ffffff',
      width: options?.width ?? 2.0,
      height: options?.height ?? 44,
      displayValue: false,
      margin: 4,
    });
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

async function generateQrPng(value: string, size = 160, fgColor = '#2E4057'): Promise<string> {
  if (!value) return '';
  try {
    const [{ createElement }, { createRoot }, { QRCodeCanvas }] = await Promise.all([
      import('react'),
      import('react-dom/client'),
      import('qrcode.react'),
    ]);
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;left:-9999px;top:0;pointer-events:none;';
    document.body.appendChild(wrap);
    const root = createRoot(wrap);
    try {
      root.render(
        createElement(QRCodeCanvas, {
          value,
          size,
          level: 'M',
          includeMargin: false,
          bgColor: '#ffffff',
          fgColor,
        }),
      );
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 90);
        requestAnimationFrame(() => {
          clearTimeout(timer);
          setTimeout(resolve, 35);
        });
      });
      const canvas = wrap.querySelector('canvas');
      return canvas ? canvas.toDataURL('image/png') : '';
    } finally {
      root.unmount();
      wrap.remove();
    }
  } catch {
    return '';
  }
}

/* -------------------------------------------------------------------------- */
/*  Collision-Free A4 Sheet Renderer                                          */
/*  Uses a FULL-WIDTH offscreen stage (never width:0/height:0) so browser     */
/*  HarfBuzz metrics match SVG <foreignObject> 1:1 with zero overlap!         */
/* -------------------------------------------------------------------------- */
async function renderSheetsToPdf(
  sheetsHtml: string[],
  filename: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
): Promise<void> {
  const widthPx = orientation === 'landscape' ? 1122 : SHEET_W;
  const maxPagePx = orientation === 'landscape' ? 794 : 1122;

  const [{ toPng }, { jsPDF }, fontEmbedCSS] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
    getEmbeddedFontCss(),
  ]);
  await ensurePdfFontsReady();

  // Full-width low-opacity stage avoids width:0/overflow:hidden clipping metrics bugs
  const stage = document.createElement('div');
  stage.setAttribute('data-pdf-export-stage', 'true');
  stage.style.cssText = `position:fixed;top:0;left:0;width:${widthPx}px;opacity:0.001;pointer-events:none;z-index:-9999;background:#ffffff;margin:0;padding:0;overflow:visible;`;
  document.body.appendChild(stage);

  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidthMm = pdf.internal.pageSize.getWidth();
  const pageHeightMm = pdf.internal.pageSize.getHeight();

  try {
    for (let i = 0; i < sheetsHtml.length; i += 1) {
      const host = document.createElement('div');
      host.setAttribute('dir', 'rtl');
      host.style.cssText = `
        width:${widthPx}px;
        background:#ffffff;
        color:#000000;
        font-family:${FONT_UI};
        direction:rtl;
        text-align:right;
        line-height:1.65;
        letter-spacing:0;
        word-spacing:normal;
        margin:0;
        padding:0;
        box-sizing:border-box;
        -webkit-font-smoothing:antialiased;
      `;
      host.innerHTML = sheetsHtml[i];
      stage.innerHTML = '';
      stage.appendChild(host);

      const imgs = Array.from(host.querySelectorAll('img'));
      await Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete && img.naturalWidth > 0) return resolve();
              const timer = setTimeout(() => {
                if (!img.src.startsWith('data:')) img.remove();
                resolve();
              }, 2200);
              img.onload = () => {
                clearTimeout(timer);
                resolve();
              };
              img.onerror = () => {
                clearTimeout(timer);
                img.remove();
                resolve();
              };
            }),
        ),
      );

      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );

      const measuredH = Math.ceil(
        Math.max(host.getBoundingClientRect().height, host.scrollHeight, 480),
      );

      // Capture exact bounding boxes of any clickable PDF links (e.g. موقع التوصيل إلى صاحب الطلب)
      const hostRect = host.getBoundingClientRect();
      const clickableLinks: { url: string; relX: number; relY: number; relW: number; relH: number }[] = [];
      host.querySelectorAll<HTMLElement>('[data-pdf-link]').forEach((el) => {
        const href = el.getAttribute('data-pdf-link') || '';
        const cleanUrl = safeHttpUrl(href);
        if (!cleanUrl) return;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || measuredH <= 0) return;
        clickableLinks.push({
          url: cleanUrl,
          relX: Math.max(0, (r.left - hostRect.left) / widthPx),
          relY: Math.max(0, (r.top - hostRect.top) / measuredH),
          relW: Math.min(1, r.width / widthPx),
          relH: Math.min(1, r.height / measuredH),
        });
      });

      const baseOptions = {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        width: widthPx,
        height: measuredH,
        skipAutoScale: true,
        ...(fontEmbedCSS ? { fontEmbedCSS } : {}),
      };

      let dataUrl: string;
      try {
        dataUrl = await toPng(host, baseOptions);
      } catch {
        // Retry once after stripping any CORS-tainted external images
        host.querySelectorAll('img').forEach((img) => {
          if (!img.src.startsWith('data:')) img.remove();
        });
        dataUrl = await toPng(host, baseOptions);
      }

      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeightMm = (imgProps.height * pageWidthMm) / imgProps.width;

      if (i > 0) pdf.addPage();
      // Never slice mid-row! Fit cleanly onto A4 preserving aspect ratio
      let drawX = 0;
      const drawY = 0;
      let drawW = pageWidthMm;
      let drawH = renderedHeightMm;
      if (renderedHeightMm <= pageHeightMm) {
        pdf.addImage(dataUrl, 'PNG', 0, 0, pageWidthMm, renderedHeightMm, undefined, 'FAST');
      } else {
        const scale = pageHeightMm / renderedHeightMm;
        drawW = Math.min(pageWidthMm, pageWidthMm * scale);
        drawX = (pageWidthMm - drawW) / 2;
        drawH = pageHeightMm;
        pdf.addImage(dataUrl, 'PNG', drawX, drawY, drawW, drawH, undefined, 'FAST');
      }

      // Overlay real clickable hyperlink annotations onto the generated PDF page
      for (const lnk of clickableLinks) {
        pdf.link(
          drawX + lnk.relX * drawW,
          drawY + lnk.relY * drawH,
          lnk.relW * drawW,
          lnk.relH * drawH,
          { url: lnk.url },
        );
      }
    }

    const cleanName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
    pdf.save(cleanName);
  } catch {
    openPrintFallback(
      sheetsHtml.join('<div style="page-break-after:always;"></div>'),
      filename,
      orientation,
    );
  } finally {
    stage.remove();
  }
}

function openPrintFallback(
  htmlContent: string,
  title: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
): void {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>
  @page { size: A4 ${orientation}; margin: 0; }
  body { margin: 0; padding: 0; font-family: ${FONT_UI}; background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style>
</head>
<body>${htmlContent}</body>
</html>`);
  doc.close();
  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 1200);
    }
  }, 450);
}

/* -------------------------------------------------------------------------- */
/*  Shared builders                                                           */
/* -------------------------------------------------------------------------- */
function renderLogo(
  logoUrl: string | undefined,
  storeName: string,
  lightOnDark: boolean,
  maxW = 110,
  maxH = 52,
): string {
  if (logoUrl) {
    return `<div style="display:inline-block;${lightOnDark ? 'background:#FFFFFF;padding:5px 7px;border-radius:4px;' : ''}">
      <img src="${esc(logoUrl)}" crossorigin="anonymous" alt="" style="display:block;max-width:${maxW}px;max-height:${maxH}px;object-fit:contain;" />
    </div>`;
  }
  return `<div style="font-family:${FONT_UI};font-size:11px;font-weight:700;line-height:1.5;color:${lightOnDark ? '#FFFFFF' : '#2E4057'};border:1px solid ${lightOnDark ? 'rgba(255,255,255,0.45)' : '#CBD5E1'};padding:6px 12px;display:inline-block;text-align:center;max-width:155px;word-wrap:break-word;">${esc(storeName)}</div>`;
}

function buildProductLookup(products?: ProductRecord[]): Map<string, ProductRecord> {
  const map = new Map<string, ProductRecord>();
  if (!products) return map;
  for (const p of products) map.set(p.id, p);
  return map;
}

function chunkItems<T>(arr: T[], firstSize: number, restSize: number): T[][] {
  if (arr.length === 0) return [[]];
  const out: T[][] = [];
  out.push(arr.slice(0, firstSize));
  for (let i = firstSize; i < arr.length; i += restSize) {
    out.push(arr.slice(i, i + restSize));
  }
  return out;
}

interface EnrichedItem {
  index: number;
  productId: string;
  name: string;
  sku: string;
  dimensions: string;
  unitLabel: string;
  barcodeValue: string;
  barcodePng: string;
  qrPng: string;
  cartons: number;
  sqm: number;
  pieces: number;
  unitPrice: number;
  lineTotal: number;
}

interface InvoiceRenderData {
  docTitleAr: string;
  docTitleEn: string;
  docNumber: string;
  orderNumber: string;
  dateStr: string;
  dueOrStatusLabel: string;
  dueOrStatusValue: string;
  paymentLabel: string;
  storeName: string;
  storeLogoUrl?: string;
  senderLines: string[];
  clientLines: string[];
  mapLocationUrl?: string;
  installmentSummaryLines?: string[];
  items: EnrichedItem[];
  subtotal: number;
  discount: number;
  finalTotal: number;
  paidAmount?: number;
  remainingAmount?: number;
  currency: string;
  notes?: string;
  footerNote: string;
  docBarcodePng: string;
  storeQrPng: string;
}

function renderLocationLinkBox(url: string | undefined, primaryColor: string, accentColor: string): string {
  const clean = safeHttpUrl(url);
  if (!clean) return '';
  return `
    <div style="margin-top:10px;border:1px solid ${accentColor};background:#F8FAFC;padding:8px 12px;">
      <div style="font-size:10.5px;font-weight:700;color:${primaryColor};line-height:1.45;">موقع التوصيل إلى صاحب الطلب:</div>
      <a href="${esc(clean)}" data-pdf-link="${esc(clean)}" dir="ltr" style="display:inline-block;margin-top:2px;font-family:${FONT_MONO};font-size:9.5px;color:#0F4C81;text-decoration:underline;word-break:break-all;line-height:1.45;">${esc(clean)}</a>
    </div>
  `;
}

function renderInstallmentSummaryBox(lines: string[] | undefined, borderColor: string, titleColor: string): string {
  if (!lines || lines.length === 0) return '';
  return `
    <div style="margin-top:10px;border:1px solid ${borderColor};background:#FAF9F6;padding:8px 12px;">
      <div style="font-size:10.5px;font-weight:700;color:${titleColor};margin-bottom:3px;line-height:1.45;">تفاصيل الأقساط والكفيل القانوني:</div>
      <div style="font-size:9.5px;color:#334155;line-height:1.6;">
        ${lines.map((l) => `<div>• ${esc(l)}</div>`).join('')}
      </div>
    </div>
  `;
}

/* -------------------------------------------------------------------------- */
/*  TEMPLATE 1: Classic — Strictly 1 A4 page per invoice/order                */
/* -------------------------------------------------------------------------- */
function renderClassicTemplateSheets(d: InvoiceRenderData): string[] {
  const C = PALETTE.classic;
  const compact = d.items.length > 7;
  const cellPadY = compact ? '5px' : '8px';
  const nameSize = compact ? '10.5px' : '11.5px';
  const showItemBarcode = d.items.length <= 5;
  const padX = compact ? 28 : SHEET_PAD_X;

  const itemRows = d.items.length
    ? d.items
        .map(
          (it, idx) => `
          <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : C.lighterGray};">
            <td style="padding:${cellPadY} 4px;text-align:center;vertical-align:middle;font-size:10.5px;color:#111827;border-bottom:1px solid #E2E8F0;border-left:1px solid #F1F5F9;">
              ${ltrSpan(it.index, 'font-size:10px;font-weight:600;')}
            </td>
            <td style="padding:${cellPadY} 8px;text-align:right;vertical-align:middle;color:#111827;border-bottom:1px solid #E2E8F0;border-left:1px solid #F1F5F9;overflow-wrap:break-word;">
              <div style="font-size:${nameSize};font-weight:700;line-height:1.45;">${esc(it.name)}</div>
              <div style="font-size:9px;color:${C.darkGray};line-height:1.35;margin-top:1px;">
                ${it.dimensions ? `${esc(it.dimensions)} &nbsp;|&nbsp; ` : ''}SKU: ${ltrSpan(it.sku, `font-size:8.5px;color:${C.darkGray};`)}
              </div>
              ${
                showItemBarcode && it.barcodePng
                  ? `<div style="margin-top:3px;">
                       <img src="${it.barcodePng}" alt="" style="display:block;height:16px;max-width:118px;object-fit:contain;" />
                     </div>`
                  : ''
              }
            </td>
            <td style="padding:${cellPadY} 4px;text-align:center;vertical-align:middle;font-size:10.5px;color:#111827;border-bottom:1px solid #E2E8F0;border-left:1px solid #F1F5F9;">
              ${esc(it.unitLabel)}
            </td>
            <td style="padding:${cellPadY} 4px;text-align:center;vertical-align:middle;font-size:10.5px;color:#111827;border-bottom:1px solid #E2E8F0;border-left:1px solid #F1F5F9;line-height:1.4;">
              <div style="font-weight:600;">${ltrSpan(it.cartons, 'font-size:10px;font-weight:700;')} كارتون</div>
              <div style="font-size:8.5px;color:${C.darkGray};">${ltrSpan(`${it.sqm.toFixed(2)} m²`, `font-size:8.5px;color:${C.darkGray};`)}${it.pieces > 0 ? ` · ${it.pieces} قطعة` : ''}</div>
            </td>
            <td style="padding:${cellPadY} 6px;text-align:center;vertical-align:middle;border-bottom:1px solid #E2E8F0;">
              ${ltrBlock(formatMoney(it.lineTotal, d.currency), 'font-size:10.5px;font-weight:700;color:#000000;')}
            </td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="5" style="padding:20px;text-align:center;color:${C.darkGray};font-size:12px;">لا توجد بنود مسجلة</td></tr>`;

  return [`
    <div style="${RESET}width:${SHEET_W}px;background:#FFFFFF;color:#000000;font-family:${FONT_UI};">
      <div style="background:${C.primary};padding:${compact ? '14px' : '18px'} ${padX}px;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:30%;vertical-align:middle;text-align:right;padding:0;">
              ${
                d.docBarcodePng
                  ? `<div style="display:inline-block;background:#FFFFFF;padding:4px 6px;border-radius:3px;">
                       <img src="${d.docBarcodePng}" alt="" style="display:block;height:24px;max-width:128px;object-fit:contain;" />
                       <div style="font-family:${FONT_MONO};font-size:8px;color:${C.primary};text-align:center;margin-top:1px;" dir="ltr">${esc(d.docNumber)}</div>
                     </div>`
                  : ''
              }
            </td>
            <td style="width:40%;vertical-align:middle;text-align:center;padding:0 8px;">
              <div style="font-family:${FONT_AMIRI};font-size:${compact ? '26px' : '30px'};font-weight:700;color:#FFFFFF;line-height:1.4;">${esc(d.docTitleAr)}</div>
              <div style="font-family:${FONT_UI};font-size:9.5px;color:rgba(255,255,255,0.85);direction:ltr;line-height:1.3;">${esc(d.docTitleEn)}</div>
            </td>
            <td style="width:30%;vertical-align:middle;text-align:left;padding:0;">
              ${renderLogo(d.storeLogoUrl, d.storeName, true, 102, 46)}
            </td>
          </tr>
        </table>
      </div>

      <div style="padding:${compact ? '14px' : '18px'} ${padX}px ${compact ? '16px' : '22px'} ${padX}px;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:54%;vertical-align:top;text-align:right;padding-left:12px;">
              <div style="background:${C.lightGray};border:1px solid #CBD5E1;padding:9px 12px;">
                <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5px;">
                  <tr>
                    <td style="padding:2px 0;color:${C.darkGray};width:40%;text-align:right;">رقم المستند:</td>
                    <td style="padding:2px 0;text-align:left;width:60%;">${ltrSpan(d.docNumber, 'font-size:10.5px;font-weight:700;color:#000000;')}</td>
                  </tr>
                  <tr>
                    <td style="padding:2px 0;color:${C.darkGray};text-align:right;">التاريخ:</td>
                    <td style="padding:2px 0;text-align:left;">${ltrSpan(d.dateStr, 'font-size:10px;color:#000000;')}</td>
                  </tr>
                  <tr>
                    <td style="padding:2px 0;color:${C.darkGray};text-align:right;">${esc(d.dueOrStatusLabel)}</td>
                    <td style="padding:2px 0;text-align:left;font-weight:700;color:${C.primary};">${esc(d.dueOrStatusValue)}</td>
                  </tr>
                  <tr>
                    <td style="padding:2px 0;color:${C.darkGray};text-align:right;">طريقة الدفع:</td>
                    <td style="padding:2px 0;text-align:left;color:#111827;">${esc(d.paymentLabel)}</td>
                  </tr>
                </table>
              </div>
            </td>
            <td style="width:46%;vertical-align:middle;text-align:left;padding-right:12px;">
              ${
                d.storeQrPng
                  ? `<div style="display:inline-block;text-align:center;border:1px solid #CBD5E1;padding:6px;background:#FFFFFF;">
                       <img src="${d.storeQrPng}" alt="" style="display:block;width:${compact ? '56px' : '64px'};height:${compact ? '56px' : '64px'};margin:0 auto;" />
                       <div style="font-size:8.5px;color:${C.darkGray};margin-top:3px;line-height:1.3;">امسح لفتح المتجر</div>
                     </div>`
                  : ''
              }
            </td>
          </tr>
        </table>

        <div style="margin-top:${compact ? '12px' : '14px'};border:1.5px solid ${C.secondary};background:#FFFFFF;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <tr style="background:${C.secondary};color:#FFFFFF;">
              <th style="width:50%;padding:6px 10px;text-align:center;font-size:11.5px;font-weight:700;line-height:1.4;border-left:1px solid rgba(255,255,255,0.3);">
                معلومات العميل &nbsp;/&nbsp; Client
              </th>
              <th style="width:50%;padding:6px 10px;text-align:center;font-size:11.5px;font-weight:700;line-height:1.4;">
                معلومات المرسل &nbsp;/&nbsp; Sender
              </th>
            </tr>
            <tr>
              <td style="width:50%;vertical-align:top;padding:8px 12px;text-align:right;border-left:1px solid ${C.secondary};font-size:10.5px;line-height:1.6;color:#111827;overflow-wrap:break-word;">
                ${d.clientLines.map((line) => `<div>${esc(line)}</div>`).join('')}
              </td>
              <td style="width:50%;vertical-align:top;padding:8px 12px;text-align:right;font-size:10.5px;line-height:1.6;color:#111827;overflow-wrap:break-word;">
                ${d.senderLines.map((line) => `<div>${esc(line)}</div>`).join('')}
              </td>
            </tr>
          </table>
        </div>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:${compact ? '12px' : '14px'};border:1px solid #CBD5E1;">
          <thead>
            <tr style="background:${C.primary};color:#FFFFFF;">
              <th style="width:6%;padding:7px 4px;text-align:center;font-size:10.5px;font-weight:700;border-left:1px solid rgba(255,255,255,0.18);">م</th>
              <th style="width:42%;padding:7px 8px;text-align:right;font-size:10.5px;font-weight:700;border-left:1px solid rgba(255,255,255,0.18);">الوصف / Description</th>
              <th style="width:11%;padding:7px 4px;text-align:center;font-size:10.5px;font-weight:700;border-left:1px solid rgba(255,255,255,0.18);">الوحدة</th>
              <th style="width:19%;padding:7px 4px;text-align:center;font-size:10.5px;font-weight:700;border-left:1px solid rgba(255,255,255,0.18);">الكمية / Qty</th>
              <th style="width:22%;padding:7px 6px;text-align:center;font-size:10.5px;font-weight:700;">الإجمالي / Total</th>
            </tr>
          </thead>
          <tbody>${itemRows}</tbody>
        </table>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:${compact ? '12px' : '16px'};">
          <tr>
            <td style="width:54%;vertical-align:top;padding-left:14px;text-align:right;">
              <div style="font-size:11px;font-weight:700;color:#111827;margin-bottom:3px;">شروط الدفع والملاحظات:</div>
              <div style="font-size:9.5px;color:#374151;line-height:1.65;">
                <div>• ${esc(d.footerNote)}</div>
                <div>• يُرجى فحص الكمية والمقاس ودرجة اللون عند الاستلام.</div>
                ${d.notes ? `<div>• ملاحظة: ${esc(d.notes)}</div>` : ''}
              </div>
              ${renderInstallmentSummaryBox(d.installmentSummaryLines, '#CBD5E1', C.primary)}
              ${renderLocationLinkBox(d.mapLocationUrl, C.primary, C.secondary)}
            </td>
            <td style="width:46%;vertical-align:top;padding:0;">
              <div style="border:1.5px solid ${C.primary};background:#FFFFFF;">
                <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                  <tr style="border-bottom:1px solid #E2E8F0;">
                    <td style="padding:6px 10px;color:${C.darkGray};font-size:10.5px;text-align:right;width:48%;">المجموع الفرعي:</td>
                    <td style="padding:6px 10px;text-align:left;width:52%;">${ltrSpan(formatMoney(d.subtotal, d.currency), 'font-size:10.5px;font-weight:600;color:#000;')}</td>
                  </tr>
                  ${
                    d.discount > 0
                      ? `<tr style="border-bottom:1px solid #E2E8F0;">
                           <td style="padding:6px 10px;color:${C.darkGray};font-size:10.5px;text-align:right;">الخصم:</td>
                           <td style="padding:6px 10px;text-align:left;">${ltrSpan(`- ${formatMoney(d.discount, d.currency)}`, 'font-size:10.5px;font-weight:600;color:#B91C1C;')}</td>
                         </tr>`
                      : ''
                  }
                  ${
                    typeof d.paidAmount === 'number'
                      ? `<tr style="border-bottom:1px solid #E2E8F0;background:#F0FDF4;">
                           <td style="padding:6px 10px;color:#065F46;font-size:10.5px;font-weight:600;text-align:right;">واصل / المدفوع:</td>
                           <td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.paidAmount, d.currency), 'font-size:10.5px;font-weight:700;color:#047857;')}</td>
                         </tr>
                         <tr style="border-bottom:1px solid #E2E8F0;">
                           <td style="padding:6px 10px;color:${(d.remainingAmount || 0) > 0 ? '#991B1B' : C.darkGray};font-size:10.5px;font-weight:600;text-align:right;">المتبقي:</td>
                           <td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.remainingAmount || 0, d.currency), `font-size:10.5px;font-weight:700;color:${(d.remainingAmount || 0) > 0 ? '#B91C1C' : '#000000'};`)}</td>
                         </tr>`
                      : ''
                  }
                  <tr style="background:${C.secondary};color:#FFFFFF;">
                    <td style="padding:9px 10px;font-size:11.5px;font-weight:700;color:#FFFFFF;text-align:right;">المجموع النهائي:</td>
                    <td style="padding:9px 10px;text-align:left;">${ltrSpan(formatMoney(d.finalTotal, d.currency), 'font-size:11.5px;font-weight:700;color:#FFFFFF;')}</td>
                  </tr>
                </table>
              </div>
            </td>
          </tr>
        </table>

        <div style="margin-top:${compact ? '14px' : '18px'};border-top:1px solid #CBD5E1;padding-top:8px;text-align:center;">
          <div style="font-family:${FONT_AMIRI};font-size:14.5px;font-weight:700;color:#000000;line-height:1.5;">شكراً لتعاملكم معنا</div>
          <div style="font-size:9px;color:${C.darkGray};margin-top:2px;" dir="ltr">Thank you for your business &nbsp;•&nbsp; ${esc(d.storeName)} &nbsp;•&nbsp; ${esc(d.docNumber)}</div>
        </div>
      </div>
    </div>
  `];
}

/* -------------------------------------------------------------------------- */
/*  TEMPLATE 2: Modern — Strictly 1 A4 page per invoice/order                 */
/* -------------------------------------------------------------------------- */
function renderModernTemplateSheets(d: InvoiceRenderData): string[] {
  const C = PALETTE.modern;
  const compact = d.items.length > 7;
  const cellPadY = compact ? '5px' : '8px';
  const nameSize = compact ? '10.5px' : '11.5px';
  const padX = compact ? 28 : SHEET_PAD_X;

  const rowsHtml = d.items.length
    ? d.items
        .map(
          (it, idx) => `
          <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : '#FAFAFA'};">
            <td style="padding:${cellPadY} 8px;border-bottom:1px solid ${C.gray};text-align:right;vertical-align:middle;overflow-wrap:break-word;">
              <div style="font-size:${nameSize};font-weight:700;color:#111827;line-height:1.45;">${esc(it.name)}</div>
              <div style="font-size:9px;color:${C.dark};line-height:1.35;margin-top:1px;">
                ${it.dimensions ? `${esc(it.dimensions)} &nbsp;|&nbsp; ` : ''}SKU: ${ltrSpan(it.sku, `font-size:8.5px;color:${C.dark};`)}
              </div>
            </td>
            <td style="padding:${cellPadY} 6px;border-bottom:1px solid ${C.gray};text-align:center;vertical-align:middle;font-size:10.5px;color:#111827;line-height:1.4;">
              <div style="font-weight:600;">${ltrSpan(it.cartons, 'font-size:10px;font-weight:700;')} كارتون</div>
              <div style="font-size:8.5px;color:${C.dark};">${ltrSpan(`${it.sqm.toFixed(2)} m²`, `font-size:8.5px;color:${C.dark};`)}${it.pieces > 0 ? ` · ${it.pieces} قطعة` : ''}</div>
            </td>
            <td style="padding:${cellPadY} 8px;border-bottom:1px solid ${C.gray};text-align:left;vertical-align:middle;">
              ${ltrBlock(formatMoney(it.lineTotal, d.currency), 'font-size:10.5px;font-weight:700;color:#000000;')}
            </td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="3" style="padding:20px;text-align:center;color:${C.dark};font-size:12px;">لا توجد بنود</td></tr>`;

  return [`
    <div style="${RESET}width:${SHEET_W}px;background:#FFFFFF;color:#000000;font-family:${FONT_UI};">
      <div style="background:${C.header};padding:${compact ? '14px' : '18px'} ${padX}px;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:30%;vertical-align:middle;text-align:right;">
              ${
                d.docBarcodePng
                  ? `<div style="display:inline-block;background:#FFFFFF;padding:4px 6px;border-radius:3px;">
                       <img src="${d.docBarcodePng}" alt="" style="display:block;height:24px;max-width:128px;object-fit:contain;" />
                       <div style="font-family:${FONT_MONO};font-size:8px;color:${C.header};text-align:center;margin-top:1px;" dir="ltr">${esc(d.docNumber)}</div>
                     </div>`
                  : ''
              }
            </td>
            <td style="width:40%;vertical-align:middle;text-align:center;padding:0 8px;">
              <div style="font-family:${FONT_AMIRI};font-size:${compact ? '26px' : '30px'};font-weight:700;color:#FFFFFF;line-height:1.4;">${esc(d.docTitleAr)}</div>
              <div style="font-size:9.5px;color:rgba(255,255,255,0.88);direction:ltr;line-height:1.3;">${esc(d.docTitleEn)}</div>
            </td>
            <td style="width:30%;vertical-align:middle;text-align:left;">
              ${renderLogo(d.storeLogoUrl, d.storeName, true, 102, 46)}
            </td>
          </tr>
        </table>
      </div>
      <div style="height:4px;background:${C.accent};"></div>

      <div style="padding:${compact ? '14px' : '18px'} ${padX}px ${compact ? '16px' : '22px'} ${padX}px;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:52%;vertical-align:top;padding-left:12px;">
              <div style="background:#F3F4F6;border-right:3px solid ${C.accent};padding:9px 12px;">
                <table style="width:100%;border-collapse:collapse;font-size:10.5px;">
                  <tr><td style="color:${C.dark};padding:2px 0;text-align:right;width:42%;">رقم المستند:</td><td style="text-align:left;width:58%;">${ltrSpan(d.docNumber, 'font-size:10.5px;font-weight:700;')}</td></tr>
                  <tr><td style="color:${C.dark};padding:2px 0;text-align:right;">التاريخ:</td><td style="text-align:left;">${ltrSpan(d.dateStr, 'font-size:10px;')}</td></tr>
                  <tr><td style="color:${C.dark};padding:2px 0;text-align:right;">${esc(d.dueOrStatusLabel)}</td><td style="text-align:left;font-weight:700;color:${C.header};">${esc(d.dueOrStatusValue)}</td></tr>
                  <tr><td style="color:${C.dark};padding:2px 0;text-align:right;">طريقة الدفع:</td><td style="text-align:left;">${esc(d.paymentLabel)}</td></tr>
                </table>
              </div>
            </td>
            <td style="width:48%;vertical-align:middle;text-align:left;padding-right:12px;">
              ${
                d.storeQrPng
                  ? `<div style="display:inline-block;border:1px solid ${C.gray};padding:5px;"><img src="${d.storeQrPng}" alt="" style="display:block;width:${compact ? '56px' : '64px'};height:${compact ? '56px' : '64px'};" /></div>`
                  : ''
              }
            </td>
          </tr>
        </table>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:${compact ? '12px' : '14px'};border-top:1px solid ${C.gray};border-bottom:1px solid ${C.gray};">
          <tr>
            <td style="width:50%;vertical-align:top;text-align:right;padding:8px 0 8px 12px;font-size:10.5px;line-height:1.6;border-left:1px solid ${C.gray};">
              <div style="font-weight:700;color:${C.header};margin-bottom:2px;">بيانات العميل</div>
              ${d.clientLines.map((l) => `<div>${esc(l)}</div>`).join('')}
            </td>
            <td style="width:50%;vertical-align:top;text-align:right;padding:8px 12px 8px 0;font-size:10.5px;line-height:1.6;">
              <div style="font-weight:700;color:${C.header};margin-bottom:2px;">بيانات الشركة</div>
              ${d.senderLines.map((l) => `<div>${esc(l)}</div>`).join('')}
            </td>
          </tr>
        </table>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:${compact ? '12px' : '14px'};border:1px solid ${C.gray};">
          <thead>
            <tr style="background:${C.accent};color:#FFFFFF;">
              <th style="width:54%;padding:7px 8px;text-align:right;font-size:11px;font-weight:700;">الوصف &nbsp;/&nbsp; Description</th>
              <th style="width:22%;padding:7px 6px;text-align:center;font-size:11px;font-weight:700;">الكمية &nbsp;/&nbsp; Qty</th>
              <th style="width:24%;padding:7px 8px;text-align:left;font-size:11px;font-weight:700;">المجموع &nbsp;/&nbsp; Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>

        <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:${compact ? '12px' : '16px'};">
          <tr>
            <td style="width:52%;vertical-align:top;padding-left:14px;font-size:9.5px;color:${C.dark};line-height:1.65;">
              <div style="font-size:11px;font-weight:700;color:#111827;margin-bottom:3px;">ملاحظات:</div>
              <div>• ${esc(d.footerNote)}</div>
              ${d.notes ? `<div>• ${esc(d.notes)}</div>` : ''}
              ${renderInstallmentSummaryBox(d.installmentSummaryLines, C.gray, C.header)}
              ${renderLocationLinkBox(d.mapLocationUrl, C.header, C.accent)}
            </td>
            <td style="width:48%;vertical-align:top;">
              <table style="width:100%;border-collapse:collapse;font-size:10.5px;border:1px solid ${C.gray};">
                <tr style="border-bottom:1px solid ${C.gray};"><td style="color:${C.dark};padding:6px 10px;text-align:right;">المجموع الفرعي:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.subtotal, d.currency), 'font-size:10.5px;')}</td></tr>
                ${d.discount > 0 ? `<tr style="border-bottom:1px solid ${C.gray};"><td style="color:${C.dark};padding:6px 10px;text-align:right;">الخصم:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(`- ${formatMoney(d.discount, d.currency)}`, 'font-size:10.5px;color:#B91C1C;')}</td></tr>` : ''}
                ${typeof d.paidAmount === 'number' ? `<tr style="border-bottom:1px solid ${C.gray};background:#F0FDF4;"><td style="color:#065F46;font-weight:600;padding:6px 10px;text-align:right;">واصل / المدفوع:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.paidAmount, d.currency), 'font-size:10.5px;font-weight:700;color:#047857;')}</td></tr>` : ''}
                ${typeof d.remainingAmount === 'number' ? `<tr style="border-bottom:1px solid ${C.gray};"><td style="color:${d.remainingAmount > 0 ? '#991B1B' : C.dark};font-weight:600;padding:6px 10px;text-align:right;">المتبقي:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.remainingAmount, d.currency), `font-size:10.5px;font-weight:700;color:${d.remainingAmount > 0 ? '#B91C1C' : '#000'};`)}</td></tr>` : ''}
                <tr style="background:${C.header};color:#FFFFFF;"><td style="font-weight:700;padding:9px 10px;font-size:12px;text-align:right;">المجموع النهائي:</td><td style="padding:9px 10px;text-align:left;">${ltrSpan(formatMoney(d.finalTotal, d.currency), 'font-size:11.5px;font-weight:700;color:#FFFFFF;')}</td></tr>
              </table>
            </td>
          </tr>
        </table>

        <div style="margin-top:${compact ? '14px' : '18px'};border-top:1px solid ${C.gray};padding-top:8px;text-align:center;">
          <div style="font-family:${FONT_AMIRI};font-size:14.5px;font-weight:700;color:#000000;">شكراً لتعاملكم معنا</div>
          <div style="font-size:9px;color:${C.dark};margin-top:2px;" dir="ltr">${esc(d.storeName)} &nbsp;•&nbsp; ${esc(d.docNumber)}</div>
        </div>
      </div>
    </div>
  `];
}

/* -------------------------------------------------------------------------- */
/*  TEMPLATE 3: Professional Minimal — Strictly 1 A4 page per invoice/order   */
/* -------------------------------------------------------------------------- */
function renderProfessionalTemplateSheets(d: InvoiceRenderData): string[] {
  const C = PALETTE.professional;
  const compact = d.items.length > 7;
  const cellPadY = compact ? '5px' : '8px';
  const nameSize = compact ? '10.5px' : '11.5px';
  const padX = compact ? 28 : SHEET_PAD_X;

  const rowsHtml = d.items.length
    ? d.items
        .map(
          (it, idx) => `
          <tr style="background:${idx % 2 === 0 ? '#FFFFFF' : '#FAFAFA'};">
            <td style="padding:${cellPadY} 8px;border-bottom:1px solid #E5E7EB;text-align:right;vertical-align:middle;overflow-wrap:break-word;">
              <div style="font-size:${nameSize};font-weight:700;color:#111827;line-height:1.45;">${esc(it.name)}</div>
              <div style="font-size:9px;color:${C.strongGray};line-height:1.35;margin-top:1px;">
                ${it.dimensions ? `${esc(it.dimensions)} &nbsp;|&nbsp; ` : ''}${ltrSpan(it.sku, `font-size:8.5px;color:${C.strongGray};`)}
              </div>
            </td>
            <td style="padding:${cellPadY} 6px;border-bottom:1px solid #E5E7EB;text-align:center;vertical-align:middle;font-size:10.5px;color:#111827;line-height:1.4;">
              <div>${ltrSpan(it.cartons, 'font-size:10px;font-weight:700;')} كارتون</div>
              <div style="font-size:8.5px;color:${C.strongGray};">${ltrSpan(`${it.sqm.toFixed(2)} m²`, `font-size:8.5px;color:${C.strongGray};`)}</div>
            </td>
            <td style="padding:${cellPadY} 8px;border-bottom:1px solid #E5E7EB;text-align:left;vertical-align:middle;">
              ${ltrBlock(formatMoney(it.lineTotal, d.currency), 'font-size:10.5px;font-weight:700;color:#000000;')}
            </td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="3" style="padding:20px;text-align:center;color:${C.strongGray};font-size:12px;">لا توجد بنود</td></tr>`;

  return [`
    <div style="${RESET}width:${SHEET_W}px;background:#FFFFFF;color:#000000;padding:${compact ? '20px' : '26px'} ${padX}px;font-family:${FONT_UI};">
      <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-bottom:2px solid ${C.darkBlue};">
        <tr>
          <td style="width:55%;vertical-align:middle;text-align:right;padding-bottom:12px;">
            <div style="font-family:${FONT_AMIRI};font-size:${compact ? '24px' : '28px'};font-weight:700;color:${C.darkBlue};line-height:1.4;">${esc(d.docTitleAr)}</div>
            <div style="font-size:9.5px;color:${C.strongGray};direction:ltr;line-height:1.3;">${esc(d.docTitleEn)}</div>
          </td>
          <td style="width:45%;vertical-align:middle;text-align:left;padding-bottom:12px;">
            ${renderLogo(d.storeLogoUrl, d.storeName, false, 112, 46)}
          </td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:12px;">
        <tr>
          <td style="width:55%;vertical-align:top;font-size:10.5px;line-height:1.75;color:#111827;">
            <div>رقم المستند: ${ltrSpan(d.docNumber, 'font-size:10.5px;font-weight:700;')}</div>
            <div>تاريخ الإصدار: ${ltrSpan(d.dateStr, 'font-size:10px;')}</div>
            <div>${esc(d.dueOrStatusLabel)} <strong>${esc(d.dueOrStatusValue)}</strong> &nbsp;|&nbsp; ${esc(d.paymentLabel)}</div>
          </td>
          <td style="width:45%;vertical-align:top;text-align:left;">
            ${d.docBarcodePng ? `<img src="${d.docBarcodePng}" alt="" style="display:inline-block;height:26px;max-width:148px;object-fit:contain;" />` : ''}
          </td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:12px;background:${C.softGray};border:1px solid #E5E7EB;">
        <tr>
          <td style="width:50%;vertical-align:top;text-align:right;font-size:10.5px;line-height:1.6;padding:8px 12px;border-left:1px solid #E5E7EB;">
            <div style="font-weight:700;color:${C.darkBlue};margin-bottom:2px;">معلومات العميل:</div>
            ${d.clientLines.map((l) => `<div>${esc(l)}</div>`).join('')}
          </td>
          <td style="width:50%;vertical-align:top;text-align:right;font-size:10.5px;line-height:1.6;padding:8px 12px;">
            <div style="font-weight:700;color:${C.darkBlue};margin-bottom:2px;">معلومات الشركة:</div>
            ${d.senderLines.map((l) => `<div>${esc(l)}</div>`).join('')}
          </td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:14px;border:1px solid #E5E7EB;">
        <thead>
          <tr style="background:${C.darkBlue};color:#FFFFFF;">
            <th style="width:56%;padding:7px 8px;text-align:right;font-size:11px;font-weight:700;">الوصف</th>
            <th style="width:20%;padding:7px 6px;text-align:center;font-size:11px;font-weight:700;">الكمية</th>
            <th style="width:24%;padding:7px 8px;text-align:left;font-size:11px;font-weight:700;">المجموع</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:14px;">
        <tr>
          <td style="width:52%;vertical-align:top;padding-left:14px;font-size:9.5px;color:${C.strongGray};line-height:1.65;">
            <div style="font-size:10.5px;font-weight:700;color:${C.darkBlue};margin-bottom:2px;">ملاحظات:</div>
            <div>• ${esc(d.footerNote)}</div>
            ${d.notes ? `<div>• ${esc(d.notes)}</div>` : ''}
            ${renderInstallmentSummaryBox(d.installmentSummaryLines, '#E5E7EB', C.darkBlue)}
            ${renderLocationLinkBox(d.mapLocationUrl, C.darkBlue, C.darkBlue)}
          </td>
          <td style="width:48%;vertical-align:top;">
            <table style="width:100%;border-collapse:collapse;font-size:10.5px;border:1px solid #E5E7EB;">
              <tr style="border-bottom:1px solid #E5E7EB;"><td style="color:${C.strongGray};padding:6px 10px;text-align:right;">المجموع الفرعي:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.subtotal, d.currency), 'font-size:10.5px;')}</td></tr>
              ${d.discount > 0 ? `<tr style="border-bottom:1px solid #E5E7EB;"><td style="color:${C.strongGray};padding:6px 10px;text-align:right;">الخصم:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(`- ${formatMoney(d.discount, d.currency)}`, 'font-size:10.5px;color:#B91C1C;')}</td></tr>` : ''}
              ${typeof d.paidAmount === 'number' ? `<tr style="border-bottom:1px solid #E5E7EB;background:#F0FDF4;"><td style="color:#065F46;font-weight:600;padding:6px 10px;text-align:right;">واصل / المدفوع:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.paidAmount, d.currency), 'font-size:10.5px;font-weight:700;color:#047857;')}</td></tr>` : ''}
              ${typeof d.remainingAmount === 'number' ? `<tr style="border-bottom:1px solid #E5E7EB;"><td style="color:${d.remainingAmount > 0 ? '#991B1B' : C.strongGray};font-weight:600;padding:6px 10px;text-align:right;">المتبقي:</td><td style="padding:6px 10px;text-align:left;">${ltrSpan(formatMoney(d.remainingAmount, d.currency), `font-size:10.5px;font-weight:700;color:${d.remainingAmount > 0 ? '#B91C1C' : '#000'};`)}</td></tr>` : ''}
              <tr style="border-top:2px solid ${C.darkBlue};background:${C.softGray};"><td style="color:${C.darkBlue};font-weight:700;padding:9px 10px;font-size:12px;text-align:right;">المجموع النهائي:</td><td style="padding:9px 10px;text-align:left;">${ltrSpan(formatMoney(d.finalTotal, d.currency), `font-size:11.5px;font-weight:700;color:${C.darkBlue};`)}</td></tr>
            </table>
          </td>
        </tr>
      </table>

      <div style="margin-top:${compact ? '16px' : '22px'};border-top:1px solid #E5E7EB;padding-top:8px;text-align:center;">
        <div style="font-family:${FONT_AMIRI};font-size:14.5px;font-weight:700;color:${C.darkBlue};">نشكركم على ثقتكم بنا</div>
        <div style="font-size:9px;color:${C.strongGray};margin-top:2px;">${esc(d.footerNote)}</div>
      </div>
    </div>
  `];
}

/* -------------------------------------------------------------------------- */
/*  Dedicated Barcode & QR Gallery Sheets (6 cards max per sheet)             */
/* -------------------------------------------------------------------------- */
function renderBarcodeGallerySheets(
  items: EnrichedItem[],
  opts: { storeName: string; docNumber: string; primary: string; secondary: string; footerNote: string },
): string[] {
  if (items.length === 0) return [];
  const PER_SHEET = 6;
  const sheets: string[] = [];

  for (let start = 0; start < items.length; start += PER_SHEET) {
    const chunk = items.slice(start, start + PER_SHEET);
    const pageIdx = Math.floor(start / PER_SHEET) + 1;
    const totalPages = Math.ceil(items.length / PER_SHEET);

    const rowsHtml: string[] = [];
    for (let r = 0; r < chunk.length; r += 2) {
      const renderCard = (item: EnrichedItem) => `
        <td style="width:50%;vertical-align:top;padding:7px;">
          <div style="${RESET}border:1.5px solid ${opts.secondary};background:#FFFFFF;">
            <div style="background:${opts.primary};color:#FFFFFF;padding:10px 12px;">
              <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                <tr>
                  <td style="width:78%;text-align:right;vertical-align:middle;">
                    <div style="font-size:12px;font-weight:700;line-height:1.5;word-wrap:break-word;">${esc(item.name)}</div>
                    <div style="font-size:9.5px;color:#E2E8F0;line-height:1.45;margin-top:2px;">
                      ${item.dimensions ? `${esc(item.dimensions)} &nbsp;|&nbsp; ` : ''}${ltrSpan(`SKU: ${item.sku}`, 'font-size:9px;color:#FFFFFF;')}
                    </div>
                  </td>
                  <td style="width:22%;text-align:left;vertical-align:middle;">
                    <span style="display:inline-block;background:${opts.secondary};color:#FFFFFF;padding:3px 8px;font-size:10.5px;font-weight:700;line-height:1.3;">${ltrSpan(`#${item.index}`, 'color:#FFFFFF;font-size:10px;font-weight:700;')}</span>
                  </td>
                </tr>
              </table>
            </div>
            <div style="padding:10px 12px;">
              <table style="width:100%;border-collapse:collapse;background:#F8F9FA;border:1px solid #E2E8F0;font-size:10.5px;margin-bottom:10px;">
                <tr>
                  <td style="width:33%;text-align:center;padding:6px 2px;border-left:1px solid #E2E8F0;">كارتون: <strong>${ltrSpan(item.cartons, 'font-size:10.5px;')}</strong></td>
                  <td style="width:34%;text-align:center;padding:6px 2px;border-left:1px solid #E2E8F0;">${ltrSpan(`${item.sqm.toFixed(2)} m²`, 'font-size:10px;font-weight:700;')}</td>
                  <td style="width:33%;text-align:center;padding:6px 2px;">قطع: <strong>${ltrSpan(item.pieces, 'font-size:10.5px;')}</strong></td>
                </tr>
              </table>
              <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                <tr>
                  <td style="width:65%;text-align:center;vertical-align:middle;padding:6px;border:1px solid #E2E8F0;">
                    ${item.barcodePng ? `<img src="${item.barcodePng}" alt="" style="display:block;width:100%;max-width:185px;height:44px;object-fit:contain;margin:0 auto;" />` : ''}
                    ${ltrBlock(item.barcodeValue, 'font-size:9px;font-weight:700;color:#111827;margin-top:3px;')}
                  </td>
                  <td style="width:35%;text-align:center;vertical-align:middle;padding-right:8px;">
                    ${item.qrPng ? `<img src="${item.qrPng}" alt="" style="display:block;width:68px;height:68px;margin:0 auto;border:1px solid #E2E8F0;padding:3px;" />` : ''}
                    <div style="font-size:8.5px;color:#4B5563;margin-top:3px;line-height:1.4;">امسح لطلب المنتج</div>
                  </td>
                </tr>
              </table>
            </div>
          </div>
        </td>
      `;
      rowsHtml.push(
        `<tr>${renderCard(chunk[r])}${chunk[r + 1] ? renderCard(chunk[r + 1]) : '<td style="width:50%;"></td>'}</tr>`,
      );
    }

    sheets.push(`
      <div style="${RESET}width:${SHEET_W}px;background:#FFFFFF;color:#000000;font-family:${FONT_UI};">
        <div style="background:${opts.primary};padding:18px ${SHEET_PAD_X}px;color:#FFFFFF;">
          <div style="font-family:${FONT_AMIRI};font-size:22px;font-weight:700;line-height:1.55;">بطاقات باركود وQR الأصناف المطلوبة</div>
          <div style="font-size:10px;opacity:0.88;margin-top:2px;line-height:1.4;">${esc(opts.storeName)} &nbsp;•&nbsp; ${ltrSpan(opts.docNumber, 'font-size:10px;color:#FFFFFF;')} &nbsp;•&nbsp; ${ltrSpan(`${pageIdx}/${totalPages}`, 'font-size:10px;color:#FFFFFF;')}</div>
        </div>
        <div style="padding:16px ${SHEET_PAD_X - 7}px 22px ${SHEET_PAD_X - 7}px;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">${rowsHtml.join('')}</table>
          <div style="margin-top:14px;border-top:1px solid #CBD5E1;padding-top:8px;text-align:center;font-size:10.5px;color:#4B5563;line-height:1.5;">
            ${esc(opts.footerNote)}
          </div>
        </div>
      </div>
    `);
  }
  return sheets;
}

/* -------------------------------------------------------------------------- */
/*  PUBLIC EXPORTS                                                            */
/* -------------------------------------------------------------------------- */
export async function exportInvoicePdf(
  invoice: InvoiceRecord,
  settings: Partial<SystemSettingsRecord>,
  branchDisplayName?: string,
  products?: ProductRecord[],
  template: InvoicePdfTemplate = 'classic',
  includeBarcodeGallery = false,
): Promise<void> {
  const storeName = settings.storeName || 'قصر السيراميك';
  const currency = settings.currency || 'IQD';
  const productMap = buildProductLookup(products);
  const rawItems = Array.isArray(invoice.items) ? invoice.items : [];
  const branchSlug = invoice.branchId && invoice.branchId !== 'main_store' ? invoice.branchId : null;
  const barColor =
    template === 'modern'
      ? PALETTE.modern.header
      : template === 'professional'
      ? PALETTE.professional.darkBlue
      : PALETTE.classic.primary;
  const secColor =
    template === 'modern'
      ? PALETTE.modern.accent
      : template === 'professional'
      ? PALETTE.professional.darkBlue
      : PALETTE.classic.secondary;

  const [docBarcodePng, storeQrPng, enrichedItems] = await Promise.all([
    generateBarcodePng(invoice.invoiceNumber, { height: 38, width: 1.9, lineColor: barColor }),
    generateQrPng(buildAppUrl(branchSlug ? `/b/${encodeURIComponent(branchSlug)}` : '/'), 160, barColor),
    Promise.all(
      rawItems.map(async (item, idx): Promise<EnrichedItem> => {
        const prod = productMap.get(item.productId);
        const barcodeVal = sanitizeBarcodeText(
          prod?.barcode || item.sku || item.productId,
          `SKU-${idx + 1}`,
        );
        const productUrl = buildAppUrl(
          `/p/${encodeURIComponent(item.productId)}${branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : ''}`,
        );
        const [barcodePng, qrPng] = await Promise.all([
          generateBarcodePng(barcodeVal, { height: 42, width: 2.0, lineColor: barColor }),
          includeBarcodeGallery ? generateQrPng(productUrl, 150, barColor) : Promise.resolve(''),
        ]);
        const unitLabel = item.saleUnit === 'sqm' ? 'م²' : item.saleUnit === 'piece' ? 'قطعة' : 'كارتون';
        return {
          index: idx + 1,
          productId: item.productId,
          name: item.name,
          sku: item.sku || prod?.sku || barcodeVal,
          dimensions: item.dimensions || prod?.dimensions || '',
          unitLabel,
          barcodeValue: barcodeVal,
          barcodePng,
          qrPng,
          cartons: Number(item.cartons || 0),
          sqm: Number(item.sqm || 0),
          pieces: Number(item.pieces || 0),
          unitPrice: Number(item.unitPrice || 0),
          lineTotal: Number(item.lineTotal || 0),
        };
      }),
    ),
  ]);

  const paidAmount = Number(invoice.paidAmount || 0);
  const remainingAmount = Number(invoice.remainingAmount || 0);
  const statusAr =
    remainingAmount <= 0 ? 'واصل المبلغ بالكامل' : paidAmount > 0 ? 'واصل جزء من المبلغ' : 'آجل / أقساط';
  const footerNote =
    settings.invoiceFooterNote || 'شكراً لتعاملكم مع قصر السيراميك — يُرجى فحص الكمية والمقاس عند الاستلام.';

  const installmentSummaryLines: string[] = [];
  if (invoice.paymentPlan === 'credit' || invoice.installmentCount) {
    if (invoice.downPayment && invoice.downPayment > 0) {
      installmentSummaryLines.push(`الدفعة الأولى: ${formatMoney(invoice.downPayment, currency)}`);
    }
    if (invoice.installmentCount) {
      installmentSummaryLines.push(
        `خطة التقسيط: ${invoice.installmentCount} دفعة / ${invoice.installmentMonths || invoice.installmentCount} شهر` +
          (invoice.monthlyInstallment ? ` — القسط: ${formatMoney(invoice.monthlyInstallment, currency)}` : ''),
      );
    }
    if (invoice.firstDueDate) {
      installmentSummaryLines.push(`موعد أول قسط: ${invoice.firstDueDate}`);
    }
  }
  if (invoice.guarantorName) {
    installmentSummaryLines.push(
      `الكفيل القانوني: ${invoice.guarantorName}` +
        (invoice.guarantorPhone ? ` (${invoice.guarantorPhone})` : ''),
    );
  }
  if (invoice.guarantorIdNumber) {
    installmentSummaryLines.push(`رقم هوية/وطنية الكفيل: ${invoice.guarantorIdNumber}`);
  }
  if (invoice.guarantorWorkplace) {
    installmentSummaryLines.push(`دائرة / عمل الكفيل: ${invoice.guarantorWorkplace}`);
  }

  const data: InvoiceRenderData = {
    docTitleAr: 'فــاتــورة',
    docTitleEn: 'COMMERCIAL INVOICE',
    docNumber: invoice.invoiceNumber,
    orderNumber: invoice.orderNumber || invoice.orderId || '—',
    dateStr: formatDateEn(invoice.createdAt),
    dueOrStatusLabel: 'حالة السداد:',
    dueOrStatusValue: statusAr,
    paymentLabel:
      invoice.paymentPlan === 'credit'
        ? 'أقساط / آجل'
        : invoice.paymentPlan === 'partial'
        ? 'واصل جزء من المبلغ'
        : 'نقداً / واصل بالكامل',
    storeName,
    storeLogoUrl: settings.logoUrl,
    senderLines: [
      storeName,
      branchDisplayName || (branchSlug ? `واجهة مبيعات (${branchSlug})` : 'المعرض الرئيسي'),
      settings.address || '',
      settings.phone ? `هاتف: ${settings.phone}` : '',
      settings.whatsappNumber ? `واتساب: ${settings.whatsappNumber}` : '',
    ].filter(Boolean),
    clientLines: [
      invoice.customerName || 'عميل نقدي',
      invoice.customerPhone ? `هاتف: ${invoice.customerPhone}` : '',
      invoice.customerAddress || '',
      invoice.orderNumber ? `رقم الطلب: ${invoice.orderNumber}` : '',
    ].filter(Boolean),
    mapLocationUrl: invoice.mapLocation,
    installmentSummaryLines,
    items: enrichedItems,
    subtotal: Number(invoice.subtotal || 0),
    discount: Number(invoice.discount || 0),
    finalTotal: Number(invoice.finalTotal || 0),
    paidAmount,
    remainingAmount,
    currency,
    footerNote,
    docBarcodePng,
    storeQrPng,
  };

  const invoiceSheets =
    template === 'modern'
      ? renderModernTemplateSheets(data)
      : template === 'professional'
      ? renderProfessionalTemplateSheets(data)
      : renderClassicTemplateSheets(data);

  const sheetsToExport = includeBarcodeGallery
    ? [
        ...invoiceSheets,
        ...renderBarcodeGallerySheets(enrichedItems, {
          storeName,
          docNumber: invoice.invoiceNumber,
          primary: barColor,
          secondary: secColor,
          footerNote,
        }),
      ]
    : invoiceSheets;

  await renderSheetsToPdf(sheetsToExport, `Invoice-${invoice.invoiceNumber}.pdf`, 'portrait');
}

export async function exportOrderPdf(
  order: OrderRecord,
  settings: Partial<SystemSettingsRecord>,
  branchDisplayName?: string,
  products?: ProductRecord[],
  template: InvoicePdfTemplate = 'classic',
  includeBarcodeGallery = false,
): Promise<void> {
  const storeName = settings.storeName || 'قصر السيراميك';
  const currency = settings.currency || 'IQD';
  const productMap = buildProductLookup(products);
  const rawItems = Array.isArray(order.itemsSummary) ? order.itemsSummary : [];
  const branchSlug =
    order.sourceType === 'branch' && order.branchId && order.branchId !== 'main_store'
      ? order.branchId
      : null;
  const barColor =
    template === 'modern'
      ? PALETTE.modern.header
      : template === 'professional'
      ? PALETTE.professional.darkBlue
      : PALETTE.classic.primary;
  const secColor =
    template === 'modern'
      ? PALETTE.modern.accent
      : template === 'professional'
      ? PALETTE.professional.darkBlue
      : PALETTE.classic.secondary;

  const [docBarcodePng, storeQrPng, enrichedItems] = await Promise.all([
    generateBarcodePng(order.orderNumber, { height: 38, width: 1.9, lineColor: barColor }),
    generateQrPng(buildAppUrl(branchSlug ? `/b/${encodeURIComponent(branchSlug)}` : '/'), 160, barColor),
    Promise.all(
      rawItems.map(async (item, idx): Promise<EnrichedItem> => {
        const prod = productMap.get(item.productId);
        const barcodeVal = sanitizeBarcodeText(
          prod?.barcode || item.sku || item.productId,
          `SKU-${idx + 1}`,
        );
        const productUrl = buildAppUrl(
          `/p/${encodeURIComponent(item.productId)}${branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : ''}`,
        );
        const [barcodePng, qrPng] = await Promise.all([
          generateBarcodePng(barcodeVal, { height: 42, width: 2.0, lineColor: barColor }),
          includeBarcodeGallery ? generateQrPng(productUrl, 150, barColor) : Promise.resolve(''),
        ]);
        const unitLabel = item.saleUnit === 'sqm' ? 'م²' : item.saleUnit === 'piece' ? 'قطعة' : 'كارتون';
        return {
          index: idx + 1,
          productId: item.productId,
          name: item.name,
          sku: item.sku || prod?.sku || barcodeVal,
          dimensions: item.dimensions || prod?.dimensions || '',
          unitLabel,
          barcodeValue: barcodeVal,
          barcodePng,
          qrPng,
          cartons: Number(item.cartons || 0),
          sqm: Number(item.sqm || 0),
          pieces: Number(item.pieces || 0),
          unitPrice: Number(item.unitPrice || 0),
          lineTotal: Number(item.lineTotal || 0),
        };
      }),
    ),
  ]);

  const footerNote =
    settings.invoiceFooterNote || 'شكراً لتعاملكم مع قصر السيراميك — يُرجى مراجعة الطلب عند الاستلام.';
  const data: InvoiceRenderData = {
    docTitleAr: 'اسـتـمـارة طـلـب',
    docTitleEn: 'ORDER SHEET',
    docNumber: order.orderNumber,
    orderNumber: order.orderNumber,
    dateStr: formatDateEn(order.createdAt),
    dueOrStatusLabel: 'حالة الطلب:',
    dueOrStatusValue: order.status,
    paymentLabel: paymentMethodAr(order.paymentMethod),
    storeName,
    storeLogoUrl: settings.logoUrl,
    senderLines: [
      storeName,
      branchDisplayName || (branchSlug ? `واجهة مبيعات (${branchSlug})` : 'المعرض الرئيسي'),
      settings.address || '',
      settings.phone ? `هاتف: ${settings.phone}` : '',
    ].filter(Boolean),
    clientLines: [
      order.customerName,
      `هاتف: ${order.phone}`,
      [order.governorate, order.district, order.area, order.address].filter(Boolean).join(' — '),
    ].filter(Boolean),
    mapLocationUrl: order.mapLocation,
    items: enrichedItems,
    subtotal: Number(order.subtotal || 0),
    discount: Number(order.discountAmount || 0),
    finalTotal: Number(order.finalTotal || 0),
    currency,
    notes: order.notes,
    footerNote,
    docBarcodePng,
    storeQrPng,
  };

  const sheets =
    template === 'modern'
      ? renderModernTemplateSheets(data)
      : template === 'professional'
      ? renderProfessionalTemplateSheets(data)
      : renderClassicTemplateSheets(data);

  const sheetsToExport = includeBarcodeGallery
    ? [
        ...sheets,
        ...renderBarcodeGallerySheets(enrichedItems, {
          storeName,
          docNumber: order.orderNumber,
          primary: barColor,
          secondary: secColor,
          footerNote,
        }),
      ]
    : sheets;

  await renderSheetsToPdf(sheetsToExport, `Order-${order.orderNumber}.pdf`, 'portrait');
}

/* -------------------------------------------------------------------------- */
/*  REPORTS TABLE PDF (#2E4057 & #048A81) — Zero overlap, clean pagination    */
/* -------------------------------------------------------------------------- */
export async function exportTablePdf(options: ExportTablePdfOptions): Promise<void> {
  const C = PALETTE.classic;
  const orientation = options.orientation || (options.columns.length > 6 ? 'landscape' : 'portrait');
  const widthPx = orientation === 'landscape' ? 1122 : SHEET_W;
  const padX = orientation === 'landscape' ? 32 : 34;
  const rowsPerPage = orientation === 'landscape' ? 12 : 16;
  const totalPages = Math.max(1, Math.ceil(options.rows.length / rowsPerPage));
  const sheets: string[] = [];

  const cardsHtml = options.summaryCards?.length
    ? `<div style="border:2px solid ${C.secondary};margin-top:14px;background:${C.lightGray};">
         <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
           <tr>
             ${options.summaryCards
               .slice(0, 4)
               .map(
                 (card, idx) => `
               <td style="padding:10px 10px;text-align:center;vertical-align:middle;background:${card.accent ? C.secondary : C.lightGray};color:${card.accent ? '#FFFFFF' : '#000000'};border-left:${idx < Math.min(options.summaryCards!.length, 4) - 1 ? `1px solid ${C.secondary}` : 'none'};">
                 <div style="font-size:11.5px;font-weight:700;line-height:1.45;">${esc(card.labelAr)}</div>
                 <div style="font-size:8.5px;opacity:0.78;line-height:1.35;">${esc(card.labelEn)}</div>
                 <div style="margin-top:4px;">${ltrBlock(card.value, `font-size:11.5px;font-weight:700;color:${card.accent ? '#FFFFFF' : C.primary};`)}</div>
               </td>`,
               )
               .join('')}
           </tr>
         </table>
       </div>`
    : '';

  const theadHtml = options.columns
    .map(
      (col) => `
      <th style="padding:9px 6px;text-align:${col.align || 'right'};font-size:11px;font-weight:700;line-height:1.45;${col.width ? `width:${col.width};` : ''}color:#FFFFFF;">
        <div>${esc(col.headerAr)}</div>
        <div style="font-size:8px;font-weight:400;opacity:0.8;direction:ltr;line-height:1.3;">${esc(col.headerEn)}</div>
      </th>`,
    )
    .join('');

  for (let p = 0; p < totalPages; p += 1) {
    const slice = options.rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const tbodyHtml = slice.length
      ? slice
          .map(
            (row, rIdx) => `
          <tr style="background:${rIdx % 2 === 0 ? '#FFFFFF' : C.lighterGray};">
            ${row
              .map((cell, cIdx) => {
                const col = options.columns[cIdx];
                const align = col?.align || 'right';
                const val = String(cell ?? '');
                const isAscii = /^[\x20-\x7E]+$/.test(val) && val.length > 0;
                return `<td style="padding:8px 6px;border-bottom:1px solid #E2E8F0;text-align:${align};vertical-align:middle;font-size:10.5px;line-height:1.5;color:#111827;word-wrap:break-word;">${isAscii ? ltrSpan(val, 'font-size:9.5px;white-space:normal;') : esc(val)}</td>`;
              })
              .join('')}
          </tr>`,
          )
          .join('')
      : `<tr><td colspan="${options.columns.length}" style="padding:20px;text-align:center;color:${C.darkGray};font-size:12px;">لا توجد بيانات للعرض</td></tr>`;

    sheets.push(`
      <div style="${RESET}width:${widthPx}px;background:#FFFFFF;color:#000000;font-family:${FONT_UI};">
        <div style="background:${C.primary};padding:18px ${padX}px;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <tr>
              <td style="width:28%;vertical-align:middle;text-align:right;color:#E2E8F0;">
                ${ltrSpan(formatDateTimeEn(), 'font-size:9.5px;color:#FFFFFF;')}
              </td>
              <td style="width:44%;vertical-align:middle;text-align:center;color:#FFFFFF;">
                <div style="font-family:${FONT_AMIRI};font-size:23px;font-weight:700;line-height:1.55;">${esc(options.titleAr)}</div>
                <div style="font-size:9.5px;opacity:0.85;direction:ltr;line-height:1.35;">${esc(options.titleEn.toUpperCase())}</div>
              </td>
              <td style="width:28%;vertical-align:middle;text-align:left;">
                ${renderLogo(options.storeLogoUrl, options.storeName, true, 92, 42)}
              </td>
            </tr>
          </table>
        </div>
        <div style="padding:16px ${padX}px 20px ${padX}px;">
          ${p === 0 ? cardsHtml : ''}
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:14px;">
            <thead><tr style="background:${C.primary};">${theadHtml}</tr></thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
          <table style="width:100%;border-collapse:collapse;margin-top:16px;border-top:1px solid ${C.darkGray};">
            <tr>
              <td style="padding-top:8px;text-align:right;font-size:10.5px;color:${C.darkGray};">${esc(options.footerNote || options.storeName)}</td>
              <td style="padding-top:8px;text-align:left;font-size:9.5px;color:${C.darkGray};">${ltrSpan(`Page ${p + 1}/${totalPages} | Records: ${options.rows.length}`, `font-size:9.5px;color:${C.darkGray};`)}</td>
            </tr>
          </table>
        </div>
      </div>
    `);
  }

  await renderSheetsToPdf(sheets, options.filename, orientation);
}

/* -------------------------------------------------------------------------- */
/*  Standalone Barcode + QR Label PDF (#2E4057 + #048A81)                     */
/* -------------------------------------------------------------------------- */
export async function exportBarcodeLabelPdf(options: ExportBarcodeLabelOptions): Promise<void> {
  const C = PALETTE.classic;
  const [barcodePng, qrPng] = await Promise.all([
    generateBarcodePng(options.barcodeValue, { height: 68, width: 2.4, lineColor: C.primary }),
    generateQrPng(options.qrValue, 190, C.primary),
  ]);

  const sheet = `
    <div style="${RESET}width:${SHEET_W}px;background:#FFFFFF;color:#000000;padding:48px 56px;font-family:${FONT_UI};">
      <div style="max-width:520px;margin:0 auto;border:2px solid ${C.secondary};background:#FFFFFF;">
        <div style="background:${C.primary};color:#FFFFFF;padding:18px 20px;text-align:center;">
          <div style="font-size:11.5px;opacity:0.88;line-height:1.5;">${esc(options.storeName)}</div>
          <div style="font-family:${FONT_AMIRI};font-size:24px;font-weight:700;margin-top:2px;line-height:1.6;">${esc(options.productName)}</div>
          ${options.dimensionsText ? `<div style="font-size:11px;opacity:0.92;margin-top:2px;">${esc(options.dimensionsText)}</div>` : ''}
        </div>
        <div style="padding:20px;">
          ${options.showPrice && options.priceText ? `<div style="background:${C.secondary};color:#FFFFFF;text-align:center;padding:9px;margin-bottom:16px;">${ltrSpan(options.priceText, 'font-size:15px;font-weight:700;color:#FFFFFF;')}</div>` : ''}
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <tr>
              <td style="width:62%;text-align:center;vertical-align:middle;padding:12px;border:1px solid ${C.darkGray};background:${C.lightGray};">
                ${barcodePng ? `<img src="${barcodePng}" alt="" style="display:block;width:100%;max-width:240px;height:66px;object-fit:contain;margin:0 auto;" />` : ''}
                ${ltrBlock(options.barcodeValue, 'font-size:11px;font-weight:700;margin-top:6px;')}
              </td>
              <td style="width:38%;text-align:center;vertical-align:middle;padding-right:12px;">
                <div style="border:1px solid ${C.darkGray};padding:8px;">
                  ${qrPng ? `<img src="${qrPng}" alt="" style="display:block;width:106px;height:106px;margin:0 auto;" />` : ''}
                  <div style="font-size:9px;color:${C.darkGray};margin-top:4px;line-height:1.4;">امسح لطلب المنتج</div>
                </div>
              </td>
            </tr>
          </table>
          ${options.sku ? `<div style="text-align:center;font-size:11.5px;color:${C.darkGray};margin-top:14px;">SKU: ${ltrSpan(options.sku, 'font-size:11px;font-weight:700;color:#000;')}</div>` : ''}
        </div>
      </div>
    </div>
  `;

  await renderSheetsToPdf([sheet], options.filename, 'portrait');
}

/* -------------------------------------------------------------------------- */
/*  Direct DOM element capture (BranchQrCard / ProductBarcodeLabel)           */
/* -------------------------------------------------------------------------- */
export async function exportElementToPdf(
  element: HTMLElement,
  filename: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
): Promise<void> {
  const [{ toPng }, { jsPDF }, fontEmbedCSS] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
    getEmbeddedFontCss(),
  ]);
  await ensurePdfFontsReady();

  const rect = element.getBoundingClientRect();
  const dataUrl = await toPng(element, {
    backgroundColor: '#ffffff',
    pixelRatio: 3,
    width: Math.max(Math.ceil(rect.width), 320),
    height: Math.max(Math.ceil(rect.height), 120),
    ...(fontEmbedCSS ? { fontEmbedCSS } : {}),
  });

  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const props = pdf.getImageProperties(dataUrl);
  const ratio = Math.min((pageWidth - 28) / props.width, (pageHeight - 28) / props.height);
  const drawW = props.width * ratio;
  const drawH = props.height * ratio;
  pdf.addImage(dataUrl, 'PNG', (pageWidth - drawW) / 2, 20, drawW, drawH, undefined, 'FAST');
  const cleanName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  pdf.save(cleanName);
}
