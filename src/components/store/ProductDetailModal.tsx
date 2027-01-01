import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Check,
  MessageCircle,
  Package,
  ShieldCheck,
  ShoppingBag,
  Truck,
  X,
} from 'lucide-react';
import type {
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
} from '../../types/commerce';
import {
  AVAILABILITY_LABELS,
  buildWhatsAppInquiryUrl,
  calculateCeramicQuantity,
  formatCurrencyAmount,
  SALE_UNIT_LABELS,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';
import { ProductBarcodeLabel } from '../common/CodeWidgets';
import { QuantityStepper } from './QuantityStepper';

interface ProductDetailModalProps {
  product: ProductRecord | null;
  pricing: ProductPricingRecord | null;
  showPrices: boolean;
  allowWhatsAppWhenPricesShown?: boolean;
  currency?: string;
  whatsappNumber: string;
  isBranchMode?: boolean;
  branchSlug?: string | null;
  branchLabel?: string;
  onClose: () => void;
  onAddToCart: (product: ProductRecord, unit: SaleUnit, qty: number) => void;
  onRequestBranchOrder?: (product: ProductRecord, unit: SaleUnit, qty: number) => void;
}

type DetailTab = 'description' | 'specs' | 'barcode';

export function ProductDetailModal({
  product,
  pricing,
  showPrices,
  allowWhatsAppWhenPricesShown = true,
  currency = 'IQD',
  whatsappNumber,
  isBranchMode = false,
  branchSlug = null,
  branchLabel,
  onClose,
  onAddToCart,
  onRequestBranchOrder,
}: ProductDetailModalProps) {
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [saleUnit, setSaleUnit] = useState<SaleUnit>('carton');
  const [quantity, setQuantity] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<DetailTab>('specs');
  const [addedToast, setAddedToast] = useState(false);

  const calc = useMemo(() => {
    if (!product) return null;
    return calculateCeramicQuantity(product, showPrices ? pricing : null, saleUnit, quantity);
  }, [product, pricing, showPrices, saleUnit, quantity]);

  if (!product || !calc) return null;

  const images = product.imageUrls.length > 0 ? product.imageUrls : [''];
  const activeImg = images[Math.min(selectedImageIdx, images.length - 1)];
  const allowedUnits = product.saleUnits?.length
    ? product.saleUnits
    : (['carton', 'sqm', 'piece'] as SaleUnit[]);
  const whatsappUrl = buildWhatsAppInquiryUrl(whatsappNumber, product, branchLabel);
  const hasVisiblePrice = Boolean(showPrices && pricing && pricing.pricePerMeter > 0);

  const piecePrice =
    hasVisiblePrice && pricing
      ? pricing.pricePerPiece > 0
        ? pricing.pricePerPiece
        : product.piecesPerCarton > 0
        ? Math.round(pricing.pricePerCarton / product.piecesPerCarton)
        : 0
      : 0;

  const handleAdd = () => {
    onAddToCart(product, saleUnit, Math.max(1, quantity));
    setAddedToast(true);
    setTimeout(() => setAddedToast(false), 1800);
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-3 backdrop-blur-sm sm:p-6"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-[#E4E7EC] bg-white text-[#101828] shadow-[0_20px_24px_-4px_rgba(16,24,40,0.14),0_8px_8px_-4px_rgba(16,24,40,0.06)]"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="absolute left-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white/95 text-[#344054] shadow-[0_1px_2px_rgba(16,24,40,0.05)] backdrop-blur transition hover:bg-[#F9FAFB] hover:text-[#101828]"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="p-5 sm:p-8">
            {/* Two-column Product Detail Split matching danilo62x/ecommerce-react ProductPage */}
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-10">
              {/* Gallery Column */}
              <div className="space-y-3">
                <div className="aspect-square w-full overflow-hidden rounded-2xl border border-[#E4E7EC] bg-[#F2F4F7]">
                  <SafeImage
                    src={activeImg}
                    alt={product.name}
                    className="h-full w-full object-cover transition duration-500"
                  />
                </div>

                {images.length > 1 && (
                  <div className="grid grid-cols-4 gap-3">
                    {images.map((img, i) => (
                      <button
                        key={`${img}_${i}`}
                        type="button"
                        onClick={() => setSelectedImageIdx(i)}
                        className={`aspect-square overflow-hidden rounded-xl border bg-[#F2F4F7] transition ${
                          selectedImageIdx === i
                            ? 'border-[#465FFF] ring-2 ring-[#ECF3FF]'
                            : 'border-[#E4E7EC] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <SafeImage
                          src={img}
                          alt={`${product.name} ${i + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Info & Purchase Column */}
              <div className="flex flex-col">
                <p className="text-xs font-medium text-[#667085]">
                  {product.brand || product.origin}
                  <span className="mx-1.5 text-[#D0D5DD]">·</span>
                  {product.origin}
                  <span className="mx-1.5 text-[#D0D5DD]">·</span>
                  <span className="text-[#027A48]">{AVAILABILITY_LABELS[product.availability]}</span>
                </p>

                <h2 className="mt-2 font-display text-2xl font-bold leading-snug text-[#101828] sm:text-3xl">
                  {product.name}
                </h2>

                <p className="mt-1.5 font-mono text-[11px] text-[#667085]" dir="ltr">
                  SKU: {product.sku} · BARCODE: {product.barcode}
                </p>

                {/* Price Block */}
                {hasVisiblePrice && pricing ? (
                  <div className="mt-5 grid grid-cols-3 gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                    <div>
                      <span className="block text-[11px] text-[#667085]">سعر المتر</span>
                      <span className="mt-0.5 block font-mono text-lg font-bold tabular-nums text-[#101828] sm:text-xl">
                        {formatCurrencyAmount(pricing.pricePerMeter, currency)}
                      </span>
                    </div>
                    <div className="border-r border-[#E4E7EC] pr-3">
                      <span className="block text-[11px] text-[#667085]">سعر الكارتون</span>
                      <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-[#344054] sm:text-lg">
                        {formatCurrencyAmount(pricing.pricePerCarton, currency)}
                      </span>
                    </div>
                    <div className="border-r border-[#E4E7EC] pr-3">
                      <span className="block text-[11px] text-[#667085]">سعر القطعة</span>
                      <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-[#344054] sm:text-lg">
                        {formatCurrencyAmount(piecePrice, currency)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3 text-xs leading-relaxed text-[#475467]">
                    {isBranchMode
                      ? 'يمكنك إرسال طلب تجهيز مباشر عبر هذا الفرع، وسيتم التواصل معك لتأكيد السعر والتفاصيل.'
                      : 'الأسعار غير معروضة حالياً في المتجر الرئيسي — استفسر مباشرة عبر واتساب.'}
                  </div>
                )}

                {/* Unit selector (Size chips DNA from ecommerce-react) */}
                <div className="mt-6">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#344054]">وحدة الطلب</span>
                    <span className="font-mono text-[11px] text-[#667085]">
                      {product.sqmPerCarton} م² / كارتون
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {allowedUnits.map((u) => {
                      const active = saleUnit === u;
                      return (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setSaleUnit(u)}
                          className={`h-10 min-w-[5.25rem] rounded-lg border px-4 text-xs font-semibold transition ${
                            active
                              ? 'border-[#465FFF] bg-[#ECF3FF] text-[#3641F5] ring-1 ring-[#465FFF]'
                              : 'border-[#D0D5DD] bg-white text-[#344054] hover:border-[#98A2B3] hover:bg-[#F9FAFB]'
                          }`}
                        >
                          {SALE_UNIT_LABELS[u]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quantity Stepper + Live Ceramic Calculation */}
                <div className="mt-5 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-[#344054]">الكمية المطلوبة</span>
                    <QuantityStepper
                      value={quantity}
                      min={1}
                      step={saleUnit === 'sqm' ? 0.5 : 1}
                      unitLabel={SALE_UNIT_LABELS[saleUnit]}
                      onChange={(next) => setQuantity(Math.max(1, next))}
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-[#E4E7EC] bg-white p-3 text-center">
                    <div>
                      <span className="block text-[11px] text-[#667085]">كارتون كامل</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">
                        {calc.fullCartons}
                      </span>
                    </div>
                    <div className="border-x border-[#F2F4F7]">
                      <span className="block text-[11px] text-[#667085]">قطع إضافية</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">
                        {calc.loosePieces}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#667085]">المساحة الفعلية</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">
                        {calc.sqm} م²
                      </span>
                    </div>
                  </div>
                  <p className="mt-2.5 rounded-lg border border-[#C7D7FE] bg-[#EEF4FF] px-3 py-2 text-xs font-semibold text-[#1D2939]">
                    {calc.recommendationText}
                    <span className="mr-1.5 font-mono text-[11px] font-normal text-[#475467]">
                      (الإجمالي: {calc.pieces} قطعة · القطعة الواحدة {calc.sqmPerPiece} م²)
                    </span>
                  </p>

                  {hasVisiblePrice && (
                    <div className="mt-3 flex items-center justify-between border-t border-[#E4E7EC] pt-3">
                      <span className="text-xs font-medium text-[#475467]">الإجمالي التقديري</span>
                      <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                        {formatCurrencyAmount(calc.subtotal, currency)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Primary & Secondary Actions */}
                <div className="mt-6 flex flex-wrap gap-2.5">
                  {hasVisiblePrice ? (
                    <button
                      type="button"
                      onClick={handleAdd}
                      className={`flex h-12 flex-1 items-center justify-center gap-2 rounded-lg px-6 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition ${
                        addedToast
                          ? 'bg-[#12B76A]'
                          : 'bg-[#465FFF] hover:bg-[#3641F5]'
                      }`}
                    >
                      {addedToast ? <Check className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
                      {addedToast ? 'تمت الإضافة إلى السلة' : 'إضافة إلى السلة'}
                    </button>
                  ) : isBranchMode && onRequestBranchOrder ? (
                    <button
                      type="button"
                      onClick={() => onRequestBranchOrder(product, saleUnit, Math.max(1, quantity))}
                      className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5]"
                    >
                      إرسال طلب مباشر
                    </button>
                  ) : (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      الاستفسار عن السعر عبر واتساب
                    </a>
                  )}

                  {hasVisiblePrice && allowWhatsAppWhenPricesShown && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="استفسار عبر واتساب"
                      className="flex h-12 w-12 items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-[#344054] transition hover:border-[#465FFF] hover:bg-[#ECF3FF] hover:text-[#465FFF]"
                    >
                      <MessageCircle className="h-5 w-5" />
                    </a>
                  )}
                </div>

                {/* 3-Column Trust Strip matching ProductPage */}
                <div className="mt-6 grid grid-cols-3 gap-3 border-t border-[#E4E7EC] pt-5 text-center">
                  <div className="flex flex-col items-center gap-1.5">
                    <Truck className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">توصيل للمحافظات</span>
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <Package className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">تجهيز دقيق بالمتر</span>
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">مطابقة وجودة</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Underline Tabs matching danilo62x/ecommerce-react ProductPage */}
            <div className="mt-8 border-t border-[#E4E7EC] pt-2">
              <div className="flex gap-6 overflow-x-auto border-b border-[#E4E7EC]">
                {[
                  { id: 'specs' as const, label: 'المواصفات الفنية' },
                  { id: 'description' as const, label: 'الوصف' },
                  { id: 'barcode' as const, label: 'الباركود و QR' },
                ].map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`whitespace-nowrap border-b-2 py-3 text-sm font-semibold transition ${
                        active
                          ? 'border-[#465FFF] text-[#465FFF]'
                          : 'border-transparent text-[#667085] hover:text-[#101828]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="pt-5">
                {activeTab === 'specs' && (
                  <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      { label: 'القياس', value: product.dimensions, mono: true },
                      { label: 'مساحة الكارتون', value: `${product.sqmPerCarton} م²`, mono: true },
                      { label: 'القطع / كارتون', value: `${product.piecesPerCarton} قطعة`, mono: true },
                      { label: 'المنشأ', value: product.origin || '—' },
                      { label: 'اللون', value: product.color || '—' },
                      { label: 'التشطيب / السطح', value: product.finish || product.design || '—' },
                      { label: 'الاستخدام', value: product.usage || 'أرضيات وجدران' },
                      { label: 'العلامة التجارية', value: product.brand || '—' },
                      { label: 'الحالة', value: AVAILABILITY_LABELS[product.availability] },
                    ].map((spec) => (
                      <div
                        key={spec.label}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5 text-xs"
                      >
                        <dt className="text-[#667085]">{spec.label}</dt>
                        <dd
                          className={`font-semibold text-[#101828] ${
                            spec.mono ? 'font-mono tabular-nums' : ''
                          }`}
                        >
                          {spec.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}

                {activeTab === 'description' && (
                  <p className="max-w-3xl text-sm leading-relaxed text-[#475467]">
                    {product.description ||
                      `بلاط ${product.name} بقياس ${product.dimensions} من منشأ ${product.origin}. يغطي الكارتون الواحد مساحة ${product.sqmPerCarton} م² ويحتوي على ${product.piecesPerCarton} قطعة.`}
                  </p>
                )}

                {activeTab === 'barcode' && (
                  <div className="flex justify-center py-2">
                    <ProductBarcodeLabel
                      code={product.barcode}
                      productName={product.name}
                      dimensions={product.dimensions}
                      sku={product.sku}
                      productId={product.id}
                      branchSlug={isBranchMode ? branchSlug : null}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
