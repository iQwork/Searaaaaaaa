import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  MessageCircle,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import type { CartItem, OrderLineItem } from '../../types/commerce';
import {
  calculateCeramicQuantity,
  formatCurrencyAmount,
  generateOrderNumber,
  IRAQI_GOVERNORATES,
  SALE_UNIT_LABELS,
  sanitizeDocId,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';

interface CartAndCheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  cart: CartItem[];
  onUpdateQty: (productId: string, saleUnit: CartItem['saleUnit'], qty: number) => void;
  onRemove: (productId: string, saleUnit: CartItem['saleUnit']) => void;
  onClear: () => void;
  sourceType: 'main_store' | 'branch';
  branchId: string;
  branchName?: string;
  showPrices: boolean;
  currency?: string;
  ordersEnabled: boolean;
  deliveryFee?: number;
  freeDeliveryThreshold?: number;
  whatsappNumber?: string;
}

function buildOrderWhatsAppHref(rawNumber: string | undefined, orderNumber: string): string {
  const digits = (rawNumber || '07737734961').replace(/\D/g, '');
  const phone = digits.startsWith('964') ? digits : `964${digits.replace(/^0/, '')}`;
  const text = encodeURIComponent(`مرحباً، أود تأكيد طلبي رقم: ${orderNumber}`);
  return `https://wa.me/${phone}?text=${text}`;
}

export function CartAndCheckoutDrawer({
  open,
  onClose,
  cart,
  onUpdateQty,
  onRemove,
  onClear,
  sourceType,
  branchId,
  branchName,
  showPrices,
  currency = 'IQD',
  ordersEnabled,
  deliveryFee = 0,
  freeDeliveryThreshold = 0,
  whatsappNumber,
}: CartAndCheckoutDrawerProps) {
  const [step, setStep] = useState<'cart' | 'checkout' | 'done'>(
    sourceType === 'branch' && !showPrices ? 'checkout' : 'cart'
  );
  const [confirmedOrderNumber, setConfirmedOrderNumber] = useState('');
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Order form fields
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [governorate, setGovernorate] = useState<string>(IRAQI_GOVERNORATES[0]);
  const [district, setDistrict] = useState('');
  const [area, setArea] = useState('');
  const [address, setAddress] = useState('');
  const [mapLocation, setMapLocation] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'delivery' | 'pickup'>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<'cash_on_delivery' | 'bank_transfer' | 'showroom_cash'>('cash_on_delivery');
  const [discountCode, setDiscountCode] = useState('');
  const [discountAmount, setDiscountAmount] = useState(0);
  const [discountMsg, setDiscountMsg] = useState('');
  const [notes, setNotes] = useState('');

  // Keep drawer synchronized when prices visibility toggles live
  useEffect(() => {
    if (!showPrices) {
      setDiscountAmount(0);
      setDiscountMsg('');
      if (sourceType === 'branch' && step === 'cart') {
        setStep('checkout');
      }
    }
  }, [showPrices, sourceType, step]);

  const computedItems = useMemo<OrderLineItem[]>(() => {
    return cart.map((item) => {
      const hasItemPrice = showPrices && item.pricing && item.pricing.pricePerMeter > 0;
      const c = calculateCeramicQuantity(
        item.product,
        hasItemPrice ? item.pricing : null,
        item.saleUnit,
        item.quantity
      );
      return {
        productId: item.product.id,
        name: item.product.name,
        sku: item.product.sku,
        dimensions: item.product.dimensions,
        saleUnit: item.saleUnit,
        requestedQty: item.quantity,
        cartons: c.cartons,
        sqm: c.sqm,
        pieces: c.pieces,
        unitPrice: hasItemPrice ? c.unitPrice : 0,
        lineTotal: hasItemPrice ? c.subtotal : 0,
      };
    });
  }, [cart, showPrices]);

  const subtotal = useMemo(
    () => (showPrices ? computedItems.reduce((s, i) => s + i.lineTotal, 0) : 0),
    [computedItems, showPrices]
  );

  const effectiveDeliveryFee = useMemo(() => {
    if (!showPrices || deliveryMethod !== 'delivery' || deliveryFee <= 0 || subtotal <= 0) return 0;
    if (freeDeliveryThreshold > 0 && subtotal >= freeDeliveryThreshold) return 0;
    return deliveryFee;
  }, [showPrices, deliveryMethod, deliveryFee, freeDeliveryThreshold, subtotal]);

  const finalTotal = Math.max(0, subtotal - discountAmount);

  const handleApplyPromo = async () => {
    if (!showPrices || sourceType !== 'main_store') return;
    const code = sanitizeDocId(discountCode, '').toUpperCase();
    if (!code) return;
    setDiscountMsg('');
    try {
      const snap = await getDoc(doc(db, 'discounts', code));
      if (!snap.exists() || snap.data()?.isActive !== true) {
        setDiscountAmount(0);
        setDiscountMsg('رمز الخصم غير صالح أو منتهي.');
        return;
      }
      const d = snap.data();
      const val = Number(d.value || 0);
      const calcDisc = d.type === 'percent' ? Math.round((subtotal * val) / 100) : val;
      setDiscountAmount(Math.min(subtotal, Math.max(0, calcDisc)));
      setDiscountMsg(`تم تطبيق الخصم: ${formatCurrencyAmount(calcDisc, currency)}`);
    } catch {
      setDiscountMsg('رمز الخصم غير متاح.');
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!ordersEnabled) {
      setErrorMsg('استقبال الطلبات متوقف مؤقتاً.');
      return;
    }
    if (computedItems.length === 0) {
      setErrorMsg('لا توجد منتجات في الطلب.');
      return;
    }
    if (customerName.trim().length < 2) {
      setErrorMsg('يرجى إدخال الاسم الكامل.');
      return;
    }
    if (phone.trim().length < 6) {
      setErrorMsg('يرجى إدخال رقم هاتف صحيح.');
      return;
    }

    setSubmitting(true);
    try {
      const orderNumber = generateOrderNumber();
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const isBranch = sourceType === 'branch';

      const deliveryNote =
        effectiveDeliveryFee > 0
          ? `[أجور توصيل تقديرية: ${formatCurrencyAmount(effectiveDeliveryFee, currency)}]`
          : '';
      const combinedNotes = [notes.trim(), deliveryNote].filter(Boolean).join(' ').slice(0, 600);

      await setDoc(doc(db, 'orders', orderId), {
        orderNumber,
        sourceType,
        branchId: isBranch ? branchId : 'main_store',
        customerName: customerName.trim().slice(0, 120),
        phone: phone.trim().slice(0, 32),
        altPhone: altPhone.trim().slice(0, 32),
        governorate,
        district: district.trim().slice(0, 80),
        area: area.trim().slice(0, 120),
        address: address.trim().slice(0, 300),
        mapLocation: mapLocation.trim().slice(0, 400),
        deliveryMethod,
        paymentMethod,
        discountCode: isBranch ? '' : discountCode.trim().slice(0, 40),
        discountAmount: isBranch ? 0 : discountAmount,
        subtotal: showPrices ? subtotal : 0,
        finalTotal: showPrices ? finalTotal : 0,
        hasPriceSnapshot: showPrices && subtotal > 0,
        notes: combinedNotes,
        status: 'pending',
        inventoryDeducted: false,
        itemsSummary: computedItems,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setConfirmedOrderNumber(orderNumber);
      onClear();
      setStep('done');
    } catch (err) {
      console.error('Order submit error:', err);
      setErrorMsg('تعذر تسجيل الطلب حالياً. تحقق من صحة البيانات وحاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setStep(sourceType === 'branch' && !showPrices ? 'checkout' : 'cart');
    setErrorMsg('');
    setCopiedOrderNo(false);
    onClose();
  };

  const handleCopyOrderNumber = async () => {
    try {
      await navigator.clipboard.writeText(confirmedOrderNumber);
      setCopiedOrderNo(true);
      setTimeout(() => setCopiedOrderNo(false), 1800);
    } catch {
      setCopiedOrderNo(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-50 flex justify-start bg-[#0F0E0C]/65 backdrop-blur-md"
          onClick={resetAndClose}
        >
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-lg flex-col bg-[#FAF9F6] text-[#171717] shadow-[0_0_80px_rgba(0,0,0,0.35)]"
          >
            {/* Header + Interactive Step Bar */}
            <div className="border-b border-[#E2DFD9] bg-white px-6 py-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-2xl font-bold">
                    {step === 'done'
                      ? 'تم استلام طلبك'
                      : step === 'checkout'
                      ? sourceType === 'branch'
                        ? `طلب عبر ${branchName || 'الفرع'}`
                        : 'إتمام الطلب'
                      : 'سلة المشتريات'}
                  </h2>
                  <p className="text-xs text-[#6B6760]">
                    {sourceType === 'branch' && !showPrices
                      ? 'طلب مباشر بدون عرض أسعار'
                      : `${cart.length} صنف مختار`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetAndClose}
                  aria-label="إغلاق"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F0EC] text-[#4A4741] transition hover:bg-[#1E1D1B] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {step !== 'done' && (
                <div className="mt-4 flex items-center gap-2 text-[11px] font-medium">
                  <div
                    className={`flex-1 rounded-full py-1 text-center transition ${
                      step === 'cart'
                        ? 'bg-[var(--store-accent,#1E1D1B)] text-white'
                        : 'bg-[#EDEBE5] text-[#6B6760]'
                    }`}
                  >
                    1. الأصناف
                  </div>
                  <div
                    className={`flex-1 rounded-full py-1 text-center transition ${
                      step === 'checkout'
                        ? 'bg-[var(--store-accent,#1E1D1B)] text-white'
                        : 'bg-[#EDEBE5] text-[#6B6760]'
                    }`}
                  >
                    2. بيانات التوصيل والتأكيد
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              <AnimatePresence mode="wait">
                {step === 'done' && (
                  <motion.div
                    key="step-done"
                    initial={{ opacity: 0, scale: 0.96, y: 12 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                    className="flex flex-col items-center py-10 text-center"
                  >
                    <motion.div
                      initial={{ scale: 0.5, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                      className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"
                    >
                      <CheckCircle2 className="h-9 w-9" strokeWidth={1.75} />
                    </motion.div>
                    <h3 className="mt-4 font-display text-3xl font-bold">شكراً لتواصلك معنا</h3>
                    <p className="mt-2 max-w-xs text-sm leading-relaxed text-[#6B6760]">
                      تم تسجيل طلبك بنجاح وحفظه للمراجعة. لن يتم خصم المخزون إلا بعد تأكيد الطلب من الإدارة.
                    </p>

                    <div className="mt-6 w-full rounded-2xl border border-[#E2DFD9] bg-white p-5 shadow-sm">
                      <span className="block text-xs text-[#6B6760]">رقم الطلب المرجعي</span>
                      <div className="mt-2 flex items-center justify-center gap-2">
                        <span className="font-mono text-2xl font-bold tracking-wider" dir="ltr">
                          {confirmedOrderNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyOrderNumber()}
                          title="نسخ رقم الطلب"
                          className="rounded-lg border border-[#D4D0C8] p-1.5 text-[#4A4741] transition hover:bg-[#F2F0EC]"
                        >
                          {copiedOrderNo ? <Check className="h-4 w-4 text-emerald-700" /> : <Copy className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="mt-6 flex w-full flex-col gap-2.5">
                      <a
                        href={buildOrderWhatsAppHref(whatsappNumber, confirmedOrderNumber)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-3 text-sm font-medium text-white transition hover:bg-emerald-800"
                      >
                        <MessageCircle className="h-4 w-4" />
                        إرسال رقم الطلب عبر واتساب لتسريع التأكيد
                      </a>
                      <button
                        type="button"
                        onClick={resetAndClose}
                        className="w-full rounded-xl bg-[#1E1D1B] py-3 text-sm font-medium text-white transition hover:bg-[#35332E]"
                      >
                        العودة إلى المعرض
                      </button>
                    </div>
                  </motion.div>
                )}

                {step === 'cart' && (
                  <motion.div
                    key="step-cart"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.25 }}
                  >
                    {cart.length === 0 ? (
                      <div className="flex flex-col items-center py-20 text-center">
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EDEBE5] text-[#6B6760]">
                          <ShoppingBag className="h-6 w-6" />
                        </div>
                        <p className="mt-4 text-sm font-medium text-[#171717]">السلة فارغة حالياً</p>
                        <p className="mt-1 text-xs text-[#6B6760]">اختر منتجات من المعرض للبدء بحساب الكمية والطلب.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {cart.map((item, idx) => {
                          const c = calculateCeramicQuantity(
                            item.product,
                            showPrices ? item.pricing : null,
                            item.saleUnit,
                            item.quantity
                          );
                          return (
                            <motion.div
                              layout
                              key={`${item.product.id}_${item.saleUnit}_${idx}`}
                              className="flex gap-3.5 rounded-xl border border-[#E2DFD9] bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                            >
                              <SafeImage
                                src={item.product.imageUrls[0]}
                                alt={item.product.name}
                                className="h-20 w-20 shrink-0 rounded-lg object-cover"
                              />
                              <div className="min-w-0 flex-1">
                                <h4 className="truncate text-sm font-semibold">{item.product.name}</h4>
                                <p className="mt-0.5 text-[11px] text-[#6B6760]">
                                  {item.product.dimensions} · {c.cartons} كارتون · {c.sqm} م²
                                </p>
                                {showPrices && item.pricing && item.pricing.pricePerMeter > 0 && (
                                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-[#171717]">
                                    {formatCurrencyAmount(c.subtotal, currency)}
                                  </p>
                                )}
                                <div className="mt-2.5 flex items-center justify-between">
                                  <div className="flex items-center overflow-hidden rounded-lg border border-[#D4D0C8] bg-[#FAF9F6]">
                                    <button
                                      type="button"
                                      onClick={() => onUpdateQty(item.product.id, item.saleUnit, item.quantity - 1)}
                                      className="px-2.5 py-1 hover:bg-[#E5E2DC]"
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </button>
                                    <span className="px-3 font-mono text-xs font-medium tabular-nums">
                                      {item.quantity} {SALE_UNIT_LABELS[item.saleUnit]}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onUpdateQty(item.product.id, item.saleUnit, item.quantity + 1)}
                                      className="px-2.5 py-1 hover:bg-[#E5E2DC]"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => onRemove(item.product.id, item.saleUnit)}
                                    className="rounded-lg p-1.5 text-[#7B776F] transition hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                )}

                {step === 'checkout' && (
                  <motion.form
                    key="step-checkout"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.25 }}
                    id="ceramic-checkout-form"
                    onSubmit={handleSubmitOrder}
                    className="space-y-4"
                  >
                    {/* Compact items receipt */}
                    <div className="rounded-xl border border-[#E2DFD9] bg-white p-4 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <p className="font-semibold text-[#171717]">ملخص الأصناف ({computedItems.length})</p>
                      <ul className="mt-2.5 divide-y divide-[#F2F0EC] text-[#4A4741]">
                        {computedItems.map((it, i) => (
                          <li key={i} className="flex justify-between gap-2 py-1.5">
                            <span className="truncate">
                              {it.name} · {it.cartons} ك ({it.sqm} م²)
                            </span>
                            {showPrices && it.lineTotal > 0 && (
                              <span className="shrink-0 font-mono font-semibold tabular-nums">
                                {formatCurrencyAmount(it.lineTotal, currency)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Customer Contact */}
                    <div className="space-y-3 rounded-xl border border-[#E2DFD9] bg-white p-4">
                      <p className="text-xs font-semibold text-[#171717]">بيانات العميل</p>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">الاسم الكامل *</label>
                          <input
                            required
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            placeholder="الاسم الثلاثي"
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">رقم الهاتف *</label>
                          <input
                            required
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="07XXXXXXXXX"
                            dir="ltr"
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 font-mono text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">هاتف إضافي (اختياري)</label>
                          <input
                            value={altPhone}
                            onChange={(e) => setAltPhone(e.target.value)}
                            dir="ltr"
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 font-mono text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">المحافظة *</label>
                          <select
                            value={governorate}
                            onChange={(e) => setGovernorate(e.target.value)}
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          >
                            {IRAQI_GOVERNORATES.map((g) => (
                              <option key={g} value={g}>{g}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">القضاء</label>
                          <input
                            value={district}
                            onChange={(e) => setDistrict(e.target.value)}
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">المنطقة</label>
                          <input
                            value={area}
                            onChange={(e) => setArea(e.target.value)}
                            className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">العنوان التفصيلي</label>
                        <input
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="أقرب نقطة دالة أو رقم الشارع"
                          className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[#5B5750]">رابط الموقع الجغرافي (اختياري)</label>
                        <input
                          value={mapLocation}
                          onChange={(e) => setMapLocation(e.target.value)}
                          dir="ltr"
                          placeholder="https://maps.google.com/..."
                          className="w-full rounded-lg border border-[#D4D0C8] bg-[#FAF9F6] px-3 py-2 text-sm transition focus:border-[#1E1D1B] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Interactive Delivery Method Cards */}
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-[#171717]">طريقة الاستلام</p>
                      <div className="grid grid-cols-2 gap-2.5">
                        {[
                          { id: 'delivery' as const, label: 'توصيل للموقع', sub: effectiveDeliveryFee > 0 ? formatCurrencyAmount(effectiveDeliveryFee, currency) : 'حسب الاتفاق / مجاني', icon: Truck },
                          { id: 'pickup' as const, label: 'استلام من المعرض', sub: 'بدون أجور توصيل', icon: Building2 },
                        ].map((opt) => {
                          const Icon = opt.icon;
                          const active = deliveryMethod === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDeliveryMethod(opt.id)}
                              className={`flex flex-col items-start rounded-xl border p-3.5 text-right transition ${
                                active
                                  ? 'border-[#1E1D1B] bg-[#1E1D1B] text-white shadow-sm'
                                  : 'border-[#E2DFD9] bg-white text-[#171717] hover:border-[#1E1D1B]/40'
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                              <span className="mt-2 text-xs font-semibold">{opt.label}</span>
                              <span className={`mt-0.5 text-[10px] ${active ? 'text-[#D8D4CC]' : 'text-[#6B6760]'}`}>
                                {opt.sub}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Interactive Payment Method Cards */}
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-[#171717]">طريقة الدفع</p>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { id: 'cash_on_delivery' as const, label: 'عند الاستلام', icon: Banknote },
                          { id: 'showroom_cash' as const, label: 'في المعرض', icon: Building2 },
                          { id: 'bank_transfer' as const, label: 'تحويل / زين كاش', icon: CreditCard },
                        ].map((pm) => {
                          const Icon = pm.icon;
                          const active = paymentMethod === pm.id;
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => setPaymentMethod(pm.id)}
                              className={`flex flex-col items-center justify-center rounded-xl border px-2 py-3 text-center transition ${
                                active
                                  ? 'border-[#1E1D1B] bg-[#1E1D1B] text-white shadow-sm'
                                  : 'border-[#E2DFD9] bg-white text-[#171717] hover:border-[#1E1D1B]/40'
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                              <span className="mt-1.5 text-[11px] font-medium leading-tight">{pm.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {showPrices && sourceType === 'main_store' && (
                      <div>
                        <label className="mb-1 block text-xs font-medium">رمز الخصم (اختياري)</label>
                        <div className="flex gap-2">
                          <input
                            value={discountCode}
                            onChange={(e) => setDiscountCode(e.target.value)}
                            dir="ltr"
                            placeholder="CODE"
                            className="flex-1 rounded-lg border border-[#D4D0C8] bg-white px-3 py-2 font-mono text-sm uppercase focus:border-[#1E1D1B] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleApplyPromo()}
                            className="rounded-lg border border-[#1E1D1B] bg-white px-4 py-2 text-xs font-medium transition hover:bg-[#1E1D1B] hover:text-white"
                          >
                            تطبيق
                          </button>
                        </div>
                        {discountMsg && <p className="mt-1 text-xs text-emerald-700">{discountMsg}</p>}
                      </div>
                    )}

                    <div>
                      <label className="mb-1 block text-xs font-medium">ملاحظات إضافية</label>
                      <textarea
                        rows={2}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="موعد التوصيل المفضل أو أي تفاصيل للمهندس..."
                        className="w-full rounded-lg border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>

                    {errorMsg && (
                      <p className="rounded-xl bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">{errorMsg}</p>
                    )}
                  </motion.form>
                )}
              </AnimatePresence>
            </div>

            {step !== 'done' && (
              <div className="border-t border-[#E2DFD9] bg-white px-6 py-4 shadow-[0_-8px_24px_rgba(0,0,0,0.04)]">
                {showPrices && subtotal > 0 && (
                  <div className="mb-3 space-y-1 text-xs">
                    <div className="flex justify-between text-[#6B6760]">
                      <span>المجموع الفرعي</span>
                      <span className="font-mono tabular-nums">{formatCurrencyAmount(subtotal, currency)}</span>
                    </div>
                    {discountAmount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>الخصم</span>
                        <span className="font-mono tabular-nums">-{formatCurrencyAmount(discountAmount, currency)}</span>
                      </div>
                    )}
                    {effectiveDeliveryFee > 0 && (
                      <div className="flex justify-between text-[#6B6760]">
                        <span>أجور التوصيل التقديرية (خارج الفاتورة)</span>
                        <span className="font-mono tabular-nums">{formatCurrencyAmount(effectiveDeliveryFee, currency)}</span>
                      </div>
                    )}
                    {freeDeliveryThreshold > 0 && deliveryMethod === 'delivery' && subtotal >= freeDeliveryThreshold && (
                      <div className="flex justify-between text-emerald-700">
                        <span>التوصيل</span>
                        <span>مجاني</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-[#ECEAE4] pt-2 text-base font-bold text-[#171717]">
                      <span>الإجمالي النهائي</span>
                      <span className="font-mono tabular-nums">{formatCurrencyAmount(finalTotal, currency)}</span>
                    </div>
                  </div>
                )}

                {step === 'cart' ? (
                  <motion.button
                    whileTap={{ scale: 0.98 }}
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => setStep('checkout')}
                    className="w-full rounded-xl bg-[var(--store-accent,#1E1D1B)] py-3.5 text-sm font-medium text-white shadow-sm transition hover:opacity-92 disabled:opacity-40"
                  >
                    المتابعة لإتمام الطلب
                  </motion.button>
                ) : (
                  <div className="flex gap-2">
                    {(sourceType === 'main_store' || showPrices) && (
                      <button
                        type="button"
                        onClick={() => setStep('cart')}
                        className="rounded-xl border border-[#D4D0C8] px-4 py-3 text-xs font-medium hover:bg-[#F2F0EC]"
                      >
                        رجوع
                      </button>
                    )}
                    <motion.button
                      whileTap={{ scale: 0.98 }}
                      type="submit"
                      form="ceramic-checkout-form"
                      disabled={submitting || computedItems.length === 0}
                      className="flex-1 rounded-xl bg-[#1E1D1B] py-3.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#35332E] disabled:opacity-50"
                    >
                      {submitting ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإرسال الطلب'}
                    </motion.button>
                  </div>
                )}
              </div>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
