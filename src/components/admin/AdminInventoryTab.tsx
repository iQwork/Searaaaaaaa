import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, FileDown, ScanLine, ShieldCheck, Warehouse } from 'lucide-react';
import { db, writeAuditLog } from '../../firebase';
import type {
  InventoryMovementRecord,
  InventoryRecord,
  MovementType,
  ProductCostRecord,
  ProductRecord,
  WarehouseRecord,
} from '../../types/commerce';
import { adjustInventoryWithLedger } from '../../services/firestoreService';
import {
  exportToCsv,
  formatCurrencyAmount,
  formatDateTime,
  numInputValue,
  parseNumInput,
  sanitizeDocId,
} from '../../utils/ceramic';
import { exportTablePdf } from '../../utils/pdfExport';
import { useStore } from '../../contexts/StoreContext';

interface Props {
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  inventory: InventoryRecord[];
  movements: InventoryMovementRecord[];
  costsMap?: Record<string, ProductCostRecord>;
  currency?: string;
  lowStockThreshold?: number;
  actorRole: 'root_owner' | 'main_admin';
  onOpenScanner?: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const MOVEMENT_LABELS: Record<MovementType, string> = {
  opening: 'رصيد افتتاحي',
  purchase_in: 'وارد مشتريات',
  sale_out: 'خصم بيع',
  damaged: 'تالف',
  returned: 'مرتجع',
  adjustment_in: 'تسوية زيادة',
  adjustment_out: 'تسوية نقص',
};

type StockStatusFilter = 'all' | 'low' | 'out' | 'healthy' | 'variance';

export function AdminInventoryTab({
  products,
  warehouses,
  inventory,
  movements,
  costsMap = {},
  currency = 'IQD',
  lowStockThreshold = 20,
  actorRole,
  onOpenScanner,
  onRefresh,
  onNotify,
}: Props) {
  const { settings } = useStore();
  const [prodId, setProdId] = useState(products[0]?.id || '');
  const [selectedWarehouseId, setSelectedWarehouseId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');
  const [movType, setMovType] = useState<MovementType>('purchase_in');
  const [cartons, setCartons] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const [whName, setWhName] = useState('');
  const [whLocation, setWhLocation] = useState('');
  const [whManager, setWhManager] = useState('');

  const productsMap = useMemo(() => {
    const m: Record<string, ProductRecord> = {};
    for (const p of products) m[p.id] = p;
    return m;
  }, [products]);

  const warehouseMap = useMemo(() => {
    const m: Record<string, WarehouseRecord> = {};
    for (const w of warehouses) m[w.id] = w;
    return m;
  }, [warehouses]);

  // Deep Stock Audit & Reconciliation from already-loaded movements (zero extra reads)
  const auditByKey = useMemo(() => {
    const map: Record<
      string,
      {
        opening: number;
        inQty: number;
        outQty: number;
        damaged: number;
        returned: number;
        ledgerNet: number;
      }
    > = {};
    for (const m of movements) {
      const key = `${m.warehouseId}__${m.productId}`;
      if (!map[key]) {
        map[key] = { opening: 0, inQty: 0, outQty: 0, damaged: 0, returned: 0, ledgerNet: 0 };
      }
      const delta = Number(m.cartonsDelta || 0);
      map[key].ledgerNet += delta;
      if (m.type === 'opening') map[key].opening += delta;
      else if (m.type === 'purchase_in' || m.type === 'adjustment_in') map[key].inQty += delta;
      else if (m.type === 'sale_out' || m.type === 'adjustment_out') map[key].outQty += Math.abs(delta);
      else if (m.type === 'damaged') map[key].damaged += Math.abs(delta);
      else if (m.type === 'returned') map[key].returned += delta;
    }
    return map;
  }, [movements]);

  const auditedInventory = useMemo(() => {
    return inventory.map((inv) => {
      const key = `${inv.warehouseId}__${inv.productId}`;
      const ledger = auditByKey[key] || null;
      const cost = costsMap[inv.productId];
      const landedUnitCost = cost ? Number(cost.purchaseCostPerCarton || 0) + Number(cost.shippingCostPerCarton || 0) : 0;
      const stockValue = Math.round(Number(inv.cartonsAvailable || 0) * landedUnitCost);
      const variance = ledger ? Number((inv.cartonsAvailable - ledger.ledgerNet).toFixed(2)) : 0;
      const hasLedger = Boolean(ledger);
      const isOut = inv.cartonsAvailable <= 0;
      const isLow = inv.cartonsAvailable > 0 && inv.cartonsAvailable <= lowStockThreshold;
      return {
        inv,
        ledger,
        hasLedger,
        variance,
        landedUnitCost,
        stockValue,
        isOut,
        isLow,
      };
    });
  }, [inventory, auditByKey, costsMap, lowStockThreshold]);

  const filteredAudited = useMemo(() => {
    return auditedInventory.filter((row) => {
      if (warehouseFilter !== 'all' && row.inv.warehouseId !== warehouseFilter) return false;
      if (statusFilter === 'low' && !row.isLow) return false;
      if (statusFilter === 'out' && !row.isOut) return false;
      if (statusFilter === 'healthy' && (row.isLow || row.isOut)) return false;
      if (statusFilter === 'variance' && (!row.hasLedger || row.variance === 0)) return false;
      return true;
    });
  }, [auditedInventory, warehouseFilter, statusFilter]);

  const filteredMovements = useMemo(() => {
    if (warehouseFilter === 'all') return movements;
    return movements.filter((m) => m.warehouseId === warehouseFilter);
  }, [movements, warehouseFilter]);

  const kpis = useMemo(() => {
    const scope = warehouseFilter === 'all' ? auditedInventory : auditedInventory.filter((r) => r.inv.warehouseId === warehouseFilter);
    return {
      totalCartons: scope.reduce((s, r) => s + Number(r.inv.cartonsAvailable || 0), 0),
      totalSqm: scope.reduce((s, r) => s + Number(r.inv.totalSqmAvailable || 0), 0),
      totalValue: scope.reduce((s, r) => s + r.stockValue, 0),
      lowOrOut: scope.filter((r) => r.isLow || r.isOut).length,
      varianceCount: scope.filter((r) => r.hasLedger && r.variance !== 0).length,
    };
  }, [auditedInventory, warehouseFilter]);

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = sanitizeDocId(`wh_${whName}`, 'wh');
    try {
      await setDoc(doc(db, 'warehouses', id), {
        name: whName.trim(),
        location: whLocation.trim(),
        managerName: whManager.trim(),
        isActive: true,
        createdAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole,
        action: 'create_warehouse',
        targetCollection: 'warehouses',
        targetId: id,
        summary: `إنشاء مستودع: ${whName}`,
      });
      setWhName('');
      setWhLocation('');
      setWhManager('');
      setSelectedWarehouseId(id);
      onNotify(`تم إنشاء المستودع "${whName}" بنجاح.`);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل إنشاء المستودع.');
    }
  };

  const handleToggleWarehouse = async (w: WarehouseRecord) => {
    await updateDoc(doc(db, 'warehouses', w.id), { isActive: !w.isActive });
    await writeAuditLog({
      actorRole,
      action: w.isActive ? 'disable_warehouse' : 'enable_warehouse',
      targetCollection: 'warehouses',
      targetId: w.id,
      summary: `${w.isActive ? 'تعطيل' : 'تفعيل'} المستودع: ${w.name}`,
    });
    await onRefresh();
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetProd = productsMap[prodId || products[0]?.id || ''];
    if (!targetProd) {
      onNotify('اختر منتجاً أولاً.');
      return;
    }
    if (cartons <= 0) {
      onNotify('يرجى إدخال عدد الكارتونات أكبر من صفر.');
      return;
    }
    const targetWhId = selectedWarehouseId || warehouses[0]?.id || 'main_warehouse';
    const delta =
      movType === 'sale_out' || movType === 'adjustment_out' || movType === 'damaged'
        ? -Math.abs(cartons)
        : Math.abs(cartons);

    setBusy(true);
    try {
      await adjustInventoryWithLedger({
        productId: targetProd.id,
        warehouseId: targetWhId,
        sqmPerCarton: targetProd.sqmPerCarton,
        piecesPerCarton: targetProd.piecesPerCarton,
        type: movType,
        cartonsDelta: delta,
        note: note.trim() || MOVEMENT_LABELS[movType],
        actorRole,
      });
      setCartons(0);
      setNote('');
      onNotify('تم تنفيذ الحركة المخزنية وتوثيقها في السجل الدائم.');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل تعديل المخزون.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportAuditPdf = async () => {
    setExportingPdf(true);
    try {
      await exportTablePdf({
        titleAr: 'كشف جرد وتدقيق المخزون',
        titleEn: 'Inventory Audit & Reconciliation Report',
        storeName: settings.storeName,
        storeLogoUrl: settings.logoUrl,
        accentColor: settings.accentColor,
        summaryCards: [
          { labelAr: 'إجمالي الكارتونات', labelEn: 'Cartons', value: String(kpis.totalCartons) },
          { labelAr: 'إجمالي الأمتار', labelEn: 'Total m²', value: `${kpis.totalSqm.toFixed(1)} m²` },
          { labelAr: 'القيمة بالتكلفة', labelEn: 'Est. Cost Value', value: formatCurrencyAmount(kpis.totalValue, currency), accent: true },
          { labelAr: 'حالات فرق التدقيق', labelEn: 'Variances', value: String(kpis.varianceCount) },
        ],
        columns: [
          { headerAr: 'المستودع', headerEn: 'Warehouse', align: 'right' },
          { headerAr: 'المنتج', headerEn: 'Product', align: 'right' },
          { headerAr: 'المتاح (ك)', headerEn: 'Avail', align: 'center' },
          { headerAr: 'الأمتار', headerEn: 'm²', align: 'center' },
          { headerAr: 'القطع', headerEn: 'Pcs', align: 'center' },
          { headerAr: 'صافي الدفتر', headerEn: 'Ledger', align: 'center' },
          { headerAr: 'التدقيق', headerEn: 'Audit', align: 'center' },
          { headerAr: 'القيمة بالتكلفة', headerEn: 'Cost Value', align: 'left' },
        ],
        rows: filteredAudited.map((r) => [
          warehouseMap[r.inv.warehouseId]?.name || r.inv.warehouseId,
          productsMap[r.inv.productId]?.name || r.inv.productId,
          r.inv.cartonsAvailable,
          r.inv.totalSqmAvailable,
          r.inv.totalPiecesAvailable,
          r.hasLedger ? r.ledger!.ledgerNet : '—',
          !r.hasLedger ? 'بدون حركة' : r.variance === 0 ? 'مطابق' : `فرق: ${r.variance > 0 ? `+${r.variance}` : r.variance}`,
          r.stockValue > 0 ? formatCurrencyAmount(r.stockValue, currency) : '—',
        ]),
        footerNote: settings.invoiceFooterNote,
        filename: 'inventory-audit-report.pdf',
        orientation: 'landscape',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Studio Admin Inventory Audit KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>إجمالي الكارتونات المتاحة</span>
            <Warehouse className="h-4 w-4 text-[#71717A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#09090B]">{kpis.totalCartons}</p>
          <p className="mt-1 text-[11px] text-[#71717A]">{kpis.totalSqm.toFixed(1)} م² إجمالي التغطية</p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>القيمة التقديرية بالتكلفة</span>
            <ShieldCheck className="h-4 w-4 text-[#71717A]" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#09090B]">
            {formatCurrencyAmount(kpis.totalValue, currency)}
          </p>
          <p className="mt-1 text-[11px] text-[#71717A]">شاملة تكلفة الشراء والشحن للكارتون</p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>أصناف منخفضة / نافدة</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#09090B]">{kpis.lowOrOut}</p>
          <p className="mt-1 text-[11px] text-[#71717A]">حد التنبيه الحالي: {lowStockThreshold} كارتون</p>
        </div>

        <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs text-[#71717A]">
            <span>حالة المطابقة الدفترية</span>
            {kpis.varianceCount === 0 ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600" />
            )}
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#09090B]">
            {kpis.varianceCount === 0 ? 'مطابق 100%' : `${kpis.varianceCount} فروقات`}
          </p>
          <p className="mt-1 text-[11px] text-[#71717A]">مقارنة الرصيد الحالي مع دفتر الحركات الدائم</p>
        </div>
      </div>

      {/* Warehouses Management */}
      <div className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#09090B]">المستودعات ({warehouses.length})</h3>
        </div>
        <form onSubmit={handleCreateWarehouse} className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <input required placeholder="اسم المستودع *" value={whName} onChange={(e) => setWhName(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] px-3 text-xs focus:border-[#18181B] focus:outline-none" />
          <input required placeholder="الموقع / العنوان *" value={whLocation} onChange={(e) => setWhLocation(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] px-3 text-xs focus:border-[#18181B] focus:outline-none" />
          <input placeholder="اسم أمين المستودع" value={whManager} onChange={(e) => setWhManager(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] px-3 text-xs focus:border-[#18181B] focus:outline-none" />
          <button type="submit" className="h-9 rounded-lg border border-[#18181B] text-xs font-medium text-[#18181B] transition hover:bg-[#18181B] hover:text-white">
            إضافة مستودع
          </button>
        </form>
        {warehouses.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {warehouses.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[#09090B]">{w.name}</p>
                  <p className="truncate text-[11px] text-[#71717A]">{w.location}{w.managerName ? ` · ${w.managerName}` : ''}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleWarehouse(w)}
                  className={`shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                    w.isActive ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-[#E4E4E7] bg-white text-[#71717A]'
                  }`}
                >
                  {w.isActive ? 'نشط' : 'معطّل'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Stock Adjustment Form */}
      <div className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#09090B]">إضافة / تسوية رصيد منتج في المخزون</h3>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-[#18181B] px-3.5 text-xs font-medium text-white hover:bg-[#27272A]"
            >
              <ScanLine className="h-3.5 w-3.5" /> مسح باركود الكاميرا
            </button>
          )}
        </div>
        <form onSubmit={handleAdjust} className="grid grid-cols-1 gap-2.5 md:grid-cols-6">
          <select value={prodId || products[0]?.id || ''} onChange={(e) => setProdId(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.dimensions})</option>
            ))}
          </select>
          <select value={selectedWarehouseId || warehouses[0]?.id || 'main_warehouse'} onChange={(e) => setSelectedWarehouseId(e.target.value)} className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
            {warehouses.length === 0 ? (
              <option value="main_warehouse">المستودع الرئيسي</option>
            ) : (
              warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))
            )}
          </select>
          <select value={movType} onChange={(e) => setMovType(e.target.value as MovementType)} className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs">
            {Object.entries(MOVEMENT_LABELS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            value={numInputValue(cartons)}
            onChange={(e) => setCartons(Math.max(0, parseNumInput(e.target.value)))}
            placeholder="عدد الكارتونات"
            className="h-9 rounded-lg border border-[#E4E4E7] px-3 font-mono text-xs"
          />
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="السبب / رقم المستند"
            className="h-9 rounded-lg border border-[#E4E4E7] px-3 text-xs"
          />
          <button type="submit" disabled={busy || products.length === 0} className="h-9 rounded-lg bg-[#18181B] text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50">
            {busy ? 'جارٍ الحفظ...' : 'تسجيل الحركة'}
          </button>
        </form>
      </div>

      {/* Stock Audit & Reconciliation Table */}
      <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#09090B]">جرد وتدقيق الأرصدة والمطابقة الدفترية</h3>
            <p className="text-[11px] text-[#71717A]">يتحقق آلياً من مطابقة الرصيد الحالي مع مجموع الحركات المسجلة</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
            >
              <option value="all">كل المستودعات</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StockStatusFilter)}
              className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs"
            >
              <option value="all">كل الحالات</option>
              <option value="low">مخزون منخفض</option>
              <option value="out">نافد</option>
              <option value="healthy">رصيد سليم</option>
              <option value="variance">به فرق تدقيق</option>
            </select>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleExportAuditPdf()}
              className="flex h-8 items-center gap-1 rounded-lg bg-[#18181B] px-3 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              {exportingPdf ? 'جارٍ التصدير...' : 'كشف PDF'}
            </button>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'inventory-audit-report.csv',
                  ['المستودع', 'المنتج', 'المتاح (ك)', 'الأمتار', 'القطع', 'تالف', 'مرتجع', 'صافي الدفتر', 'الفرق', 'القيمة بالتكلفة'],
                  filteredAudited.map((r) => [
                    warehouseMap[r.inv.warehouseId]?.name || r.inv.warehouseId,
                    productsMap[r.inv.productId]?.name || r.inv.productId,
                    r.inv.cartonsAvailable,
                    r.inv.totalSqmAvailable,
                    r.inv.totalPiecesAvailable,
                    r.inv.cartonsDamaged,
                    r.inv.cartonsReturned,
                    r.hasLedger ? r.ledger!.ledgerNet : '',
                    r.hasLedger ? r.variance : '',
                    r.stockValue,
                  ])
                )
              }
              className="h-8 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
            >
              CSV
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="px-4 py-3 font-medium">المستودع</th>
                <th className="px-4 py-3 font-medium">المنتج</th>
                <th className="px-4 py-3 font-medium">المتاح</th>
                <th className="px-4 py-3 font-medium">الأمتار (م²)</th>
                <th className="px-4 py-3 font-medium">القطع</th>
                <th className="px-4 py-3 font-medium">تالف / مرتجع</th>
                <th className="px-4 py-3 font-medium">صافي الدفتر</th>
                <th className="px-4 py-3 font-medium">حالة التدقيق</th>
                <th className="px-4 py-3 font-medium">القيمة بالتكلفة</th>
                <th className="px-4 py-3 font-medium">آخر تحديث</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {filteredAudited.map((row) => (
                <tr key={row.inv.id} className={row.isOut ? 'bg-rose-50/50' : row.isLow ? 'bg-amber-50/50' : 'hover:bg-[#FAFAFA]'}>
                  <td className="px-4 py-3 text-[#71717A]">{warehouseMap[row.inv.warehouseId]?.name || row.inv.warehouseId}</td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[#09090B]">{productsMap[row.inv.productId]?.name || row.inv.productId}</p>
                    {row.isOut && <span className="text-[10px] font-semibold text-rose-700">نافد من المخزون</span>}
                    {row.isLow && <span className="text-[10px] font-semibold text-amber-700">مخزون منخفض</span>}
                  </td>
                  <td className="px-4 py-3 font-mono text-sm font-bold tabular-nums text-[#09090B]">{row.inv.cartonsAvailable}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#3F3F46]">{row.inv.totalSqmAvailable}</td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#52525B]">{row.inv.totalPiecesAvailable}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    <span className="text-rose-700">{row.inv.cartonsDamaged}</span>
                    <span className="mx-1 text-[#A1A1AA]">/</span>
                    <span className="text-[#52525B]">{row.inv.cartonsReturned}</span>
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#3F3F46]">
                    {row.hasLedger ? row.ledger!.ledgerNet : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {!row.hasLedger ? (
                      <span className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2 py-0.5 text-[10px] text-[#71717A]">
                        بانتظار حركة
                      </span>
                    ) : row.variance === 0 ? (
                      <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                        مطابق
                      </span>
                    ) : (
                      <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-800" dir="ltr">
                        فرق {row.variance > 0 ? `+${row.variance}` : row.variance}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#09090B]">
                    {row.stockValue > 0 ? formatCurrencyAmount(row.stockValue, currency) : '—'}
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px] whitespace-nowrap text-[#71717A]">{formatDateTime(row.inv.updatedAt)}</td>
                </tr>
              ))}
              {filteredAudited.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-xs text-[#71717A]">
                    لا توجد أرصدة مطابقة لمرشح البحث الحالي.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Ledger */}
      <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="border-b border-[#E4E4E7] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#09090B]">دفتر الحركات المخزنية الدائم ({filteredMovements.length})</h3>
          <p className="text-[11px] text-[#71717A]">سجل غير قابل للتعديل أو الحذف لأغراض التدقيق المالي والمخزني</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
              <tr>
                <th className="px-4 py-3 font-medium">التاريخ</th>
                <th className="px-4 py-3 font-medium">المستودع</th>
                <th className="px-4 py-3 font-medium">النوع</th>
                <th className="px-4 py-3 font-medium">المنتج</th>
                <th className="px-4 py-3 font-medium">فرق الكارتونات</th>
                <th className="px-4 py-3 font-medium">فرق الأمتار</th>
                <th className="px-4 py-3 font-medium">الرصيد بعد</th>
                <th className="px-4 py-3 font-medium">ملاحظة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {filteredMovements.map((m) => (
                <tr key={m.id} className="hover:bg-[#FAFAFA]">
                  <td className="px-4 py-3 font-mono text-[10px] whitespace-nowrap text-[#71717A]">{formatDateTime(m.createdAt)}</td>
                  <td className="px-4 py-3 text-[#71717A]">{warehouseMap[m.warehouseId]?.name || m.warehouseId}</td>
                  <td className="px-4 py-3 font-medium text-[#09090B]">{MOVEMENT_LABELS[m.type]}</td>
                  <td className="px-4 py-3 text-[#3F3F46]">{productsMap[m.productId]?.name || m.productId}</td>
                  <td
                    className={`px-4 py-3 font-mono font-semibold tabular-nums ${m.cartonsDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}
                    dir="ltr"
                  >
                    {m.cartonsDelta > 0 ? `+${m.cartonsDelta}` : m.cartonsDelta}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#52525B]" dir="ltr">
                    {m.sqmDelta > 0 ? `+${m.sqmDelta}` : m.sqmDelta} m²
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-[#09090B]">{m.cartonsAfter}</td>
                  <td className="px-4 py-3 text-[#52525B]">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
