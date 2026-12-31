import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  CheckCircle2,
  MapPin,
  MessageCircle,
  Package,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useStore } from '../../contexts/StoreContext';
import type {
  BranchPricingRecord,
  BranchRecord,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
} from '../../types/commerce';
import {
  AVAILABILITY_LABELS,
  buildWhatsAppInquiryUrl,
  calculateCeramicQuantity,
  formatCurrencyAmount,
  generateOrderNumber,
  IRAQI_GOVERNORATES,
  numInputValue,
  parseNumInput,
  SALE_UNIT_LABELS,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';

interface StandaloneProductPageProps {
  productIdOrSku: string;
  onNavigate: (path: string) => void;
}

export function StandaloneProductPage({
  productIdOrSku,
  onNavigate,
}: StandaloneProductPageProps) {
  const { settings, products, pricingMap } = useStore();
  const [branchSlug] = useState<string | null>(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('branch');
      return p ? p.trim() : null;
    } catch {
      return null;
    }
  });

  const [directProduct, setDirectProduct] = useState<ProductRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [branch, setBranch] = useState<BranchRecord | null>(null);
  const [branchPrice, setBranchPrice] = useState<ProductPricingRecord | null>(null);

  const [imgIdx, setImgIdx] = useState(0);
  const [saleUnit, setSaleUnit] = useState<SaleUnit>('carton');
  const [quantity, setQuantity] = useState<number>(10);

  // Instant order form
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [governorate, setGovernorate] = useState<string>(IRAQI_GOVERNORATES[0]);
  const [address, setAddress] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'delivery' | 'pickup'>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<'cash_on_delivery' | 'showroom_cash' | 'bank_transfer'>('cash_on_delivery');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [orderErr, setOrderErr] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState('');

  // Match product from live StoreContext catalog first (works by id, SKU, or barcode)
  const matchedFromCatalog = useMemo(() => {
    const lower = productIdOrSku.trim().toLowerCase();
    return (
      products.find(
        (p) =>
          p.id.toLowerCase() === lower ||
          p.sku.toLowerCase() === lower ||
          p.barcode.toLowerCase() === lower
      ) || null
    );
  }, [products, productIdOrSku]);

  const product = matchedFromCatalog || directProduct;

  // Live direct snapshot fallback in case productId wasn't in initial batch
  useEffect(() => {
    if (matchedFromCatalog) {
      setLoading(false);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'products', productIdOrSku),
      (snap) => {
        if (snap.exists() && snap.data()?.isPublished === true) {
          setDirectProduct({ id: snap.id, ...(snap.data() as Omit<ProductRecord, 'id'>) });
        } else {
          setDirectProduct(null);
        }
        setLoading(false);
      },
      () => {
        setDirectProduct(null);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [matchedFromCatalog, productIdOrSku]);

  // Live branch listener if QR came from a branch label (?branch=slug)
  useEffect(() => {
    if (!branchSlug) {
      setBranch(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'branches', branchSlug),
      (snap) => {
        if (snap.exists() && snap.data()?.isActive === true) {
          setBranch({ id: snap.id, ...(snap.data() as Omit<BranchRecord, 'id'>) });
        } else {
          setBranch(null);
        }
      },
      () => setBranch(null)
    );
    return () => unsub();
  }, [branchSlug]);

  // Live branch price listener (respects branch visibility toggle instantaneously!)
  useEffect(() => {
    if (!branch || !product || branch.hideAllPrices !== false) {
      setBranchPrice(null);
      return;
    }
    const bpId = `${branch.slug}__${product.id}`;
    const unsub = onSnapshot(
      doc(db, 'branchPricing', bpId),
      (snap) => {
        if (snap.exists()) {
          const row = snap.data() as Omit<BranchPricingRecord, 'id'>;
          if (row.isVisibleInBranch && Number(row.pricePerMeter || 0) > 0) {
            setBranchPrice({
              productId: product.id,
              pricePerMeter: Number(row.pricePerMeter || 0),
              pricePerCarton: Number(row.pricePerCarton || 0),
              pricePerPiece: Number(row.pricePerPiece || 0),
              updatedBy: row.updatedBy || '',
              updatedAt: row.updatedAt,
            });
            return;
          }
        }
        setBranchPrice(null);
      },
      () => setBranchPrice(null)
    );
    return () => unsub();
  }, [branch, product]);

  const isBranchMode = Boolean(branch);
  const showPrices = isBranchMode
    ? branch?.hideAllPrices === false
    : settings.showMainStorePrices;
  const activePricing = isBranchMode
    ? branchPrice
    : product
    ? pricingMap[product.id] ?? null
    : null;
  const hasValidPrice = Boolean(showPrices && activePricing && activePricing.pricePerMeter > 0);
  const activeWhatsapp = isBranchMode && branch?.phone ? branch.phone : settings.whatsappNumber;

  const calc = useMemo(() => {
    if (!product) return null;
    return calculateCeramicQuantity(product, hasValidPrice ? activePricing : null, saleUnit, quantity);
  }, [product, hasValidPrice, activePricing, saleUnit, quantity]);

  const handleDirectOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || !calc) return;
    setOrderErr('');

    if (!settings.ordersEnabled) {
      setOrderErr('استقبال الطلبات متوقف مؤقتاً.');
      return;
    }
    if (customerName.trim().length < 2) {
      setOrderErr('يرجى إدخال الاسم الكامل.');
      return;
    }
    if (phone.trim().length < 6) {
      setOrderErr('يرجى إدخال رقم هاتف صحيح.');
      return;
    }

    setSubmitting(true);
    try {
      const orderNumber = generateOrderNumber();
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await setDoc(doc(db, 'orders', orderId), {
        orderNumber,
        sourceType: isBranchMode ? 'branch' : 'main_store',
        branchId: isBranchMode && branch ? branch.slug : 'main_store',
        customerName: customerName.trim().slice(0, 120),
        phone: phone.trim().slice(0, 32),
        altPhone: '',
        governorate,
        district: '',
        area: '',
        address: address.trim().slice(0, 300),
        mapLocation: '',
        deliveryMethod,
        paymentMethod,
        discountCode: '',
        discountAmount: 0,
        subtotal: hasValidPrice ? calc.subtotal : 0,
        finalTotal: hasValidPrice ? calc.subtotal : 0,
        hasPriceSnapshot: hasValidPrice && calc.subtotal > 0,
        notes: `${notes.trim() ? `${notes.trim()} · ` : ''}طلب مباشر عبر مسح باركود المنتج (${product.sku})`.slice(0, 600),
        status: 'pending',
        inventoryDeducted: false,
        itemsSummary: [
          {
            productId: product.id,
            name: product.name,
            sku: product.sku,
            dimensions: product.dimensions,
            saleUnit,
            requestedQty: quantity,
            cartons: calc.cartons,
            sqm: calc.sqm,
            pieces: calc.pieces,
            unitPrice: hasValidPrice ? calc.unitPrice : 0,
            lineTotal: hasValidPrice ? calc.subtotal : 0,
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setConfirmedOrder(orderNumber);
    } catch {
      setOrderErr('تعذر تسجيل الطلب حالياً. تحقق من البيانات وحاول مجدداً.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] text-sm text-[#6B6760]">
        جارٍ تحميل تفاصيل المنتج...
      </div>
    );
  }

  if (!product || !calc) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF9F6] px-6 text-center">
        <Package className="h-12 w-12 text-[#A6A096]" strokeWidth={1.3} />
        <h1 className="mt-4 font-display text-3xl font-bold text-[#171717]">المنتج غير متوفر حالياً</h1>
        <p className="mt-2 max-w-sm text-sm text-[#6B6760]">
          ربما تم إيقاف عرض هذا المنتج أو تغير رمزه. يمكنك تصفح باقي تشكيلة المعرض.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="mt-6 rounded-xl bg-[#1E1D1B] px-6 py-3 text-sm font-medium text-white hover:bg-[#35332E]"
        >
          الانتقال إلى المتجر الرئيسي
        </button>
      </div>
    );
  }

  const images = product.imageUrls.length > 0 ? product.imageUrls : [''];
  const allowedUnits = product.saleUnits?.length ? product.saleUnits : (['carton', 'sqm', 'piece'] as SaleUnit[]);
  const whatsappUrl = buildWhatsAppInquiryUrl(activeWhatsapp, product, isBranchMode && branch ? branch.name : undefined);

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#171717]">
      {/* Minimal focused top bar (only this product!) */}
      <header className="sticky top-0 z-30 border-b border-[#E7E3DA] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {settings.logoUrl && (
              <SafeImage src={settings.logoUrl} alt={settings.storeName} className="h-8 w-8 object-contain" />
            )}
            <span className="font-display text-xl font-bold">
              {isBranchMode && branch
                ? branch.storefrontTitle?.trim() || branch.name
                : settings.storeName}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(isBranchMode && branch ? `/branch/${branch.slug}` : '/')}
            className="flex items-center gap-1.5 rounded-lg border border-[#D8D3C9] bg-white px-3.5 py-2 text-xs font-medium text-[#171717] transition hover:bg-[#F3F1EC]"
          >
            <ArrowRight className="h-3.5 w-3.5" />
            تصفح المعرض
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {confirmedOrder ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="mx-auto max-w-xl rounded-3xl border border-[#E7E3DA] bg-white p-10 text-center shadow-lg"
          >
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-700" strokeWidth={1.5} />
            <h1 className="mt-4 font-display text-3xl font-bold">تم استلام طلبك بنجاح</h1>
            <p className="mt-2 text-sm text-[#6B6760]">
              سيتم التواصل معك على الرقم <span className="font-mono font-semibold text-[#171717]" dir="ltr">{phone}</span> لتأكيد التجهيز والتوصيل.
            </p>
            <div className="mt-6 rounded-2xl border border-[#E2DFD9] bg-[#FAF9F6] px-6 py-4">
              <p className="text-xs text-[#6B6760]">رقم الطلب المرجعي</p>
              <p className="mt-1 font-mono text-2xl font-bold tracking-wider" dir="ltr">
                {confirmedOrder}
              </p>
            </div>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => setConfirmedOrder('')}
                className="rounded-xl bg-[#1E1D1B] px-6 py-3 text-sm font-medium text-white"
              >
                طلب كمية إضافية
              </button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-xl border border-[#D4D0C8] bg-white px-6 py-3 text-sm font-medium text-[#171717]"
              >
                <MessageCircle className="h-4 w-4" /> متابعة عبر واتساب
              </a>
            </div>
          </motion.div>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Gallery + Specs */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-4 lg:col-span-6"
            >
              <div className="overflow-hidden rounded-3xl border border-[#E7E3DA] bg-[#ECEAE4] shadow-sm">
                <SafeImage
                  src={images[Math.min(imgIdx, images.length - 1)]}
                  alt={product.name}
                  className="aspect-[4/3] w-full object-cover"
                />
              </div>

              {images.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {images.map((url, idx) => (
                    <button
                      key={`${url}_${idx}`}
                      type="button"
                      onClick={() => setImgIdx(idx)}
                      className={`h-20 w-24 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                        idx === imgIdx ? 'border-[#1E1D1B]' : 'border-transparent opacity-65 hover:opacity-100'
                      }`}
                    >
                      <SafeImage src={url} alt={`${product.name} ${idx + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-[#E7E3DA] bg-white p-5">
                <p className="text-xs font-semibold text-[#171717]">المواصفات الهندسية</p>
                <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-xs">
                  <div className="flex justify-between gap-2 border-b border-[#F1EEE8] pb-2">
                    <dt className="text-[#6B6760]">القياس</dt>
                    <dd className="font-mono font-semibold">{product.dimensions}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[#F1EEE8] pb-2">
                    <dt className="text-[#6B6760]">المنشأ</dt>
                    <dd className="font-semibold">{product.origin}</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[#F1EEE8] pb-2">
                    <dt className="text-[#6B6760]">تغطية الكارتون</dt>
                    <dd className="font-mono font-semibold">{product.sqmPerCarton} م²</dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-[#F1EEE8] pb-2">
                    <dt className="text-[#6B6760]">القطع / كارتون</dt>
                    <dd className="font-mono font-semibold">{product.piecesPerCarton}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">اللون والتشطيب</dt>
                    <dd className="font-semibold">{[product.color, product.finish].filter(Boolean).join(' · ') || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-[#6B6760]">الاستخدام</dt>
                    <dd className="font-semibold">{product.usage || 'أرضيات وجدران'}</dd>
                  </div>
                </dl>
              </div>
            </motion.div>

            {/* Instant Calculator & Order Card */}
            <motion.div
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6"
            >
              <div className="rounded-3xl border border-[#E7E3DA] bg-white p-6 shadow-md sm:p-8">
                <p className="text-xs font-medium text-[#6B6760]">
                  {product.brand} · {AVAILABILITY_LABELS[product.availability]}
                </p>
                <h1 className="mt-2 font-display text-3xl font-bold leading-snug sm:text-4xl">
                  {product.name}
                </h1>
                <p className="mt-1 font-mono text-xs text-[#6B6760]" dir="ltr">
                  SKU: {product.sku} · BARCODE: {product.barcode}
                </p>

                {hasValidPrice && activePricing ? (
                  <div className="mt-5 flex flex-wrap items-baseline gap-6 rounded-2xl bg-[#FAF9F6] px-5 py-4">
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر المتر المربع</span>
                      <span className="font-mono text-2xl font-bold tabular-nums">
                        {formatCurrencyAmount(activePricing.pricePerMeter, settings.currency)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر الكارتون</span>
                      <span className="font-mono text-xl font-semibold tabular-nums text-[#4A4741]">
                        {formatCurrencyAmount(activePricing.pricePerCarton, settings.currency)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">سعر القطعة الواحدة</span>
                      <span className="font-mono text-xl font-semibold tabular-nums text-[#3D483F]">
                        {formatCurrencyAmount(
                          activePricing.pricePerPiece > 0
                            ? activePricing.pricePerPiece
                            : product.piecesPerCarton > 0
                            ? Math.round(activePricing.pricePerCarton / product.piecesPerCarton)
                            : 0,
                          settings.currency
                        )}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 rounded-2xl bg-[#FAF9F6] px-5 py-3.5 text-xs leading-relaxed text-[#4A4741]">
                    الأسعار غير معروضة حالياً على هذه الصفحة — يمكنك إرسال طلبك مباشرة أو الاستفسار عبر واتساب.
                  </div>
                )}

                {product.description && (
                  <p className="mt-4 text-sm leading-relaxed text-[#4A4741]">{product.description}</p>
                )}

                {/* Calculator */}
                <div className="mt-6 rounded-2xl border border-[#E7E3DA] bg-[#FAF9F6] p-4">
                  <p className="text-xs font-semibold">احسب الكمية المطلوبة بدقة</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {allowedUnits.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSaleUnit(u)}
                        className={`rounded-xl px-4 py-2 text-xs font-medium transition ${
                          saleUnit === u
                            ? 'bg-[var(--store-accent,#1E1D1B)] text-white shadow-sm'
                            : 'border border-[#D8D3C9] bg-white text-[#4A4741] hover:bg-[#F3F1EC]'
                        }`}
                      >
                        {SALE_UNIT_LABELS[u]}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <label className="text-xs text-[#6B6760]">الكمية:</label>
                    <input
                      type="number"
                      min={1}
                      step={saleUnit === 'sqm' ? 0.5 : 1}
                      placeholder="الكمية"
                      value={numInputValue(quantity)}
                      onChange={(e) => setQuantity(Math.max(0, parseNumInput(e.target.value)))}
                      className="w-28 rounded-xl border border-[#D4D0C8] bg-white px-3 py-2 font-mono text-sm font-semibold"
                    />
                    <span className="text-xs text-[#6B6760]">{SALE_UNIT_LABELS[saleUnit]}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#E2DFD9] pt-3 text-center text-xs">
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">كارتون</span>
                      <span className="font-mono text-base font-bold tabular-nums">{calc.cartons}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">المساحة</span>
                      <span className="font-mono text-base font-bold tabular-nums">{calc.sqm} م²</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#6B6760]">القطع</span>
                      <span className="font-mono text-base font-bold tabular-nums">{calc.pieces}</span>
                    </div>
                  </div>
                  {hasValidPrice && (
                    <div className="mt-3 flex items-center justify-between border-t border-[#E2DFD9] pt-3 text-sm font-bold">
                      <span>الإجمالي التقديري</span>
                      <span className="font-mono text-lg tabular-nums">
                        {formatCurrencyAmount(calc.subtotal, settings.currency)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Instant Order Form (always accessible from external QR scan!) */}
                <form onSubmit={handleDirectOrder} className="mt-6 space-y-3 border-t border-[#E7E3DA] pt-6">
                  <h2 className="flex items-center gap-2 font-display text-xl font-bold">
                    <ShoppingBag className="h-5 w-5" />
                    اطلب هذا المنتج الآن
                  </h2>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      required
                      placeholder="الاسم الكامل *"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2.5 text-sm focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                    />
                    <input
                      required
                      placeholder="رقم الهاتف *"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      dir="ltr"
                      className="rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2.5 font-mono text-sm focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={governorate}
                      onChange={(e) => setGovernorate(e.target.value)}
                      className="rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2.5 text-sm focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                    >
                      {IRAQI_GOVERNORATES.map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                    <input
                      placeholder="العنوان / المنطقة"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2.5 text-sm focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod('delivery')}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium transition ${
                        deliveryMethod === 'delivery'
                          ? 'border-[#1E1D1B] bg-[#1E1D1B] text-white'
                          : 'border-[#D8D3C9] bg-white text-[#4A4741]'
                      }`}
                    >
                      <Truck className="h-3.5 w-3.5" /> توصيل للموقع
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod('pickup')}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium transition ${
                        deliveryMethod === 'pickup'
                          ? 'border-[#1E1D1B] bg-[#1E1D1B] text-white'
                          : 'border-[#D8D3C9] bg-white text-[#4A4741]'
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" /> استلام من المعرض
                    </button>
                  </div>

                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    className="w-full rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2.5 text-xs"
                  >
                    <option value="cash_on_delivery">الدفع عند الاستلام</option>
                    <option value="showroom_cash">نقداً في المعرض</option>
                    <option value="bank_transfer">تحويل مصرفي / زين كاش</option>
                  </select>

                  <textarea
                    rows={2}
                    placeholder="ملاحظات إضافية (اختياري)"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-xl border border-[#D4D0C8] bg-[#FAF9F6] px-3.5 py-2 text-sm focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                  />

                  {orderErr && (
                    <p className="rounded-xl bg-red-50 px-3.5 py-2 text-xs text-red-700">{orderErr}</p>
                  )}

                  <div className="flex flex-wrap gap-3 pt-1">
                    <motion.button
                      whileHover={{ y: -2, scale: 1.01 }}
                      whileTap={{ scale: 0.97 }}
                      type="submit"
                      disabled={submitting || !settings.ordersEnabled}
                      className="btn-shimmer flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--store-accent,#1E1D1B)] px-6 py-3.5 text-sm font-semibold text-white shadow-md transition hover:shadow-lg disabled:opacity-45"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {submitting ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإرسال الطلب'}
                    </motion.button>
                    {(!hasValidPrice || settings.allowWhatsAppWhenPricesShown !== false) && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 rounded-xl border border-[#1E1D1B] bg-white px-5 py-3.5 text-sm font-medium text-[#171717] transition hover:bg-[#F3F1EC]"
                      >
                        <MessageCircle className="h-4 w-4" /> واتساب
                      </a>
                    )}
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </main>
    </div>
  );
}
