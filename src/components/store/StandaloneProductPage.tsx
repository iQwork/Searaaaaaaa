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
  SALE_UNIT_LABELS,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';
import { QuantityStepper } from './QuantityStepper';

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
  const [activeTab, setActiveTab] = useState<'specs' | 'description'>('specs');
  const [saleUnit, setSaleUnit] = useState<SaleUnit>('carton');
  const [quantity, setQuantity] = useState<number>(1);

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
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] text-sm text-[#667085]">
        جارٍ تحميل تفاصيل المنتج...
      </div>
    );
  }

  if (!product || !calc) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F9FAFB] px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E4E7EC] bg-white text-[#667085]">
          <Package className="h-8 w-8" strokeWidth={1.5} />
        </div>
        <h1 className="mt-4 font-display text-2xl font-bold text-[#101828]">المنتج غير متوفر حالياً</h1>
        <p className="mt-2 max-w-sm text-sm text-[#667085]">
          ربما تم إيقاف عرض هذا المنتج أو تغير رمزه. يمكنك تصفح باقي تشكيلة المعرض.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="mt-6 h-11 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white transition hover:bg-[#3641F5]"
        >
          الانتقال إلى المتجر الرئيسي
        </button>
      </div>
    );
  }

  const images = product.imageUrls.length > 0 ? product.imageUrls : [''];
  const allowedUnits = product.saleUnits?.length ? product.saleUnits : (['carton', 'sqm', 'piece'] as SaleUnit[]);
  const whatsappUrl = buildWhatsAppInquiryUrl(activeWhatsapp, product, isBranchMode && branch ? branch.name : undefined);
  const piecePrice =
    hasValidPrice && activePricing
      ? activePricing.pricePerPiece > 0
        ? activePricing.pricePerPiece
        : product.piecesPerCarton > 0
        ? Math.round(activePricing.pricePerCarton / product.piecesPerCarton)
        : 0
      : 0;

  return (
    <div className="min-h-screen bg-[#F9FAFB] text-[#101828]">
      {/* Minimal focused top bar */}
      <header className="sticky top-0 z-30 border-b border-[#E4E7EC] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {settings.logoUrl && (
              <SafeImage src={settings.logoUrl} alt={settings.storeName} className="h-8 w-8 object-contain" />
            )}
            <span className="font-display text-xl font-bold text-[#101828]">
              {isBranchMode && branch
                ? branch.storefrontTitle?.trim() || branch.name
                : settings.storeName}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(isBranchMode && branch ? `/branch/${branch.slug}` : '/')}
            className="flex h-10 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-4 text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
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
            className="mx-auto max-w-lg rounded-2xl border border-[#E4E7EC] bg-white p-8 text-center shadow-[0_4px_8px_-2px_rgba(16,24,40,0.08)] sm:p-10"
          >
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#ECFDF3] text-[#12B76A]">
              <CheckCircle2 className="h-9 w-9" strokeWidth={1.75} />
            </div>
            <h1 className="mt-4 font-display text-2xl font-bold text-[#101828]">تم استلام طلبك بنجاح</h1>
            <p className="mt-2 text-sm text-[#667085]">
              سيتم التواصل معك على الرقم{' '}
              <span className="font-mono font-semibold text-[#101828]" dir="ltr">
                {phone}
              </span>{' '}
              لتأكيد التجهيز والتوصيل.
            </p>
            <div className="mt-6 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] px-6 py-4">
              <p className="text-xs text-[#667085]">رقم الطلب المرجعي</p>
              <p className="mt-1 font-mono text-2xl font-bold tracking-wider text-[#101828]" dir="ltr">
                {confirmedOrder}
              </p>
            </div>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={() => setConfirmedOrder('')}
                className="h-11 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white transition hover:bg-[#3641F5]"
              >
                طلب كمية إضافية
              </button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-6 text-sm font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
              >
                <MessageCircle className="h-4 w-4 text-[#12B76A]" /> متابعة عبر واتساب
              </a>
            </div>
          </motion.div>
        ) : (
          <div className="rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.05)] sm:p-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-10">
              {/* Gallery */}
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-3"
              >
                <div className="aspect-square w-full overflow-hidden rounded-2xl border border-[#E4E7EC] bg-[#F2F4F7]">
                  <SafeImage
                    src={images[Math.min(imgIdx, images.length - 1)]}
                    alt={product.name}
                    className="h-full w-full object-cover"
                  />
                </div>

                {images.length > 1 && (
                  <div className="grid grid-cols-4 gap-3">
                    {images.map((url, idx) => (
                      <button
                        key={`${url}_${idx}`}
                        type="button"
                        onClick={() => setImgIdx(idx)}
                        className={`aspect-square overflow-hidden rounded-xl border bg-[#F2F4F7] transition ${
                          idx === imgIdx
                            ? 'border-[#465FFF] ring-2 ring-[#ECF3FF]'
                            : 'border-[#E4E7EC] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <SafeImage
                          src={url}
                          alt={`${product.name} ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* 3-Column Trust Strip */}
                <div className="grid grid-cols-3 gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4 text-center">
                  <div className="flex flex-col items-center gap-1.5">
                    <Truck className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">توصيل للمحافظات</span>
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <Package className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">حساب دقيق بالمتر</span>
                  </div>
                  <div className="flex flex-col items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-[#465FFF]" />
                    <span className="text-[11px] font-medium text-[#475467]">ضمان الجودة</span>
                  </div>
                </div>
              </motion.div>

              {/* Calculator & Direct Order Column */}
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
                className="flex flex-col"
              >
                <p className="text-xs font-medium text-[#667085]">
                  {product.brand || product.origin}
                  <span className="mx-1.5 text-[#D0D5DD]">·</span>
                  <span className="text-[#027A48]">{AVAILABILITY_LABELS[product.availability]}</span>
                </p>
                <h1 className="mt-2 font-display text-2xl font-bold leading-snug text-[#101828] sm:text-3xl">
                  {product.name}
                </h1>
                <p className="mt-1 font-mono text-xs text-[#667085]" dir="ltr">
                  SKU: {product.sku} · BARCODE: {product.barcode}
                </p>

                {hasValidPrice && activePricing ? (
                  <div className="mt-5 grid grid-cols-3 gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                    <div>
                      <span className="block text-[11px] text-[#667085]">سعر المتر</span>
                      <span className="mt-0.5 block font-mono text-lg font-bold tabular-nums text-[#101828] sm:text-xl">
                        {formatCurrencyAmount(activePricing.pricePerMeter, settings.currency)}
                      </span>
                    </div>
                    <div className="border-r border-[#E4E7EC] pr-3">
                      <span className="block text-[11px] text-[#667085]">سعر الكارتون</span>
                      <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-[#344054] sm:text-lg">
                        {formatCurrencyAmount(activePricing.pricePerCarton, settings.currency)}
                      </span>
                    </div>
                    <div className="border-r border-[#E4E7EC] pr-3">
                      <span className="block text-[11px] text-[#667085]">سعر القطعة</span>
                      <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-[#344054] sm:text-lg">
                        {formatCurrencyAmount(piecePrice, settings.currency)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3 text-xs leading-relaxed text-[#475467]">
                    الأسعار غير معروضة حالياً على هذه الصفحة — يمكنك إرسال طلبك مباشرة أو الاستفسار عبر واتساب.
                  </div>
                )}

                {/* Unit chips & QuantityStepper */}
                <div className="mt-5 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#344054]">وحدة الطلب</span>
                    <span className="font-mono text-[11px] text-[#667085]">{product.sqmPerCarton} م² / كارتون</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {allowedUnits.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setSaleUnit(u)}
                        className={`h-9 min-w-[4.75rem] rounded-lg border px-3.5 text-xs font-semibold transition ${
                          saleUnit === u
                            ? 'border-[#465FFF] bg-[#ECF3FF] text-[#3641F5] ring-1 ring-[#465FFF]'
                            : 'border-[#D0D5DD] bg-white text-[#344054] hover:border-[#98A2B3]'
                        }`}
                      >
                        {SALE_UNIT_LABELS[u]}
                      </button>
                    ))}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-[#344054]">الكمية</span>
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
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">{calc.fullCartons}</span>
                    </div>
                    <div className="border-x border-[#F2F4F7]">
                      <span className="block text-[11px] text-[#667085]">قطع إضافية</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">{calc.loosePieces}</span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#667085]">المساحة الفعلية</span>
                      <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">{calc.sqm} م²</span>
                    </div>
                  </div>
                  <p className="mt-2.5 rounded-lg border border-[#C7D7FE] bg-[#EEF4FF] px-3 py-2 text-xs font-semibold text-[#1D2939]">
                    {calc.recommendationText}
                    <span className="mr-1.5 font-mono text-[11px] font-normal text-[#475467]">
                      ({calc.pieces} قطعة إجمالاً)
                    </span>
                  </p>

                  {hasValidPrice && (
                    <div className="mt-3 flex items-center justify-between border-t border-[#E4E7EC] pt-3">
                      <span className="text-xs font-medium text-[#475467]">الإجمالي التقديري</span>
                      <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                        {formatCurrencyAmount(calc.subtotal, settings.currency)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Instant Order Form */}
                <form onSubmit={handleDirectOrder} className="mt-6 space-y-3 border-t border-[#E4E7EC] pt-6">
                  <h2 className="flex items-center gap-2 text-base font-bold text-[#101828]">
                    <ShoppingBag className="h-4 w-4 text-[#465FFF]" />
                    اطلب هذا المنتج الآن
                  </h2>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      required
                      placeholder="الاسم الكامل *"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="h-10 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 text-sm text-[#101828] placeholder-[#667085] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                    />
                    <input
                      required
                      placeholder="رقم الهاتف *"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      dir="ltr"
                      className="h-10 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 font-mono text-sm text-[#101828] placeholder-[#667085] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={governorate}
                      onChange={(e) => setGovernorate(e.target.value)}
                      className="h-10 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 text-sm text-[#101828] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                    >
                      {IRAQI_GOVERNORATES.map((g) => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                    <input
                      placeholder="العنوان / المنطقة"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="h-10 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 text-sm text-[#101828] placeholder-[#667085] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod('delivery')}
                      className={`flex h-10 items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition ${
                        deliveryMethod === 'delivery'
                          ? 'border-[#465FFF] bg-[#ECF3FF] text-[#3641F5] ring-1 ring-[#465FFF]'
                          : 'border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F9FAFB]'
                      }`}
                    >
                      <Truck className="h-3.5 w-3.5" /> توصيل للموقع
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryMethod('pickup')}
                      className={`flex h-10 items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition ${
                        deliveryMethod === 'pickup'
                          ? 'border-[#465FFF] bg-[#ECF3FF] text-[#3641F5] ring-1 ring-[#465FFF]'
                          : 'border-[#D0D5DD] bg-white text-[#344054] hover:bg-[#F9FAFB]'
                      }`}
                    >
                      <MapPin className="h-3.5 w-3.5" /> استلام من المعرض
                    </button>
                  </div>

                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    className="h-10 w-full rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 text-xs font-medium text-[#344054] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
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
                    className="w-full rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#101828] placeholder-[#667085] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                  />

                  {orderErr && (
                    <p className="rounded-lg border border-[#FECDCA] bg-[#FEF3F2] px-3.5 py-2 text-xs font-medium text-[#B42318]">
                      {orderErr}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={submitting || !settings.ordersEnabled}
                      className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5] disabled:opacity-45"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {submitting ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإرسال الطلب'}
                    </button>
                    {(!hasValidPrice || settings.allowWhatsAppWhenPricesShown !== false) && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-12 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-5 text-sm font-semibold text-[#344054] transition hover:border-[#465FFF] hover:bg-[#ECF3FF] hover:text-[#465FFF]"
                      >
                        <MessageCircle className="h-4 w-4" /> واتساب
                      </a>
                    )}
                  </div>
                </form>
              </motion.div>
            </div>

            {/* Bottom Underline Tabs */}
            <div className="mt-10 border-t border-[#E4E7EC] pt-2">
              <div className="flex gap-6 border-b border-[#E4E7EC]">
                {[
                  { id: 'specs' as const, label: 'المواصفات الهندسية' },
                  { id: 'description' as const, label: 'وصف المنتج' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`border-b-2 py-3 text-sm font-semibold transition ${
                      activeTab === tab.id
                        ? 'border-[#465FFF] text-[#465FFF]'
                        : 'border-transparent text-[#667085] hover:text-[#101828]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="pt-5">
                {activeTab === 'specs' ? (
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      { label: 'القياس', value: product.dimensions, mono: true },
                      { label: 'المنشأ', value: product.origin },
                      { label: 'تغطية الكارتون', value: `${product.sqmPerCarton} م²`, mono: true },
                      { label: 'القطع / كارتون', value: String(product.piecesPerCarton), mono: true },
                      { label: 'اللون والتشطيب', value: [product.color, product.finish].filter(Boolean).join(' · ') || '—' },
                      { label: 'الاستخدام', value: product.usage || 'أرضيات وجدران' },
                    ].map((spec) => (
                      <div
                        key={spec.label}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] px-3.5 py-2.5 text-xs"
                      >
                        <dt className="text-[#667085]">{spec.label}</dt>
                        <dd className={`font-semibold text-[#101828] ${spec.mono ? 'font-mono tabular-nums' : ''}`}>
                          {spec.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="max-w-3xl text-sm leading-relaxed text-[#475467]">
                    {product.description ||
                      `بلاط ${product.name} بقياس ${product.dimensions} من منشأ ${product.origin}. يغطي الكارتون الواحد مساحة ${product.sqmPerCarton} م².`}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
