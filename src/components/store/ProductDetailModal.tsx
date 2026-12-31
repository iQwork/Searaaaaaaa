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
  numInputValue,
  parseNumInput,
  SALE_UNIT_LABELS,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';
import { ProductBarcodeLabel } from '../common/CodeWidgets';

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
  const hasVisiblePrice = Boolean(showPrices && pricing && pricing.pricePerMeter > 0);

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
        transition={{ duration: 0.22 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F0E0C]/70 p-3 backdrop-blur-md sm:p-6"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 26, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.98 }}
          transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-2xl bg-[#FAF9F6] text-[#171717] shadow-[0_32px_90px_-20px_rgba(0,0,0,0.45)]"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="absolute left-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-[#171717] shadow-sm backdrop-blur transition hover:scale-105 hover:bg-[#1E1D1B] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Gallery */}
            <div className="flex flex-col bg-[#EDEBE5] lg:col-span-6">
              <div className="aspect-[4/3] w-full overflow-hidden lg:flex-1 lg:aspect-auto lg:min-h-[480px]">
                <SafeImage
                  src={activeImg}
                  alt={product.name}
                  className="h-full w-full object-cover transition duration-500"
                />
              </div>
              {images.length > 1 && (
                <div className="flex gap-2.5 overflow-x-auto bg-[#E8E5DE] p-3.5">
                  {images.map((img, i) => (
                    <button
                      key={`${img}_${i}`}
                      type="button"
                      onClick={() => setSelectedImageIdx(i)}
                      className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                        selectedImageIdx === i
                          ? 'border-[#1E1D1B] shadow-sm'
                          : 'border-transparent opacity-65 hover:opacity-100'
                      }`}
                    >
                      <SafeImage src={img} alt={`${product.name} ${i + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Specification & Purchase Module */}
            <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-6 lg:p-10">
              <div>
                <p className="text-xs font-medium text-[#6B6760]">
                  {product.brand} · {product.origin} · {AVAILABILITY_LABELS[product.availability]}
                </p>
                <h2 className="mt-2 font-display text-3xl font-bold leading-snug text-[#171717]">
                  {product.name}
                </h2>
                <p className="mt-1 font-mono text-[11px] text-[#7B776F]" dir="ltr">
                  SKU: {product.sku} · BARCODE: {product.barcode}
                </p>

                {hasVisiblePrice && pricing ? (
                  <div className="mt-5 flex flex-wrap items-baseline gap-7 border-y border-[#E2DFD9] py-4">
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر المتر المربع</span>
                      <span className="font-mono text-2xl font-bold tabular-nums text-[#171717]">
                        {formatCurrencyAmount(pricing.pricePerMeter, currency)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر الكارتون</span>
                      <span className="font-mono text-xl font-semibold tabular-nums text-[#35332E]">
                        {formatCurrencyAmount(pricing.pricePerCarton, currency)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر القطعة الواحدة</span>
                      <span className="font-mono text-xl font-semibold tabular-nums text-[#3D483F]">
                        {formatCurrencyAmount(
                          pricing.pricePerPiece > 0
                            ? pricing.pricePerPiece
                            : product.piecesPerCarton > 0
                            ? Math.round(pricing.pricePerCarton / product.piecesPerCarton)
                            : 0,
                          currency
                        )}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 border-y border-[#E2DFD9] py-3.5 text-sm text-[#5B5750]">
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
                    <dd className="font-mono font-semibold tabular-nums text-[#171717]">{product.dimensions}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">مساحة الكارتون</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#171717]">{product.sqmPerCarton} م²</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">القطع في الكارتون</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#171717]">{product.piecesPerCarton} قطعة</dd>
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
                <div className="mt-6 rounded-xl border border-[#E2DFD9] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <p className="text-xs font-semibold text-[#171717]">حاسبة الكميات الدقيقة</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {allowedUnits.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSaleUnit(u)}
                        className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                          saleUnit === u
                            ? 'bg-[var(--store-accent,#1E1D1B)] text-white shadow-sm'
                            : 'bg-[#F2F0EC] text-[#4A4741] hover:bg-[#E5E2DC]'
                        }`}
                      >
                        {SALE_UNIT_LABELS[u]}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3.5 flex items-center gap-3">
                    <label className="text-xs text-[#6B6760]">الكمية ({SALE_UNIT_LABELS[saleUnit]}):</label>
                    <input
                      type="number"
                      min={1}
                      step={saleUnit === 'sqm' ? 0.5 : 1}
                      placeholder="الكمية"
                      value={numInputValue(quantity)}
                      onChange={(e) => setQuantity(Math.max(0, parseNumInput(e.target.value)))}
                      className="w-28 rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-1.5 font-mono text-sm tabular-nums focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-[#FAF9F6] p-3 text-xs">
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">عدد الكارتونات</span>
                      <span className="font-mono text-sm font-bold tabular-nums">{calc.cartons}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">إجمالي الأمتار</span>
                      <span className="font-mono text-sm font-bold tabular-nums">{calc.sqm} م²</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">عدد القطع</span>
                      <span className="font-mono text-sm font-bold tabular-nums">{calc.pieces}</span>
                    </div>
                  </div>

                  {hasVisiblePrice && (
                    <div className="mt-3 flex items-center justify-between border-t border-[#ECEAE4] pt-3">
                      <span className="text-xs font-medium text-[#4A4741]">الإجمالي التقديري</span>
                      <span className="font-mono text-lg font-bold tabular-nums text-[#171717]">
                        {formatCurrencyAmount(calc.subtotal, currency)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="mt-6 flex flex-wrap gap-2.5">
                  {hasVisiblePrice ? (
                    <motion.button
                      whileHover={{ y: -2, scale: 1.01 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={handleAdd}
                      className="btn-shimmer flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--store-accent,#1E1D1B)] px-6 py-3.5 text-sm font-medium text-[#F7F6F3] shadow-md transition hover:shadow-lg"
                    >
                      {addedToast ? <Check className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
                      {addedToast ? 'تمت الإضافة إلى السلة' : 'إضافة إلى السلة'}
                    </motion.button>
                  ) : isBranchMode && onRequestBranchOrder ? (
                    <motion.button
                      whileHover={{ y: -2, scale: 1.01 }}
                      whileTap={{ scale: 0.96 }}
                      type="button"
                      onClick={() => onRequestBranchOrder(product, saleUnit, Math.max(1, quantity))}
                      className="btn-shimmer flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--store-accent,#1E1D1B)] px-6 py-3.5 text-sm font-medium text-[#F7F6F3] shadow-md transition hover:shadow-lg"
                    >
                      إرسال طلب مباشر
                    </motion.button>
                  ) : (
                    <motion.a
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.97 }}
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-shimmer flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#1E1D1B] px-6 py-3.5 text-sm font-medium text-[#F7F6F3] shadow-md transition hover:bg-[#35332E]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      الاستفسار عن السعر عبر واتساب
                    </motion.a>
                  )}

                  {hasVisiblePrice && allowWhatsAppWhenPricesShown && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="استفسار عبر واتساب"
                      className="flex items-center justify-center rounded-xl border border-[#D4D0C8] bg-white px-3.5 py-3 text-[#171717] transition hover:bg-[#F2F0EC]"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowBarcode((v) => !v)}
                    className="rounded-xl border border-[#D4D0C8] bg-white px-4 py-3 text-xs font-medium text-[#171717] transition hover:bg-[#F2F0EC]"
                  >
                    {showBarcode ? 'إخفاء QR' : 'باركود / QR'}
                  </button>
                </div>

                {showBarcode && (
                  <div className="mt-4 flex justify-center">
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
