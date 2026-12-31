import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Minus,
  PackagePlus,
  Plus,
  ScanLine,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import type {
  InventoryRecord,
  OrderLineItem,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
  WarehouseRecord,
} from '../../types/commerce';
import {
  adjustInventoryWithLedger,
  issueInvoiceForOrder,
  updateOrderStatusWithTransaction,
} from '../../services/firestoreService';
import {
  calculateCeramicQuantity,
  formatCurrencyAmount,
  generateOrderNumber,
  IRAQI_GOVERNORATES,
  numInputValue,
  parseNumInput,
  SALE_UNIT_LABELS,
} from '../../utils/ceramic';
import { SafeImage } from './SafeImage';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  products: ProductRecord[];
  pricingMap: Record<string, ProductPricingRecord>;
  inventory: InventoryRecord[];
  warehouses: WarehouseRecord[];
  currency?: string;
  actorRole: 'root_owner' | 'main_admin';
  onCompleted: (message: string) => Promise<void>;
}

interface PosCartItem {
  product: ProductRecord;
  saleUnit: SaleUnit;
  quantity: number;
}

type NativeBarcodeDetector = {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<{ rawValue?: string }[]>;
};

function parseProductIdFromScan(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  // Support external QR URLs like https://.../p/prod_xxx?branch=...
  const match = trimmed.match(/\/(?:p|product)\/([^/?#]+)/i);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]).trim();
    } catch {
      return match[1].trim();
    }
  }
  return trimmed;
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export function BarcodeScannerModal({
  open,
  onClose,
  products,
  pricingMap,
  inventory,
  warehouses,
  currency = 'IQD',
  actorRole,
  onCompleted,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastCodeRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [lastScannedRaw, setLastScannedRaw] = useState('');
  const [matchedProduct, setMatchedProduct] = useState<ProductRecord | null>(null);
  const [notFoundCode, setNotFoundCode] = useState('');

  // Quick action controls for matched product
  const [mode, setMode] = useState<'order' | 'stock'>('order');
  const [unit, setUnit] = useState<SaleUnit>('carton');
  const [qty, setQty] = useState<number>(1);
  const [stockWarehouseId, setStockWarehouseId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [stockDelta, setStockDelta] = useState<number>(10);
  const [stockNote, setStockNote] = useState('');

  // POS Quick Order Cart
  const [posCart, setPosCart] = useState<PosCartItem[]>([]);
  const [custName, setCustName] = useState('عميل المعرض (طلب مباشر)');
  const [custPhone, setCustPhone] = useState('');
  const [custGov, setCustGov] = useState<string>(IRAQI_GOVERNORATES[0]);
  const [paymentMethod, setPaymentMethod] = useState<'showroom_cash' | 'cash_on_delivery' | 'bank_transfer'>('showroom_cash');
  const [deductNow, setDeductNow] = useState(true);
  const [issueInvNow, setIssueInvNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [createdOrderNum, setCreatedOrderNum] = useState('');

  const productsMap = useMemo(() => {
    const map: Record<string, ProductRecord> = {};
    for (const p of products) map[p.id] = p;
    return map;
  }, [products]);

  const inventoryByProduct = useMemo(() => {
    const map: Record<string, { cartons: number; sqm: number }> = {};
    for (const inv of inventory) {
      if (!map[inv.productId]) map[inv.productId] = { cartons: 0, sqm: 0 };
      map[inv.productId].cartons += Number(inv.cartonsAvailable || 0);
      map[inv.productId].sqm += Number(inv.totalSqmAvailable || 0);
    }
    return map;
  }, [inventory]);

  const findAndSelectCode = useCallback(
    (rawValue: string) => {
      const cleaned = parseProductIdFromScan(rawValue);
      if (!cleaned) return;
      const now = Date.now();
      if (lastCodeRef.current.code === cleaned && now - lastCodeRef.current.at < 1400) {
        return;
      }
      lastCodeRef.current = { code: cleaned, at: now };
      setLastScannedRaw(rawValue);
      setNotFoundCode('');
      setStatusMsg('');

      const lower = cleaned.toLowerCase();
      const found = products.find(
        (p) =>
          p.id.toLowerCase() === lower ||
          p.barcode.toLowerCase() === lower ||
          p.sku.toLowerCase() === lower
      );

      if (found) {
        playBeep();
        if (navigator.vibrate) {
          try {
            navigator.vibrate(60);
          } catch {
            // ignore
          }
        }
        setMatchedProduct(found);
        setUnit(found.saleUnits?.[0] || 'carton');
        setQty(1);
        setStatusMsg(`تم التعرف على المنتج: ${found.name}`);
      } else {
        setMatchedProduct(null);
        setNotFoundCode(cleaned);
      }
    },
    [products]
  );

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة. استخدم قارئ الباركود USB أو الإدخال اليدوي.');
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);

      let detector: NativeBarcodeDetector | null = null;
      const win = window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => NativeBarcodeDetector;
      };
      if (typeof win.BarcodeDetector === 'function') {
        try {
          detector = new win.BarcodeDetector({
            formats: ['qr_code', 'code_128', 'ean_13', 'ean_8', 'code_39', 'upc_a', 'upc_e'],
          });
        } catch {
          detector = null;
        }
      }

      const scanLoop = async () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !streamRef.current) return;

        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

            // 1. Native BarcodeDetector (supports 1D CODE128/EAN13 + QR on Chrome/Android/Edge)
            if (detector) {
              try {
                const hits = await detector.detect(canvas);
                if (hits.length > 0 && hits[0].rawValue) {
                  findAndSelectCode(hits[0].rawValue);
                }
              } catch {
                // Fall through to jsQR
              }
            }

            // 2. Universal jsQR fallback (works on Safari/iOS/Firefox/Desktop)
            try {
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const qr = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (qr?.data) {
                findAndSelectCode(qr.data);
              }
            } catch {
              // ignore transient canvas read issues
            }
          }
        }

        rafRef.current = requestAnimationFrame(() => {
          void scanLoop();
        });
      };

      rafRef.current = requestAnimationFrame(() => {
        void scanLoop();
      });
    } catch {
      setCameraError('تعذر فتح الكاميرا — تأكد من منح صلاحية الكاميرا للمتصفح أو استخدم قارئ الباركود / البحث اليدوي.');
      setCameraActive(false);
    }
  }, [findAndSelectCode, stopCamera]);

  useEffect(() => {
    if (open) {
      setCreatedOrderNum('');
      setStatusMsg('');
      setCameraError('');
      setStockWarehouseId(warehouses[0]?.id || 'main_warehouse');
      void startCamera();
      setTimeout(() => inputRef.current?.focus(), 200);
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [open, startCamera, stopCamera, warehouses]);

  const handleAddMatchedToPos = () => {
    if (!matchedProduct) return;
    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === matchedProduct.id && i.saleUnit === unit);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + qty };
        return copy;
      }
      return [...prev, { product: matchedProduct, saleUnit: unit, quantity: qty }];
    });
    setStatusMsg(`تم تجهيز "${matchedProduct.name}" داخل سلة الطلب الفوري.`);
  };

  const handleQuickStockAdjust = async (direction: 1 | -1) => {
    if (!matchedProduct) return;
    setBusy(true);
    setStatusMsg('');
    try {
      const whId = stockWarehouseId || warehouses[0]?.id || 'main_warehouse';
      const delta = direction * Math.abs(Math.max(1, stockDelta));
      await adjustInventoryWithLedger({
        productId: matchedProduct.id,
        warehouseId: whId,
        sqmPerCarton: matchedProduct.sqmPerCarton,
        piecesPerCarton: matchedProduct.piecesPerCarton,
        type: direction > 0 ? 'purchase_in' : 'adjustment_out',
        cartonsDelta: delta,
        note: stockNote.trim() || `تعديل مخزون سريع عبر ماسح الباركود (${matchedProduct.sku})`,
        actorRole,
      });
      setStockNote('');
      setStatusMsg(
        direction > 0
          ? `تمت إضافة ${Math.abs(delta)} كارتون لرصيد "${matchedProduct.name}".`
          : `تم خصم ${Math.abs(delta)} كارتون من رصيد "${matchedProduct.name}".`
      );
      await onCompleted('تم تحديث المخزون عبر الماسح.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'تعذر تعديل المخزون.');
    } finally {
      setBusy(false);
    }
  };

  const computedPosItems = useMemo<OrderLineItem[]>(() => {
    return posCart.map((item) => {
      const pr = pricingMap[item.product.id] ?? null;
      const calc = calculateCeramicQuantity(item.product, pr, item.saleUnit, item.quantity);
      return {
        productId: item.product.id,
        name: item.product.name,
        sku: item.product.sku,
        dimensions: item.product.dimensions,
        saleUnit: item.saleUnit,
        requestedQty: item.quantity,
        cartons: calc.cartons,
        sqm: calc.sqm,
        pieces: calc.pieces,
        unitPrice: pr ? calc.unitPrice : 0,
        lineTotal: pr ? calc.subtotal : 0,
      };
    });
  }, [posCart, pricingMap]);

  const posTotal = useMemo(
    () => computedPosItems.reduce((s, it) => s + it.lineTotal, 0),
    [computedPosItems]
  );

  const handleCreatePosOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedPosItems.length === 0) return;
    if (custPhone.trim().length < 6) {
      setStatusMsg('يرجى إدخال رقم هاتف العميل لإتمام الطلب.');
      return;
    }

    setBusy(true);
    setStatusMsg('');
    try {
      const orderNumber = generateOrderNumber();
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const orderPayload = {
        orderNumber,
        sourceType: 'main_store' as const,
        branchId: 'main_store',
        customerName: custName.trim() || 'عميل المعرض',
        phone: custPhone.trim(),
        altPhone: '',
        governorate: custGov,
        district: '',
        area: '',
        address: 'طلب مباشر من لوحة التحكم (باركود)',
        mapLocation: '',
        deliveryMethod: 'pickup' as const,
        paymentMethod,
        discountCode: '',
        discountAmount: 0,
        subtotal: posTotal,
        finalTotal: posTotal,
        hasPriceSnapshot: posTotal > 0,
        notes: 'تم تجهيز الطلب مباشرة عبر ماسح الباركود / QR.',
        status: 'pending' as const,
        inventoryDeducted: false,
        itemsSummary: computedPosItems,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'orders', orderId), orderPayload);

      const whId = stockWarehouseId || warehouses[0]?.id || 'main_warehouse';
      const orderObj = { id: orderId, ...orderPayload } as unknown as Parameters<typeof updateOrderStatusWithTransaction>[0]['order'];

      if (deductNow) {
        await updateOrderStatusWithTransaction({
          order: orderObj,
          toStatus: 'confirmed',
          note: 'تأكيد وخصم مخزون تلقائي من طلب الباركود المباشر',
          warehouseId: whId,
          productsMap,
          deductInventory: true,
          actorRole,
        });
      }

      if (issueInvNow) {
        await issueInvoiceForOrder({
          order: { ...orderObj, inventoryDeducted: deductNow },
          paidAmount: paymentMethod === 'showroom_cash' ? posTotal : 0,
          cogsEstimate: 0,
          actorRole,
        });
      }

      setCreatedOrderNum(orderNumber);
      setPosCart([]);
      setCustPhone('');
      await onCompleted(`تم إنشاء الطلب المباشر ${orderNumber} بنجاح.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'تعذر إنشاء الطلب.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-5"
          onClick={() => {
            stopCamera();
            onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-[#FAF9F6] text-[#171717] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#E2DFD9] bg-white px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1E1D1B] text-white">
                  <ScanLine className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold">ماسح الباركود والـ QR المباشر</h2>
                  <p className="text-xs text-[#6B6760]">
                    امسح بالكاميرا أو بقارئ الباركود لتجهيز الطلب أو تعديل المخزون فوراً
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2DFD9] hover:bg-[#F7F6F3]"
                aria-label="إغلاق الماسح"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12">
              {/* Right column: Camera + Manual Input + Matched Product */}
              <div className="space-y-4 lg:col-span-7">
                {/* Live Camera Box */}
                <div className="relative overflow-hidden rounded-2xl bg-[#141311] text-white">
                  <div className="relative aspect-[16/10] w-full">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                    />
                    <canvas ref={canvasRef} className="hidden" />

                    {/* Animated scan reticle */}
                    {cameraActive && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="relative h-44 w-64 rounded-2xl border-2 border-white/75 shadow-[0_0_0_999px_rgba(0,0,0,0.42)]">
                          <motion.div
                            animate={{ y: [8, 160, 8] }}
                            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                            className="h-0.5 w-full bg-amber-300 shadow-[0_0_12px_rgba(252,211,77,0.9)]"
                          />
                        </div>
                      </div>
                    )}

                    {!cameraActive && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                        <CameraOff className="h-10 w-10 text-white/50" strokeWidth={1.5} />
                        <p className="mt-3 max-w-sm text-xs text-white/80">
                          {cameraError || 'الكاميرا متوقفة حالياً — اضغط لتشغيل المسح المباشر'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#1B1A17] px-4 py-2.5 text-xs">
                    <span className="truncate text-white/70">
                      {lastScannedRaw ? `آخر قراءة: ${lastScannedRaw}` : 'يدعم QR Code + CODE128 + EAN13'}
                    </span>
                    <button
                      type="button"
                      onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-medium text-[#171717] transition hover:bg-[#ECEAE4]"
                    >
                      {cameraActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                      {cameraActive ? 'إيقاف الكاميرا' : 'تشغيل الكاميرا'}
                    </button>
                  </div>
                </div>

                {/* Manual / USB Barcode Gun Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    findAndSelectCode(manualCode);
                    setManualCode('');
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6760]" />
                    <input
                      ref={inputRef}
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="امسح بقارئ USB أو اكتب الباركود / SKU / رابط المنتج..."
                      dir="ltr"
                      className="w-full rounded-xl border border-[#D4D0C8] bg-white py-2.5 pl-3 pr-10 font-mono text-xs focus:border-[#1E1D1B] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#1E1D1B] px-5 py-2.5 text-xs font-medium text-white hover:bg-[#35332E]"
                  >
                    بحث
                  </button>
                </form>

                {notFoundCode && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                    لم يتم العثور على منتج مطابق للرمز: <span className="font-mono font-semibold" dir="ltr">{notFoundCode}</span>
                  </div>
                )}

                {statusMsg && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
                    {statusMsg}
                  </div>
                )}

                {/* Matched Product Action Card */}
                {matchedProduct && (
                  <div className="rounded-2xl border border-[#1E1D1B]/20 bg-white p-4 shadow-sm">
                    <div className="flex gap-4">
                      <SafeImage
                        src={matchedProduct.imageUrls[0]}
                        alt={matchedProduct.name}
                        className="h-24 w-24 shrink-0 rounded-xl object-cover bg-[#ECEAE4]"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-display text-lg font-bold">{matchedProduct.name}</h3>
                        <p className="text-xs text-[#6B6760]">
                          {matchedProduct.dimensions} · {matchedProduct.brand} · SKU: <span className="font-mono" dir="ltr">{matchedProduct.sku}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap gap-4 text-xs">
                          <span>
                            المخزون المتاح:{' '}
                            <strong className="font-mono tabular-nums">
                              {inventoryByProduct[matchedProduct.id]?.cartons ?? 0} كارتون
                            </strong>
                          </span>
                          {pricingMap[matchedProduct.id] && (
                            <span>
                              سعر الكارتون:{' '}
                              <strong className="font-mono tabular-nums">
                                {formatCurrencyAmount(pricingMap[matchedProduct.id].pricePerCarton, currency)}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex gap-2 border-t border-[#E2DFD9] pt-3">
                      <button
                        type="button"
                        onClick={() => setMode('order')}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                          mode === 'order' ? 'bg-[#1E1D1B] text-white' : 'border border-[#D4D0C8] bg-white'
                        }`}
                      >
                        <ShoppingBag className="h-3.5 w-3.5" /> تجهيز للطلب
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('stock')}
                        className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition ${
                          mode === 'stock' ? 'bg-[#1E1D1B] text-white' : 'border border-[#D4D0C8] bg-white'
                        }`}
                      >
                        <PackagePlus className="h-3.5 w-3.5" /> تعديل المخزون
                      </button>
                    </div>

                    {mode === 'order' ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <select
                          value={unit}
                          onChange={(e) => setUnit(e.target.value as SaleUnit)}
                          className="rounded-lg border border-[#D4D0C8] bg-white px-3 py-2 text-xs"
                        >
                          {(matchedProduct.saleUnits?.length ? matchedProduct.saleUnits : (['carton', 'sqm', 'piece'] as SaleUnit[])).map((u) => (
                            <option key={u} value={u}>{SALE_UNIT_LABELS[u]}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          step={unit === 'sqm' ? 0.5 : 1}
                          placeholder="الكمية"
                          value={numInputValue(qty)}
                          onChange={(e) => setQty(Math.max(0, parseNumInput(e.target.value)))}
                          className="w-24 rounded-lg border border-[#D4D0C8] px-3 py-2 font-mono text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleAddMatchedToPos}
                          className="flex-1 rounded-lg bg-[var(--store-accent,#1E1D1B)] px-4 py-2 text-xs font-medium text-white hover:opacity-90"
                        >
                          إضافة للطلب الفوري
                        </button>
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <select
                            value={stockWarehouseId}
                            onChange={(e) => setStockWarehouseId(e.target.value)}
                            className="rounded-lg border border-[#D4D0C8] bg-white px-2.5 py-2 text-xs"
                          >
                            {warehouses.length === 0 ? (
                              <option value="main_warehouse">المستودع الرئيسي</option>
                            ) : (
                              warehouses.map((w) => (
                                <option key={w.id} value={w.id}>{w.name}</option>
                              ))
                            )}
                          </select>
                          <input
                            type="number"
                            min={1}
                            value={numInputValue(stockDelta)}
                            onChange={(e) => setStockDelta(Math.max(0, parseNumInput(e.target.value)))}
                            placeholder="عدد الكارتونات"
                            className="rounded-lg border border-[#D4D0C8] px-2.5 py-2 font-mono text-xs"
                          />
                          <input
                            value={stockNote}
                            onChange={(e) => setStockNote(e.target.value)}
                            placeholder="ملاحظة (اختياري)"
                            className="rounded-lg border border-[#D4D0C8] px-2.5 py-2 text-xs"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickStockAdjust(1)}
                            className="flex-1 rounded-lg bg-emerald-800 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                          >
                            + إضافة {stockDelta} كارتون للمخزون
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickStockAdjust(-1)}
                            className="rounded-lg border border-red-300 px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                          >
                            - خصم
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Left column: Quick POS Order Builder */}
              <div className="flex flex-col rounded-2xl border border-[#E2DFD9] bg-white p-4 shadow-sm lg:col-span-5">
                <h3 className="font-display text-lg font-bold">
                  الطلب الفوري ({posCart.length})
                </h3>

                {createdOrderNum ? (
                  <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                    <CheckCircle2 className="h-12 w-12 text-emerald-700" strokeWidth={1.5} />
                    <p className="mt-3 text-sm font-semibold">تم تسجيل الطلب المباشر بنجاح</p>
                    <p className="mt-1 font-mono text-lg font-bold" dir="ltr">{createdOrderNum}</p>
                    <button
                      type="button"
                      onClick={() => setCreatedOrderNum('')}
                      className="mt-5 rounded-lg bg-[#1E1D1B] px-5 py-2 text-xs font-medium text-white"
                    >
                      تجهيز طلب جديد
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleCreatePosOrder} className="mt-3 flex flex-1 flex-col gap-3">
                    <div className="max-h-56 flex-1 space-y-2 overflow-y-auto">
                      {posCart.length === 0 ? (
                        <div className="rounded-xl bg-[#FAF9F6] p-6 text-center text-xs text-[#6B6760]">
                          امسح أي منتج ثم اضغط «إضافة للطلب الفوري» ليظهر هنا.
                        </div>
                      ) : (
                        posCart.map((item, idx) => {
                          const c = computedPosItems[idx];
                          return (
                            <div key={`${item.product.id}_${item.saleUnit}`} className="flex items-center justify-between gap-2 rounded-xl border border-[#E2DFD9] bg-[#FAF9F6] p-2.5 text-xs">
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold">{item.product.name}</p>
                                <p className="text-[11px] text-[#6B6760]">
                                  {c?.cartons} ك · {c?.sqm} م² ·{' '}
                                  <span className="font-mono font-semibold text-[#171717]">
                                    {formatCurrencyAmount(c?.lineTotal || 0, currency)}
                                  </span>
                                </p>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPosCart((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x
                                      )
                                    )
                                  }
                                  className="rounded border border-[#D4D0C8] bg-white p-1"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="w-7 text-center font-mono text-[11px]">{item.quantity}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPosCart((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, quantity: x.quantity + 1 } : x
                                      )
                                    )
                                  }
                                  className="rounded border border-[#D4D0C8] bg-white p-1"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPosCart((prev) => prev.filter((_, i) => i !== idx))}
                                  className="mr-1 text-[#6B6760] hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="space-y-2 border-t border-[#E2DFD9] pt-3">
                      <input
                        required
                        placeholder="اسم العميل *"
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        className="w-full rounded-lg border border-[#D4D0C8] px-3 py-2 text-xs"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          required
                          placeholder="رقم الهاتف *"
                          value={custPhone}
                          onChange={(e) => setCustPhone(e.target.value)}
                          dir="ltr"
                          className="w-full rounded-lg border border-[#D4D0C8] px-3 py-2 font-mono text-xs"
                        />
                        <select
                          value={custGov}
                          onChange={(e) => setCustGov(e.target.value)}
                          className="w-full rounded-lg border border-[#D4D0C8] bg-white px-2.5 py-2 text-xs"
                        >
                          {IRAQI_GOVERNORATES.map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </select>
                      </div>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                        className="w-full rounded-lg border border-[#D4D0C8] bg-white px-3 py-2 text-xs"
                      >
                        <option value="showroom_cash">نقداً في المعرض (مدفوع فوراً)</option>
                        <option value="cash_on_delivery">الدفع عند الاستلام (آجل)</option>
                        <option value="bank_transfer">تحويل مصرفي (آجل لحين التأكيد)</option>
                      </select>

                      <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-[#4A4741]">
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={deductNow} onChange={(e) => setDeductNow(e.target.checked)} className="accent-[#1E1D1B]" />
                          خصم من المخزون فوراً
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={issueInvNow} onChange={(e) => setIssueInvNow(e.target.checked)} className="accent-[#1E1D1B]" />
                          إصدار فاتورة رسمية
                        </label>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#E2DFD9] pt-2 text-sm font-bold">
                        <span>الإجمالي</span>
                        <span className="font-mono tabular-nums">{formatCurrencyAmount(posTotal, currency)}</span>
                      </div>

                      <button
                        type="submit"
                        disabled={busy || posCart.length === 0}
                        className="w-full rounded-xl bg-[#1E1D1B] py-2.5 text-xs font-semibold text-white transition hover:bg-[#35332E] disabled:opacity-40"
                      >
                        {busy ? 'جارٍ تسجيل الطلب...' : 'تأكيد وإصدار الطلب الفوري'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
