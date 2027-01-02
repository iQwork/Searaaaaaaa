import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { FileDown, FileText, Search, X } from 'lucide-react';
import { db } from '../../firebase';
import type {
  OrderRecord,
  OrderStatus,
  OrderStatusHistoryRecord,
  ProductCostRecord,
  ProductRecord,
  WarehouseRecord,
} from '../../types/commerce';
import {
  issueInvoiceForOrder,
  updateOrderStatusWithTransaction,
} from '../../services/firestoreService';
import {
  calculateCeramicQuantity,
  exportToCsv,
  formatCurrencyAmount,
  formatDateTime,
  numInputValue,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_LIST,
  parseNumInput,
  validateSafeHref,
} from '../../utils/ceramic';
import { exportOrderPdf, exportTablePdf, type InvoicePdfTemplate } from '../../utils/pdfExport';
import { useStore } from '../../contexts/StoreContext';

const TEMPLATE_STORAGE_KEY = 'ceramic_invoice_pdf_template';

function readSavedTemplate(): InvoicePdfTemplate {
  try {
    const v = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (v === 'modern' || v === 'professional' || v === 'classic') return v;
  } catch {
    // ignore storage errors
  }
  return 'classic';
}

interface Props {
  orders: OrderRecord[];
  products: ProductRecord[];
  costsMap: Record<string, ProductCostRecord>;
  warehouses: WarehouseRecord[];
  actorRole: 'root_owner' | 'main_admin';
  initialOrderSearch?: { q: string; seq: number };
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const DELIVERY_LABELS: Record<string, string> = {
  pickup: 'استلام من المعرض',
  delivery: 'توصيل إلى الموقع',
};

const PAYMENT_LABELS: Record<string, string> = {
  cash_on_delivery: 'الدفع عند الاستلام',
  bank_transfer: 'تحويل مصرفي',
  showroom_cash: 'نقداً في المعرض',
};

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  under_review: 'bg-sky-50 text-sky-800 border-sky-200',
  approved: 'bg-blue-50 text-blue-800 border-blue-200',
  confirmed: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  preparing: 'bg-violet-50 text-violet-800 border-violet-200',
  ready: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  shipped: 'bg-teal-50 text-teal-800 border-teal-200',
  delivered: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  rejected: 'bg-rose-50 text-rose-800 border-rose-200',
  cancelled: 'bg-zinc-100 text-zinc-700 border-zinc-200',
};

type StatusGroupTab =
  | 'all'
  | 'pending'
  | 'under_review'
  | 'accepted'
  | 'shipping'
  | 'delivered'
  | 'closed';

const STATUS_GROUP_TABS: { id: StatusGroupTab; label: string; statuses?: OrderStatus[] }[] = [
  { id: 'all', label: 'الكل' },
  { id: 'pending', label: 'بانتظار المراجعة', statuses: ['pending'] },
  { id: 'under_review', label: 'قيد المراجعة', statuses: ['under_review'] },
  { id: 'accepted', label: 'المقبول والمؤكد', statuses: ['approved', 'confirmed'] },
  { id: 'shipping', label: 'قيد التجهيز والشحن', statuses: ['preparing', 'ready', 'shipped'] },
  { id: 'delivered', label: 'مكتمل ومسلّم', statuses: ['delivered'] },
  { id: 'closed', label: 'المرفوض والملغي', statuses: ['rejected', 'cancelled'] },
];

export function AdminOrdersTab({
  orders,
  products,
  costsMap,
  warehouses,
  actorRole,
  initialOrderSearch,
  onRefresh,
  onNotify,
}: Props) {
  const { settings } = useStore();
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [statusTab, setStatusTab] = useState<StatusGroupTab>('all');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [historyItems, setHistoryItems] = useState<OrderStatusHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [targetStatus, setTargetStatus] = useState<OrderStatus>('confirmed');
  const [selectedWhId, setSelectedWhId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [deductNow, setDeductNow] = useState(true);
  const [note, setNote] = useState('');
  const [invoicePayMode, setInvoicePayMode] = useState<'full' | 'partial' | 'credit'>('full');
  const [paidAmount, setPaidAmount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfTemplate, setPdfTemplate] = useState<InvoicePdfTemplate>(() => readSavedTemplate());

  const handleTemplateChange = (next: InvoicePdfTemplate) => {
    setPdfTemplate(next);
    try {
      window.localStorage.setItem(TEMPLATE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const productsMap = useMemo(() => {
    const m: Record<string, ProductRecord> = {};
    for (const p of products) m[p.id] = p;
    return m;
  }, [products]);

  const sources = useMemo(() => {
    const set = new Set<string>(['main_store']);
    for (const o of orders) set.add(o.branchId);
    return Array.from(set);
  }, [orders]);

  useEffect(() => {
    if (!initialOrderSearch || !initialOrderSearch.q.trim()) return;
    const rawQ = initialOrderSearch.q.trim();
    const cleaned = rawQ.replace(/^.*ORD-/i, 'ORD-');
    const q = /^ORD-/i.test(rawQ) || rawQ.toUpperCase().includes('ORD-') ? cleaned : rawQ;
    setSearch(q);
    setStatusTab('all');
    setStatusFilter('all');
    const exact = orders.find((o) => o.orderNumber.toLowerCase() === q.toLowerCase());
    if (exact) {
      setSelectedOrder(exact);
      setTargetStatus(exact.status);
      setPaidAmount(exact.finalTotal);
      setInvoicePayMode('full');
      setDeductNow(!exact.inventoryDeducted);
    }
  }, [initialOrderSearch, orders]);

  const tabCounts = useMemo(() => {
    const counts: Record<StatusGroupTab, number> = {
      all: orders.length,
      pending: 0,
      under_review: 0,
      accepted: 0,
      shipping: 0,
      delivered: 0,
      closed: 0,
    };
    for (const o of orders) {
      if (o.status === 'pending') counts.pending += 1;
      else if (o.status === 'under_review') counts.under_review += 1;
      else if (o.status === 'approved' || o.status === 'confirmed') counts.accepted += 1;
      else if (o.status === 'preparing' || o.status === 'ready' || o.status === 'shipped') counts.shipping += 1;
      else if (o.status === 'delivered') counts.delivered += 1;
      else if (o.status === 'rejected' || o.status === 'cancelled') counts.closed += 1;
    }
    return counts;
  }, [orders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeTabDef = STATUS_GROUP_TABS.find((t) => t.id === statusTab);
    return orders.filter((o) => {
      if (sourceFilter !== 'all' && o.branchId !== sourceFilter) return false;
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (activeTabDef?.statuses && !activeTabDef.statuses.includes(o.status)) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.phone.toLowerCase().includes(q) ||
        (o.altPhone || '').toLowerCase().includes(q)
      );
    });
  }, [orders, sourceFilter, statusFilter, statusTab, search]);

  useEffect(() => {
    if (!selectedOrder) {
      setHistoryItems([]);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    (async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'orders', selectedOrder.id, 'statusHistory'), limit(50))
        );
        if (cancelled) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderStatusHistoryRecord, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setHistoryItems(list);
      } catch {
        if (!cancelled) setHistoryItems([]);
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedOrder]);

  const handleStatusSubmit = async () => {
    if (!selectedOrder) return;
    const whId = selectedWhId || warehouses[0]?.id || 'main_warehouse';
    setBusy(true);
    try {
      await updateOrderStatusWithTransaction({
        order: selectedOrder,
        toStatus: targetStatus,
        note,
        warehouseId: whId,
        productsMap,
        deductInventory: deductNow && !selectedOrder.inventoryDeducted,
        actorRole,
      });
      onNotify(`تم تحديث حالة الطلب ${selectedOrder.orderNumber} بنجاح.`);
      setSelectedOrder(null);
      setNote('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل تحديث حالة الطلب.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueInvoice = async (order: OrderRecord) => {
    setBusy(true);
    try {
      let cogsEstimate = 0;
      for (const item of order.itemsSummary) {
        const ct = costsMap[item.productId];
        if (ct) {
          cogsEstimate += (ct.purchaseCostPerCarton + ct.shippingCostPerCarton) * item.cartons;
        }
      }
      const computedPaid =
        invoicePayMode === 'full'
          ? order.finalTotal
          : invoicePayMode === 'credit'
          ? 0
          : Math.max(0, Math.min(order.finalTotal, Number(paidAmount) || 0));

      await issueInvoiceForOrder({
        order,
        paidAmount: computedPaid,
        cogsEstimate,
        actorRole,
      });
      onNotify(
        `تم إصدار الفاتورة للطلب ${order.orderNumber} (الواصل: ${formatCurrencyAmount(computedPaid, settings.currency)} · المتبقي: ${formatCurrencyAmount(Math.max(0, order.finalTotal - computedPaid), settings.currency)}).`
      );
      setSelectedOrder(null);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل إصدار الفاتورة.');
    } finally {
      setBusy(false);
    }
  };

  const effectivePaidPreview = selectedOrder
    ? invoicePayMode === 'full'
      ? selectedOrder.finalTotal
      : invoicePayMode === 'credit'
      ? 0
      : Math.max(0, Math.min(selectedOrder.finalTotal, Number(paidAmount) || 0))
    : 0;

  return (
    <div className="space-y-5">
      {/* Count-badged Order Status Tabs */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-[#E4E4E7] bg-white p-2 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {STATUS_GROUP_TABS.map((t) => {
          const active = statusTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setStatusTab(t.id);
                setStatusFilter('all');
              }}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition ${
                active
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-[#3F3F46] hover:bg-[#F4F4F5] hover:text-[#09090B]'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-[#F4F4F5] text-[#52525B]'
                }`}
              >
                {tabCounts[t.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Studio Admin Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الطلب (مثال: ORD-2027-888543)، اسم العميل، الهاتف..."
            className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] pl-3 pr-9 text-xs text-[#09090B] placeholder-[#A1A1AA] focus:border-[#18181B] focus:bg-white focus:outline-none"
          />
        </div>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
          <option value="all">كل المصادر</option>
          {sources.map((s) => (
            <option key={s} value={s}>{s === 'main_store' ? 'المتجر الرئيسي' : `فرع: ${s}`}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
          <option value="all">كل الحالات</option>
          {ORDER_STATUS_LIST.map((st) => (
            <option key={st} value={st}>{ORDER_STATUS_LABELS[st]}</option>
          ))}
        </select>
        <button
          type="button"
          disabled={exportingPdf || filtered.length === 0}
          onClick={async () => {
            setExportingPdf(true);
            try {
              await exportTablePdf({
                titleAr: 'سجل الطلبات والمبيعات',
                titleEn: 'Orders & Sales Report',
                storeName: settings.storeName,
                storeLogoUrl: settings.logoUrl,
                accentColor: settings.accentColor,
                columns: [
                  { headerAr: 'رقم الطلب', headerEn: 'Order', align: 'center' },
                  { headerAr: 'التاريخ', headerEn: 'Date', align: 'center' },
                  { headerAr: 'العميل', headerEn: 'Customer', align: 'right' },
                  { headerAr: 'الهاتف', headerEn: 'Phone', align: 'center' },
                  { headerAr: 'المحافظة', headerEn: 'Gov', align: 'center' },
                  { headerAr: 'الحالة', headerEn: 'Status', align: 'center' },
                  { headerAr: 'الإجمالي', headerEn: 'Total', align: 'left' },
                ],
                rows: filtered.map((o) => [
                  o.orderNumber,
                  formatDateTime(o.createdAt),
                  o.customerName,
                  o.phone,
                  o.governorate,
                  ORDER_STATUS_LABELS[o.status],
                  o.finalTotal > 0 ? formatCurrencyAmount(o.finalTotal, settings.currency) : '—',
                ]),
                footerNote: settings.invoiceFooterNote,
                filename: 'ceramic-orders.pdf',
                orientation: 'landscape',
              });
            } finally {
              setExportingPdf(false);
            }
          }}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-[#18181B] px-3.5 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
        >
          <FileDown className="h-3.5 w-3.5" />
          {exportingPdf ? 'جارٍ التصدير...' : 'تصدير PDF'}
        </button>
        <button
          type="button"
          onClick={() =>
            exportToCsv(
              'ceramic-orders.csv',
              ['رقم الطلب', 'التاريخ', 'المصدر', 'العميل', 'الهاتف', 'المحافظة', 'الحالة', 'الإجمالي'],
              filtered.map((o) => [
                o.orderNumber,
                formatDateTime(o.createdAt),
                o.branchId,
                o.customerName,
                o.phone,
                o.governorate,
                ORDER_STATUS_LABELS[o.status],
                o.finalTotal,
              ])
            )
          }
          className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3.5 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
        >
          CSV
        </button>
      </div>

      {/* Selected Order Management Panel */}
      {selectedOrder && (
        <div className="space-y-4 rounded-xl border border-[#18181B]/25 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-4">
            <div>
              <h3 className="text-base font-bold text-[#09090B]">إدارة الطلب {selectedOrder.orderNumber}</h3>
              <p className="mt-0.5 text-xs text-[#71717A]">
                {selectedOrder.customerName} · <span className="font-mono" dir="ltr">{selectedOrder.phone}</span> · المصدر:{' '}
                {selectedOrder.branchId === 'main_store' ? 'المتجر الرئيسي' : selectedOrder.branchId} · {formatDateTime(selectedOrder.createdAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pdfTemplate}
                onChange={(e) => handleTemplateChange(e.target.value as InvoicePdfTemplate)}
                aria-label="قالب PDF"
                className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
              >
                <option value="classic">قالب كلاسيكي</option>
                <option value="modern">قالب حديث</option>
                <option value="professional">قالب احترافي</option>
              </select>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={async () => {
                  setExportingPdf(true);
                  try {
                    await exportOrderPdf(selectedOrder, settings, undefined, products, pdfTemplate);
                  } finally {
                    setExportingPdf(false);
                  }
                }}
                className="flex h-8 items-center gap-1 rounded-lg bg-[#18181B] px-3 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" /> PDF
              </button>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E4E4E7] text-[#52525B] hover:bg-[#F4F4F5]"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 text-xs sm:grid-cols-3">
            <div>
              <span className="text-[#71717A]">الهاتف الإضافي: </span>
              <span className="font-mono font-medium" dir="ltr">{selectedOrder.altPhone || '—'}</span>
            </div>
            <div>
              <span className="text-[#71717A]">طريقة الاستلام: </span>
              <span className="font-medium">{DELIVERY_LABELS[selectedOrder.deliveryMethod] || selectedOrder.deliveryMethod}</span>
            </div>
            <div>
              <span className="text-[#71717A]">طريقة الدفع: </span>
              <span className="font-medium">{PAYMENT_LABELS[selectedOrder.paymentMethod] || selectedOrder.paymentMethod}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[#71717A]">العنوان الكامل: </span>
              <span>
                {[selectedOrder.governorate, selectedOrder.district, selectedOrder.area, selectedOrder.address]
                  .filter(Boolean)
                  .join(' - ') || '—'}
              </span>
            </div>
            <div>
              <span className="text-[#71717A]">رمز الخصم: </span>
              <span className="font-mono">{selectedOrder.discountCode || '—'}</span>
            </div>
            {selectedOrder.mapLocation && (
              <div className="sm:col-span-3">
                <span className="text-[#71717A]">الموقع الجغرافي: </span>
                <a
                  href={validateSafeHref(selectedOrder.mapLocation)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline"
                >
                  فتح الخريطة / الرابط
                </a>
              </div>
            )}
            {selectedOrder.notes && (
              <div className="sm:col-span-3 rounded-md border border-[#E4E4E7] bg-white px-3 py-2 text-[#3F3F46]">
                <span className="font-semibold text-[#09090B]">ملاحظات الطلب: </span>
                <span>{selectedOrder.notes}</span>
              </div>
            )}
          </div>

          {/* Items Breakdown with Exact Cartons + Loose Pieces */}
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 text-xs">
            <ul className="divide-y divide-[#E4E4E7]">
              {selectedOrder.itemsSummary.map((it, idx) => {
                const prod = productsMap[it.productId];
                const breakdown = prod
                  ? calculateCeramicQuantity(prod, null, it.saleUnit, it.requestedQty || it.cartons).breakdownShort
                  : `${it.cartons} كارتون`;
                return (
                  <li key={idx} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div>
                      <span className="font-semibold text-[#09090B]">{it.name}</span>{' '}
                      <span className="text-[#71717A]">({it.dimensions})</span>
                      <p className="mt-0.5 text-[11px] text-[#52525B]">
                        {breakdown} · {it.sqm} م² · {it.pieces} قطعة
                      </p>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-[#09090B]">
                      {it.lineTotal > 0 ? formatCurrencyAmount(it.lineTotal, settings.currency) : '—'}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Status Update Controls */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#3F3F46]">تغيير الحالة إلى</label>
              <select value={targetStatus} onChange={(e) => setTargetStatus(e.target.value as OrderStatus)} className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
                {ORDER_STATUS_LIST.map((st) => (
                  <option key={st} value={st}>{ORDER_STATUS_LABELS[st]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#3F3F46]">المخزن عند الخصم</label>
              <select
                value={selectedWhId}
                onChange={(e) => setSelectedWhId(e.target.value)}
                disabled={selectedOrder.inventoryDeducted}
                className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs disabled:bg-[#F4F4F5]"
              >
                {warehouses.length === 0 ? (
                  <option value="main_warehouse">المخزن الرئيسي</option>
                ) : (
                  warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#3F3F46]">ملاحظة التحديث</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} className="h-9 w-full rounded-lg border border-[#E4E4E7] px-3 text-xs" />
            </div>
            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-2 text-xs text-[#3F3F46]">
                <input
                  type="checkbox"
                  disabled={selectedOrder.inventoryDeducted}
                  checked={deductNow && !selectedOrder.inventoryDeducted}
                  onChange={(e) => setDeductNow(e.target.checked)}
                  className="accent-[#18181B]"
                />
                {selectedOrder.inventoryDeducted ? 'تم خصم المخزون مسبقاً' : 'خصم من المخزون المركزي'}
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E4E4E7] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={handleStatusSubmit}
              className="h-9 rounded-lg bg-[#18181B] px-5 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
            >
              تحديث الحالة
            </button>

            {!selectedOrder.invoiceId && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-2">
                <div className="flex gap-1">
                  {[
                    { id: 'full' as const, label: 'مدفوع كامل' },
                    { id: 'partial' as const, label: 'واصل جزء' },
                    { id: 'credit' as const, label: 'آجل / أقساط' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setInvoicePayMode(m.id);
                        if (m.id === 'partial' && paidAmount === 0) {
                          setPaidAmount(Math.round(selectedOrder.finalTotal * 0.5));
                        }
                      }}
                      className={`h-8 rounded-md px-2.5 text-[11px] font-medium transition ${
                        invoicePayMode === m.id
                          ? 'bg-[#18181B] text-white'
                          : 'border border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {invoicePayMode === 'partial' && (
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={selectedOrder.finalTotal}
                      placeholder="المبلغ الواصل"
                      value={numInputValue(paidAmount)}
                      onChange={(e) => setPaidAmount(Math.max(0, Math.min(selectedOrder.finalTotal, parseNumInput(e.target.value))))}
                      className="h-8 w-32 rounded-md border border-[#E4E4E7] bg-white px-2.5 font-mono text-xs"
                    />
                    {[25, 50, 75].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setPaidAmount(Math.round((selectedOrder.finalTotal * pct) / 100))}
                        className="h-8 rounded-md border border-[#E4E4E7] bg-white px-2 font-mono text-[10px] hover:bg-[#F4F4F5]"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                )}
                <span className="px-1 text-[11px] text-[#52525B]">
                  المتبقي:{' '}
                  <strong className="font-mono text-[#09090B]">
                    {formatCurrencyAmount(Math.max(0, selectedOrder.finalTotal - effectivePaidPreview), settings.currency)}
                  </strong>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleIssueInvoice(selectedOrder)}
                  className="flex h-8 items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  إصدار فاتورة رسمية
                </button>
              </div>
            )}
          </div>

          {/* Order Status History Timeline */}
          <div className="border-t border-[#E4E4E7] pt-4">
            <h4 className="mb-2 text-xs font-semibold text-[#09090B]">سجل تغييرات حالة الطلب</h4>
            {historyLoading ? (
              <p className="text-[11px] text-[#71717A]">جارٍ تحميل السجل...</p>
            ) : historyItems.length === 0 ? (
              <p className="text-[11px] text-[#71717A]">لا توجد تغييرات مسجلة بعد.</p>
            ) : (
              <ul className="space-y-1.5 text-[11px]">
                {historyItems.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2">
                    <span>
                      <strong>{ORDER_STATUS_LABELS[h.fromStatus as OrderStatus] || h.fromStatus}</strong>
                      {' ← '}
                      <strong>{ORDER_STATUS_LABELS[h.toStatus as OrderStatus] || h.toStatus}</strong>
                      {h.note ? ` · ${h.note}` : ''}
                    </span>
                    <span className="font-mono text-[#71717A]" dir="ltr">
                      {h.actorEmail} · {formatDateTime(h.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Orders Table */}
      <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="px-4 py-3 font-medium">رقم الطلب</th>
                <th className="px-4 py-3 font-medium">التاريخ</th>
                <th className="px-4 py-3 font-medium">المصدر</th>
                <th className="px-4 py-3 font-medium">العميل</th>
                <th className="px-4 py-3 font-medium">المحافظة</th>
                <th className="px-4 py-3 font-medium">الإجمالي</th>
                <th className="px-4 py-3 font-medium">المخزون</th>
                <th className="px-4 py-3 font-medium">الحالة</th>
                <th className="px-4 py-3 font-medium">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {filtered.map((o) => (
                <tr key={o.id} className="transition hover:bg-[#FAFAFA]">
                  <td className="px-4 py-3 font-mono font-semibold text-[#09090B]" dir="ltr">{o.orderNumber}</td>
                  <td className="px-4 py-3 font-mono text-[10px] whitespace-nowrap text-[#71717A]">{formatDateTime(o.createdAt)}</td>
                  <td className="px-4 py-3 text-[#52525B]">{o.branchId === 'main_store' ? 'المتجر الرئيسي' : `فرع: ${o.branchId}`}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#09090B]">{o.customerName}</p>
                    <p className="font-mono text-[10px] text-[#71717A]" dir="ltr">{o.phone}</p>
                  </td>
                  <td className="px-4 py-3 text-[#52525B]">{o.governorate}</td>
                  <td className="px-4 py-3 font-mono font-semibold tabular-nums text-[#09090B]">
                    {o.finalTotal > 0 ? formatCurrencyAmount(o.finalTotal, settings.currency) : 'غير مسعّر'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${o.inventoryDeducted ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]'}`}>
                      {o.inventoryDeducted ? 'مخصوم' : 'لم يُخصم'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-medium ${STATUS_BADGE[o.status] || 'bg-zinc-100 text-zinc-700 border-zinc-200'}`}>
                      {ORDER_STATUS_LABELS[o.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOrder(o);
                        setTargetStatus(o.status);
                        setPaidAmount(o.finalTotal);
                        setInvoicePayMode('full');
                        setDeductNow(!o.inventoryDeducted);
                      }}
                      className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-1 text-[11px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                    >
                      إدارة
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-xs text-[#71717A]">
                    لا توجد طلبات مطابقة للبحث حالياً.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
