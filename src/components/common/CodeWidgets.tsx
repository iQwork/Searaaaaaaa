import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { QRCodeSVG } from 'qrcode.react';
import { Download, Printer } from 'lucide-react';

export function BranchQrCard({
  branchName,
  url,
  size = 180,
}: {
  branchName: string;
  url: string;
  size?: number;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);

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

  return (
    <div className="flex flex-col items-center border border-[#E2DFD9] bg-white p-5">
      <div ref={wrapperRef} className="bg-white p-2">
        <QRCodeSVG value={url} size={size} level="H" includeMargin />
      </div>
      <p className="mt-3 text-sm font-semibold text-[#171717]">{branchName}</p>
      <p className="mt-1 max-w-[260px] truncate font-mono text-[11px] text-[#6B6760]" dir="ltr">
        {url}
      </p>
      <div className="no-print mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={handleDownloadSvg}
          className="flex items-center gap-1.5 border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
        >
          <Download className="h-3.5 w-3.5" />
          تنزيل QR
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center gap-1.5 bg-[#1E1D1B] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#35332E]"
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
  showPrint = true,
}: {
  code: string;
  productName: string;
  dimensions: string;
  sku: string;
  showPrint?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement>(null);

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

  return (
    <div className="inline-flex flex-col items-center border border-[#E2DFD9] bg-white px-5 py-4">
      <p className="text-xs font-semibold text-[#171717]">{productName}</p>
      <p className="mt-0.5 text-[11px] text-[#6B6760]">
        {dimensions} · {sku}
      </p>
      <svg ref={svgRef} className="mt-2 max-w-full" />
      {showPrint && (
        <button
          type="button"
          onClick={() => window.print()}
          className="no-print mt-3 flex items-center gap-1.5 border border-[#D4D0C8] px-3 py-1 text-xs font-medium text-[#171717] transition hover:bg-[#F7F6F3]"
        >
          <Printer className="h-3.5 w-3.5" />
          طباعة الملصق
        </button>
      )}
    </div>
  );
}
