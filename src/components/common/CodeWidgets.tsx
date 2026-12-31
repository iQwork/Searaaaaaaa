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
    <div ref={cardRef} className="inline-flex flex-col items-center rounded-xl border border-[#E2DFD9] bg-white px-5 py-4 shadow-sm">
      <p className="text-sm font-semibold text-[#171717]">{productName}</p>
      <p className="mt-0.5 text-[11px] text-[#6B6760]">
        {dimensions} · {sku}
      </p>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-4">
        <div className="flex flex-col items-center">
          <svg ref={svgRef} className="max-w-full" />
          <span className="mt-1 text-[10px] text-[#6B6760]">باركود خطي للمخزن ونقطة البيع</span>
        </div>

        {externalProductUrl && (
          <div className="flex flex-col items-center border-r border-[#E2DFD9] pr-4">
            <div ref={qrWrapperRef} className="rounded bg-white p-1">
              <QRCodeSVG value={externalProductUrl} size={108} level="M" includeMargin={false} />
            </div>
            <span className="mt-1 text-[10px] text-[#6B6760]">امسح لفتح المنتج وطلبه مباشرة</span>
          </div>
        )}
      </div>

      {externalProductUrl && (
        <p className="no-print mt-2 max-w-[340px] truncate font-mono text-[10px] text-[#6B6760]" dir="ltr">
          {externalProductUrl}
        </p>
      )}

      {showPrint && (
        <div className="no-print mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={pdfBusy}
            onClick={() => void handleExportPdf()}
            className="flex items-center gap-1.5 rounded-lg bg-[#1E1D1B] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#35332E] disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            {pdfBusy ? 'جارٍ التصدير...' : 'تصدير PDF'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
          >
            <Printer className="h-3.5 w-3.5" />
            طباعة
          </button>
          {externalProductUrl && (
            <>
              <button
                type="button"
                onClick={handleDownloadQr}
                className="flex items-center gap-1.5 rounded-lg border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
              >
                <Download className="h-3.5 w-3.5" />
                QR SVG
              </button>
              <a
                href={externalProductUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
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
