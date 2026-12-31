import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, writeAuditLog } from '../../firebase';
import type {
  InventoryMovementRecord,
  InventoryRecord,
  MovementType,
  ProductRecord,
  WarehouseRecord,
} from '../../types/commerce';
import { adjustInventoryWithLedger } from '../../services/firestoreService';
import { exportToCsv, formatDateTime, numInputValue, parseNumInput, sanitizeDocId } from '../../utils/ceramic';
import { exportTablePdf } from '../../utils/pdfExport';
import { useStore } from '../../contexts/StoreContext';

import { FileDown, ScanLine } from 'lucide-react';

interface Props {
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  inventory: InventoryRecord[];
  movements: InventoryMovementRecord[];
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

export function AdminInventoryTab({
  products,
  warehouses,
  inventory,
  movements,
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
  const [movType, setMovType] = useState<MovementType>('purchase_in');
  const [cartons, setCartons] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Create warehouse form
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

  const filteredInventory = useMemo(() => {
    if (warehouseFilter === 'all') return inventory;
    return inventory.filter((inv) => inv.warehouseId === warehouseFilter);
  }, [inventory, warehouseFilter]);

  const filteredMovements = useMemo(() => {
    if (warehouseFilter === 'all') return movements;
    return movements.filter((m) => m.warehouseId === warehouseFilter);
  }, [movements, warehouseFilter]);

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
    await updateDoc(doc(db, 'warehouses', w.id), {
      isActive: !w.isActive,
    });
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
      setNote('');
      onNotify('تم تنفيذ الحركة المخزنية وتوثيقها في السجل الدائم (Inventory Ledger).');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل تعديل المخزون.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Warehouses Management */}
      <div className="border border-[#E2DFD9] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">المستودعات ({warehouses.length})</h3>
        </div>
        <form onSubmit={handleCreateWarehouse} className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <input required placeholder="اسم المستودع *" value={whName} onChange={(e) => setWhName(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-sm" />
          <input required placeholder="الموقع / العنوان *" value={whLocation} onChange={(e) => setWhLocation(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-sm" />
          <input placeholder="اسم أمين المستودع" value={whManager} onChange={(e) => setWhManager(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-sm" />
          <button type="submit" className="border border-[#1E1D1B] py-2 text-xs font-medium hover:bg-[#1E1D1B] hover:text-white">
            إضافة مستودع
          </button>
        </form>
        {warehouses.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {warehouses.map((w) => (
              <div key={w.id} className="flex items-center justify-between gap-2 border border-[#E2DFD9] bg-[#FAF9F6] p-3 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{w.name}</p>
                  <p className="truncate text-[11px] text-[#6B6760]">{w.location}{w.managerName ? ` · ${w.managerName}` : ''}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleWarehouse(w)}
                  className="shrink-0 border border-[#D4D0C8] bg-white px-2.5 py-1 text-[11px]"
                >
                  {w.isActive ? 'نشط' : 'معطّل'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Stock Adjustment Form */}
      <div className="space-y-3 border border-[#E2DFD9] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">إضافة / تعديل رصيد منتج في المخزون</h3>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="flex items-center gap-1.5 bg-[#1E1D1B] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#35332E]"
            >
              <ScanLine className="h-3.5 w-3.5" /> مسح باركود الكاميرا
            </button>
          )}
        </div>
        <form onSubmit={handleAdjust} className="grid grid-cols-1 gap-3 md:grid-cols-6">
        <select value={prodId || products[0]?.id || ''} onChange={(e) => setProdId(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-sm">
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.name} ({p.dimensions})</option>
          ))}
        </select>
        <select value={selectedWarehouseId || warehouses[0]?.id || 'main_warehouse'} onChange={(e) => setSelectedWarehouseId(e.target.value)} className="border border-[#D4D0C8] px-3 py-2 text-sm">
          {warehouses.length === 0 ? (
            <option value="main_warehouse">المستودع الرئيسي</option>
          ) : (
            warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))
          )}
        </select>
        <select value={movType} onChange={(e) => setMovType(e.target.value as MovementType)} className="border border-[#D4D0C8] px-3 py-2 text-sm">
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
          className="border border-[#D4D0C8] px-3 py-2 font-mono text-sm"
        />
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="السبب / رقم المستند"
          className="border border-[#D4D0C8] px-3 py-2 text-sm"
        />
        <button type="submit" disabled={busy || products.length === 0} className="bg-[#1E1D1B] py-2 text-sm font-medium text-white disabled:opacity-50">
          {busy ? 'جارٍ الحفظ...' : 'تسجيل الحركة'}
        </button>
        </form>
      </div>

      {/* Current Stock Table */}
      <div className="overflow-x-auto border border-[#E2DFD9] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DFD9] px-4 py-3">
          <h3 className="text-sm font-semibold">الأرصدة الحالية في المستودعات</h3>
          <div className="flex items-center gap-2">
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="border border-[#D4D0C8] px-2.5 py-1 text-xs"
            >
              <option value="all">كل المستودعات</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={async () => {
                setExportingPdf(true);
                try {
                  await exportTablePdf({
                    titleAr: 'تقرير أرصدة المخزون',
                    titleEn: 'Inventory Stock Report',
                    storeName: settings.storeName,
                    storeLogoUrl: settings.logoUrl,
                    accentColor: settings.accentColor,
                    columns: [
                      { headerAr: 'المستودع', headerEn: 'Warehouse', align: 'right' },
                      { headerAr: 'المنتج', headerEn: 'Product', align: 'right' },
                      { headerAr: 'المتاح (ك)', headerEn: 'Avail', align: 'center' },
                      { headerAr: 'محجوز', headerEn: 'Res', align: 'center' },
                      { headerAr: 'الأمتار', headerEn: 'm²', align: 'center' },
                      { headerAr: 'القطع', headerEn: 'Pcs', align: 'center' },
                      { headerAr: 'تالف', headerEn: 'Dmg', align: 'center' },
                      { headerAr: 'مرتجع', headerEn: 'Ret', align: 'center' },
                    ],
                    rows: filteredInventory.map((inv) => [
                      warehouseMap[inv.warehouseId]?.name || inv.warehouseId,
                      productsMap[inv.productId]?.name || inv.productId,
                      inv.cartonsAvailable,
                      inv.cartonsReserved,
                      inv.totalSqmAvailable,
                      inv.totalPiecesAvailable,
                      inv.cartonsDamaged,
                      inv.cartonsReturned,
                    ]),
                    footerNote: settings.invoiceFooterNote,
                    filename: 'inventory-report.pdf',
                    orientation: 'landscape',
                  });
                } finally {
                  setExportingPdf(false);
                }
              }}
              className="flex items-center gap-1 bg-[#1E1D1B] px-3 py-1 text-xs text-white disabled:opacity-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              {exportingPdf ? 'جارٍ التصدير...' : 'تصدير PDF'}
            </button>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'inventory-report.csv',
                  ['المستودع', 'المنتج', 'كارتونات متاحة', 'محجوز', 'أمتار متاحة', 'قطع متاحة', 'تالف', 'مرتجع'],
                  filteredInventory.map((inv) => [
                    warehouseMap[inv.warehouseId]?.name || inv.warehouseId,
                    productsMap[inv.productId]?.name || inv.productId,
                    inv.cartonsAvailable,
                    inv.cartonsReserved,
                    inv.totalSqmAvailable,
                    inv.totalPiecesAvailable,
                    inv.cartonsDamaged,
                    inv.cartonsReturned,
                  ])
                )
              }
              className="border border-[#D4D0C8] px-3 py-1 text-xs"
            >
              CSV
            </button>
          </div>
        </div>
        <table className="w-full text-right text-xs">
          <thead className="border-b border-[#E2DFD9] bg-[#FAF9F6] text-[#6B6760]">
            <tr>
              <th className="p-3">المستودع</th>
              <th className="p-3">المنتج</th>
              <th className="p-3">المتاح (كارتون)</th>
              <th className="p-3">المحجوز</th>
              <th className="p-3">إجمالي الأمتار (م²)</th>
              <th className="p-3">عدد القطع</th>
              <th className="p-3">تالف</th>
              <th className="p-3">مرتجع</th>
              <th className="p-3">آخر تحديث</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2DFD9]">
            {filteredInventory.map((inv) => {
              const isLow = inv.cartonsAvailable <= lowStockThreshold;
              return (
                <tr key={inv.id} className={isLow ? 'bg-amber-50/60' : ''}>
                  <td className="p-3 text-[#6B6760]">{warehouseMap[inv.warehouseId]?.name || inv.warehouseId}</td>
                  <td className="p-3 font-medium">
                    {productsMap[inv.productId]?.name || inv.productId}
                    {isLow && <span className="mr-2 text-[10px] font-semibold text-amber-800">(مخزون منخفض)</span>}
                  </td>
                  <td className="p-3 font-mono text-sm font-semibold tabular-nums">{inv.cartonsAvailable}</td>
                  <td className="p-3 font-mono tabular-nums text-[#6B6760]">{inv.cartonsReserved}</td>
                  <td className="p-3 font-mono tabular-nums">{inv.totalSqmAvailable} م²</td>
                  <td className="p-3 font-mono tabular-nums">{inv.totalPiecesAvailable}</td>
                  <td className="p-3 font-mono tabular-nums text-red-700">{inv.cartonsDamaged}</td>
                  <td className="p-3 font-mono tabular-nums">{inv.cartonsReturned}</td>
                  <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#6B6760]">{formatDateTime(inv.updatedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Immutable Ledger */}
      <div className="overflow-x-auto border border-[#E2DFD9] bg-white">
        <div className="border-b border-[#E2DFD9] px-4 py-3">
          <h3 className="text-sm font-semibold">دفتر الحركات المخزنية الدائم (غير قابل للحذف)</h3>
        </div>
        <table className="w-full text-right text-xs">
          <thead className="border-b border-[#E2DFD9] bg-[#FAF9F6] text-[#6B6760]">
            <tr>
              <th className="p-3">التاريخ</th>
              <th className="p-3">المستودع</th>
              <th className="p-3">النوع</th>
              <th className="p-3">المنتج</th>
              <th className="p-3">فرق الكارتونات</th>
              <th className="p-3">فرق الأمتار</th>
              <th className="p-3">الرصيد بعد</th>
              <th className="p-3">ملاحظة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2DFD9]">
            {filteredMovements.map((m) => (
              <tr key={m.id}>
                <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#6B6760]">{formatDateTime(m.createdAt)}</td>
                <td className="p-3 text-[#6B6760]">{warehouseMap[m.warehouseId]?.name || m.warehouseId}</td>
                <td className="p-3 font-medium">{MOVEMENT_LABELS[m.type]}</td>
                <td className="p-3">{productsMap[m.productId]?.name || m.productId}</td>
                <td className="p-3 font-mono tabular-nums" dir="ltr">
                  {m.cartonsDelta > 0 ? `+${m.cartonsDelta}` : m.cartonsDelta}
                </td>
                <td className="p-3 font-mono tabular-nums" dir="ltr">
                  {m.sqmDelta > 0 ? `+${m.sqmDelta}` : m.sqmDelta} m²
                </td>
                <td className="p-3 font-mono tabular-nums">{m.cartonsAfter}</td>
                <td className="p-3 text-[#4A4741]">{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
