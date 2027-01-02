import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { QRCodeSVG } from 'qrcode.react';
import { Download, ExternalLink, FileDown, Printer } from 'lucide-react';
import { buildAppUrl } from '../../utils/ceramic';
import { exportElementToPdf } from '../../utils/pdfExport';

export function BranchQrCard({
  branchName,
  url,
  size = 180,
}: {
  branchName: string;
  url: string;
  size?: number;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const handleDownloadSvg = () => {
    const svg = wrapperRef.current?.querySelector('svg');
    if (!svg) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svg);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `qr-${branchName.replace(/\s+/g, '-')}.svg`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const handleExportPdf = async () => {
    if (!cardRef.current) return;
    setPdfBusy(true);
    try {
      await exportElementToPdf(cardRef.current, `QR-${branchName.replace(/\s+/g, '-')}.pdf`);
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div ref={cardRef} className="flex flex-col items-center rounded-xl border border-[#E2DFD9] bg-white p-5 shadow-sm">
      <div ref={wrapperRef} className="rounded-lg bg-white p-2">
        <QRCodeSVG value={url} size={size} level="H" includeMargin />
      </div>
      <p className="mt-3 text-sm font-semibold text-[#171717]">{branchName}</p>
      <p className="mt-1 max-w-[260px] truncate font-mono text-[11px] text-[#6B6760]" dir="ltr">
        {url}
      </p>
      <div className="no-print mt-4 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={handleDownloadSvg}
          className="flex items-center gap-1.5 rounded-lg border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
        >
          <Download className="h-3.5 w-3.5" />
          SVG
        </button>
        <button
          type="button"
          disabled={pdfBusy}
          onClick={() => void handleExportPdf()}
          className="flex items-center gap-1.5 rounded-lg border border-[#1E1D1B] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3] disabled:opacity-50"
        >
          <FileDown className="h-3.5 w-3.5" />
          {pdfBusy ? 'جارٍ التصدير...' : 'PDF'}
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center gap-1.5 rounded-lg bg-[#1E1D1B] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#35332E]"
        >
          <Printer className="h-3.5 w-3.5" />
          طباعة
        </button>
      </div>
    </div>
  );
}

export function ProductBarcodeLabel({
  code,
  productName,
  dimensions,
  sku,
  productId,
  branchSlug,
  showPrint = true,
}: {
  code: string;
  productName: string;
  dimensions: string;
  sku: string;
  productId?: string;
  branchSlug?: string | null;
  showPrint?: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const qrWrapperRef = useRef<HTMLDivElement>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const externalProductUrl = productId
    ? buildAppUrl(`/p/${encodeURIComponent(productId)}${branchSlug ? `?branch=${encodeURIComponent(branchSlug)}` : ''}`)
    : '';

  useEffect(() => {
    if (!svgRef.current || !code) return;
    try {
      JsBarcode(svgRef.current, code, {
        format: 'CODE128',
        displayValue: true,
        fontSize: 13,
        height: 46,
        width: 1.7,
        margin: 6,
        background: '#ffffff',
        lineColor: '#171717',
      });
    } catch {
      // Fallback if code contains unsupported glyphs
    }
  }, [code]);

  const handleDownloadQr = () => {
    const svg = qrWrapperRef.current?.querySelector('svg');
    if (!svg) return;
    const source = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `product-qr-${sku || code}.svg`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const handleExportPdf = async () => {
    if (!cardRef.current) return;
    setPdfBusy(true);
    try {
      await exportElementToPdf(cardRef.current, `Label-${sku || code}.pdf`);
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div
      ref={cardRef}
      className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-[#2E2C28] bg-gradient-to-br from-[#171614] via-[#1F1D19] to-[#141311] p-6 text-[#FAF9F6] shadow-[0_24px_48px_-16px_rgba(20,19,17,0.45)]"
    >
      {/* Subtle architectural corner accents */}
      <span className="no-print pointer-events-none absolute right-3 top-3 h-5 w-5 border-r-2 border-t-2 border-[#C8A97E]/70" />
      <span className="no-print pointer-events-none absolute left-3 top-3 h-5 w-5 border-l-2 border-t-2 border-[#C8A97E]/70" />
      <span className="no-print pointer-events-none absolute bottom-3 right-3 h-5 w-5 border-b-2 border-r-2 border-[#C8A97E]/70" />
      <span className="no-print pointer-events-none absolute bottom-3 left-3 h-5 w-5 border-b-2 border-l-2 border-[#C8A97E]/70" />

      <div className="relative flex flex-col items-center text-center sm:flex-row sm:items-start sm:justify-between sm:text-right">
        <div>
          <span className="no-print inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[#C8A97E]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#C8A97E]" />
            بطاقة التعرّف الذكية للمنتج
          </span>
          <p className="mt-1 font-display text-xl font-bold text-white">{productName}</p>
          <p className="mt-0.5 font-mono text-[11px] text-[#C4BFB5]" dir="ltr">
            {dimensions} · SKU: {sku}
          </p>
        </div>
        <span className="mt-2 rounded-lg border border-[#3E3B35] bg-white/5 px-3 py-1 font-mono text-[11px] font-semibold tracking-wider text-[#E8DFD1] sm:mt-0" dir="ltr">
          {code}
        </span>
      </div>

      <div className="relative mt-5 grid grid-cols-1 gap-4 sm:grid-cols-12">
        {/* Barcode Card with animated scan line */}
        <div
          className={`relative flex flex-col items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-white px-5 py-4 text-[#171717] shadow-inner ${
            externalProductUrl ? 'sm:col-span-7' : 'sm:col-span-12'
          }`}
        >
          <div className="no-print animate-barcode-scan pointer-events-none absolute inset-x-3 h-[2px] rounded-full bg-gradient-to-r from-transparent via-[#465FFF] to-transparent shadow-[0_0_12px_rgba(70,95,255,0.85)]" />
          <svg ref={svgRef} className="relative z-10 max-w-full" />
          <span className="mt-1.5 text-[10px] font-medium text-[#52525B]">باركود خطي للمخزن ونقطة البيع</span>
        </div>

        {/* QR Code Card with corner reticle */}
        {externalProductUrl && (
          <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-xl border border-[#C8A97E]/30 bg-white px-4 py-4 text-[#171717] shadow-inner sm:col-span-5">
            <div ref={qrWrapperRef} className="relative rounded-lg border border-[#E4E7EC] bg-white p-1.5 transition-transform duration-300 hover:scale-105">
              <QRCodeSVG value={externalProductUrl} size={108} level="M" includeMargin={false} />
            </div>
            <span className="mt-2 text-[10px] font-semibold text-[#18181B]">امسح QR لفتح المنتج وطلبه</span>
          </div>
        )}
      </div>

      {externalProductUrl && (
        <p className="no-print mt-3 truncate rounded-lg border border-[#2E2C28] bg-black/30 px-3 py-1.5 text-center font-mono text-[10px] text-[#C4BFB5]" dir="ltr">
          {externalProductUrl}
        </p>
      )}

      {showPrint && (
        <div className="no-print mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={pdfBusy}
            onClick={() => void handleExportPdf()}
            className="flex items-center gap-1.5 rounded-lg bg-[#C8A97E] px-4 py-2 text-xs font-semibold text-[#141311] transition hover:bg-[#D8BD96] disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            {pdfBusy ? 'جارٍ التصدير...' : 'تصدير PDF'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-[#3E3B35] bg-white/5 px-3.5 py-2 text-xs font-medium text-[#FAF9F6] transition hover:bg-white/10"
          >
            <Printer className="h-3.5 w-3.5" />
            طباعة
          </button>
          {externalProductUrl && (
            <>
              <button
                type="button"
                onClick={handleDownloadQr}
                className="flex items-center gap-1.5 rounded-lg border border-[#3E3B35] bg-white/5 px-3.5 py-2 text-xs font-medium text-[#FAF9F6] transition hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" />
                QR SVG
              </button>
              <a
                href={externalProductUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg border border-[#3E3B35] bg-white/5 px-3.5 py-2 text-xs font-medium text-[#FAF9F6] transition hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                تجربة الرابط
              </a>
            </>
          )}
        </div>
      )}
    </div>
  );
}
