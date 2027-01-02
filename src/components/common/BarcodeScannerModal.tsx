import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  FileDown,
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
  InvoiceRecord,
  OrderLineItem,
  OrderRecord,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
  SystemSettingsRecord,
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
import { exportInvoicePdf, exportOrderPdf } from '../../utils/pdfExport';
import { SafeImage } from './SafeImage';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  products: ProductRecord[];
  pricingMap: Record<string, ProductPricingRecord>;
  inventory: InventoryRecord[];
  warehouses: WarehouseRecord[];
  settings?: Partial<SystemSettingsRecord>;
  currency?: string;
  actorRole: 'root_owner' | 'main_admin';
  onCompleted: (message: string) => Promise<void>;
}

interface PosCartItem {
  product: ProductRecord;
  saleUnit: SaleUnit;
  quantity: number;
}

type PaymentPlanMode = 'full' | 'partial' | 'credit';

type NativeBarcodeDetector = {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<{ rawValue?: string }[]>;
};

function parseProductIdFromScan(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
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
    // ignore audio restriction
  }
}

export function BarcodeScannerModal({
  open,
  onClose,
  products,
  pricingMap,
  inventory,
  warehouses,
  settings,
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

  // POS Quick Order Cart & Payment Plan
  const [posCart, setPosCart] = useState<PosCartItem[]>([]);
  const [custName, setCustName] = useState('عميل المعرض (طلب مباشر)');
  const [custPhone, setCustPhone] = useState('');
  const [custAltPhone, setCustAltPhone] = useState('');
  const [custGov, setCustGov] = useState<string>(IRAQI_GOVERNORATES[0]);
  const [custDistrict, setCustDistrict] = useState('');
  const [custArea, setCustArea] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custMapLocation, setCustMapLocation] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'pickup' | 'delivery'>('pickup');
  const [paymentMethod, setPaymentMethod] = useState<'showroom_cash' | 'cash_on_delivery' | 'bank_transfer'>('showroom_cash');
  const [paymentPlan, setPaymentPlan] = useState<PaymentPlanMode>('full');
  const [paidAmountInput, setPaidAmountInput] = useState<number>(0);
  const [installmentCount, setInstallmentCount] = useState<number>(6);
  const [installmentMonths, setInstallmentMonths] = useState<number>(6);
  const [firstDueDate, setFirstDueDate] = useState<string>('');
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [guarantorIdNumber, setGuarantorIdNumber] = useState('');
  const [guarantorAddress, setGuarantorAddress] = useState('');
  const [guarantorWorkplace, setGuarantorWorkplace] = useState('');
  const [guarantorNotes, setGuarantorNotes] = useState('');
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [orderNotes, setOrderNotes] = useState('');
  const [deductNow, setDeductNow] = useState(true);
  const [issueInvNow, setIssueInvNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusType, setStatusType] = useState<'ok' | 'err'>('ok');
  const [createdOrderNum, setCreatedOrderNum] = useState('');
  const [createdOrderObj, setCreatedOrderObj] = useState<OrderRecord | null>(null);
  const [createdInvoiceObj, setCreatedInvoiceObj] = useState<InvoiceRecord | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const productsMap = useMemo(() => {
    const map: Record<string, ProductRecord> = {};
    for (const p of products) map[p.id] = p;
    return map;
  }, [products]);

  const inventoryByProduct = useMemo(() => {
    const map: Record<string, { cartons: number; sqm: number; pieces: number }> = {};
    for (const inv of inventory) {
      if (!map[inv.productId]) map[inv.productId] = { cartons: 0, sqm: 0, pieces: 0 };
      map[inv.productId].cartons += Number(inv.cartonsAvailable || 0);
      map[inv.productId].sqm += Number(inv.totalSqmAvailable || 0);
      map[inv.productId].pieces += Number(inv.totalPiecesAvailable || 0);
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
        setStatusType('ok');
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
      setCameraError('المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة. استخدم قارئ الباركود USB أو البحث اليدوي.');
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

            if (detector) {
              try {
                const hits = await detector.detect(canvas);
                if (hits.length > 0 && hits[0].rawValue) {
                  findAndSelectCode(hits[0].rawValue);
                }
              } catch {
                // fallback to jsQR
              }
            }

            try {
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const qr = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (qr?.data) {
                findAndSelectCode(qr.data);
              }
            } catch {
              // ignore transient canvas read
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
      setCameraError('تعذر فتح الكاميرا — تأكد من منح صلاحية الكاميرا أو استخدم قارئ الباركود / البحث اليدوي.');
      setCameraActive(false);
    }
  }, [findAndSelectCode, stopCamera]);

  useEffect(() => {
    if (open) {
      setCreatedOrderNum('');
      setCreatedOrderObj(null);
      setCreatedInvoiceObj(null);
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

  const matchedPricing = matchedProduct ? pricingMap[matchedProduct.id] ?? null : null;
  const matchedPiecePrice = useMemo(() => {
    if (!matchedProduct || !matchedPricing) return 0;
    if (matchedPricing.pricePerPiece > 0) return matchedPricing.pricePerPiece;
    return matchedProduct.piecesPerCarton > 0
      ? Math.round(matchedPricing.pricePerCarton / matchedProduct.piecesPerCarton)
      : 0;
  }, [matchedProduct, matchedPricing]);

  const matchedCalc = useMemo(() => {
    if (!matchedProduct) return null;
    return calculateCeramicQuantity(matchedProduct, matchedPricing, unit, Math.max(0.01, qty || 1));
  }, [matchedProduct, matchedPricing, unit, qty]);

  const matchedStock = matchedProduct ? inventoryByProduct[matchedProduct.id] ?? { cartons: 0, sqm: 0, pieces: 0 } : null;
  const matchedStockInsufficient = Boolean(matchedCalc && matchedStock && matchedCalc.cartons > matchedStock.cartons);

  const handleAddMatchedToPos = () => {
    if (!matchedProduct) return;
    const safeQty = Math.max(unit === 'sqm' ? 0.1 : 1, qty || 1);
    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === matchedProduct.id && i.saleUnit === unit);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: Number((copy[idx].quantity + safeQty).toFixed(2)) };
        return copy;
      }
      return [...prev, { product: matchedProduct, saleUnit: unit, quantity: safeQty }];
    });
    setStatusType('ok');
    setStatusMsg(`تمت إضافة "${matchedProduct.name}" (${matchedCalc?.breakdownShort || ''}) إلى الطلب الفوري.`);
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
      setStatusType('ok');
      setStatusMsg(
        direction > 0
          ? `تمت إضافة ${Math.abs(delta)} كارتون لرصيد "${matchedProduct.name}".`
          : `تم خصم ${Math.abs(delta)} كارتون من رصيد "${matchedProduct.name}".`
      );
      await onCompleted('تم تحديث المخزون عبر الماسح.');
    } catch (err) {
      setStatusType('err');
      setStatusMsg(err instanceof Error ? err.message : 'تعذر تعديل المخزون.');
    } finally {
      setBusy(false);
    }
  };

  const computedPosItems = useMemo<(OrderLineItem & { breakdownShort: string; recommendationText: string })[]>(() => {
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
        breakdownShort: calc.breakdownShort,
        recommendationText: calc.recommendationText,
      };
    });
  }, [posCart, pricingMap]);

  const posSubtotal = useMemo(
    () => computedPosItems.reduce((s, it) => s + it.lineTotal, 0),
    [computedPosItems]
  );

  const posFinalTotal = useMemo(
    () => Math.max(0, posSubtotal - Math.min(posSubtotal, Math.max(0, discountAmount))),
    [posSubtotal, discountAmount]
  );

  const resolvedPaidAmount = useMemo(() => {
    if (paymentPlan === 'full') return posFinalTotal;
    return Math.max(0, Math.min(posFinalTotal, paidAmountInput));
  }, [paymentPlan, posFinalTotal, paidAmountInput]);

  const resolvedRemainingAmount = Math.max(0, posFinalTotal - resolvedPaidAmount);
  const perInstallmentAmount =
    installmentCount > 0 && resolvedRemainingAmount > 0
      ? Math.ceil(resolvedRemainingAmount / installmentCount)
      : 0;

  const handleCreatePosOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedPosItems.length === 0) return;
    if (custPhone.trim().length < 6) {
      setStatusType('err');
      setStatusMsg('يرجى إدخال رقم هاتف العميل لإتمام الطلب.');
      return;
    }

    setBusy(true);
    setStatusMsg('');
    try {
      const orderNumber = generateOrderNumber();
      const orderId = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const cleanItems: OrderLineItem[] = computedPosItems.map((it) => ({
        productId: it.productId,
        name: it.name,
        sku: it.sku,
        dimensions: it.dimensions,
        saleUnit: it.saleUnit,
        requestedQty: it.requestedQty,
        cartons: it.cartons,
        sqm: it.sqm,
        pieces: it.pieces,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      }));

      const paymentSummaryNote =
        paymentPlan === 'full'
          ? 'الدفع: مدفوع بالكامل.'
          : paymentPlan === 'partial'
          ? `الدفع: واصل ${formatCurrencyAmount(resolvedPaidAmount, currency)} · المتبقي ${formatCurrencyAmount(resolvedRemainingAmount, currency)}.`
          : `الدفع: أقساط (دفعة أولى ${formatCurrencyAmount(resolvedPaidAmount, currency)} · المتبقي ${formatCurrencyAmount(resolvedRemainingAmount, currency)} · ${installmentCount} أقساط على ${installmentMonths} أشهر ≈ ${formatCurrencyAmount(perInstallmentAmount, currency)}/قسط${firstDueDate ? ` · أول قسط: ${firstDueDate}` : ''}${guarantorName.trim() ? ` · الكفيل: ${guarantorName.trim()}` : ''}).`;

      const combinedNotes = [
        'طلب نقطة بيع مباشر (باركود)',
        paymentSummaryNote,
        orderNotes.trim(),
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 600);

      const orderPayload = {
        orderNumber,
        sourceType: 'main_store' as const,
        branchId: 'main_store',
        customerName: custName.trim() || 'عميل المعرض',
        phone: custPhone.trim(),
        altPhone: custAltPhone.trim(),
        governorate: custGov,
        district: custDistrict.trim(),
        area: custArea.trim(),
        address:
          custAddress.trim() ||
          (deliveryMethod === 'pickup' ? 'استلام من المعرض (نقطة بيع)' : 'توصيل للموقع (نقطة بيع)'),
        mapLocation: custMapLocation.trim(),
        deliveryMethod,
        paymentMethod,
        discountCode: '',
        discountAmount: Math.min(posSubtotal, Math.max(0, discountAmount)),
        subtotal: posSubtotal,
        finalTotal: posFinalTotal,
        hasPriceSnapshot: posFinalTotal > 0,
        notes: combinedNotes,
        status: 'pending' as const,
        inventoryDeducted: false,
        itemsSummary: cleanItems,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'orders', orderId), orderPayload);

      const whId = stockWarehouseId || warehouses[0]?.id || 'main_warehouse';
      const orderObj = {
        id: orderId,
        ...orderPayload,
        createdAt: undefined,
        updatedAt: undefined,
      } as OrderRecord;

      if (deductNow) {
        await updateOrderStatusWithTransaction({
          order: orderObj,
          toStatus: 'confirmed',
          note: 'تأكيد وخصم مخزن تلقائي من طلب الباركود المباشر',
          warehouseId: whId,
          productsMap,
          deductInventory: true,
          actorRole,
        });
      }

      let generatedInvoice: InvoiceRecord | null = null;
      if (issueInvNow) {
        const invId = await issueInvoiceForOrder({
          order: { ...orderObj, inventoryDeducted: deductNow },
          paidAmount: resolvedPaidAmount,
          cogsEstimate: 0,
          actorRole,
          paymentPlan,
          downPayment: paymentPlan === 'credit' ? resolvedPaidAmount : undefined,
          installmentCount: paymentPlan === 'credit' ? installmentCount : undefined,
          installmentMonths: paymentPlan === 'credit' ? installmentMonths : undefined,
          monthlyInstallment: paymentPlan === 'credit' ? perInstallmentAmount : undefined,
          firstDueDate: paymentPlan === 'credit' ? firstDueDate : undefined,
          guarantorName: paymentPlan === 'credit' ? guarantorName : undefined,
          guarantorPhone: paymentPlan === 'credit' ? guarantorPhone : undefined,
          guarantorIdNumber: paymentPlan === 'credit' ? guarantorIdNumber : undefined,
          guarantorAddress: paymentPlan === 'credit' ? guarantorAddress : undefined,
          guarantorWorkplace: paymentPlan === 'credit' ? guarantorWorkplace : undefined,
          guarantorNotes: paymentPlan === 'credit' ? guarantorNotes : undefined,
        });
        generatedInvoice = {
          id: invId,
          invoiceNumber: `INV-${orderNumber.replace(/^ORD-/, '')}`,
          orderId,
          orderNumber,
          customerName: orderObj.customerName,
          customerPhone: orderObj.phone,
          customerAddress: [orderObj.governorate, orderObj.district, orderObj.area, orderObj.address]
            .filter(Boolean)
            .join(' - '),
          mapLocation: orderObj.mapLocation,
          branchId: orderObj.branchId,
          items: cleanItems,
          subtotal: posSubtotal,
          discount: orderPayload.discountAmount,
          finalTotal: posFinalTotal,
          paidAmount: resolvedPaidAmount,
          remainingAmount: resolvedRemainingAmount,
          paymentPlan,
          downPayment: paymentPlan === 'credit' ? resolvedPaidAmount : undefined,
          installmentCount: paymentPlan === 'credit' ? installmentCount : undefined,
          installmentMonths: paymentPlan === 'credit' ? installmentMonths : undefined,
          monthlyInstallment: paymentPlan === 'credit' ? perInstallmentAmount : undefined,
          firstDueDate: paymentPlan === 'credit' ? firstDueDate : undefined,
          guarantorName: paymentPlan === 'credit' ? guarantorName : undefined,
          guarantorPhone: paymentPlan === 'credit' ? guarantorPhone : undefined,
          guarantorIdNumber: paymentPlan === 'credit' ? guarantorIdNumber : undefined,
          guarantorAddress: paymentPlan === 'credit' ? guarantorAddress : undefined,
          guarantorWorkplace: paymentPlan === 'credit' ? guarantorWorkplace : undefined,
          guarantorNotes: paymentPlan === 'credit' ? guarantorNotes : undefined,
          createdBy: actorRole,
        };
      }

      setCreatedOrderNum(orderNumber);
      setCreatedOrderObj(orderObj);
      setCreatedInvoiceObj(generatedInvoice);
      setPosCart([]);
      setCustPhone('');
      setCustAltPhone('');
      setCustDistrict('');
      setCustArea('');
      setCustAddress('');
      setCustMapLocation('');
      setDiscountAmount(0);
      setOrderNotes('');
      setPaidAmountInput(0);
      setFirstDueDate('');
      setGuarantorName('');
      setGuarantorPhone('');
      setGuarantorIdNumber('');
      setGuarantorAddress('');
      setGuarantorWorkplace('');
      setGuarantorNotes('');
      setPaymentPlan('full');
      await onCompleted(`تم إنشاء الطلب المباشر ${orderNumber} بنجاح.`);
    } catch (err) {
      setStatusType('err');
      setStatusMsg(err instanceof Error ? err.message : 'تعذر إنشاء الطلب.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCreatedPdf = async () => {
    setExportingPdf(true);
    try {
      const pdfSettings = settings || { storeName: 'قصر السيراميك', currency };
      if (createdInvoiceObj) {
        await exportInvoicePdf(createdInvoiceObj, pdfSettings, undefined, products, 'classic');
      } else if (createdOrderObj) {
        await exportOrderPdf(createdOrderObj, pdfSettings, undefined, products, 'classic');
      }
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-5"
          onClick={() => {
            stopCamera();
            onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 10 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[#E4E4E7] bg-[#FAFAFA] text-[#09090B] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[#E4E4E7] bg-white px-5 py-3.5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#18181B] text-white">
                  <ScanLine className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-[#09090B]">نقطة البيع وماسح الباركود / QR المباشر</h2>
                  <p className="text-[11px] text-[#71717A]">
                    يعرض سعر المتر والكارتون والقطعة فوراً مع حاسبة الكارتون والقطع المتبقية وخيارات الدفع الكامل أو الجزئي أو الأقساط
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E4E7] bg-white text-[#52525B] hover:bg-[#F4F4F5]"
                aria-label="إغلاق الماسح"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-12 lg:p-5">
              {/* Right column: Camera + Search + Matched Product Card */}
              <div className="space-y-4 lg:col-span-7">
                <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-[#09090B] text-white">
                  <div className="relative aspect-[16/9] max-h-[260px] w-full">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                    />
                    <canvas ref={canvasRef} className="hidden" />

                    {cameraActive && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="relative h-36 w-56 rounded-xl border-2 border-white/75 shadow-[0_0_0_999px_rgba(0,0,0,0.42)]">
                          <motion.div
                            animate={{ y: [6, 130, 6] }}
                            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                            className="h-0.5 w-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]"
                          />
                        </div>
                      </div>
                    )}

                    {!cameraActive && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                        <CameraOff className="h-9 w-9 text-white/45" strokeWidth={1.5} />
                        <p className="mt-2 max-w-sm text-xs text-white/75">
                          {cameraError || 'الكاميرا متوقفة حالياً — اضغط لتشغيل المسح المباشر'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#18181B] px-4 py-2 text-xs">
                    <span className="truncate text-[#A1A1AA]">
                      {lastScannedRaw ? `آخر قراءة: ${lastScannedRaw}` : 'يدعم QR Code + CODE128 + EAN13'}
                    </span>
                    <button
                      type="button"
                      onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                      className="flex shrink-0 items-center gap-1.5 rounded-md bg-white px-3 py-1 text-[11px] font-semibold text-[#09090B] hover:bg-[#F4F4F5]"
                    >
                      {cameraActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                      {cameraActive ? 'إيقاف' : 'تشغيل الكاميرا'}
                    </button>
                  </div>
                </div>

                {/* USB Scanner / Manual Input */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    findAndSelectCode(manualCode);
                    setManualCode('');
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
                    <input
                      ref={inputRef}
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="امسح بقارئ USB أو اكتب الباركود / SKU / رابط المنتج..."
                      dir="ltr"
                      className="h-10 w-full rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-10 font-mono text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#18181B] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="h-10 rounded-lg bg-[#18181B] px-5 text-xs font-medium text-white hover:bg-[#27272A]"
                  >
                    بحث
                  </button>
                </form>

                {notFoundCode && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
                    لم يتم العثور على منتج مطابق للرمز:{' '}
                    <span className="font-mono font-semibold" dir="ltr">{notFoundCode}</span>
                  </div>
                )}

                {statusMsg && (
                  <div
                    className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
                      statusType === 'err'
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    }`}
                  >
                    {statusMsg}
                  </div>
                )}

                {/* Matched Product Rich Card: ALL 3 Prices + Stock + Calculator */}
                {matchedProduct && (
                  <div className="rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <div className="flex gap-3.5">
                      <SafeImage
                        src={matchedProduct.imageUrls[0]}
                        alt={matchedProduct.name}
                        className="h-20 w-20 shrink-0 rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-base font-bold text-[#09090B]">{matchedProduct.name}</h3>
                        <p className="mt-0.5 text-[11px] text-[#71717A]">
                          {matchedProduct.dimensions} · {matchedProduct.brand} ·{' '}
                          <span className="font-mono" dir="ltr">SKU: {matchedProduct.sku}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                          <span className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2 py-0.5 font-mono tabular-nums text-[#09090B]">
                            المتاح: {matchedStock?.cartons ?? 0} كارتون ({(matchedStock?.sqm ?? 0).toFixed(1)} م²)
                          </span>
                          <span className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2 py-0.5 font-mono text-[#52525B]">
                            التعبئة: {matchedProduct.sqmPerCarton} م² / {matchedProduct.piecesPerCarton} قطعة
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* All 3 Prices Strip */}
                    {matchedPricing ? (
                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 text-center">
                        <div>
                          <span className="block text-[10px] text-[#71717A]">سعر المتر</span>
                          <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">
                            {formatCurrencyAmount(matchedPricing.pricePerMeter, currency)}
                          </span>
                        </div>
                        <div className="border-x border-[#E4E4E7]">
                          <span className="block text-[10px] text-[#71717A]">سعر الكارتون</span>
                          <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">
                            {formatCurrencyAmount(matchedPricing.pricePerCarton, currency)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-[#71717A]">سعر القطعة</span>
                          <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">
                            {formatCurrencyAmount(matchedPiecePrice, currency)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                        لم يتم تحديد سعر لهذا المنتج بعد في قائمة الأسعار.
                      </div>
                    )}

                    {/* Action Mode Tabs */}
                    <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-lg bg-[#F4F4F5] p-1">
                      <button
                        type="button"
                        onClick={() => setMode('order')}
                        className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition ${
                          mode === 'order' ? 'bg-white text-[#09090B] shadow-xs' : 'text-[#52525B] hover:text-[#09090B]'
                        }`}
                      >
                        <ShoppingBag className="h-3.5 w-3.5" /> طلب مباشر للعميل
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('stock')}
                        className={`flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition ${
                          mode === 'stock' ? 'bg-white text-[#09090B] shadow-xs' : 'text-[#52525B] hover:text-[#09090B]'
                        }`}
                      >
                        <PackagePlus className="h-3.5 w-3.5" /> تعديل المخزون
                      </button>
                    </div>

                    {mode === 'order' && matchedCalc ? (
                      <div className="mt-3 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={unit}
                            onChange={(e) => setUnit(e.target.value as SaleUnit)}
                            className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium"
                          >
                            {(matchedProduct.saleUnits?.length ? matchedProduct.saleUnits : (['carton', 'sqm', 'piece'] as SaleUnit[])).map((u) => (
                              <option key={u} value={u}>{SALE_UNIT_LABELS[u]}</option>
                            ))}
                          </select>
                          <div className="flex items-center rounded-lg border border-[#E4E4E7] bg-white">
                            <button
                              type="button"
                              onClick={() => setQty((prev) => Math.max(unit === 'sqm' ? 0.5 : 1, Number((prev - (unit === 'sqm' ? 0.5 : 1)).toFixed(2))))}
                              className="flex h-9 w-8 items-center justify-center text-[#52525B] hover:bg-[#F4F4F5]"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <input
                              type="number"
                              min={0.1}
                              step={unit === 'sqm' ? 0.1 : 1}
                              value={numInputValue(qty)}
                              onChange={(e) => setQty(Math.max(0.1, parseNumInput(e.target.value) || 1))}
                              className="h-9 w-16 border-x border-[#E4E4E7] text-center font-mono text-xs font-semibold focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setQty((prev) => Number((prev + (unit === 'sqm' ? 0.5 : 1)).toFixed(2)))}
                              className="flex h-9 w-8 items-center justify-center text-[#52525B] hover:bg-[#F4F4F5]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={handleAddMatchedToPos}
                            className="h-9 flex-1 rounded-lg bg-[#18181B] px-4 text-xs font-semibold text-white transition hover:bg-[#27272A]"
                          >
                            إضافة للسلة ({formatCurrencyAmount(matchedCalc.subtotal, currency)})
                          </button>
                        </div>

                        {/* Exact Cartons + Loose Pieces Recommendation */}
                        <div
                          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] font-medium ${
                            matchedStockInsufficient
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#18181B]'
                          }`}
                        >
                          {matchedStockInsufficient && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />}
                          <div>
                            <p>{matchedCalc.recommendationText}</p>
                            <p className="mt-0.5 font-mono text-[10px] font-normal text-[#71717A]">
                              الإجمالي: {matchedCalc.pieces} قطعة · {matchedCalc.sqm} م² · القطعة {matchedCalc.sqmPerPiece} م²
                              {matchedStockInsufficient ? ' · تنبيه: الكمية تتجاوز الرصيد المتاح!' : ''}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <select
                            value={stockWarehouseId}
                            onChange={(e) => setStockWarehouseId(e.target.value)}
                            className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
                          >
                            {warehouses.length === 0 ? (
                              <option value="main_warehouse">المخزن الرئيسي</option>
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
                            className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                          />
                          <input
                            value={stockNote}
                            onChange={(e) => setStockNote(e.target.value)}
                            placeholder="ملاحظة (اختياري)"
                            className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickStockAdjust(1)}
                            className="h-9 flex-1 rounded-lg bg-emerald-700 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            + إضافة {stockDelta} كارتون
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickStockAdjust(-1)}
                            className="h-9 rounded-lg border border-red-200 bg-red-50 px-4 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            - خصم
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Left column: Quick POS Order Builder with Full/Partial/Installment Payment */}
              <div className="flex flex-col rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-5">
                <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                  <h3 className="text-sm font-bold text-[#09090B]">
                    سلة الطلب الفوري ({posCart.length})
                  </h3>
                  {posCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPosCart([])}
                      className="text-[11px] font-medium text-[#71717A] hover:text-red-700"
                    >
                      تفريغ
                    </button>
                  )}
                </div>

                {createdOrderNum ? (
                  <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                    <CheckCircle2 className="h-12 w-12 text-emerald-600" strokeWidth={1.6} />
                    <p className="mt-3 text-sm font-bold text-[#09090B]">تم تسجيل الطلب بنجاح</p>
                    <p className="mt-1 font-mono text-lg font-bold text-[#09090B]" dir="ltr">{createdOrderNum}</p>
                    {createdInvoiceObj && (
                      <p className="mt-1 text-xs text-[#71717A]">
                        المدفوع: {formatCurrencyAmount(createdInvoiceObj.paidAmount, currency)} · المتبقي:{' '}
                        {formatCurrencyAmount(createdInvoiceObj.remainingAmount, currency)}
                      </p>
                    )}
                    <div className="mt-5 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        disabled={exportingPdf}
                        onClick={() => void handleExportCreatedPdf()}
                        className="flex h-9 items-center gap-1.5 rounded-lg bg-[#18181B] px-4 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        {exportingPdf ? 'جارٍ التصدير...' : 'طباعة / PDF الفاتورة'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatedOrderNum('');
                          setCreatedOrderObj(null);
                          setCreatedInvoiceObj(null);
                        }}
                        className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-4 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                      >
                        طلب جديد
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleCreatePosOrder} className="mt-3 flex flex-1 flex-col gap-3">
                    {/* Cart items */}
                    <div className="max-h-40 flex-1 space-y-2 overflow-y-auto">
                      {posCart.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-[#E4E4E7] bg-[#FAFAFA] p-6 text-center text-xs text-[#71717A]">
                          امسح أي منتج ثم اضغط «إضافة للسلة» ليظهر هنا.
                        </div>
                      ) : (
                        posCart.map((item, idx) => {
                          const c = computedPosItems[idx];
                          return (
                            <div
                              key={`${item.product.id}_${item.saleUnit}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-semibold text-[#09090B]">{item.product.name}</p>
                                <p className="mt-0.5 text-[10px] text-[#71717A]">
                                  {c?.breakdownShort} · {c?.sqm} م² ·{' '}
                                  <span className="font-mono font-bold text-[#09090B]">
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
                                        i === idx ? { ...x, quantity: Math.max(1, Number((x.quantity - 1).toFixed(2))) } : x
                                      )
                                    )
                                  }
                                  className="flex h-6 w-6 items-center justify-center rounded border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5]"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span className="w-7 text-center font-mono text-[11px] font-semibold">{item.quantity}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPosCart((prev) =>
                                      prev.map((x, i) =>
                                        i === idx ? { ...x, quantity: Number((x.quantity + 1).toFixed(2)) } : x
                                      )
                                    )
                                  }
                                  className="flex h-6 w-6 items-center justify-center rounded border border-[#E4E4E7] bg-white hover:bg-[#F4F4F5]"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPosCart((prev) => prev.filter((_, i) => i !== idx))}
                                  className="mr-1 rounded p-1 text-[#71717A] hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Complete Customer & Delivery Details */}
                    <div className="space-y-2 border-t border-[#E4E4E7] pt-3">
                      <input
                        required
                        placeholder="اسم العميل *"
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 text-xs focus:border-[#18181B] focus:outline-none"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          required
                          placeholder="رقم الهاتف *"
                          value={custPhone}
                          onChange={(e) => setCustPhone(e.target.value)}
                          dir="ltr"
                          className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 font-mono text-xs focus:border-[#18181B] focus:outline-none"
                        />
                        <input
                          placeholder="هاتف بديل (اختياري)"
                          value={custAltPhone}
                          onChange={(e) => setCustAltPhone(e.target.value)}
                          dir="ltr"
                          className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 font-mono text-xs focus:border-[#18181B] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={custGov}
                          onChange={(e) => setCustGov(e.target.value)}
                          className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-2 text-xs"
                        >
                          {IRAQI_GOVERNORATES.map((g) => (
                            <option key={g} value={g}>{g}</option>
                          ))}
                        </select>
                        <input
                          placeholder="القضاء"
                          value={custDistrict}
                          onChange={(e) => setCustDistrict(e.target.value)}
                          className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs focus:border-[#18181B] focus:outline-none"
                        />
                        <input
                          placeholder="المنطقة / الحي"
                          value={custArea}
                          onChange={(e) => setCustArea(e.target.value)}
                          className="h-9 rounded-lg border border-[#E4E4E7] px-2.5 text-xs focus:border-[#18181B] focus:outline-none"
                        />
                      </div>

                      <input
                        placeholder="العنوان التفصيلي (الشارع، أقرب نقطة دالة)"
                        value={custAddress}
                        onChange={(e) => setCustAddress(e.target.value)}
                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 text-xs focus:border-[#18181B] focus:outline-none"
                      />

                      <input
                        placeholder="رابط اللوكيشن Google Maps (اختياري)"
                        value={custMapLocation}
                        onChange={(e) => setCustMapLocation(e.target.value)}
                        dir="ltr"
                        className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 font-mono text-[11px] focus:border-[#18181B] focus:outline-none"
                      />

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={deliveryMethod}
                          onChange={(e) => setDeliveryMethod(e.target.value as 'pickup' | 'delivery')}
                          className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
                        >
                          <option value="pickup">استلام من المعرض</option>
                          <option value="delivery">توصيل للموقع</option>
                        </select>
                        <select
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                          className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
                        >
                          <option value="showroom_cash">نقداً بالمعرض</option>
                          <option value="bank_transfer">تحويل مصرفي</option>
                          <option value="cash_on_delivery">الدفع عند الاستلام</option>
                        </select>
                      </div>

                      {/* Full / Partial / Installment Payment Plan */}
                      <div className="space-y-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                        <p className="text-[11px] font-semibold text-[#3F3F46]">حالة التسديد / الأقساط</p>
                        <div className="grid grid-cols-3 gap-1">
                          {[
                            { id: 'full' as const, label: 'مدفوع كامل' },
                            { id: 'partial' as const, label: 'واصل جزء' },
                            { id: 'credit' as const, label: 'آجل / أقساط' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setPaymentPlan(opt.id);
                                if (opt.id === 'partial' && paidAmountInput === 0 && posFinalTotal > 0) {
                                  setPaidAmountInput(Math.round(posFinalTotal * 0.5));
                                } else if (opt.id === 'credit' && paidAmountInput >= posFinalTotal) {
                                  setPaidAmountInput(0);
                                }
                              }}
                              className={`h-8 rounded-md border text-[11px] font-medium transition ${
                                paymentPlan === opt.id
                                  ? 'border-[#18181B] bg-[#18181B] text-white'
                                  : 'border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {(paymentPlan === 'partial' || paymentPlan === 'credit') && (
                          <div className="space-y-1.5">
                            <label className="block text-[10px] font-medium text-[#52525B]">
                              {paymentPlan === 'credit' ? 'الدفعة الأولى (الواصل الآن)' : 'المبلغ الواصل الآن'}
                            </label>
                            <div className="flex gap-1.5">
                              <input
                                type="number"
                                min={0}
                                max={posFinalTotal}
                                value={numInputValue(paidAmountInput)}
                                onChange={(e) => setPaidAmountInput(Math.max(0, Math.min(posFinalTotal, parseNumInput(e.target.value))))}
                                placeholder="0"
                                className="h-8 flex-1 rounded-md border border-[#E4E4E7] bg-white px-2.5 font-mono text-xs"
                              />
                              {[0, 25, 50, 75].map((pct) => (
                                <button
                                  key={pct}
                                  type="button"
                                  onClick={() => setPaidAmountInput(Math.round((posFinalTotal * pct) / 100))}
                                  className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 font-mono text-[10px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                                >
                                  {pct}%
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {paymentPlan === 'credit' && (
                          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2.5">
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="mb-0.5 block text-[10px] font-medium text-amber-900">عدد الأقساط (مقسّم على كم مرة)</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={120}
                                  value={installmentCount}
                                  onChange={(e) => setInstallmentCount(Math.max(1, parseNumInput(e.target.value)))}
                                  className="h-8 w-full rounded-md border border-amber-300 bg-white px-2 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-0.5 block text-[10px] font-medium text-amber-900">المدة (عدد الأشهر)</label>
                                <input
                                  type="number"
                                  min={1}
                                  max={120}
                                  value={installmentMonths}
                                  onChange={(e) => setInstallmentMonths(Math.max(1, parseNumInput(e.target.value)))}
                                  className="h-8 w-full rounded-md border border-amber-300 bg-white px-2 font-mono text-xs"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#09090B]">
                              <span>قيمة كل قسط:</span>
                              <span className="font-mono text-amber-800">{formatCurrencyAmount(perInstallmentAmount, currency)}</span>
                            </div>

                            <div>
                              <label className="mb-0.5 block text-[10px] font-medium text-amber-900">موعد أول قسط</label>
                              <input
                                type="date"
                                value={firstDueDate}
                                onChange={(e) => setFirstDueDate(e.target.value)}
                                className="h-8 w-full rounded-md border border-amber-300 bg-white px-2 font-mono text-xs"
                              />
                            </div>

                            <div className="space-y-1.5 border-t border-amber-200 pt-2">
                              <p className="text-[10px] font-bold text-amber-900">بيانات الكفيل القانوني (حسب العرف العراقي — اختياري)</p>
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  placeholder="اسم الكفيل الرباعي"
                                  value={guarantorName}
                                  onChange={(e) => setGuarantorName(e.target.value)}
                                  className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 text-[11px]"
                                />
                                <input
                                  placeholder="هاتف الكفيل"
                                  value={guarantorPhone}
                                  onChange={(e) => setGuarantorPhone(e.target.value)}
                                  dir="ltr"
                                  className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 font-mono text-[11px]"
                                />
                                <input
                                  placeholder="رقم البطاقة الموحدة / الهوية"
                                  value={guarantorIdNumber}
                                  onChange={(e) => setGuarantorIdNumber(e.target.value)}
                                  dir="ltr"
                                  className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 font-mono text-[11px]"
                                />
                                <input
                                  placeholder="جهة العمل / الوظيفة"
                                  value={guarantorWorkplace}
                                  onChange={(e) => setGuarantorWorkplace(e.target.value)}
                                  className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 text-[11px]"
                                />
                              </div>
                              <input
                                placeholder="عنوان سكن الكفيل"
                                value={guarantorAddress}
                                onChange={(e) => setGuarantorAddress(e.target.value)}
                                className="h-8 w-full rounded-md border border-[#E4E4E7] bg-white px-2 text-[11px]"
                              />
                              <input
                                placeholder="ملاحظات التعهد / الكفالة"
                                value={guarantorNotes}
                                onChange={(e) => setGuarantorNotes(e.target.value)}
                                className="h-8 w-full rounded-md border border-[#E4E4E7] bg-white px-2 text-[11px]"
                              />
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between border-t border-[#E4E4E7] pt-1.5 text-[11px]">
                          <span className="font-medium text-emerald-700">
                            الواصل: <span className="font-mono tabular-nums">{formatCurrencyAmount(resolvedPaidAmount, currency)}</span>
                          </span>
                          <span className={resolvedRemainingAmount > 0 ? 'font-medium text-amber-700' : 'text-[#71717A]'}>
                            المتبقي: <span className="font-mono tabular-nums">{formatCurrencyAmount(resolvedRemainingAmount, currency)}</span>
                          </span>
                        </div>
                      </div>

                      {/* Optional Discount & Notes */}
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={0}
                          value={numInputValue(discountAmount)}
                          onChange={(e) => setDiscountAmount(Math.max(0, parseNumInput(e.target.value)))}
                          placeholder="خصم (اختياري)"
                          className="h-8 rounded-lg border border-[#E4E4E7] px-2.5 font-mono text-xs"
                        />
                        <input
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder="ملاحظات التوصيل / الطلب"
                          className="h-8 rounded-lg border border-[#E4E4E7] px-2.5 text-xs"
                        />
                      </div>

                      <div className="flex flex-wrap gap-3 pt-0.5 text-[11px] text-[#3F3F46]">
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={deductNow} onChange={(e) => setDeductNow(e.target.checked)} className="accent-[#18181B]" />
                          خصم من المخزن فوراً
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={issueInvNow} onChange={(e) => setIssueInvNow(e.target.checked)} className="accent-[#18181B]" />
                          إصدار فاتورة رسمية
                        </label>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#E4E4E7] pt-2 text-sm font-bold text-[#09090B]">
                        <span>الإجمالي النهائي</span>
                        <span className="font-mono tabular-nums">{formatCurrencyAmount(posFinalTotal, currency)}</span>
                      </div>

                      <button
                        type="submit"
                        disabled={busy || posCart.length === 0}
                        className="h-10 w-full rounded-lg bg-[#18181B] text-xs font-semibold text-white transition hover:bg-[#27272A] disabled:opacity-40"
                      >
                        {busy ? 'جارٍ تسجيل الطلب...' : 'تأكيد الطلب وإصدار الفاتورة'}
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
