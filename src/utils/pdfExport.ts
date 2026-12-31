import type {
  InvoiceRecord,
  OrderRecord,
  ProductRecord,
  SystemSettingsRecord,
} from '../types/commerce';
import { buildAppUrl } from './ceramic';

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

const FONT_AR = "'IBM Plex Sans Arabic', 'Tahoma', 'Arial', sans-serif";
const FONT_MONO = "'IBM Plex Mono', 'Consolas', 'Courier New', monospace";

const BASE_RESET = `box-sizing:border-box;letter-spacing:0;word-spacing:normal;`;

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHex(color?: string, fallback = '#0f766e'): string {
  if (!color) return fallback;
  return /^#[0-9a-fA-F]{3,8}$/.test(color.trim()) ? color.trim() : fallback;
}

function ltr(content: string | number, extraStyle = ''): string {
  return `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;white-space:nowrap;font-family:${FONT_MONO};letter-spacing:0;${extraStyle}">${escapeHtml(content)}</span>`;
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
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day}  ${hh}:${mm}`;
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

function paymentStatusMeta(paid: number, remaining: number): {
  ar: string;
  en: string;
  bg: string;
  fg: string;
  border: string;
} {
  if (remaining <= 0) {
    return {
      ar: 'مدفوعة بالكامل',
      en: 'PAID IN FULL',
      bg: '#ecfdf5',
      fg: '#047857',
      border: '#a7f3d0',
    };
  }
  if (paid > 0) {
    return {
      ar: 'دفع جزئي',
      en: 'PARTIAL',
      bg: '#fffbeb',
      fg: '#b45309',
      border: '#fde68a',
    };
  }
  return {
    ar: 'آجل / غير مدفوعة',
    en: 'CREDIT / UNPAID',
    bg: '#fef2f2',
    fg: '#b91c1c',
    border: '#fecaca',
  };
}

function orderStatusMeta(status: string): {
  ar: string;
  en: string;
  bg: string;
  fg: string;
  border: string;
} {
  const s = (status || '').toLowerCase();
  if (s === 'delivered') {
    return { ar: 'تم التسليم', en: 'DELIVERED', bg: '#ecfdf5', fg: '#047857', border: '#a7f3d0' };
  }
  if (s === 'shipping' || s === 'shipped') {
    return { ar: 'قيد التوصيل', en: 'IN TRANSIT', bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe' };
  }
  if (s === 'preparing' || s === 'confirmed') {
    return { ar: 'قيد التجهيز', en: 'PREPARING', bg: '#fffbeb', fg: '#b45309', border: '#fde68a' };
  }
  if (s === 'cancelled') {
    return { ar: 'ملغي', en: 'CANCELLED', bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca' };
  }
  return { ar: 'طلب جديد', en: 'NEW ORDER', bg: '#f1f5f9', fg: '#334155', border: '#cbd5e1' };
}

/* -------------------------------------------------------------------------- */
/*  Font embedding cache for razor-sharp Arabic shaping inside foreignObject  */
/* -------------------------------------------------------------------------- */
let cachedFontCssPromise: Promise<string> | null = null;

function getEmbeddedFontCss(): Promise<string> {
  if (cachedFontCssPromise) return cachedFontCssPromise;
  cachedFontCssPromise = (async () => {
    try {
      const sheetUrl =
        'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';
      const res = await fetch(sheetUrl, { mode: 'cors' });
      if (!res.ok) return '';
      let css = await res.text();
      // Keep only arabic + latin blocks so embedding is super fast and compact
      const urlMatches = Array.from(
        new Set(Array.from(css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g), (m) => m[1])),
      );
      const inlined = await Promise.all(
        urlMatches.map(async (url) => {
          try {
            const fRes = await fetch(url, { mode: 'cors' });
            if (!fRes.ok) return [url, ''] as const;
            const blob = await fRes.blob();
            const dataUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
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
        if (local) {
          css = css.split(remote).join(local);
        }
      }
      return css;
    } catch {
      return '';
    }
  })();
  return cachedFontCssPromise;
}

/* -------------------------------------------------------------------------- */
/*  Real scannable CODE128 Barcode & QR Code PNG generators (pure data URLs)  */
/* -------------------------------------------------------------------------- */
async function generateBarcodePng(
  rawValue: string,
  options?: { height?: number; width?: number; displayValue?: boolean; fontSize?: number; lineColor?: string },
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
      lineColor: options?.lineColor || '#0f172a',
      background: '#ffffff',
      width: options?.width ?? 2.2,
      height: options?.height ?? 56,
      displayValue: options?.displayValue ?? false,
      fontSize: options?.fontSize ?? 13,
      font: 'monospace',
      margin: 4,
    });
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

async function generateQrPng(value: string, size = 180): Promise<string> {
  if (!value) return '';
  try {
    const [{ createElement }, { createRoot }, { QRCodeCanvas }] = await Promise.all([
      import('react'),
      import('react-dom/client'),
      import('qrcode.react'),
    ]);
    const wrap = document.createElement('div');
    wrap.style.position = 'fixed';
    wrap.style.left = '-9999px';
    wrap.style.top = '0';
    wrap.style.pointerEvents = 'none';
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
          fgColor: '#0f172a',
        }),
      );
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 75);
        requestAnimationFrame(() => {
          clearTimeout(timer);
          setTimeout(resolve, 30);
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
/*  Clean Sheet-by-Sheet Client PDF Engine (zero overlap, zero mid-row cuts)  */
/* -------------------------------------------------------------------------- */
async function renderSheetsToPdf(
  sheetsHtml: string[],
  filename: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
): Promise<void> {
  const widthPx = orientation === 'landscape' ? 1122 : 794;
  const [{ toPng }, { jsPDF }, fontEmbedCSS] = await Promise.all([
    import('html-to-image'),
    import('jspdf'),
    getEmbeddedFontCss(),
  ]);

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    } catch {
      // continue cleanly
    }
  }

  const clip = document.createElement('div');
  clip.setAttribute('data-pdf-export-clip', 'true');
  clip.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;pointer-events:none;z-index:-9999;';
  document.body.appendChild(clip);

  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidthMm = pdf.internal.pageSize.getWidth();
  const pageHeightMm = pdf.internal.pageSize.getHeight();
  let pdfHasContent = false;

  try {
    for (let i = 0; i < sheetsHtml.length; i += 1) {
      const host = document.createElement('div');
      host.setAttribute('dir', 'rtl');
      host.style.cssText = `
        width:${widthPx}px;
        background:#ffffff;
        color:#0f172a;
        font-family:${FONT_AR};
        direction:rtl;
        text-align:right;
        line-height:1.55;
        letter-spacing:0;
        word-spacing:normal;
        margin:0;
        padding:0;
        box-sizing:border-box;
      `;
      host.innerHTML = sheetsHtml[i];
      clip.innerHTML = '';
      clip.appendChild(host);

      // Ensure embedded/remote images finish decoding
      const imgs = Array.from(host.querySelectorAll('img'));
      await Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete && img.naturalWidth > 0) return resolve();
              const timer = setTimeout(() => {
                if (!img.src.startsWith('data:')) img.remove();
                resolve();
              }, 2000);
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

      const heightPx = Math.max(host.scrollHeight, 400);
      let dataUrl: string;
      const baseOptions = {
        backgroundColor: '#ffffff',
        pixelRatio: 2,
        width: widthPx,
        height: heightPx,
        skipAutoScale: true,
        ...(fontEmbedCSS ? { fontEmbedCSS } : {}),
      };

      try {
        dataUrl = await toPng(host, baseOptions);
      } catch {
        // Retry once removing ONLY non-data-URL images (remote CORS logo); keep barcodes/QR/fonts!
        host.querySelectorAll('img').forEach((img) => {
          if (!img.src.startsWith('data:')) img.remove();
        });
        dataUrl = await toPng(host, baseOptions);
      }

      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedWidthMm = pageWidthMm;
      const renderedHeightMm = (imgProps.height * renderedWidthMm) / imgProps.width;

      if (renderedHeightMm <= pageHeightMm + 1) {
        if (pdfHasContent) pdf.addPage();
        pdf.addImage(dataUrl, 'PNG', 0, 0, renderedWidthMm, renderedHeightMm, undefined, 'FAST');
        pdfHasContent = true;
      } else {
        // Fit tall sheet neatly onto single page if within 18% overflow, else slice cleanly
        if (renderedHeightMm <= pageHeightMm * 1.18) {
          const scale = pageHeightMm / renderedHeightMm;
          const fitW = renderedWidthMm * scale;
          const offsetX = (pageWidthMm - fitW) / 2;
          if (pdfHasContent) pdf.addPage();
          pdf.addImage(dataUrl, 'PNG', offsetX, 0, fitW, pageHeightMm, undefined, 'FAST');
          pdfHasContent = true;
        } else {
          let remaining = renderedHeightMm;
          let posY = 0;
          if (pdfHasContent) pdf.addPage();
          pdf.addImage(dataUrl, 'PNG', 0, posY, renderedWidthMm, renderedHeightMm, undefined, 'FAST');
          remaining -= pageHeightMm;
          while (remaining > 2) {
            posY -= pageHeightMm;
            pdf.addPage();
            pdf.addImage(dataUrl, 'PNG', 0, posY, renderedWidthMm, renderedHeightMm, undefined, 'FAST');
            remaining -= pageHeightMm;
          }
          pdfHasContent = true;
        }
      }
    }

    const cleanName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
    pdf.save(cleanName);
  } catch {
    openPrintFallback(sheetsHtml.join('<div style="page-break-after:always;"></div>'), filename, orientation);
  } finally {
    clip.remove();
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
<title>${escapeHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap" rel="stylesheet" />
<style>
  @page { size: A4 ${orientation}; margin: 0; }
  body { margin: 0; padding: 0; font-family: ${FONT_AR}; background: #fff; color: #0f172a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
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
/*  Shared luxury document helpers                                            */
/* -------------------------------------------------------------------------- */
function renderLogoBox(storeName: string, accent: string, logoUrl?: string, size = 50): string {
  if (logoUrl) {
    return `<img src="${escapeHtml(logoUrl)}" crossorigin="anonymous" alt="" style="display:block;width:${size}px;height:${size}px;object-fit:contain;border-radius:10px;border:1px solid #e2e8f0;background:#ffffff;padding:4px;" />`;
  }
  return `<div style="width:${size}px;height:${size}px;border-radius:10px;background:${accent};color:#ffffff;text-align:center;line-height:${size}px;font-weight:700;font-size:${Math.round(size * 0.44)}px;font-family:${FONT_AR};">${escapeHtml(storeName.trim().slice(0, 1) || 'ق')}</div>`;
}

function buildProductLookup(products?: ProductRecord[]): Map<string, ProductRecord> {
  const map = new Map<string, ProductRecord>();
  if (!products) return map;
  for (const p of products) {
    map.set(p.id, p);
  }
  return map;
}

interface EnrichedBarcodeItem {
  index: number;
  productId: string;
  name: string;
  sku: string;
  dimensions: string;
  barcodeValue: string;
  barcodePng: string;
  qrPng: string;
  productUrl: string;
  cartons: number;
  sqm: number;
  pieces: number;
  unitPrice: number;
  lineTotal: number;
}

function renderBarcodeGallerySheets(
  items: EnrichedBarcodeItem[],
  opts: {
    storeName: string;
    docLabelAr: string;
    docNumber: string;
    accent: string;
    footerNote: string;
  },
): string[] {
  if (items.length === 0) return [];
  const PER_SHEET = 6; // 3 rows × 2 columns: generous breathing room, scannable from A4 paper
  const sheets: string[] = [];

  for (let start = 0; start < items.length; start += PER_SHEET) {
    const chunk = items.slice(start, start + PER_SHEET);
    const pageIdx = Math.floor(start / PER_SHEET) + 1;
    const totalPages = Math.ceil(items.length / PER_SHEET);

    const rowsHtml: string[] = [];
    for (let r = 0; r < chunk.length; r += 2) {
      const left = chunk[r];
      const right = chunk[r + 1];

      const renderCard = (item: EnrichedBarcodeItem) => `
        <td style="width:50%;vertical-align:top;padding:7px;">
          <div style="${BASE_RESET}border:1.5px dashed #cbd5e1;border-radius:12px;background:#ffffff;overflow:hidden;">
            <div style="background:#0f172a;color:#ffffff;padding:10px 14px;">
              <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                <tr>
                  <td style="width:76%;vertical-align:middle;text-align:right;padding:0;">
                    <div style="${BASE_RESET}font-size:12.5px;font-weight:700;line-height:1.45;color:#ffffff;">${escapeHtml(item.name)}</div>
                    <div style="${BASE_RESET}font-size:10px;color:#cbd5e1;margin-top:2px;line-height:1.4;">
                      ${item.dimensions ? `${escapeHtml(item.dimensions)} &nbsp;|&nbsp; ` : ''}${ltr(`SKU: ${item.sku}`, 'font-size:9.5px;color:#e2e8f0;')}
                    </div>
                  </td>
                  <td style="width:24%;vertical-align:middle;text-align:left;padding:0;">
                    <span style="display:inline-block;background:${opts.accent};color:#ffffff;padding:3px 9px;border-radius:6px;font-size:11px;font-weight:700;">${ltr(`#${String(item.index).padStart(2, '0')}`, 'color:#ffffff;font-weight:700;')}</span>
                  </td>
                </tr>
              </table>
            </div>

            <div style="padding:12px 14px 10px 14px;">
              <table style="width:100%;border-collapse:collapse;table-layout:fixed;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
                <tr>
                  <td style="width:33%;text-align:center;padding:7px 4px;border-left:1px solid #e2e8f0;">
                    <div style="font-size:9.5px;color:#64748b;line-height:1.3;">كارتون</div>
                    <div style="font-size:12.5px;font-weight:700;color:#0f172a;margin-top:1px;">${ltr(item.cartons)}</div>
                  </td>
                  <td style="width:34%;text-align:center;padding:7px 4px;border-left:1px solid #e2e8f0;">
                    <div style="font-size:9.5px;color:#64748b;line-height:1.3;">المساحة</div>
                    <div style="font-size:12.5px;font-weight:700;color:#0f172a;margin-top:1px;">${ltr(`${item.sqm.toFixed(2)} m²`)}</div>
                  </td>
                  <td style="width:33%;text-align:center;padding:7px 4px;">
                    <div style="font-size:9.5px;color:#64748b;line-height:1.3;">القطع</div>
                    <div style="font-size:12.5px;font-weight:700;color:#0f172a;margin-top:1px;">${ltr(item.pieces)}</div>
                  </td>
                </tr>
              </table>

              <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:10px;">
                <tr>
                  <td style="width:66%;vertical-align:middle;text-align:center;padding:6px;border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;">
                    ${
                      item.barcodePng
                        ? `<img src="${item.barcodePng}" alt="" style="display:block;width:100%;max-width:205px;height:52px;object-fit:contain;margin:0 auto;" />`
                        : `<div style="padding:12px 0;font-size:11px;color:#64748b;">CODE128</div>`
                    }
                    <div style="margin-top:3px;font-size:10px;font-weight:600;color:#0f172a;">${ltr(item.barcodeValue, 'font-size:9.5px;font-weight:600;')}</div>
                    <div style="font-size:8.5px;color:#64748b;margin-top:1px;">باركود المستودع ونقطة البيع</div>
                  </td>
                  <td style="width:34%;vertical-align:middle;text-align:center;padding-right:8px;">
                    <div style="border:1px solid #e2e8f0;border-radius:8px;background:#ffffff;padding:6px;">
                      ${
                        item.qrPng
                          ? `<img src="${item.qrPng}" alt="" style="display:block;width:72px;height:72px;margin:0 auto;" />`
                          : `<div style="width:72px;height:72px;line-height:72px;margin:0 auto;font-size:9px;color:#94a3b8;">QR</div>`
                      }
                      <div style="font-size:8.5px;color:#475569;margin-top:3px;line-height:1.3;">امسح لطلب المنتج</div>
                    </div>
                  </td>
                </tr>
              </table>
            </div>
          </div>
        </td>
      `;

      rowsHtml.push(`
        <tr>
          ${renderCard(left)}
          ${right ? renderCard(right) : `<td style="width:50%;padding:7px;"></td>`}
        </tr>
      `);
    }

    sheets.push(`
      <div style="${BASE_RESET}width:794px;background:#ffffff;color:#0f172a;padding:0;font-family:${FONT_AR};">
        <div style="height:8px;width:100%;background:${opts.accent};"></div>
        <div style="padding:26px 32px 24px 32px;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-bottom:1.5px solid #e2e8f0;padding-bottom:14px;">
            <tr>
              <td style="width:65%;vertical-align:middle;text-align:right;padding-bottom:14px;">
                <div style="font-size:17px;font-weight:700;color:#0f172a;line-height:1.4;">بطاقات باركود وQR الأصناف المطلوبة</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;line-height:1.4;">
                  ${escapeHtml(opts.storeName)} &nbsp;•&nbsp; ${escapeHtml(opts.docLabelAr)} ${ltr(opts.docNumber, 'font-size:10.5px;font-weight:600;color:#0f172a;')}
                </div>
              </td>
              <td style="width:35%;vertical-align:middle;text-align:left;padding-bottom:14px;">
                <div style="font-size:9.5px;font-weight:700;color:${opts.accent};direction:ltr;letter-spacing:0.12em;">PRODUCT BARCODE CARDS</div>
                <div style="font-size:10.5px;color:#475569;margin-top:3px;">صفحة البطاقات ${ltr(`${pageIdx} / ${totalPages}`, 'font-size:10.5px;font-weight:600;')}</div>
              </td>
            </tr>
          </table>

          <div style="margin:14px 0 8px 0;padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-right:3px solid ${opts.accent};border-radius:6px;font-size:10.5px;color:#334155;line-height:1.5;">
            يمكنك مسح الباركود الخطي مباشرةً من داخل نظام المستودع ونقطة البيع، أو مسح رمز QR بكاميرا الهاتف لفتح صفحة المنتج وإعادة طلبه مباشرة.
          </div>

          <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:6px;">
            ${rowsHtml.join('')}
          </table>

          <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:18px;border-top:1px solid #e2e8f0;">
            <tr>
              <td style="width:70%;padding-top:10px;font-size:9.5px;color:#64748b;text-align:right;line-height:1.5;">${escapeHtml(opts.footerNote)}</td>
              <td style="width:30%;padding-top:10px;font-size:9px;color:#94a3b8;text-align:left;direction:ltr;">${ltr(`${items.length} SKU Label(s)`, 'font-size:9px;color:#94a3b8;')}</td>
            </tr>
          </table>
        </div>
      </div>
    `);
  }

  return sheets;
}

/* -------------------------------------------------------------------------- */
/*  1) WORLD-CLASS INVOICE PDF (Sheet 1 Invoice + Sheet 2 Barcode Gallery)    */
/* -------------------------------------------------------------------------- */
export async function exportInvoicePdf(
  invoice: InvoiceRecord,
  settings: Partial<SystemSettingsRecord>,
  branchDisplayName?: string,
  products?: ProductRecord[],
): Promise<void> {
  const storeName = settings.storeName || 'قصر السيراميك';
  const accent = safeHex(settings.accentColor, '#0f766e');
  const currency = settings.currency || 'IQD';
  const paidAmount = Number(invoice.paidAmount || 0);
  const remainingAmount = Number(invoice.remainingAmount || 0);
  const status = paymentStatusMeta(paidAmount, remainingAmount);
  const productMap = buildProductLookup(products);
  const rawItems = Array.isArray(invoice.items) ? invoice.items : [];
  const branchSlug =
    invoice.branchId && invoice.branchId !== 'main_store' ? invoice.branchId : null;

  // Generate ALL barcodes & QR codes in parallel once!
  const [invoiceBarcodePng, storeQrPng, enrichedItems] = await Promise.all([
    generateBarcodePng(invoice.invoiceNumber, { height: 42, width: 1.9 }),
    generateQrPng(buildAppUrl(branchSlug ? `/b/${encodeURIComponent(branchSlug)}` : '/'), 160),
    Promise.all(
      rawItems.map(async (item, idx): Promise<EnrichedBarcodeItem> => {
        const prod = productMap.get(item.productId);
        const barcodeVal = sanitizeBarcodeText(
          prod?.barcode || item.sku || item.productId,
          `SKU-${idx + 1}`,
        );
        const productUrl = buildAppUrl(
          `/p/${encodeURIComponent(item.productId)}${branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : ''}`,
        );
        const [barcodePng, qrPng] = await Promise.all([
          generateBarcodePng(barcodeVal, { height: 46, width: 2.0 }),
          generateQrPng(productUrl, 150),
        ]);
        return {
          index: idx + 1,
          productId: item.productId,
          name: item.name,
          sku: item.sku || prod?.sku || barcodeVal,
          dimensions: item.dimensions || prod?.dimensions || '',
          barcodeValue: barcodeVal,
          barcodePng,
          qrPng,
          productUrl,
          cartons: Number(item.cartons || 0),
          sqm: Number(item.sqm || 0),
          pieces: Number(item.pieces || 0),
          unitPrice: Number(item.unitPrice || 0),
          lineTotal: Number(item.lineTotal || 0),
        };
      }),
    ),
  ]);

  const totalCartons = enrichedItems.reduce((s, it) => s + it.cartons, 0);
  const totalSqm = enrichedItems.reduce((s, it) => s + it.sqm, 0);
  const totalPieces = enrichedItems.reduce((s, it) => s + it.pieces, 0);

  const salesPointLabel =
    branchDisplayName ||
    (branchSlug ? `واجهة مبيعات (${branchSlug})` : 'المعرض الرئيسي • Main Showroom');
  const contactParts = [
    settings.address || '',
    settings.phone || '',
    settings.whatsappNumber ? `WA: ${settings.whatsappNumber}` : '',
  ].filter(Boolean);
  const footerNote =
    settings.invoiceFooterNote ||
    'شكراً لتعاملكم مع قصر السيراميك — يُرجى فحص الكمية والمقاس ودرجة اللون عند الاستلام.';

  // Split items cleanly if invoice has more than 9 rows so NO sheet ever overflows/clips
  const ROWS_PER_PAGE = 9;
  const invoiceSheets: string[] = [];

  for (let start = 0; start < Math.max(enrichedItems.length, 1); start += ROWS_PER_PAGE) {
    const pageItems = enrichedItems.slice(start, start + ROWS_PER_PAGE);
    const isFirst = start === 0;
    const isLast = start + ROWS_PER_PAGE >= enrichedItems.length;
    const sheetNum = Math.floor(start / ROWS_PER_PAGE) + 1;
    const totalItemSheets = Math.max(1, Math.ceil(enrichedItems.length / ROWS_PER_PAGE));

    const itemRowsHtml = pageItems.length
      ? pageItems
          .map(
            (it, idx) => `
        <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
          <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;font-size:10.5px;color:#64748b;font-weight:600;">
            ${ltr(String(it.index).padStart(2, '0'), 'font-size:10px;color:#64748b;')}
          </td>
          <td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;text-align:right;vertical-align:middle;overflow-wrap:break-word;word-wrap:break-word;">
            <div style="${BASE_RESET}font-size:11.5px;font-weight:700;color:#0f172a;line-height:1.48;overflow-wrap:break-word;">${escapeHtml(it.name)}</div>
            <div style="${BASE_RESET}font-size:9.5px;color:#64748b;margin-top:2px;line-height:1.4;">
              ${it.dimensions ? `${escapeHtml(it.dimensions)} &nbsp;|&nbsp; ` : ''}${ltr(`SKU: ${it.sku}`, 'font-size:9px;color:#64748b;')}
            </div>
            ${
              it.barcodePng
                ? `<div style="margin-top:5px;">
                     <img src="${it.barcodePng}" alt="" style="display:inline-block;height:20px;max-width:130px;object-fit:contain;vertical-align:middle;background:#fff;border:1px solid #e2e8f0;border-radius:3px;padding:1px 3px;" />
                     ${ltr(it.barcodeValue, 'font-size:8.5px;color:#475569;vertical-align:middle;margin-right:6px;')}
                   </div>`
                : ''
            }
          </td>
          <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;font-size:11px;font-weight:600;color:#0f172a;">
            ${ltr(it.cartons.toLocaleString('en-US'), 'font-size:10.5px;font-weight:600;')}
          </td>
          <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;font-size:11px;color:#334155;">
            ${ltr(`${it.sqm.toFixed(2)}`, 'font-size:10.5px;')}
          </td>
          <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;font-size:11px;color:#334155;">
            ${ltr(it.pieces.toLocaleString('en-US'), 'font-size:10.5px;')}
          </td>
          <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;font-size:10.5px;color:#334155;">
            ${ltr(it.unitPrice.toLocaleString('en-US'), 'font-size:10px;')}
          </td>
          <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:middle;font-size:10.5px;font-weight:700;color:#0f172a;">
            ${ltr(formatMoney(it.lineTotal, currency), 'font-size:9.5px;font-weight:700;color:#0f172a;')}
          </td>
        </tr>`,
          )
          .join('')
      : `<tr><td colspan="7" style="padding:26px;text-align:center;font-size:12px;color:#64748b;">لا توجد بنود مسجلة في هذه الفاتورة</td></tr>`;

    invoiceSheets.push(`
      <div style="${BASE_RESET}width:794px;background:#ffffff;color:#0f172a;padding:0;font-family:${FONT_AR};">
        <!-- Top Architectural Band -->
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:72%;height:8px;background:#0f172a;"></td>
            <td style="width:28%;height:8px;background:${accent};"></td>
          </tr>
        </table>

        <div style="padding:26px 32px 24px 32px;">
          <!-- Header -->
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-bottom:1.5px solid #e2e8f0;">
            <tr>
              <td style="width:58%;vertical-align:top;padding:0 0 18px 14px;text-align:right;">
                <table style="border-collapse:collapse;">
                  <tr>
                    <td style="vertical-align:middle;padding-left:12px;">
                      ${renderLogoBox(storeName, accent, settings.logoUrl, 52)}
                    </td>
                    <td style="vertical-align:middle;text-align:right;">
                      <div style="${BASE_RESET}font-size:21px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(storeName)}</div>
                      <div style="${BASE_RESET}font-size:10.5px;font-weight:600;color:${accent};margin-top:3px;line-height:1.4;">${escapeHtml(salesPointLabel)}</div>
                      ${
                        contactParts.length > 0
                          ? `<div style="${BASE_RESET}font-size:9.5px;color:#64748b;margin-top:3px;line-height:1.45;">${escapeHtml(contactParts.join('  •  '))}</div>`
                          : ''
                      }
                    </td>
                  </tr>
                </table>
              </td>

              <td style="width:42%;vertical-align:top;padding:0 0 18px 0;text-align:left;">
                <div style="font-size:9.5px;font-weight:700;color:${accent};direction:ltr;letter-spacing:0.14em;text-align:left;">COMMERCIAL INVOICE</div>
                <div style="${BASE_RESET}font-size:20px;font-weight:700;color:#0f172a;line-height:1.3;text-align:left;margin-top:1px;">فاتورة مبيعات</div>
                <div style="margin-top:7px;text-align:left;">
                  <span style="display:inline-block;padding:3px 10px;border-radius:6px;background:${status.bg};color:${status.fg};border:1px solid ${status.border};font-size:10px;font-weight:700;line-height:1.4;">
                    ${escapeHtml(status.ar)}
                  </span>
                </div>
                ${
                  invoiceBarcodePng
                    ? `<div style="margin-top:8px;text-align:left;">
                         <img src="${invoiceBarcodePng}" alt="" style="display:inline-block;height:30px;max-width:190px;object-fit:contain;" />
                       </div>`
                    : ''
                }
              </td>
            </tr>
          </table>

          ${
            isFirst
              ? `
          <!-- Two-Column Bill To & Invoice Metadata -->
          <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:18px;">
            <tr>
              <td style="width:52%;vertical-align:top;padding-left:8px;">
                <div style="background:#f8fafc;border:1px solid #e2e8f0;border-right:3.5px solid ${accent};border-radius:8px;padding:12px 15px;min-height:92px;">
                  <div style="font-size:9.5px;font-weight:700;color:#64748b;margin-bottom:5px;line-height:1.3;">بيانات العميل &nbsp;/&nbsp; <span dir="ltr" style="letter-spacing:0.06em;">BILL TO</span></div>
                  <div style="font-size:14px;font-weight:700;color:#0f172a;line-height:1.45;">${escapeHtml(invoice.customerName || 'عميل نقدي')}</div>
                  ${
                    invoice.customerPhone
                      ? `<div style="font-size:10.5px;color:#334155;margin-top:4px;line-height:1.4;">الهاتف: ${ltr(invoice.customerPhone, 'font-size:10.5px;color:#0f172a;font-weight:600;')}</div>`
                      : ''
                  }
                  ${
                    invoice.customerAddress
                      ? `<div style="font-size:10.5px;color:#475569;margin-top:3px;line-height:1.45;">${escapeHtml(invoice.customerAddress)}</div>`
                      : ''
                  }
                </div>
              </td>

              <td style="width:48%;vertical-align:top;padding-right:8px;">
                <div style="background:#f8fafc;border:1px solid #e2e8f0;border-right:3.5px solid #0f172a;border-radius:8px;padding:12px 15px;min-height:92px;">
                  <div style="font-size:9.5px;font-weight:700;color:#64748b;margin-bottom:6px;line-height:1.3;">تفاصيل المستند &nbsp;/&nbsp; <span dir="ltr" style="letter-spacing:0.06em;">DETAILS</span></div>
                  <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5px;">
                    <tr>
                      <td style="padding:2px 0;color:#64748b;width:44%;">رقم الفاتورة:</td>
                      <td style="padding:2px 0;text-align:left;width:56%;">${ltr(invoice.invoiceNumber, 'font-size:10.5px;font-weight:700;color:#0f172a;')}</td>
                    </tr>
                    <tr>
                      <td style="padding:2px 0;color:#64748b;">رقم الطلب:</td>
                      <td style="padding:2px 0;text-align:left;">${ltr(invoice.orderNumber || invoice.orderId || '—', 'font-size:10px;font-weight:600;color:#334155;')}</td>
                    </tr>
                    <tr>
                      <td style="padding:2px 0;color:#64748b;">تاريخ الإصدار:</td>
                      <td style="padding:2px 0;text-align:left;">${ltr(formatDateEn(invoice.createdAt), 'font-size:9.5px;color:#334155;')}</td>
                    </tr>
                    <tr>
                      <td style="padding:2px 0;color:#64748b;">العملة / الحالة:</td>
                      <td style="padding:2px 0;text-align:left;font-weight:700;color:${status.fg};font-size:10px;">${ltr(currency, 'font-size:9.5px;color:#0f172a;')} · ${escapeHtml(status.en)}</td>
                    </tr>
                  </table>
                </div>
              </td>
            </tr>
          </table>

          <!-- KPI Quantity Strip -->
          <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:14px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#ffffff;">
            <tr>
              <td style="width:25%;text-align:center;padding:9px 6px;border-left:1px solid #e2e8f0;">
                <div style="font-size:9.5px;color:#64748b;line-height:1.3;">إجمالي الكراتين</div>
                <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${ltr(`${totalCartons.toLocaleString('en-US')} CTN`, 'font-size:12.5px;font-weight:700;')}</div>
              </td>
              <td style="width:25%;text-align:center;padding:9px 6px;border-left:1px solid #e2e8f0;">
                <div style="font-size:9.5px;color:#64748b;line-height:1.3;">إجمالي المساحة</div>
                <div style="font-size:14px;font-weight:700;color:${accent};margin-top:2px;">${ltr(`${totalSqm.toFixed(2)} m²`, `font-size:12.5px;font-weight:700;color:${accent};`)}</div>
              </td>
              <td style="width:25%;text-align:center;padding:9px 6px;border-left:1px solid #e2e8f0;">
                <div style="font-size:9.5px;color:#64748b;line-height:1.3;">إجمالي القطع</div>
                <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${ltr(`${totalPieces.toLocaleString('en-US')} PCS`, 'font-size:12.5px;font-weight:700;')}</div>
              </td>
              <td style="width:25%;text-align:center;padding:9px 6px;">
                <div style="font-size:9.5px;color:#64748b;line-height:1.3;">عدد الأصناف</div>
                <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:2px;">${ltr(`${enrichedItems.length} ITEMS`, 'font-size:12.5px;font-weight:700;')}</div>
              </td>
            </tr>
          </table>
          `
              : `<div style="margin-top:12px;font-size:10.5px;color:#64748b;">تابع بنود الفاتورة ${ltr(invoice.invoiceNumber, 'font-size:10px;font-weight:700;')} — صفحة ${ltr(`${sheetNum} / ${totalItemSheets}`, 'font-size:10px;')}</div>`
          }

          <!-- Items Table -->
          <div style="margin-top:16px;border:1px solid #cbd5e1;border-radius:9px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
              <thead>
                <tr style="background:#0f172a;color:#ffffff;">
                  <th style="width:6%;padding:9px 4px;text-align:center;font-size:9.5px;font-weight:700;line-height:1.35;">#<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">NO</span></th>
                  <th style="width:36%;padding:9px 10px;text-align:right;font-size:9.5px;font-weight:700;line-height:1.35;">الصنف والباركود<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">DESCRIPTION &amp; BARCODE</span></th>
                  <th style="width:10%;padding:9px 4px;text-align:center;font-size:9.5px;font-weight:700;line-height:1.35;">كارتون<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">CTN</span></th>
                  <th style="width:11%;padding:9px 4px;text-align:center;font-size:9.5px;font-weight:700;line-height:1.35;">المساحة<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">m²</span></th>
                  <th style="width:9%;padding:9px 4px;text-align:center;font-size:9.5px;font-weight:700;line-height:1.35;">قطع<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">PCS</span></th>
                  <th style="width:12%;padding:9px 4px;text-align:center;font-size:9.5px;font-weight:700;line-height:1.35;">سعر الوحدة<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">UNIT</span></th>
                  <th style="width:16%;padding:9px 10px;text-align:left;font-size:9.5px;font-weight:700;line-height:1.35;">الإجمالي<br/><span style="font-size:8px;opacity:0.7;font-weight:500;">AMOUNT</span></th>
                </tr>
              </thead>
              <tbody>
                ${itemRowsHtml}
              </tbody>
            </table>
          </div>

          ${
            isLast
              ? `
          <!-- Totals + Verification QR Strip -->
          <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:18px;">
            <tr>
              <td style="width:52%;vertical-align:top;padding-left:10px;">
                <div style="border:1px solid #e2e8f0;border-radius:9px;background:#f8fafc;padding:12px 14px;">
                  <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                    <tr>
                      <td style="width:90px;vertical-align:middle;text-align:center;padding-left:12px;">
                        ${
                          storeQrPng
                            ? `<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:5px;display:inline-block;">
                                 <img src="${storeQrPng}" alt="" style="display:block;width:72px;height:72px;" />
                               </div>`
                            : ''
                        }
                      </td>
                      <td style="vertical-align:middle;text-align:right;">
                        <div style="font-size:11px;font-weight:700;color:#0f172a;line-height:1.45;">تحقق وتصفح مباشر عبر QR</div>
                        <div style="font-size:9.5px;color:#475569;margin-top:3px;line-height:1.5;">
                          امسح الرمز لفتح المتجر، وتجد في الصفحة التالية بطاقات باركود وQR مخصّصة لكل صنف في هذه الفاتورة.
                        </div>
                      </td>
                    </tr>
                  </table>
                </div>
              </td>

              <td style="width:48%;vertical-align:top;padding-right:6px;">
                <div style="border:1.5px solid #cbd5e1;border-radius:9px;overflow:hidden;">
                  <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                    <tr>
                      <td style="padding:8px 14px;font-size:10.5px;color:#475569;border-bottom:1px solid #e2e8f0;">المجموع الفرعي / Subtotal</td>
                      <td style="padding:8px 14px;text-align:left;border-bottom:1px solid #e2e8f0;">${ltr(formatMoney(Number(invoice.subtotal || 0), currency), 'font-size:10.5px;font-weight:600;color:#0f172a;')}</td>
                    </tr>
                    ${
                      Number(invoice.discount || 0) > 0
                        ? `<tr>
                             <td style="padding:8px 14px;font-size:10.5px;color:#b91c1c;border-bottom:1px solid #e2e8f0;">الخصم / Discount</td>
                             <td style="padding:8px 14px;text-align:left;border-bottom:1px solid #e2e8f0;">${ltr(`- ${formatMoney(Number(invoice.discount || 0), currency)}`, 'font-size:10.5px;font-weight:700;color:#b91c1c;')}</td>
                           </tr>`
                        : ''
                    }
                    <tr style="background:#0f172a;color:#ffffff;">
                      <td style="padding:11px 14px;font-size:11.5px;font-weight:700;color:#ffffff;">الإجمالي النهائي</td>
                      <td style="padding:11px 14px;text-align:left;">${ltr(formatMoney(Number(invoice.finalTotal || 0), currency), 'font-size:13.5px;font-weight:700;color:#ffffff;')}</td>
                    </tr>
                    <tr style="background:#ecfdf5;">
                      <td style="padding:8px 14px;font-size:10.5px;font-weight:700;color:#047857;border-bottom:1px solid #d1fae5;">المدفوع / Paid</td>
                      <td style="padding:8px 14px;text-align:left;border-bottom:1px solid #d1fae5;">${ltr(formatMoney(paidAmount, currency), 'font-size:10.5px;font-weight:700;color:#047857;')}</td>
                    </tr>
                    <tr style="background:${remainingAmount > 0 ? '#fef2f2' : '#f8fafc'};">
                      <td style="padding:8px 14px;font-size:10.5px;font-weight:700;color:${remainingAmount > 0 ? '#b91c1c' : '#334155'};">المتبقي / Balance</td>
                      <td style="padding:8px 14px;text-align:left;">${ltr(formatMoney(remainingAmount, currency), `font-size:10.5px;font-weight:700;color:${remainingAmount > 0 ? '#b91c1c' : '#334155'};`)}</td>
                    </tr>
                  </table>
                </div>
              </td>
            </tr>
          </table>

          <!-- Signatures -->
          <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:26px;">
            <tr>
              <td style="width:50%;padding-left:20px;text-align:center;">
                <div style="border-top:1px dashed #94a3b8;padding-top:7px;font-size:10px;font-weight:600;color:#475569;">توقيع المستلم &nbsp;/&nbsp; Receiver Signature</div>
              </td>
              <td style="width:50%;padding-right:20px;text-align:center;">
                <div style="border-top:1px dashed #94a3b8;padding-top:7px;font-size:10px;font-weight:600;color:#475569;">البائع والختم المعتمد &nbsp;/&nbsp; Authorized Stamp</div>
              </td>
            </tr>
          </table>
          `
              : ''
          }

          <!-- Footer Note -->
          <div style="margin-top:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 14px;text-align:center;">
            <div style="font-size:10px;color:#334155;line-height:1.55;">${escapeHtml(footerNote)}</div>
            <div style="font-size:8.5px;color:#94a3b8;margin-top:2px;direction:ltr;">${ltr(`${invoice.invoiceNumber}  •  Generated locally on device  •  ${formatDateEn()}`, 'font-size:8.5px;color:#94a3b8;')}</div>
          </div>
        </div>
      </div>
    `);
  }

  // Dedicated Sheet(s) 2+: Creative Product Barcode & QR Gallery Cards
  const barcodeSheets = renderBarcodeGallerySheets(enrichedItems, {
    storeName,
    docLabelAr: 'فاتورة رقم',
    docNumber: invoice.invoiceNumber,
    accent,
    footerNote,
  });

  await renderSheetsToPdf(
    [...invoiceSheets, ...barcodeSheets],
    `Invoice-${invoice.invoiceNumber}.pdf`,
    'portrait',
  );
}

/* -------------------------------------------------------------------------- */
/*  2) WORLD-CLASS ORDER SHEET PDF (Sheet 1 Order + Sheet 2 Barcode Gallery)  */
/* -------------------------------------------------------------------------- */
export async function exportOrderPdf(
  order: OrderRecord,
  settings: Partial<SystemSettingsRecord>,
  branchDisplayName?: string,
  products?: ProductRecord[],
): Promise<void> {
  const storeName = settings.storeName || 'قصر السيراميك';
  const accent = safeHex(settings.accentColor, '#0f766e');
  const currency = settings.currency || 'IQD';
  const status = orderStatusMeta(order.status);
  const productMap = buildProductLookup(products);
  const rawItems = Array.isArray(order.itemsSummary) ? order.itemsSummary : [];
  const branchSlug =
    order.sourceType === 'branch' && order.branchId && order.branchId !== 'main_store'
      ? order.branchId
      : null;

  const [orderBarcodePng, storeQrPng, enrichedItems] = await Promise.all([
    generateBarcodePng(order.orderNumber, { height: 42, width: 1.9 }),
    generateQrPng(buildAppUrl(branchSlug ? `/b/${encodeURIComponent(branchSlug)}` : '/'), 160),
    Promise.all(
      rawItems.map(async (item, idx): Promise<EnrichedBarcodeItem> => {
        const prod = productMap.get(item.productId);
        const barcodeVal = sanitizeBarcodeText(
          prod?.barcode || item.sku || item.productId,
          `SKU-${idx + 1}`,
        );
        const productUrl = buildAppUrl(
          `/p/${encodeURIComponent(item.productId)}${branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : ''}`,
        );
        const [barcodePng, qrPng] = await Promise.all([
          generateBarcodePng(barcodeVal, { height: 46, width: 2.0 }),
          generateQrPng(productUrl, 150),
        ]);
        return {
          index: idx + 1,
          productId: item.productId,
          name: item.name,
          sku: item.sku || prod?.sku || barcodeVal,
          dimensions: item.dimensions || prod?.dimensions || '',
          barcodeValue: barcodeVal,
          barcodePng,
          qrPng,
          productUrl,
          cartons: Number(item.cartons || 0),
          sqm: Number(item.sqm || 0),
          pieces: Number(item.pieces || 0),
          unitPrice: Number(item.unitPrice || 0),
          lineTotal: Number(item.lineTotal || 0),
        };
      }),
    ),
  ]);

  const totalCartons = enrichedItems.reduce((s, it) => s + it.cartons, 0);
  const totalSqm = enrichedItems.reduce((s, it) => s + it.sqm, 0);
  const totalPieces = enrichedItems.reduce((s, it) => s + it.pieces, 0);
  const salesPointLabel =
    branchDisplayName || (branchSlug ? `واجهة مبيعات (${branchSlug})` : 'المعرض الرئيسي • Main Store');
  const paymentLabel =
    order.paymentMethod === 'showroom_cash'
      ? 'نقداً في المعرض'
      : order.paymentMethod === 'bank_transfer'
      ? 'تحويل مصرفي'
      : 'الدفع عند الاستلام';
  const footerNote =
    settings.invoiceFooterNote || 'شكراً لاختياركم متجرنا — يُرجى مراجعة الطلب عند الاستلام.';

  const rowsHtml = enrichedItems.length
    ? enrichedItems
        .map(
          (it, idx) => `
      <tr style="background:${idx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
        <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;">${ltr(String(it.index).padStart(2, '0'), 'font-size:10px;color:#64748b;')}</td>
        <td style="padding:9px 10px;border-bottom:1px solid #e2e8f0;text-align:right;vertical-align:middle;">
          <div style="font-size:11.5px;font-weight:700;color:#0f172a;line-height:1.45;">${escapeHtml(it.name)}</div>
          <div style="font-size:9.5px;color:#64748b;margin-top:2px;">${it.dimensions ? `${escapeHtml(it.dimensions)} &nbsp;|&nbsp; ` : ''}${ltr(`SKU: ${it.sku}`, 'font-size:9px;color:#64748b;')}</div>
          ${
            it.barcodePng
              ? `<div style="margin-top:4px;">
                   <img src="${it.barcodePng}" alt="" style="display:inline-block;height:20px;max-width:130px;object-fit:contain;vertical-align:middle;border:1px solid #e2e8f0;border-radius:3px;padding:1px 3px;background:#fff;" />
                   ${ltr(it.barcodeValue, 'font-size:8.5px;color:#475569;vertical-align:middle;margin-right:6px;')}
                 </div>`
              : ''
          }
        </td>
        <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;">${ltr(it.cartons, 'font-size:10.5px;font-weight:600;')}</td>
        <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;">${ltr(it.sqm.toFixed(2), 'font-size:10.5px;')}</td>
        <td style="padding:10px 6px;border-bottom:1px solid #e2e8f0;text-align:center;vertical-align:middle;">${ltr(it.pieces, 'font-size:10.5px;')}</td>
        <td style="padding:10px 10px;border-bottom:1px solid #e2e8f0;text-align:left;vertical-align:middle;">${ltr(formatMoney(it.lineTotal, currency), 'font-size:10.5px;font-weight:700;color:#0f172a;')}</td>
      </tr>`,
        )
        .join('')
    : `<tr><td colspan="6" style="padding:24px;text-align:center;font-size:12px;color:#64748b;">لا توجد منتجات في هذا الطلب</td></tr>`;

  const mainSheet = `
    <div style="${BASE_RESET}width:794px;background:#ffffff;color:#0f172a;padding:0;font-family:${FONT_AR};">
      <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
        <tr>
          <td style="width:72%;height:8px;background:#0f172a;"></td>
          <td style="width:28%;height:8px;background:${accent};"></td>
        </tr>
      </table>

      <div style="padding:26px 32px 24px 32px;">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-bottom:1.5px solid #e2e8f0;">
          <tr>
            <td style="width:58%;vertical-align:top;padding-bottom:16px;text-align:right;">
              <table style="border-collapse:collapse;">
                <tr>
                  <td style="vertical-align:middle;padding-left:12px;">${renderLogoBox(storeName, accent, settings.logoUrl, 48)}</td>
                  <td style="vertical-align:middle;text-align:right;">
                    <div style="font-size:20px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(storeName)}</div>
                    <div style="font-size:10.5px;font-weight:600;color:${accent};margin-top:2px;">${escapeHtml(salesPointLabel)}</div>
                  </td>
                </tr>
              </table>
            </td>
            <td style="width:42%;vertical-align:top;padding-bottom:16px;text-align:left;">
              <div style="font-size:9.5px;font-weight:700;color:${accent};direction:ltr;letter-spacing:0.14em;">ORDER CONFIRMATION</div>
              <div style="font-size:19px;font-weight:700;color:#0f172a;line-height:1.3;margin-top:1px;">استمارة طلب عميل</div>
              <div style="margin-top:6px;">
                <span style="display:inline-block;padding:3px 10px;border-radius:6px;background:${status.bg};color:${status.fg};border:1px solid ${status.border};font-size:10px;font-weight:700;">${escapeHtml(status.ar)}</span>
              </div>
              ${
                orderBarcodePng
                  ? `<div style="margin-top:8px;text-align:left;"><img src="${orderBarcodePng}" alt="" style="display:inline-block;height:28px;max-width:190px;object-fit:contain;" /></div>`
                  : ''
              }
            </td>
          </tr>
        </table>

        <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:18px;">
          <tr>
            <td style="width:52%;vertical-align:top;padding-left:8px;">
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-right:3.5px solid ${accent};border-radius:8px;padding:12px 15px;min-height:86px;">
                <div style="font-size:9.5px;font-weight:700;color:#64748b;margin-bottom:4px;">بيانات العميل</div>
                <div style="font-size:14px;font-weight:700;color:#0f172a;">${escapeHtml(order.customerName)}</div>
                <div style="font-size:10.5px;color:#334155;margin-top:3px;">${ltr(order.phone, 'font-size:10.5px;font-weight:600;')}</div>
                <div style="font-size:10px;color:#475569;margin-top:2px;line-height:1.45;">${escapeHtml([order.governorate, order.address].filter(Boolean).join(' — '))}</div>
              </div>
            </td>
            <td style="width:48%;vertical-align:top;padding-right:8px;">
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-right:3.5px solid #0f172a;border-radius:8px;padding:12px 15px;min-height:86px;">
                <div style="font-size:9.5px;font-weight:700;color:#64748b;margin-bottom:5px;">بيانات الطلب</div>
                <table style="width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5px;">
                  <tr><td style="padding:2px 0;color:#64748b;width:44%;">رقم الطلب:</td><td style="padding:2px 0;text-align:left;width:56%;">${ltr(order.orderNumber, 'font-size:10.5px;font-weight:700;')}</td></tr>
                  <tr><td style="padding:2px 0;color:#64748b;">التاريخ:</td><td style="padding:2px 0;text-align:left;">${ltr(formatDateEn(order.createdAt), 'font-size:9.5px;')}</td></tr>
                  <tr><td style="padding:2px 0;color:#64748b;">طريقة الدفع:</td><td style="padding:2px 0;text-align:left;font-weight:600;">${escapeHtml(paymentLabel)}</td></tr>
                </table>
              </div>
            </td>
          </tr>
        </table>

        <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:14px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="width:33%;text-align:center;padding:8px 6px;border-left:1px solid #e2e8f0;">
              <div style="font-size:9.5px;color:#64748b;">إجمالي الكراتين</div>
              <div style="font-size:13px;font-weight:700;">${ltr(`${totalCartons} CTN`, 'font-size:12px;font-weight:700;')}</div>
            </td>
            <td style="width:34%;text-align:center;padding:8px 6px;border-left:1px solid #e2e8f0;">
              <div style="font-size:9.5px;color:#64748b;">إجمالي المساحة</div>
              <div style="font-size:13px;font-weight:700;color:${accent};">${ltr(`${totalSqm.toFixed(2)} m²`, `font-size:12px;font-weight:700;color:${accent};`)}</div>
            </td>
            <td style="width:33%;text-align:center;padding:8px 6px;">
              <div style="font-size:9.5px;color:#64748b;">إجمالي القطع</div>
              <div style="font-size:13px;font-weight:700;">${ltr(`${totalPieces} PCS`, 'font-size:12px;font-weight:700;')}</div>
            </td>
          </tr>
        </table>

        <div style="margin-top:16px;border:1px solid #cbd5e1;border-radius:9px;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <thead>
              <tr style="background:#0f172a;color:#ffffff;">
                <th style="width:6%;padding:9px 4px;text-align:center;font-size:9.5px;">#</th>
                <th style="width:43%;padding:9px 10px;text-align:right;font-size:9.5px;">المنتج والباركود / PRODUCT &amp; BARCODE</th>
                <th style="width:11%;padding:9px 4px;text-align:center;font-size:9.5px;">كارتون / CTN</th>
                <th style="width:12%;padding:9px 4px;text-align:center;font-size:9.5px;">المساحة / m²</th>
                <th style="width:10%;padding:9px 4px;text-align:center;font-size:9.5px;">قطع / PCS</th>
                <th style="width:18%;padding:9px 10px;text-align:left;font-size:9.5px;">الإجمالي / TOTAL</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>

        <table style="width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;margin-top:18px;">
          <tr>
            <td style="width:54%;vertical-align:top;padding-left:10px;">
              <div style="border:1px solid #e2e8f0;border-radius:9px;background:#f8fafc;padding:11px 13px;">
                <table style="width:100%;border-collapse:collapse;">
                  <tr>
                    <td style="width:82px;text-align:center;padding-left:10px;">
                      ${storeQrPng ? `<img src="${storeQrPng}" alt="" style="display:block;width:68px;height:68px;background:#fff;padding:4px;border:1px solid #e2e8f0;border-radius:6px;" />` : ''}
                    </td>
                    <td style="text-align:right;vertical-align:middle;">
                      <div style="font-size:10.5px;font-weight:700;color:#0f172a;">تجهيز سريع عبر الباركود</div>
                      <div style="font-size:9.5px;color:#475569;margin-top:2px;line-height:1.5;">تجد في الصفحة التالية بطاقات الباركود وQR الخاصة بكل صنف في هذا الطلب.</div>
                    </td>
                  </tr>
                </table>
              </div>
              ${order.notes ? `<div style="margin-top:10px;padding:9px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:7px;font-size:10px;color:#78350f;line-height:1.5;"><strong>ملاحظات العميل:</strong> ${escapeHtml(order.notes)}</div>` : ''}
            </td>
            <td style="width:46%;vertical-align:top;padding-right:6px;">
              <div style="border:1.5px solid #cbd5e1;border-radius:9px;overflow:hidden;">
                <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
                  <tr>
                    <td style="padding:8px 14px;font-size:10.5px;color:#475569;border-bottom:1px solid #e2e8f0;">المجموع الفرعي</td>
                    <td style="padding:8px 14px;text-align:left;border-bottom:1px solid #e2e8f0;">${ltr(formatMoney(Number(order.subtotal || 0), currency), 'font-size:10.5px;font-weight:600;')}</td>
                  </tr>
                  ${
                    Number(order.discountAmount || 0) > 0
                      ? `<tr>
                           <td style="padding:8px 14px;font-size:10.5px;color:#b91c1c;border-bottom:1px solid #e2e8f0;">الخصم</td>
                           <td style="padding:8px 14px;text-align:left;border-bottom:1px solid #e2e8f0;">${ltr(`- ${formatMoney(Number(order.discountAmount || 0), currency)}`, 'font-size:10.5px;font-weight:700;color:#b91c1c;')}</td>
                         </tr>`
                      : ''
                  }
                  <tr style="background:#0f172a;color:#ffffff;">
                    <td style="padding:11px 14px;font-size:11.5px;font-weight:700;color:#ffffff;">الإجمالي النهائي</td>
                    <td style="padding:11px 14px;text-align:left;">${ltr(formatMoney(Number(order.finalTotal || 0), currency), 'font-size:13px;font-weight:700;color:#ffffff;')}</td>
                  </tr>
                </table>
              </div>
            </td>
          </tr>
        </table>

        <div style="margin-top:20px;border-top:1px solid #e2e8f0;padding-top:10px;text-align:center;">
          <div style="font-size:10px;color:#475569;line-height:1.5;">${escapeHtml(footerNote)}</div>
          <div style="font-size:8.5px;color:#94a3b8;margin-top:2px;">${ltr(`${order.orderNumber}  •  Generated locally on device  •  ${formatDateEn()}`, 'font-size:8.5px;color:#94a3b8;')}</div>
        </div>
      </div>
    </div>
  `;

  const barcodeSheets = renderBarcodeGallerySheets(enrichedItems, {
    storeName,
    docLabelAr: 'طلب رقم',
    docNumber: order.orderNumber,
    accent,
    footerNote,
  });

  await renderSheetsToPdf([mainSheet, ...barcodeSheets], `Order-${order.orderNumber}.pdf`, 'portrait');
}

/* -------------------------------------------------------------------------- */
/*  3) CRISP MULTI-PAGE TABLE REPORT PDF (zero overlap, repeating headers)    */
/* -------------------------------------------------------------------------- */
export async function exportTablePdf(options: ExportTablePdfOptions): Promise<void> {
  const accent = safeHex(options.accentColor, '#0f766e');
  const orientation = options.orientation || (options.columns.length > 6 ? 'landscape' : 'portrait');
  const widthPx = orientation === 'landscape' ? 1122 : 794;
  const rowsPerPage = orientation === 'landscape' ? 15 : 22;

  const totalPages = Math.max(1, Math.ceil(options.rows.length / rowsPerPage));
  const sheets: string[] = [];

  const cardsHtml = options.summaryCards?.length
    ? `<table style="width:100%;border-collapse:separate;border-spacing:8px 0;table-layout:fixed;margin:14px -8px 0 -8px;">
         <tr>
           ${options.summaryCards
             .slice(0, 4)
             .map(
               (card) => `
             <td style="vertical-align:top;padding:0;">
               <div style="background:${card.accent ? '#0f172a' : '#f8fafc'};color:${card.accent ? '#ffffff' : '#0f172a'};border:1px solid ${card.accent ? '#0f172a' : '#e2e8f0'};border-radius:8px;padding:10px 12px;">
                 <div style="font-size:9.5px;font-weight:700;opacity:${card.accent ? '0.88' : '0.7'};line-height:1.35;">${escapeHtml(card.labelAr)}</div>
                 <div style="font-size:8.5px;opacity:${card.accent ? '0.65' : '0.5'};direction:ltr;text-align:right;margin-top:1px;">${escapeHtml(card.labelEn)}</div>
                 <div style="font-size:14px;font-weight:700;margin-top:4px;text-align:right;">${ltr(card.value, `font-size:13px;font-weight:700;color:${card.accent ? '#ffffff' : '#0f172a'};`)}</div>
               </div>
             </td>`,
             )
             .join('')}
         </tr>
       </table>`
    : '';

  const theadHtml = options.columns
    .map(
      (col) => `
      <th style="padding:9px 7px;text-align:${col.align || 'right'};font-size:9.5px;font-weight:700;${col.width ? `width:${col.width};` : ''}line-height:1.35;color:#ffffff;">
        <div>${escapeHtml(col.headerAr)}</div>
        <div style="font-size:8px;font-weight:500;opacity:0.74;direction:ltr;">${escapeHtml(col.headerEn)}</div>
      </th>`,
    )
    .join('');

  for (let p = 0; p < totalPages; p += 1) {
    const slice = options.rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const tbodyHtml = slice.length
      ? slice
          .map(
            (row, rIdx) => `
          <tr style="background:${rIdx % 2 === 0 ? '#ffffff' : '#f8fafc'};">
            ${row
              .map((cell, cIdx) => {
                const col = options.columns[cIdx];
                const align = col?.align || 'right';
                const val = String(cell ?? '');
                const isAsciiOnly = /^[\x20-\x7E]+$/.test(val) && val.length > 0;
                return `<td style="padding:8px 7px;border-bottom:1px solid #e2e8f0;text-align:${align};font-size:10px;color:#0f172a;line-height:1.45;word-break:break-word;">${isAsciiOnly ? ltr(val, 'font-size:9.5px;white-space:normal;') : escapeHtml(val)}</td>`;
              })
              .join('')}
          </tr>`,
          )
          .join('')
      : `<tr><td colspan="${options.columns.length}" style="padding:24px;text-align:center;color:#64748b;font-size:11px;">لا توجد بيانات للعرض</td></tr>`;

    sheets.push(`
      <div style="${BASE_RESET}width:${widthPx}px;background:#ffffff;color:#0f172a;padding:0;font-family:${FONT_AR};">
        <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
          <tr>
            <td style="width:72%;height:7px;background:#0f172a;"></td>
            <td style="width:28%;height:7px;background:${accent};"></td>
          </tr>
        </table>
        <div style="padding:22px 28px 20px 28px;">
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;border-bottom:1.5px solid #e2e8f0;">
            <tr>
              <td style="width:62%;vertical-align:middle;padding-bottom:12px;text-align:right;">
                <table style="border-collapse:collapse;">
                  <tr>
                    <td style="vertical-align:middle;padding-left:10px;">${renderLogoBox(options.storeName, accent, options.storeLogoUrl, 40)}</td>
                    <td style="vertical-align:middle;">
                      <div style="font-size:17px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(options.storeName)}</div>
                      <div style="font-size:11px;font-weight:600;color:#475569;margin-top:2px;">${escapeHtml(options.titleAr)}</div>
                    </td>
                  </tr>
                </table>
              </td>
              <td style="width:38%;vertical-align:middle;padding-bottom:12px;text-align:left;">
                <div style="font-size:10.5px;font-weight:700;color:${accent};direction:ltr;letter-spacing:0.1em;">${escapeHtml(options.titleEn.toUpperCase())}</div>
                <div style="font-size:9.5px;color:#64748b;margin-top:2px;">${ltr(`Date: ${formatDateEn()}`, 'font-size:9px;color:#64748b;')}</div>
                ${options.subtitle ? `<div style="font-size:9.5px;color:#475569;margin-top:2px;">${escapeHtml(options.subtitle)}</div>` : ''}
              </td>
            </tr>
          </table>

          ${p === 0 ? cardsHtml : ''}

          <div style="margin-top:14px;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
              <thead><tr style="background:#0f172a;">${theadHtml}</tr></thead>
              <tbody>${tbodyHtml}</tbody>
            </table>
          </div>

          <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-top:14px;border-top:1px solid #e2e8f0;">
            <tr>
              <td style="width:60%;padding-top:9px;font-size:9px;color:#64748b;text-align:right;">${escapeHtml(options.footerNote || options.storeName)}</td>
              <td style="width:40%;padding-top:9px;font-size:9px;color:#94a3b8;text-align:left;">${ltr(`Total: ${options.rows.length}  •  Page ${p + 1}/${totalPages}`, 'font-size:9px;color:#94a3b8;')}</td>
            </tr>
          </table>
        </div>
      </div>
    `);
  }

  await renderSheetsToPdf(sheets, options.filename, orientation);
}

/* -------------------------------------------------------------------------- */
/*  4) STANDALONE DESIGNER BARCODE + QR LABEL PDF                             */
/* -------------------------------------------------------------------------- */
export async function exportBarcodeLabelPdf(
  options: ExportBarcodeLabelOptions,
): Promise<void> {
  const [barcodePng, qrPng] = await Promise.all([
    generateBarcodePng(options.barcodeValue, { height: 70, width: 2.5 }),
    generateQrPng(options.qrValue, 200),
  ]);

  const sheet = `
    <div style="${BASE_RESET}width:794px;background:#ffffff;color:#0f172a;padding:48px 56px;font-family:${FONT_AR};">
      <div style="max-width:520px;margin:0 auto;border:2px solid #0f172a;border-radius:16px;overflow:hidden;background:#ffffff;">
        <div style="background:#0f172a;color:#ffffff;padding:18px 22px;text-align:center;">
          <div style="font-size:11px;color:#cbd5e1;font-weight:600;">${escapeHtml(options.storeName)}</div>
          <div style="font-size:19px;font-weight:700;color:#ffffff;margin-top:4px;line-height:1.4;">${escapeHtml(options.productName)}</div>
          ${options.dimensionsText ? `<div style="font-size:11.5px;color:#e2e8f0;margin-top:3px;">${escapeHtml(options.dimensionsText)}</div>` : ''}
        </div>
        <div style="padding:22px;">
          ${
            options.showPrice && options.priceText
              ? `<div style="text-align:center;background:#f8fafc;border:1px solid #cbd5e1;padding:10px;border-radius:10px;font-size:16px;font-weight:700;color:#0f172a;margin-bottom:16px;">${ltr(options.priceText, 'font-size:15px;font-weight:700;')}</div>`
              : ''
          }
          <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
            <tr>
              <td style="width:62%;vertical-align:middle;text-align:center;padding:10px;border:1px solid #e2e8f0;border-radius:10px;">
                ${barcodePng ? `<img src="${barcodePng}" alt="" style="display:block;width:100%;max-width:250px;height:68px;object-fit:contain;margin:0 auto;" />` : ''}
                <div style="margin-top:6px;">${ltr(options.barcodeValue, 'font-size:11.5px;font-weight:700;')}</div>
                <div style="font-size:9px;color:#64748b;margin-top:2px;">باركود خطي للمخزن ونقطة البيع</div>
              </td>
              <td style="width:38%;vertical-align:middle;text-align:center;padding-right:12px;">
                <div style="border:1px solid #e2e8f0;border-radius:10px;padding:8px;">
                  ${qrPng ? `<img src="${qrPng}" alt="" style="display:block;width:110px;height:110px;margin:0 auto;" />` : ''}
                  <div style="font-size:9px;color:#475569;margin-top:4px;">امسح لطلب المنتج</div>
                </div>
              </td>
            </tr>
          </table>
          ${options.sku ? `<div style="text-align:center;font-size:11px;color:#475569;margin-top:14px;">SKU: ${ltr(options.sku, 'font-size:11px;font-weight:700;color:#0f172a;')}</div>` : ''}
        </div>
      </div>
    </div>
  `;

  await renderSheetsToPdf([sheet], options.filename, 'portrait');
}

/* -------------------------------------------------------------------------- */
/*  5) DIRECT DOM ELEMENT CAPTURE (for BranchQrCard / ProductBarcodeLabel)    */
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
  const maxW = pageWidth - 28;
  const maxH = pageHeight - 28;
  const ratio = Math.min(maxW / props.width, maxH / props.height);
  const drawW = props.width * ratio;
  const drawH = props.height * ratio;
  const x = (pageWidth - drawW) / 2;
  const y = 20;

  pdf.addImage(dataUrl, 'PNG', x, y, drawW, drawH, undefined, 'FAST');
  const cleanName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
  pdf.save(cleanName);
}
