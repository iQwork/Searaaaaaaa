import { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { FileDown, FileText, Search } from 'lucide-react';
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
  exportToCsv,
  formatDateTime,
  formatIQD,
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

export function AdminOrdersTab({
  orders,
  products,
  costsMap,
  warehouses,
  actorRole,
  onRefresh,
  onNotify,
}: Props) {
  const { settings } = useStore();
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [historyItems, setHistoryItems] = useState<OrderStatusHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [targetStatus, setTargetStatus] = useState<OrderStatus>('confirmed');
  const [selectedWhId, setSelectedWhId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [deductNow, setDeductNow] = useState(true);
  const [note, setNote] = useState('');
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (sourceFilter !== 'all' && o.branchId !== sourceFilter) return false;
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.phone.toLowerCase().includes(q) ||
        (o.altPhone || '').toLowerCase().includes(q)
      );
    });
  }, [orders, sourceFilter, statusFilter, search]);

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
      const safePaid = Math.max(0, Math.min(order.finalTotal, Number(paidAmount) || 0));
      await issueInvoiceForOrder({
        order,
        paidAmount: safePaid,
        cogsEstimate,
        actorRole,
      });
      onNotify(`تم إصدار الفاتورة وتسجيل القيد المالي وبيانات العميل للطلب ${order.orderNumber}.`);
      setSelectedOrder(null);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل إصدار الفاتورة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 border border-[#E2DFD9] bg-white p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6760]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الطلب، اسم العميل، الهاتف..."
            className="w-full border border-[#D4D0C8] py-2 pl-3 pr-9 text-sm"
          />
        </div>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-xs">
          <option value="all">كل المصادر</option>
          {sources.map((s) => (
            <option key={s} value={s}>{s === 'main_store' ? 'المتجر الرئيسي' : `فرع: ${s}`}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-xs">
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
                  o.finalTotal > 0 ? formatIQD(o.finalTotal) : '—',
                ]),
                footerNote: settings.invoiceFooterNote,
                filename: 'ceramic-orders.pdf',
                orientation: 'landscape',
              });
            } finally {
              setExportingPdf(false);
            }
          }}
          className="flex items-center gap-1.5 bg-[#1E1D1B] px-3 py-2 text-xs font-medium text-white hover:bg-[#35332E] disabled:opacity-50"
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
          className="border border-[#1E1D1B] px-3 py-2 text-xs font-medium hover:bg-[#1E1D1B] hover:text-white"
        >
          تصدير CSV
        </button>
      </div>

      {selectedOrder && (
        <div className="space-y-4 border border-[#1E1D1B] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-xl font-bold">إدارة الطلب {selectedOrder.orderNumber}</h3>
              <p className="text-xs text-[#6B6760]">
                {selectedOrder.customerName} · {selectedOrder.phone} · المصدر: {selectedOrder.branchId === 'main_store' ? 'المتجر الرئيسي' : selectedOrder.branchId} · {formatDateTime(selectedOrder.createdAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pdfTemplate}
                onChange={(e) => handleTemplateChange(e.target.value as InvoicePdfTemplate)}
                aria-label="قالب PDF"
                className="border border-[#D4D0C8] bg-white px-2.5 py-1.5 text-xs"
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
                className="flex items-center gap-1 border border-[#1E1D1B] px-3 py-1.5 text-xs font-medium hover:bg-[#1E1D1B] hover:text-white disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" /> PDF
              </button>
              <button type="button" onClick={() => setSelectedOrder(null)} className="text-xs underline">
                إغلاق
              </button>
            </div>
          </div>

          {/* Complete Order Metadata */}
          <div className="grid grid-cols-1 gap-3 border border-[#E2DFD9] bg-[#FAF9F6] p-4 text-xs sm:grid-cols-3">
            <div>
              <span className="text-[#6B6760]">الهاتف الإضافي: </span>
              <span className="font-mono" dir="ltr">{selectedOrder.altPhone || '—'}</span>
            </div>
            <div>
              <span className="text-[#6B6760]">طريقة الاستلام: </span>
              <span>{DELIVERY_LABELS[selectedOrder.deliveryMethod] || selectedOrder.deliveryMethod}</span>
            </div>
            <div>
              <span className="text-[#6B6760]">طريقة الدفع: </span>
              <span>{PAYMENT_LABELS[selectedOrder.paymentMethod] || selectedOrder.paymentMethod}</span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-[#6B6760]">العنوان الكامل: </span>
              <span>
                {[selectedOrder.governorate, selectedOrder.district, selectedOrder.area, selectedOrder.address]
                  .filter(Boolean)
                  .join(' - ') || '—'}
              </span>
            </div>
            <div>
              <span className="text-[#6B6760]">رمز الخصم: </span>
              <span className="font-mono">{selectedOrder.discountCode || '—'}</span>
            </div>
            {selectedOrder.mapLocation && (
              <div className="sm:col-span-3">
                <span className="text-[#6B6760]">الموقع الجغرافي: </span>
                <a
                  href={validateSafeHref(selectedOrder.mapLocation)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  فتح الخريطة / الرابط
                </a>
              </div>
            )}
            {selectedOrder.notes && (
              <div className="sm:col-span-3">
                <span className="text-[#6B6760]">ملاحظات الطلب: </span>
                <span>{selectedOrder.notes}</span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto bg-[#FAF9F6] p-3 text-xs">
            <ul className="space-y-1">
              {selectedOrder.itemsSummary.map((it, idx) => (
                <li key={idx} className="flex justify-between gap-4">
                  <span>{it.name} ({it.dimensions}) — {it.cartons} كارتون · {it.sqm} م² · {it.pieces} قطعة</span>
                  <span className="font-mono tabular-nums">{it.lineTotal > 0 ? formatIQD(it.lineTotal) : '—'}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs">تغيير الحالة إلى</label>
              <select value={targetStatus} onChange={(e) => setTargetStatus(e.target.value as OrderStatus)} className="w-full border border-[#D4D0C8] px-3 py-2 text-sm">
                {ORDER_STATUS_LIST.map((st) => (
                  <option key={st} value={st}>{ORDER_STATUS_LABELS[st]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs">المستودع عند الخصم</label>
              <select
                value={selectedWhId}
                onChange={(e) => setSelectedWhId(e.target.value)}
                disabled={selectedOrder.inventoryDeducted}
                className="w-full border border-[#D4D0C8] px-3 py-2 text-sm disabled:bg-[#F7F6F3]"
              >
                {warehouses.length === 0 ? (
                  <option value="main_warehouse">المستودع الرئيسي</option>
                ) : (
                  warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs">ملاحظة التحديث</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} className="w-full border border-[#D4D0C8] px-3 py-2 text-sm" />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={selectedOrder.inventoryDeducted}
                  checked={deductNow && !selectedOrder.inventoryDeducted}
                  onChange={(e) => setDeductNow(e.target.checked)}
                />
                {selectedOrder.inventoryDeducted
                  ? 'تم خصم المخزون مسبقاً'
                  : 'خصم من المخزون المركزي'}
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-[#E2DFD9] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={handleStatusSubmit}
              className="bg-[#1E1D1B] px-5 py-2 text-xs font-medium text-white hover:bg-[#35332E] disabled:opacity-50"
            >
              تحديث الحالة
            </button>

            {!selectedOrder.invoiceId && (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={selectedOrder.finalTotal}
                  placeholder="اتركه فارغاً للآجل"
                  value={numInputValue(paidAmount)}
                  onChange={(e) => setPaidAmount(Math.max(0, parseNumInput(e.target.value)))}
                  className="w-40 border border-[#D4D0C8] px-2.5 py-2 font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleIssueInvoice(selectedOrder)}
                  className="flex items-center gap-1.5 border border-[#1E1D1B] px-4 py-2 text-xs font-medium hover:bg-[#ECEAE4]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  إصدار فاتورة رسمية
                </button>
              </div>
            )}
          </div>

          {/* Order Status History Timeline */}
          <div className="border-t border-[#E2DFD9] pt-4">
            <h4 className="mb-2 text-xs font-semibold">سجل تغييرات حالة الطلب (Status History)</h4>
            {historyLoading ? (
              <p className="text-[11px] text-[#6B6760]">جارٍ تحميل السجل...</p>
            ) : historyItems.length === 0 ? (
              <p className="text-[11px] text-[#6B6760]">لا توجد تغييرات مسجلة بعد.</p>
            ) : (
              <ul className="space-y-1.5 text-[11px]">
                {historyItems.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 border border-[#E2DFD9] bg-[#FAF9F6] px-3 py-2">
                    <span>
                      <strong>{ORDER_STATUS_LABELS[h.fromStatus as OrderStatus] || h.fromStatus}</strong>
                      {' ← '}
                      <strong>{ORDER_STATUS_LABELS[h.toStatus as OrderStatus] || h.toStatus}</strong>
                      {h.note ? ` · ${h.note}` : ''}
                    </span>
                    <span className="font-mono text-[#6B6760]" dir="ltr">
                      {h.actorEmail} · {formatDateTime(h.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto border border-[#E2DFD9] bg-white">
        <table className="w-full text-right text-xs">
          <thead className="border-b border-[#E2DFD9] bg-[#FAF9F6] text-[#6B6760]">
            <tr>
              <th className="p-3">رقم الطلب</th>
              <th className="p-3">التاريخ</th>
              <th className="p-3">المصدر</th>
              <th className="p-3">العميل</th>
              <th className="p-3">المحافظة</th>
              <th className="p-3">الإجمالي</th>
              <th className="p-3">المخزون</th>
              <th className="p-3">الحالة</th>
              <th className="p-3">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2DFD9]">
            {filtered.map((o) => (
              <tr key={o.id} className="hover:bg-[#FAF9F6]">
                <td className="p-3 font-mono font-medium" dir="ltr">{o.orderNumber}</td>
                <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#6B6760]">{formatDateTime(o.createdAt)}</td>
                <td className="p-3">{o.branchId === 'main_store' ? 'المتجر الرئيسي' : `فرع: ${o.branchId}`}</td>
                <td className="p-3">
                  <p className="font-medium">{o.customerName}</p>
                  <p className="font-mono text-[11px] text-[#6B6760]" dir="ltr">{o.phone}</p>
                </td>
                <td className="p-3">{o.governorate}</td>
                <td className="p-3 font-mono tabular-nums">{o.finalTotal > 0 ? formatIQD(o.finalTotal) : 'غير مسعّر'}</td>
                <td className="p-3">{o.inventoryDeducted ? 'مخصوم' : 'لم يُخصم'}</td>
                <td className="p-3 font-medium">{ORDER_STATUS_LABELS[o.status]}</td>
                <td className="p-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOrder(o);
                      setTargetStatus(o.status);
                      setPaidAmount(o.finalTotal);
                      setDeductNow(!o.inventoryDeducted);
                    }}
                    className="border border-[#D4D0C8] px-3 py-1 hover:bg-[#ECEAE4]"
                  >
                    إدارة
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="p-10 text-center text-[#6B6760]">
                  لا توجد طلبات مطابقة للبحث حالياً.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
