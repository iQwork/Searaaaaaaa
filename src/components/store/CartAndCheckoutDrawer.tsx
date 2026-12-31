import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Minus, Plus, Trash2, X } from 'lucide-react';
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
}: CartAndCheckoutDrawerProps) {
  const [step, setStep] = useState<'cart' | 'checkout' | 'done'>(
    sourceType === 'branch' && !showPrices ? 'checkout' : 'cart'
  );
  const [confirmedOrderNumber, setConfirmedOrderNumber] = useState('');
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
        notes: notes.trim().slice(0, 600),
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
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex justify-start bg-black/50 backdrop-blur-[1px]"
          onClick={resetAndClose}
        >
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-lg flex-col bg-[#F7F6F3] text-[#171717] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2DFD9] px-6 py-4">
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
                  {sourceType === 'branch' && !showPrices ? 'طلب مباشر بدون عرض أسعار' : `${cart.length} صنف`}
                </p>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                className="flex h-9 w-9 items-center justify-center text-[#4A4741] transition hover:bg-[#ECEAE4]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              {step === 'done' && (
                <div className="flex flex-col items-center py-12 text-center">
                  <CheckCircle2 className="h-12 w-12 text-[#1E1D1B]" strokeWidth={1.5} />
                  <h3 className="mt-4 font-display text-2xl font-bold">شكراً لتواصلك معنا</h3>
                  <p className="mt-2 text-sm text-[#6B6760]">
                    تم تسجيل طلبك بنجاح وحفظه للمراجعة. لن يتم خصم المخزون إلا بعد تأكيد الطلب من الإدارة.
                  </p>
                  <div className="mt-6 border border-[#D4D0C8] bg-white px-6 py-4">
                    <span className="block text-xs text-[#6B6760]">رقم الطلب</span>
                    <span className="mt-1 block font-mono text-xl font-bold tracking-wider" dir="ltr">
                      {confirmedOrderNumber}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="mt-8 bg-[#1E1D1B] px-8 py-3 text-sm font-medium text-white transition hover:bg-[#35332E]"
                  >
                    العودة إلى المعرض
                  </button>
                </div>
              )}

              {step === 'cart' && (
                <>
                  {cart.length === 0 ? (
                    <div className="py-16 text-center text-sm text-[#6B6760]">
                      السلة فارغة حالياً. اختر منتجات من المعرض للبدء.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2DFD9]">
                      {cart.map((item, idx) => {
                        const c = calculateCeramicQuantity(
                          item.product,
                          showPrices ? item.pricing : null,
                          item.saleUnit,
                          item.quantity
                        );
                        return (
                          <div key={`${item.product.id}_${item.saleUnit}_${idx}`} className="flex gap-4 py-4">
                            <SafeImage
                              src={item.product.imageUrls[0]}
                              alt={item.product.name}
                              className="h-20 w-20 shrink-0 object-cover"
                            />
                            <div className="min-w-0 flex-1">
                              <h4 className="truncate text-sm font-semibold">{item.product.name}</h4>
                              <p className="mt-0.5 text-xs text-[#6B6760]">
                                {item.product.dimensions} · {c.cartons} كارتون · {c.sqm} م²
                              </p>
                              {showPrices && item.pricing && item.pricing.pricePerMeter > 0 && (
                                <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
                                  {formatCurrencyAmount(c.subtotal, currency)}
                                </p>
                              )}
                              <div className="mt-2 flex items-center justify-between">
                                <div className="flex items-center border border-[#D4D0C8] bg-white">
                                  <button
                                    type="button"
                                    onClick={() => onUpdateQty(item.product.id, item.saleUnit, item.quantity - 1)}
                                    className="px-2 py-1 hover:bg-[#ECEAE4]"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="px-3 font-mono text-xs tabular-nums">
                                    {item.quantity} {SALE_UNIT_LABELS[item.saleUnit]}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateQty(item.product.id, item.saleUnit, item.quantity + 1)}
                                    className="px-2 py-1 hover:bg-[#ECEAE4]"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onRemove(item.product.id, item.saleUnit)}
                                  className="text-[#6B6760] hover:text-red-700"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {step === 'checkout' && (
                <form id="ceramic-checkout-form" onSubmit={handleSubmitOrder} className="space-y-4">
                  {/* Compact summary of items */}
                  <div className="bg-[#ECEAE4]/70 p-3.5 text-xs">
                    <p className="font-semibold text-[#171717]">الأصناف المطلوبة ({computedItems.length})</p>
                    <ul className="mt-2 space-y-1.5 text-[#4A4741]">
                      {computedItems.map((it, i) => (
                        <li key={i} className="flex justify-between gap-2">
                          <span className="truncate">
                            {it.name} ({it.cartons} كارتون · {it.sqm} م²)
                          </span>
                          {showPrices && it.lineTotal > 0 && (
                            <span className="shrink-0 font-mono tabular-nums">{formatCurrencyAmount(it.lineTotal, currency)}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium">الاسم الكامل *</label>
                      <input
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">رقم الهاتف *</label>
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="07XXXXXXXXX"
                        dir="ltr"
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium">رقم هاتف إضافي</label>
                      <input
                        value={altPhone}
                        onChange={(e) => setAltPhone(e.target.value)}
                        dir="ltr"
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">المحافظة *</label>
                      <select
                        value={governorate}
                        onChange={(e) => setGovernorate(e.target.value)}
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      >
                        {IRAQI_GOVERNORATES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium">القضاء</label>
                      <input
                        value={district}
                        onChange={(e) => setDistrict(e.target.value)}
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">المنطقة</label>
                      <input
                        value={area}
                        onChange={(e) => setArea(e.target.value)}
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium">العنوان التفصيلي</label>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium">رابط الموقع الجغرافي (اختياري)</label>
                    <input
                      value={mapLocation}
                      onChange={(e) => setMapLocation(e.target.value)}
                      dir="ltr"
                      placeholder="https://maps.google.com/..."
                      className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium">طريقة الاستلام</label>
                      <select
                        value={deliveryMethod}
                        onChange={(e) => setDeliveryMethod(e.target.value as 'delivery' | 'pickup')}
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      >
                        <option value="delivery">توصيل إلى الموقع</option>
                        <option value="pickup">استلام من المعرض / المستودع</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">طريقة الدفع</label>
                      <select
                        value={paymentMethod}
                        onChange={(e) =>
                          setPaymentMethod(
                            e.target.value as 'cash_on_delivery' | 'bank_transfer' | 'showroom_cash'
                          )
                        }
                        className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                      >
                        <option value="cash_on_delivery">الدفع عند الاستلام</option>
                        <option value="showroom_cash">نقداً في المعرض</option>
                        <option value="bank_transfer">تحويل مصرفي / زين كاش</option>
                      </select>
                    </div>
                  </div>

                  {showPrices && sourceType === 'main_store' && (
                    <div>
                      <label className="mb-1 block text-xs font-medium">رمز الخصم</label>
                      <div className="flex gap-2">
                        <input
                          value={discountCode}
                          onChange={(e) => setDiscountCode(e.target.value)}
                          dir="ltr"
                          placeholder="CODE"
                          className="flex-1 border border-[#D4D0C8] bg-white px-3 py-2 font-mono text-sm uppercase focus:border-[#1E1D1B] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleApplyPromo}
                          className="border border-[#1E1D1B] px-4 py-2 text-xs font-medium hover:bg-[#1E1D1B] hover:text-white"
                        >
                          تطبيق
                        </button>
                      </div>
                      {discountMsg && <p className="mt-1 text-xs text-[#4A4741]">{discountMsg}</p>}
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium">ملاحظات إضافية</label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full border border-[#D4D0C8] bg-white px-3 py-2 text-sm focus:border-[#1E1D1B] focus:outline-none"
                    />
                  </div>

                  {errorMsg && <p className="bg-red-50 px-3 py-2 text-xs text-red-700">{errorMsg}</p>}
                </form>
              )}
            </div>

            {step !== 'done' && (
              <div className="border-t border-[#E2DFD9] bg-white px-6 py-4">
                {showPrices && subtotal > 0 && (
                  <div className="mb-3 space-y-1 text-sm">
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
                    <div className="flex justify-between border-t border-[#E2DFD9] pt-2 text-base font-bold">
                      <span>الإجمالي النهائي</span>
                      <span className="font-mono tabular-nums">{formatCurrencyAmount(finalTotal, currency)}</span>
                    </div>
                  </div>
                )}

                {step === 'cart' ? (
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={() => setStep('checkout')}
                    className="w-full bg-[var(--store-accent,#1E1D1B)] py-3 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-40"
                  >
                    المتابعة لإتمام الطلب
                  </button>
                ) : (
                  <div className="flex gap-2">
                    {(sourceType === 'main_store' || showPrices) && (
                      <button
                        type="button"
                        onClick={() => setStep('cart')}
                        className="border border-[#D4D0C8] px-4 py-3 text-xs font-medium hover:bg-[#ECEAE4]"
                      >
                        رجوع
                      </button>
                    )}
                    <button
                      type="submit"
                      form="ceramic-checkout-form"
                      disabled={submitting || computedItems.length === 0}
                      className="flex-1 bg-[#1E1D1B] py-3 text-sm font-medium text-white transition hover:bg-[#35332E] disabled:opacity-50"
                    >
                      {submitting ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإرسال الطلب'}
                    </button>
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
