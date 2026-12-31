import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MessageCircle, ShoppingBag, X, Check } from 'lucide-react';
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

interface ProductDetailModalProps {
  product: ProductRecord | null;
  pricing: ProductPricingRecord | null;
  showPrices: boolean;
  currency?: string;
  whatsappNumber: string;
  isBranchMode?: boolean;
  branchLabel?: string;
  onClose: () => void;
  onAddToCart: (product: ProductRecord, unit: SaleUnit, qty: number) => void;
  onRequestBranchOrder?: (product: ProductRecord, unit: SaleUnit, qty: number) => void;
}

export function ProductDetailModal({
  product,
  pricing,
  showPrices,
  currency = 'IQD',
  whatsappNumber,
  isBranchMode = false,
  branchLabel,
  onClose,
  onAddToCart,
  onRequestBranchOrder,
}: ProductDetailModalProps) {
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [saleUnit, setSaleUnit] = useState<SaleUnit>('carton');
  const [quantity, setQuantity] = useState<number>(10);
  const [showBarcode, setShowBarcode] = useState(false);
  const [addedToast, setAddedToast] = useState(false);

  const calc = useMemo(() => {
    if (!product) return null;
    return calculateCeramicQuantity(product, showPrices ? pricing : null, saleUnit, quantity);
  }, [product, pricing, showPrices, saleUnit, quantity]);

  if (!product || !calc) return null;

  const images = product.imageUrls.length > 0 ? product.imageUrls : [''];
  const activeImg = images[Math.min(selectedImageIdx, images.length - 1)];
  const allowedUnits = product.saleUnits?.length ? product.saleUnits : (['carton', 'sqm', 'piece'] as SaleUnit[]);
  const whatsappUrl = buildWhatsAppInquiryUrl(whatsappNumber, product, branchLabel);

  const handleAdd = () => {
    onAddToCart(product, saleUnit, quantity);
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
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[92vh] w-full max-w-5xl overflow-y-auto bg-[#F7F6F3] text-[#171717] shadow-2xl"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="absolute left-4 top-4 z-10 flex h-10 w-10 items-center justify-center bg-white/90 text-[#171717] transition hover:bg-[#1E1D1B] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Gallery */}
            <div className="bg-[#ECEAE4] lg:col-span-6">
              <div className="aspect-[4/3] w-full overflow-hidden lg:aspect-auto lg:h-full lg:min-h-[520px]">
                <SafeImage
                  src={activeImg}
                  alt={product.name}
                  className="h-full w-full object-cover"
                />
              </div>
              {images.length > 1 && (
                <div className="flex gap-2 overflow-x-auto bg-[#ECEAE4] p-3">
                  {images.map((img, i) => (
                    <button
                      key={`${img}_${i}`}
                      type="button"
                      onClick={() => setSelectedImageIdx(i)}
                      className={`h-16 w-20 shrink-0 overflow-hidden border transition ${
                        selectedImageIdx === i ? 'border-[#1E1D1B]' : 'border-transparent opacity-65 hover:opacity-100'
                      }`}
                    >
                      <SafeImage src={img} alt={`${product.name} ${i + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Contiguous Specification & Purchase Module */}
            <div className="flex flex-col justify-between p-6 lg:col-span-6 lg:p-10">
              <div>
                <p className="text-xs font-medium text-[#6B6760]">
                  {product.brand} · {product.origin} · {AVAILABILITY_LABELS[product.availability]}
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold leading-snug text-[#171717]">
                  {product.name}
                </h2>
                <p className="mt-1 font-mono text-xs text-[#6B6760]" dir="ltr">
                  SKU: {product.sku} · BARCODE: {product.barcode}
                </p>

                {showPrices && pricing && pricing.pricePerMeter > 0 ? (
                  <div className="mt-5 flex flex-wrap items-baseline gap-6 border-y border-[#E2DFD9] py-4">
                    <div>
                      <span className="block text-xs text-[#6B6760]">سعر المتر المربع</span>
                      <span className="font-mono text-2xl font-semibold tabular-nums text-[#171717]">
                        {formatCurrencyAmount(pricing.pricePerMeter, currency)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-xs text-[#6B6760]">سعر الكارتون</span>
                      <span className="font-mono text-xl font-medium tabular-nums text-[#171717]">
                        {formatCurrencyAmount(pricing.pricePerCarton, currency)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 border-y border-[#E2DFD9] py-3.5 text-sm text-[#6B6760]">
                    {isBranchMode
                      ? 'يمكنك إرسال طلب تجهيز مباشر عبر هذا الفرع، وسيتم التواصل معك لتأكيد السعر والتفاصيل.'
                      : 'الأسعار غير معروضة حالياً في المتجر الرئيسي — استفسر مباشرة عبر واتساب.'}
                  </div>
                )}

                {product.description && (
                  <p className="mt-5 text-sm leading-relaxed text-[#4A4741]">{product.description}</p>
                )}

                {/* Technical Specs Grid */}
                <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-[#E2DFD9] pt-5 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">القياس</dt>
                    <dd className="font-mono font-medium tabular-nums text-[#171717]">{product.dimensions}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">مساحة الكارتون</dt>
                    <dd className="font-mono font-medium tabular-nums text-[#171717]">{product.sqmPerCarton} م²</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">القطع في الكارتون</dt>
                    <dd className="font-mono font-medium tabular-nums text-[#171717]">{product.piecesPerCarton} قطعة</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">اللون</dt>
                    <dd className="font-medium text-[#171717]">{product.color || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">التصميم / السطح</dt>
                    <dd className="font-medium text-[#171717]">{product.finish || product.design || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">الاستخدام</dt>
                    <dd className="font-medium text-[#171717]">{product.usage || 'أرضيات وجدران'}</dd>
                  </div>
                </dl>

                {/* Ceramic Domain Calculator */}
                <div className="mt-6 bg-[#ECEAE4]/70 p-4">
                  <p className="text-xs font-semibold text-[#171717]">حاسبة الكميات الدقيقة</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {allowedUnits.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSaleUnit(u)}
                        className={`px-3 py-1.5 text-xs font-medium transition ${
                          saleUnit === u
                            ? 'bg-[#1E1D1B] text-white'
                            : 'bg-white text-[#4A4741] hover:bg-[#E2DFD9]'
                        }`}
                      >
                        {SALE_UNIT_LABELS[u]}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 flex items-center gap-3">
                    <label className="text-xs text-[#6B6760]">الكمية ({SALE_UNIT_LABELS[saleUnit]}):</label>
                    <input
                      type="number"
                      min={1}
                      step={saleUnit === 'sqm' ? 0.5 : 1}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                      className="w-28 border border-[#D4D0C8] bg-white px-3 py-1.5 font-mono text-sm tabular-nums focus:border-[#1E1D1B] focus:outline-none"
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#D4D0C8]/70 pt-3 text-xs">
                    <div>
                      <span className="block text-[#6B6760]">عدد الكارتونات</span>
                      <span className="font-mono text-sm font-semibold tabular-nums">{calc.cartons}</span>
                    </div>
                    <div>
                      <span className="block text-[#6B6760]">إجمالي الأمتار</span>
                      <span className="font-mono text-sm font-semibold tabular-nums">{calc.sqm} م²</span>
                    </div>
                    <div>
                      <span className="block text-[#6B6760]">عدد القطع</span>
                      <span className="font-mono text-sm font-semibold tabular-nums">{calc.pieces}</span>
                    </div>
                  </div>

                  {showPrices && pricing && pricing.pricePerMeter > 0 && (
                    <div className="mt-3 flex items-center justify-between border-t border-[#D4D0C8]/70 pt-3">
                      <span className="text-xs font-medium text-[#4A4741]">الإجمالي التقديري</span>
                      <span className="font-mono text-lg font-bold tabular-nums text-[#171717]">
                        {formatCurrencyAmount(calc.subtotal, currency)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="mt-6 flex flex-wrap gap-3">
                  {showPrices && pricing && pricing.pricePerMeter > 0 ? (
                    <button
                      type="button"
                      onClick={handleAdd}
                      className="flex flex-1 items-center justify-center gap-2 bg-[var(--store-accent,#1E1D1B)] px-6 py-3 text-sm font-medium text-[#F7F6F3] transition hover:opacity-90"
                    >
                      {addedToast ? <Check className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
                      {addedToast ? 'تمت الإضافة إلى السلة' : 'إضافة إلى السلة'}
                    </button>
                  ) : isBranchMode && onRequestBranchOrder ? (
                    <button
                      type="button"
                      onClick={() => onRequestBranchOrder(product, saleUnit, quantity)}
                      className="flex flex-1 items-center justify-center gap-2 bg-[var(--store-accent,#1E1D1B)] px-6 py-3 text-sm font-medium text-[#F7F6F3] transition hover:opacity-90"
                    >
                      إرسال طلب عبر الفرع
                    </button>
                  ) : (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-1 items-center justify-center gap-2 bg-[#1E1D1B] px-6 py-3 text-sm font-medium text-[#F7F6F3] transition hover:bg-[#35332E]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      الاستفسار عن السعر عبر واتساب
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowBarcode((v) => !v)}
                    className="border border-[#D4D0C8] bg-white px-4 py-3 text-xs font-medium text-[#171717] transition hover:bg-[#ECEAE4]"
                  >
                    {showBarcode ? 'إخفاء الباركود' : 'عرض الباركود'}
                  </button>
                </div>

                {showBarcode && (
                  <div className="mt-4 flex justify-center">
                    <ProductBarcodeLabel
                      code={product.barcode}
                      productName={product.name}
                      dimensions={product.dimensions}
                      sku={product.sku}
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
