import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  MapPin,
  MessageCircle,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  User,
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
import { QuantityStepper } from './QuantityStepper';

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
  deliveryFeesByGovernorate?: Record<string, number>;
  whatsappNumber?: string;
}

type ViewMode = 'drawer' | 'full_cart' | 'checkout' | 'done';
type CheckoutStep = 1 | 2 | 3;

const PAYMENT_LABELS: Record<'cash_on_delivery' | 'showroom_cash' | 'bank_transfer', string> = {
  cash_on_delivery: 'الدفع عند الاستلام',
  showroom_cash: 'نقداً في المعرض',
  bank_transfer: 'تحويل مصرفي / زين كاش',
};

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
  deliveryFeesByGovernorate,
  whatsappNumber,
}: CartAndCheckoutDrawerProps) {
  const initialMode: ViewMode = sourceType === 'branch' && !showPrices ? 'checkout' : 'drawer';
  const [viewMode, setViewMode] = useState<ViewMode>(initialMode);
  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>(1);
  const [confirmedOrderNumber, setConfirmedOrderNumber] = useState('');
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const fullCartOverlayRef = useRef<HTMLDivElement>(null);
  const checkoutOverlayRef = useRef<HTMLDivElement>(null);

  // Order form fields (100% preserved from existing schema)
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
  const [discountOk, setDiscountOk] = useState(false);
  const [notes, setNotes] = useState('');

  // Keep view synchronized when prices visibility toggles live
  useEffect(() => {
    if (!showPrices) {
      setDiscountAmount(0);
      setDiscountMsg('');
      setDiscountOk(false);
      if (sourceType === 'branch' && (viewMode === 'drawer' || viewMode === 'full_cart')) {
        setViewMode('checkout');
      }
    }
  }, [showPrices, sourceType, viewMode]);

  // Lock body scroll while overlay is open
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Always start at the top when switching between cart views or checkout steps
  useEffect(() => {
    if (!open) return;
    if (viewMode === 'full_cart') {
      fullCartOverlayRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (viewMode === 'checkout') {
      checkoutOverlayRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [open, viewMode, checkoutStep]);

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

  const governorateDeliveryFee = useMemo(() => {
    const custom = deliveryFeesByGovernorate?.[governorate];
    if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) {
      return custom;
    }
    return Math.max(0, Number(deliveryFee || 0));
  }, [deliveryFeesByGovernorate, governorate, deliveryFee]);

  const effectiveDeliveryFee = useMemo(() => {
    if (deliveryMethod !== 'delivery') return 0;
    return governorateDeliveryFee;
  }, [deliveryMethod, governorateDeliveryFee]);

  const finalTotal = Math.max(0, subtotal - discountAmount);
  const grandTotalWithDelivery = finalTotal + (showPrices && subtotal > 0 ? effectiveDeliveryFee : 0);

  const handleApplyPromo = async () => {
    if (!showPrices || sourceType !== 'main_store') return;
    const code = sanitizeDocId(discountCode, '').toUpperCase();
    if (!code) return;
    setDiscountMsg('');
    setDiscountOk(false);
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
      setDiscountOk(true);
      setDiscountMsg(`تم تطبيق الخصم: ${formatCurrencyAmount(calcDisc, currency)}`);
    } catch {
      setDiscountMsg('رمز الخصم غير متاح.');
    }
  };

  const handleNextCheckoutStep = () => {
    setErrorMsg('');
    if (checkoutStep === 1) {
      if (customerName.trim().length < 2) {
        setErrorMsg('يرجى إدخال الاسم الكامل للمتابعة.');
        return;
      }
      if (phone.trim().length < 6) {
        setErrorMsg('يرجى إدخال رقم هاتف صحيح للمتابعة.');
        return;
      }
      setCheckoutStep(2);
      return;
    }
    if (checkoutStep === 2) {
      setCheckoutStep(3);
    }
  };

  const handleSubmitOrder = async () => {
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
      setCheckoutStep(1);
      setErrorMsg('يرجى إدخال الاسم الكامل.');
      return;
    }
    if (phone.trim().length < 6) {
      setCheckoutStep(1);
      setErrorMsg('يرجى إدخال رقم هاتف صحيح.');
      return;
    }

    setSubmitting(true);
    try {
      const orderNumber = generateOrderNumber();
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const isBranch = sourceType === 'branch';

      const deliveryNote =
        deliveryMethod === 'delivery'
          ? effectiveDeliveryFee > 0
            ? `[أجور التوصيل إلى ${governorate}: ${formatCurrencyAmount(effectiveDeliveryFee, currency)}]`
            : `[توصيل إلى ${governorate}]`
          : '[استلام من المعرض]';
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
      setCheckoutStep(1);
      setViewMode('done');
    } catch (err) {
      console.error('Order submit error:', err);
      setErrorMsg('تعذر تسجيل الطلب حالياً. تحقق من صحة البيانات وحاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setViewMode(sourceType === 'branch' && !showPrices ? 'checkout' : 'drawer');
    setCheckoutStep(1);
    setErrorMsg('');
    setCopiedOrderNo(false);
    setConfirmClear(false);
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

  const openCheckout = () => {
    setErrorMsg('');
    setCheckoutStep(1);
    setViewMode('checkout');
  };

  const inputClass =
    'h-11 w-full rounded-lg border border-[#D0D5DD] bg-white px-3.5 text-sm text-[#101828] placeholder-[#667085] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition focus:border-[#465FFF] focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]';

  const promoCard = showPrices && sourceType === 'main_store' && (
    <div className="space-y-2 border-b border-[#E4E7EC] pb-4">
      <label className="flex items-center gap-1.5 text-xs font-semibold text-[#344054]">
        <Tag className="h-3.5 w-3.5 text-[#465FFF]" />
        رمز الخصم (اختياري)
      </label>
      <div className="flex gap-2">
        <input
          value={discountCode}
          onChange={(e) => setDiscountCode(e.target.value)}
          dir="ltr"
          placeholder="CODE"
          className="h-10 flex-1 rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] px-3 font-mono text-sm uppercase text-[#101828] placeholder-[#667085] focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
        />
        <button
          type="button"
          onClick={() => void handleApplyPromo()}
          className="h-10 shrink-0 rounded-lg border border-[#D0D5DD] bg-white px-4 text-xs font-semibold text-[#344054] transition hover:border-[#465FFF] hover:bg-[#ECF3FF] hover:text-[#465FFF]"
        >
          تطبيق
        </button>
      </div>
      {discountMsg && (
        <p className={`text-xs font-medium ${discountOk ? 'text-[#027A48]' : 'text-[#B42318]'}`}>
          {discountMsg}
        </p>
      )}
    </div>
  );

  const summaryBreakdown = showPrices && subtotal > 0 && (
    <div className="space-y-2.5 text-sm">
      <div className="flex items-center justify-between text-[#475467]">
        <span>المجموع الفرعي</span>
        <span className="font-mono font-medium tabular-nums text-[#101828]">
          {formatCurrencyAmount(subtotal, currency)}
        </span>
      </div>
      {discountAmount > 0 && (
        <div className="flex items-center justify-between text-[#027A48]">
          <span>الخصم</span>
          <span className="font-mono font-semibold tabular-nums">
            -{formatCurrencyAmount(discountAmount, currency)}
          </span>
        </div>
      )}
      {deliveryMethod === 'delivery' && (
        <div className="flex items-center justify-between text-xs text-[#475467]">
          <span>أجور التوصيل ({governorate})</span>
          <span className="font-mono font-semibold tabular-nums text-[#101828]">
            {effectiveDeliveryFee > 0
              ? formatCurrencyAmount(effectiveDeliveryFee, currency)
              : 'مجاني / حسب الاتفاق'}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-[#E4E7EC] pt-3">
        <span className="text-base font-bold text-[#101828]">
          {effectiveDeliveryFee > 0 ? 'الإجمالي مع التوصيل' : 'الإجمالي النهائي'}
        </span>
        <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
          {formatCurrencyAmount(
            effectiveDeliveryFee > 0 ? grandTotalWithDelivery : finalTotal,
            currency
          )}
        </span>
      </div>
    </div>
  );

  const checkoutSteps = [
    { id: 1 as const, label: 'العميل والعنوان', icon: MapPin },
    { id: 2 as const, label: 'التوصيل والدفع', icon: Truck },
    { id: 3 as const, label: 'مراجعة وتأكيد', icon: CheckCircle2 },
  ];

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* 1. SLIDE-OVER CART DRAWER (CartDrawer.tsx DNA — RTL trailing left edge) */}
          {viewMode === 'drawer' && (
            <motion.div
              key="overlay-drawer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 z-50 flex justify-end bg-[#101828]/50 backdrop-blur-[2px]"
              onClick={resetAndClose}
            >
              <motion.aside
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full max-w-md flex-col border-r border-[#E4E7EC] bg-white text-[#101828] shadow-[0_20px_24px_-4px_rgba(16,24,40,0.14),0_8px_8px_-4px_rgba(16,24,40,0.06)]"
              >
                {/* Header */}
                <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#E4E7EC] px-6">
                  <div className="flex items-center gap-2.5">
                    <ShoppingBag className="h-5 w-5 text-[#101828]" />
                    <h2 className="text-base font-bold text-[#101828]">سلة المشتريات</h2>
                    {cart.length > 0 && (
                      <span className="font-mono text-xs font-medium text-[#667085] tabular-nums">
                        ({cart.length})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    aria-label="إغلاق السلة"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#475467] transition hover:bg-[#F9FAFB] hover:text-[#101828]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Items */}
                <div className="flex-1 overflow-y-auto px-6 py-4">
                  {cart.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#667085]">
                        <ShoppingBag className="h-7 w-7" strokeWidth={1.6} />
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-[#101828]">
                        السلة فارغة حالياً
                      </h3>
                      <p className="mt-1.5 max-w-[240px] text-xs leading-relaxed text-[#667085]">
                        أضف منتجات من المعرض لحساب الكمية بالكارتون والمتر المربع وإرسال طلبك.
                      </p>
                      <button
                        type="button"
                        onClick={resetAndClose}
                        className="mt-5 h-10 rounded-lg border border-[#D0D5DD] bg-white px-5 text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                      >
                        تصفح المنتجات
                      </button>
                    </div>
                  ) : (
                    <ul className="divide-y divide-[#F2F4F7]">
                      {cart.map((item, idx) => {
                        const c = calculateCeramicQuantity(
                          item.product,
                          showPrices ? item.pricing : null,
                          item.saleUnit,
                          item.quantity
                        );
                        return (
                          <li
                            key={`${item.product.id}_${item.saleUnit}_${idx}`}
                            className="flex gap-3.5 py-4 first:pt-1"
                          >
                            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#F2F4F7]">
                              <SafeImage
                                src={item.product.imageUrls[0]}
                                alt={item.product.name}
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col justify-between">
                              <div>
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="line-clamp-1 text-sm font-semibold text-[#101828]">
                                    {item.product.name}
                                  </h4>
                                  <button
                                    type="button"
                                    aria-label="حذف المنتج"
                                    onClick={() => onRemove(item.product.id, item.saleUnit)}
                                    className="shrink-0 rounded-md p-1 text-[#667085] transition hover:bg-[#FEF3F2] hover:text-[#D92D20]"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                                <p className="mt-0.5 text-[11px] text-[#667085]">
                                  {item.product.dimensions} · {c.breakdownShort} · {c.sqm} م²
                                </p>
                              </div>

                              <div className="mt-2.5 flex items-center justify-between gap-2">
                                <QuantityStepper
                                  size="sm"
                                  value={item.quantity}
                                  min={item.saleUnit === 'sqm' ? 0.1 : 1}
                                  step={item.saleUnit === 'sqm' ? 0.25 : 1}
                                  allowDecimal={item.saleUnit === 'sqm'}
                                  unitLabel={SALE_UNIT_LABELS[item.saleUnit]}
                                  allowZero
                                  onChange={(next) =>
                                    onUpdateQty(item.product.id, item.saleUnit, next)
                                  }
                                />
                                {showPrices && item.pricing && item.pricing.pricePerMeter > 0 && (
                                  <span className="font-mono text-sm font-bold tabular-nums text-[#101828]">
                                    {formatCurrencyAmount(c.subtotal, currency)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Footer */}
                {cart.length > 0 && (
                  <div className="shrink-0 space-y-3 border-t border-[#E4E7EC] bg-[#F9FAFB] px-6 py-5">
                    {showPrices && subtotal > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-[#475467]">المجموع الفرعي</span>
                        <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                          {formatCurrencyAmount(subtotal, currency)}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={openCheckout}
                      className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#465FFF] text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5]"
                    >
                      المتابعة لإتمام الطلب
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('full_cart')}
                      className="flex h-11 w-full items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                    >
                      عرض السلة الكاملة
                    </button>
                  </div>
                )}
              </motion.aside>
            </motion.div>
          )}

          {/* 2. FULL-PAGE CART VIEW (CartPage.tsx DNA) */}
          {viewMode === 'full_cart' && (
            <motion.div
              ref={fullCartOverlayRef}
              key="overlay-full-cart"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-0 z-50 overflow-y-auto bg-[#F9FAFB] text-[#101828]"
            >
              {/* Top Bar */}
              <header className="sticky top-0 z-20 border-b border-[#E4E7EC] bg-white/95 backdrop-blur-md">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setViewMode('drawer')}
                      className="flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      السلة الجانبية
                    </button>
                    <h2 className="text-base font-bold text-[#101828] sm:text-lg">
                      سلة المشتريات
                      {cart.length > 0 && (
                        <span className="mr-2 font-mono text-sm font-normal text-[#667085] tabular-nums">
                          ({cart.length} أصناف)
                        </span>
                      )}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-3 text-xs font-semibold text-[#475467] transition hover:bg-[#F9FAFB] hover:text-[#101828]"
                  >
                    <X className="h-4 w-4" />
                    <span className="hidden sm:inline">متابعة التسوق</span>
                  </button>
                </div>
              </header>

              <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
                {cart.length === 0 ? (
                  <div className="mx-auto max-w-md rounded-2xl border border-[#E4E7EC] bg-white px-6 py-16 text-center shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
                    <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#667085]">
                      <ShoppingBag className="h-7 w-7" strokeWidth={1.6} />
                    </div>
                    <h3 className="mt-4 text-lg font-bold text-[#101828]">سلتك فارغة</h3>
                    <p className="mt-1.5 text-sm text-[#667085]">
                      لم تقم بإضافة أي منتج بعد. تصفح التشكيلة لإضافة الأصناف المطلوبة.
                    </p>
                    <button
                      type="button"
                      onClick={resetAndClose}
                      className="mt-6 h-11 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white transition hover:bg-[#3641F5]"
                    >
                      العودة إلى المعرض
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
                    {/* Items List */}
                    <div className="space-y-4">
                      <div className="overflow-hidden rounded-2xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
                        <div className="flex items-center justify-between border-b border-[#E4E7EC] px-5 py-4">
                          <span className="text-sm font-bold text-[#101828]">الأصناف المختارة</span>
                          {!confirmClear ? (
                            <button
                              type="button"
                              onClick={() => setConfirmClear(true)}
                              className="text-xs font-medium text-[#667085] transition hover:text-[#D92D20]"
                            >
                              إفراغ السلة
                            </button>
                          ) : (
                            <div className="flex items-center gap-2 text-xs">
                              <span className="text-[#475467]">تأكيد الإفراغ؟</span>
                              <button
                                type="button"
                                onClick={() => {
                                  onClear();
                                  setConfirmClear(false);
                                }}
                                className="rounded-md bg-[#FEF3F2] px-2.5 py-1 font-semibold text-[#B42318] hover:bg-[#FEE4E2]"
                              >
                                نعم
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmClear(false)}
                                className="rounded-md border border-[#D0D5DD] px-2.5 py-1 font-medium text-[#344054]"
                              >
                                إلغاء
                              </button>
                            </div>
                          )}
                        </div>

                        <ul className="divide-y divide-[#F2F4F7]">
                          {cart.map((item, idx) => {
                            const c = calculateCeramicQuantity(
                              item.product,
                              showPrices ? item.pricing : null,
                              item.saleUnit,
                              item.quantity
                            );
                            return (
                              <li
                                key={`${item.product.id}_${item.saleUnit}_${idx}`}
                                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center"
                              >
                                <div className="flex flex-1 gap-4">
                                  <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-[#E4E7EC] bg-[#F2F4F7]">
                                    <SafeImage
                                      src={item.product.imageUrls[0]}
                                      alt={item.product.name}
                                      className="h-full w-full object-cover"
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[11px] font-medium text-[#667085]">
                                      {item.product.origin} · {item.product.dimensions}
                                    </p>
                                    <h4 className="mt-0.5 text-base font-semibold text-[#101828]">
                                      {item.product.name}
                                    </h4>
                                    <p className="mt-1 font-mono text-xs text-[#667085]">
                                      {c.breakdownShort} · {c.sqm} م² ({c.pieces} قطعة)
                                    </p>
                                    {showPrices && item.pricing && item.pricing.pricePerMeter > 0 && (
                                      <p className="mt-1 text-xs text-[#475467]">
                                        سعر الوحدة:{' '}
                                        <span className="font-mono font-medium tabular-nums text-[#101828]">
                                          {formatCurrencyAmount(c.unitPrice, currency)}
                                        </span>{' '}
                                        / {SALE_UNIT_LABELS[item.saleUnit]}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-4 border-t border-[#F2F4F7] pt-3 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                                  <QuantityStepper
                                    value={item.quantity}
                                    min={item.saleUnit === 'sqm' ? 0.1 : 1}
                                    step={item.saleUnit === 'sqm' ? 0.25 : 1}
                                    allowDecimal={item.saleUnit === 'sqm'}
                                    unitLabel={SALE_UNIT_LABELS[item.saleUnit]}
                                    allowZero
                                    onChange={(next) =>
                                      onUpdateQty(item.product.id, item.saleUnit, next)
                                    }
                                  />
                                  <div className="flex items-center gap-3">
                                    {showPrices && item.pricing && item.pricing.pricePerMeter > 0 && (
                                      <span className="font-mono text-base font-bold tabular-nums text-[#101828]">
                                        {formatCurrencyAmount(c.subtotal, currency)}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      aria-label="حذف المنتج"
                                      onClick={() => onRemove(item.product.id, item.saleUnit)}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#667085] transition hover:border-[#FECDCA] hover:bg-[#FEF3F2] hover:text-[#D92D20]"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    </div>

                    {/* Sticky Summary Card */}
                    <aside className="space-y-4 rounded-2xl border border-[#E4E7EC] bg-white p-6 shadow-[0_1px_2px_rgba(16,24,40,0.05)] lg:sticky lg:top-24">
                      <h3 className="text-base font-bold text-[#101828]">ملخص الطلب</h3>
                      {promoCard}
                      {summaryBreakdown || (
                        <p className="text-xs leading-relaxed text-[#667085]">
                          سيتم تأكيد الأسعار النهائية وأجور التوصيل عند مراجعة الطلب.
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={openCheckout}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#465FFF] text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5]"
                      >
                        المتابعة لإتمام الطلب
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={resetAndClose}
                        className="flex h-11 w-full items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                      >
                        متابعة التسوق
                      </button>
                    </aside>
                  </div>
                )}
              </main>
            </motion.div>
          )}

          {/* 3. MULTI-STEP CHECKOUT WIZARD (CheckoutPage.tsx DNA) */}
          {viewMode === 'checkout' && (
            <motion.div
              ref={checkoutOverlayRef}
              key="overlay-checkout"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-0 z-50 overflow-y-auto bg-[#F9FAFB] text-[#101828]"
            >
              {/* Top Header */}
              <header className="sticky top-0 z-20 border-b border-[#E4E7EC] bg-white/95 backdrop-blur-md">
                <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
                  <div className="flex items-center gap-3">
                    {(sourceType === 'main_store' || showPrices) && (
                      <button
                        type="button"
                        onClick={() => setViewMode('full_cart')}
                        className="flex h-9 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3 text-xs font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                        السلة
                      </button>
                    )}
                    <div>
                      <h2 className="text-base font-bold text-[#101828]">
                        {sourceType === 'branch' ? `طلب عبر ${branchName || 'الفرع'}` : 'إتمام الطلب'}
                      </h2>
                      {sourceType === 'branch' && !showPrices && (
                        <p className="text-[11px] text-[#667085]">طلب مباشر بدون عرض أسعار</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    aria-label="إغلاق"
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#475467] transition hover:bg-[#F9FAFB] hover:text-[#101828]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </header>

              <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
                {/* 3-Step Horizontal Progress Bar */}
                <nav aria-label="خطوات الطلب" className="mb-8 rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
                  <ol className="flex items-center justify-between">
                    {checkoutSteps.map((s, idx) => {
                      const Icon = s.icon;
                      const isDone = checkoutStep > s.id;
                      const isActive = checkoutStep === s.id;
                      return (
                        <React.Fragment key={s.id}>
                          <li className="flex items-center gap-2.5 sm:gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                if (s.id < checkoutStep) setCheckoutStep(s.id);
                              }}
                              disabled={s.id > checkoutStep}
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 transition ${
                                isDone
                                  ? 'border-[#12B76A] bg-[#12B76A] text-white'
                                  : isActive
                                  ? 'border-[#465FFF] bg-[#ECF3FF] text-[#465FFF]'
                                  : 'border-[#E4E7EC] bg-[#F9FAFB] text-[#98A2B3]'
                              }`}
                            >
                              {isDone ? <Check className="h-5 w-5" /> : <Icon className="h-4 w-4" />}
                            </button>
                            <div className="hidden text-right sm:block">
                              <span className="block text-[11px] font-medium text-[#667085]">
                                خطوة {s.id}
                              </span>
                              <span
                                className={`block text-sm font-semibold ${
                                  isActive || isDone ? 'text-[#101828]' : 'text-[#667085]'
                                }`}
                              >
                                {s.label}
                              </span>
                            </div>
                          </li>
                          {idx < checkoutSteps.length - 1 && (
                            <div
                              className={`mx-2 h-0.5 flex-1 rounded-full transition sm:mx-4 ${
                                checkoutStep > s.id ? 'bg-[#12B76A]' : 'bg-[#E4E7EC]'
                              }`}
                            />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </ol>
                  <p className="mt-3 text-center text-xs font-semibold text-[#101828] sm:hidden">
                    الخطوة {checkoutStep} من 3: {checkoutSteps[checkoutStep - 1].label}
                  </p>
                </nav>

                {/* Two-column Checkout Split */}
                <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
                  {/* Active Step Card */}
                  <div className="rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.05)] sm:p-7">
                    <AnimatePresence mode="wait">
                      {checkoutStep === 1 && (
                        <motion.div
                          key="co-step-1"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.2 }}
                          className="space-y-5"
                        >
                          <div className="border-b border-[#F2F4F7] pb-4">
                            <h3 className="flex items-center gap-2 text-lg font-bold text-[#101828]">
                              <User className="h-5 w-5 text-[#465FFF]" />
                              بيانات العميل والعنوان
                            </h3>
                            <p className="mt-1 text-xs text-[#667085]">
                              أدخل معلومات التواصل وعنوان التوصيل بدقة لضمان سرعة التجهيز.
                            </p>
                          </div>

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                الاسم الكامل *
                              </label>
                              <input
                                required
                                value={customerName}
                                onChange={(e) => setCustomerName(e.target.value)}
                                placeholder="الاسم الثلاثي"
                                className={inputClass}
                              />
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                رقم الهاتف *
                              </label>
                              <input
                                required
                                value={phone}
                                onChange={(e) => setPhone(e.target.value)}
                                placeholder="07XXXXXXXXX"
                                dir="ltr"
                                className={`${inputClass} font-mono`}
                              />
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                هاتف إضافي (اختياري)
                              </label>
                              <input
                                value={altPhone}
                                onChange={(e) => setAltPhone(e.target.value)}
                                placeholder="07XXXXXXXXX"
                                dir="ltr"
                                className={`${inputClass} font-mono`}
                              />
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                المحافظة *
                              </label>
                              <select
                                value={governorate}
                                onChange={(e) => setGovernorate(e.target.value)}
                                className={inputClass}
                              >
                                {IRAQI_GOVERNORATES.map((g) => {
                                  const govFee =
                                    typeof deliveryFeesByGovernorate?.[g] === 'number'
                                      ? deliveryFeesByGovernorate[g]
                                      : deliveryFee > 0
                                      ? deliveryFee
                                      : null;
                                  return (
                                    <option key={g} value={g}>
                                      {g}
                                      {govFee !== null
                                        ? govFee === 0
                                          ? ' — توصيل مجاني'
                                          : ` — توصيل: ${formatCurrencyAmount(govFee, currency)}`
                                        : ''}
                                    </option>
                                  );
                                })}
                              </select>
                              <div className="mt-1.5 flex items-center justify-between rounded-lg border border-[#C7D7FE] bg-[#EEF4FF] px-3 py-1.5 text-[11px] font-semibold text-[#1D2939]">
                                <span className="flex items-center gap-1.5">
                                  <Truck className="h-3.5 w-3.5 text-[#465FFF]" />
                                  سعر التوصيل إلى {governorate}:
                                </span>
                                <span className="font-mono font-bold text-[#465FFF]">
                                  {governorateDeliveryFee > 0
                                    ? formatCurrencyAmount(governorateDeliveryFee, currency)
                                    : typeof deliveryFeesByGovernorate?.[governorate] === 'number' &&
                                      deliveryFeesByGovernorate[governorate] === 0
                                    ? 'مجاني'
                                    : 'حسب الاتفاق'}
                                </span>
                              </div>
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                القضاء
                              </label>
                              <input
                                value={district}
                                onChange={(e) => setDistrict(e.target.value)}
                                placeholder="مثال: الكرخ / الرصافة"
                                className={inputClass}
                              />
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                                المنطقة
                              </label>
                              <input
                                value={area}
                                onChange={(e) => setArea(e.target.value)}
                                placeholder="اسم الحي أو المنطقة"
                                className={inputClass}
                              />
                            </div>
                          </div>

                          <div>
                            <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                              العنوان التفصيلي
                            </label>
                            <input
                              value={address}
                              onChange={(e) => setAddress(e.target.value)}
                              placeholder="أقرب نقطة دالة أو رقم الشارع"
                              className={inputClass}
                            />
                          </div>

                          <div>
                            <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                              رابط الموقع الجغرافي (اختياري)
                            </label>
                            <input
                              value={mapLocation}
                              onChange={(e) => setMapLocation(e.target.value)}
                              dir="ltr"
                              placeholder="https://maps.google.com/..."
                              className={inputClass}
                            />
                          </div>
                        </motion.div>
                      )}

                      {checkoutStep === 2 && (
                        <motion.div
                          key="co-step-2"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.2 }}
                          className="space-y-6"
                        >
                          <div className="border-b border-[#F2F4F7] pb-4">
                            <h3 className="flex items-center gap-2 text-lg font-bold text-[#101828]">
                              <Truck className="h-5 w-5 text-[#465FFF]" />
                              طريقة التوصيل والدفع
                            </h3>
                            <p className="mt-1 text-xs text-[#667085]">
                              اختر آلية الاستلام والدفع الأنسب لك.
                            </p>
                          </div>

                          {/* Delivery Method Cards */}
                          <div className="space-y-2.5">
                            <p className="text-xs font-semibold text-[#344054]">طريقة الاستلام</p>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              {[
                                {
                                  id: 'delivery' as const,
                                  label: `توصيل إلى ${governorate}`,
                                  sub:
                                    governorateDeliveryFee > 0
                                      ? `أجور التوصيل: ${formatCurrencyAmount(governorateDeliveryFee, currency)}`
                                      : typeof deliveryFeesByGovernorate?.[governorate] === 'number' &&
                                        deliveryFeesByGovernorate[governorate] === 0
                                      ? 'توصيل مجاني لهذه المحافظة'
                                      : 'حسب الاتفاق / موقع المشروع',
                                  icon: Truck,
                                },
                                {
                                  id: 'pickup' as const,
                                  label: 'استلام من المعرض',
                                  sub: 'مباشرة بدون أجور توصيل',
                                  icon: Building2,
                                },
                              ].map((opt) => {
                                const Icon = opt.icon;
                                const active = deliveryMethod === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setDeliveryMethod(opt.id)}
                                    className={`flex items-start gap-3.5 rounded-xl border p-4 text-right transition ${
                                      active
                                        ? 'border-[#465FFF] bg-[#ECF3FF]/60 ring-1 ring-[#465FFF]'
                                        : 'border-[#E4E7EC] bg-white hover:border-[#D0D5DD] hover:bg-[#F9FAFB]'
                                    }`}
                                  >
                                    <span
                                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                        active
                                          ? 'border-[#465FFF] bg-[#465FFF] text-white'
                                          : 'border-[#D0D5DD] bg-white'
                                      }`}
                                    >
                                      {active && <span className="h-2 w-2 rounded-full bg-white" />}
                                    </span>
                                    <div className="flex-1">
                                      <div className="flex items-center gap-2">
                                        <Icon
                                          className={`h-4 w-4 ${active ? 'text-[#465FFF]' : 'text-[#667085]'}`}
                                        />
                                        <span className="text-sm font-semibold text-[#101828]">
                                          {opt.label}
                                        </span>
                                      </div>
                                      <p className="mt-1 text-xs text-[#667085]">{opt.sub}</p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Payment Method Cards */}
                          <div className="space-y-2.5">
                            <p className="text-xs font-semibold text-[#344054]">طريقة الدفع</p>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                              {[
                                {
                                  id: 'cash_on_delivery' as const,
                                  label: 'عند الاستلام',
                                  sub: 'نقداً عند الوصول',
                                  icon: Banknote,
                                },
                                {
                                  id: 'showroom_cash' as const,
                                  label: 'في المعرض',
                                  sub: 'دفع مباشر بالمكتب',
                                  icon: Building2,
                                },
                                {
                                  id: 'bank_transfer' as const,
                                  label: 'تحويل / زين كاش',
                                  sub: 'بعد تأكيد التوفر',
                                  icon: CreditCard,
                                },
                              ].map((pm) => {
                                const Icon = pm.icon;
                                const active = paymentMethod === pm.id;
                                return (
                                  <button
                                    key={pm.id}
                                    type="button"
                                    onClick={() => setPaymentMethod(pm.id)}
                                    className={`flex flex-col items-start rounded-xl border p-4 text-right transition ${
                                      active
                                        ? 'border-[#465FFF] bg-[#ECF3FF]/60 ring-1 ring-[#465FFF]'
                                        : 'border-[#E4E7EC] bg-white hover:border-[#D0D5DD] hover:bg-[#F9FAFB]'
                                    }`}
                                  >
                                    <div className="flex w-full items-center justify-between">
                                      <Icon
                                        className={`h-5 w-5 ${active ? 'text-[#465FFF]' : 'text-[#667085]'}`}
                                      />
                                      {active && (
                                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#465FFF] text-white">
                                          <Check className="h-3 w-3" />
                                        </span>
                                      )}
                                    </div>
                                    <span className="mt-3 text-sm font-semibold text-[#101828]">
                                      {pm.label}
                                    </span>
                                    <span className="mt-0.5 text-[11px] text-[#667085]">{pm.sub}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Optional Promo Box inside Step 2 as well */}
                          {showPrices && sourceType === 'main_store' && (
                            <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                              {promoCard}
                            </div>
                          )}

                          {/* Notes */}
                          <div>
                            <label className="mb-1.5 block text-xs font-semibold text-[#344054]">
                              ملاحظات إضافية (اختياري)
                            </label>
                            <textarea
                              rows={3}
                              value={notes}
                              onChange={(e) => setNotes(e.target.value)}
                              placeholder="موعد التوصيل المفضل أو أي تفاصيل للمهندس أو المخزن..."
                              className="w-full rounded-lg border border-[#D0D5DD] bg-white px-3.5 py-2.5 text-sm text-[#101828] placeholder-[#667085] shadow-[0_1px_2px_rgba(16,24,40,0.04)] focus:border-[#465FFF] focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                            />
                          </div>
                        </motion.div>
                      )}

                      {checkoutStep === 3 && (
                        <motion.div
                          key="co-step-3"
                          initial={{ opacity: 0, x: 10 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -10 }}
                          transition={{ duration: 0.2 }}
                          className="space-y-5"
                        >
                          <div className="border-b border-[#F2F4F7] pb-4">
                            <h3 className="flex items-center gap-2 text-lg font-bold text-[#101828]">
                              <CheckCircle2 className="h-5 w-5 text-[#465FFF]" />
                              مراجعة وتأكيد الطلب
                            </h3>
                            <p className="mt-1 text-xs text-[#667085]">
                              تحقق من صحة البيانات أدناه قبل الإرسال النهائي.
                            </p>
                          </div>

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-[#344054]">بيانات الاستلام</span>
                                <button
                                  type="button"
                                  onClick={() => setCheckoutStep(1)}
                                  className="text-[11px] font-semibold text-[#465FFF] hover:underline"
                                >
                                  تعديل
                                </button>
                              </div>
                              <p className="mt-2.5 text-sm font-semibold text-[#101828]">
                                {customerName}
                              </p>
                              <p className="mt-0.5 font-mono text-xs text-[#475467]" dir="ltr">
                                {phone}
                                {altPhone ? ` / ${altPhone}` : ''}
                              </p>
                              <p className="mt-1.5 text-xs leading-relaxed text-[#667085]">
                                {[governorate, district, area, address].filter(Boolean).join('، ')}
                              </p>
                            </div>

                            <div className="rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-[#344054]">التوصيل والدفع</span>
                                <button
                                  type="button"
                                  onClick={() => setCheckoutStep(2)}
                                  className="text-[11px] font-semibold text-[#465FFF] hover:underline"
                                >
                                  تعديل
                                </button>
                              </div>
                              <p className="mt-2.5 text-sm font-semibold text-[#101828]">
                                {deliveryMethod === 'delivery' ? 'توصيل للموقع' : 'استلام من المعرض'}
                              </p>
                              <p className="mt-1 text-xs text-[#475467]">
                                طريقة الدفع: {PAYMENT_LABELS[paymentMethod]}
                              </p>
                              {notes.trim() && (
                                <p className="mt-1.5 line-clamp-2 text-xs text-[#667085]">
                                  ملاحظة: {notes.trim()}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="rounded-xl border border-[#E4E7EC] bg-white">
                            <div className="border-b border-[#F2F4F7] px-4 py-3 text-xs font-bold text-[#344054]">
                              الأصناف المطلوبة ({computedItems.length})
                            </div>
                            <ul className="divide-y divide-[#F2F4F7]">
                              {computedItems.map((it, idx) => (
                                <li
                                  key={`${it.productId}_${idx}`}
                                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-[#101828]">{it.name}</p>
                                    <p className="mt-0.5 text-[#667085]">
                                      {it.dimensions} · {it.cartons} كارتون ({it.sqm} م²)
                                    </p>
                                  </div>
                                  {showPrices && it.lineTotal > 0 && (
                                    <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-[#101828]">
                                      {formatCurrencyAmount(it.lineTotal, currency)}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {errorMsg && (
                      <p className="mt-4 rounded-lg border border-[#FECDCA] bg-[#FEF3F2] px-4 py-3 text-xs font-medium text-[#B42318]">
                        {errorMsg}
                      </p>
                    )}

                    {/* Navigation Buttons */}
                    <div className="mt-6 flex items-center justify-between gap-3 border-t border-[#F2F4F7] pt-5">
                      {checkoutStep > 1 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg('');
                            setCheckoutStep((prev) => (prev === 3 ? 2 : 1));
                          }}
                          className="flex h-11 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-5 text-sm font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                        >
                          <ArrowRight className="h-4 w-4" />
                          السابق
                        </button>
                      ) : (
                        <div />
                      )}

                      {checkoutStep < 3 ? (
                        <button
                          type="button"
                          onClick={handleNextCheckoutStep}
                          className="flex h-11 items-center gap-2 rounded-lg bg-[#465FFF] px-6 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5]"
                        >
                          التالي
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSubmitOrder()}
                          disabled={submitting || computedItems.length === 0}
                          className="flex h-12 items-center gap-2 rounded-lg bg-[#465FFF] px-7 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:bg-[#3641F5] disabled:opacity-50"
                        >
                          <Check className="h-4 w-4" />
                          {submitting ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإرسال الطلب'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Sticky Order Summary Sidebar */}
                  <aside className="space-y-4 rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.05)] sm:p-6 lg:sticky lg:top-24">
                    <h3 className="text-base font-bold text-[#101828]">
                      ملخص الطلب
                      <span className="mr-1.5 font-mono text-xs font-normal text-[#667085] tabular-nums">
                        ({cart.length})
                      </span>
                    </h3>

                    <ul className="max-h-72 space-y-3 overflow-y-auto pl-1">
                      {cart.map((item, idx) => {
                        const it = computedItems[idx];
                        return (
                          <li key={`${item.product.id}_${item.saleUnit}_${idx}`} className="flex gap-3">
                            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#F2F4F7]">
                              <SafeImage
                                src={item.product.imageUrls[0]}
                                alt={item.product.name}
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-[#101828]">
                                {item.product.name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#667085]">
                                {it.cartons} كارتون · {it.sqm} م²
                              </p>
                              {showPrices && it.lineTotal > 0 && (
                                <p className="mt-1 font-mono text-xs font-bold tabular-nums text-[#101828]">
                                  {formatCurrencyAmount(it.lineTotal, currency)}
                                </p>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="border-t border-[#E4E7EC] pt-4">
                      {summaryBreakdown || (
                        <p className="text-xs leading-relaxed text-[#667085]">
                          سيتم تأكيد السعر والتفاصيل من قبل الإدارة بعد استلام الطلب.
                        </p>
                      )}
                    </div>
                  </aside>
                </div>
              </main>
            </motion.div>
          )}

          {/* 4. ORDER CONFIRMATION VIEW */}
          {viewMode === 'done' && (
            <motion.div
              key="overlay-done"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/55 p-4 backdrop-blur-sm"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                className="w-full max-w-md rounded-2xl border border-[#E4E7EC] bg-white p-8 text-center shadow-[0_20px_24px_-4px_rgba(16,24,40,0.14)]"
              >
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#ECFDF3] text-[#12B76A]">
                  <CheckCircle2 className="h-9 w-9" strokeWidth={1.75} />
                </div>
                <h3 className="mt-4 font-display text-2xl font-bold text-[#101828]">
                  تم استلام طلبك بنجاح
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#667085]">
                  تم تسجيل طلبك وحفظه للمراجعة. لن يتم خصم المخزون إلا بعد تأكيد الطلب من الإدارة.
                </p>

                <div className="mt-6 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
                  <span className="block text-xs text-[#667085]">رقم الطلب المرجعي</span>
                  <div className="mt-2 flex items-center justify-center gap-2">
                    <span
                      className="font-mono text-2xl font-bold tracking-wider text-[#101828]"
                      dir="ltr"
                    >
                      {confirmedOrderNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyOrderNumber()}
                      title="نسخ رقم الطلب"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-[#344054] transition hover:bg-[#F9FAFB]"
                    >
                      {copiedOrderNo ? (
                        <Check className="h-4 w-4 text-[#12B76A]" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="mt-6 flex flex-col gap-2.5">
                  <a
                    href={buildOrderWhatsAppHref(whatsappNumber, confirmedOrderNumber)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#12B76A] text-sm font-semibold text-white transition hover:bg-[#039855]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    إرسال رقم الطلب عبر واتساب لتسريع التأكيد
                  </a>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="flex h-11 w-full items-center justify-center rounded-lg border border-[#D0D5DD] bg-white text-sm font-semibold text-[#344054] transition hover:bg-[#F9FAFB]"
                  >
                    العودة إلى المعرض
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </>
      )}
    </AnimatePresence>
  );
}
