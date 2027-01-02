import React, { useMemo, useRef, useState } from 'react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Plus, Trash2, Printer, Eye, EyeOff, Edit3, FileDown } from 'lucide-react';
import { auth, db, writeAuditLog } from '../../firebase';
import type {
  CategoryRecord,
  InventoryRecord,
  ProductAvailability,
  ProductCostRecord,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
  WarehouseRecord,
} from '../../types/commerce';
import { adjustInventoryWithLedger } from '../../services/firestoreService';
import {
  scheduleMainPricingRebuild,
  schedulePublicCatalogRebuild,
} from '../../services/catalogCacheService';
import {
  calculateInternalCostBreakdown,
  CERAMIC_PACK_PRESETS,
  formatDate,
  formatIQD,
  numInputValue,
  parseNumInput,
  SALE_UNIT_LABELS,
  sanitizeDocId,
  sanitizeImageUrl,
} from '../../utils/ceramic';
import { exportTablePdf } from '../../utils/pdfExport';
import { SafeImage } from '../common/SafeImage';
import { ProductBarcodeLabel } from '../common/CodeWidgets';

interface Props {
  categories: CategoryRecord[];
  products: ProductRecord[];
  pricingMap: Record<string, ProductPricingRecord>;
  costsMap: Record<string, ProductCostRecord>;
  inventory?: InventoryRecord[];
  warehouses?: WarehouseRecord[];
  actorRole: 'root_owner' | 'main_admin';
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const ALL_SALE_UNITS: SaleUnit[] = ['carton', 'sqm', 'piece'];

export function AdminCatalogTab({
  categories,
  products,
  pricingMap,
  costsMap,
  inventory = [],
  warehouses = [],
  actorRole,
  onRefresh,
  onNotify,
}: Props) {
  const [sub, setSub] = useState<'products' | 'categories'>('products');
  const [barcodeProduct, setBarcodeProduct] = useState<ProductRecord | null>(null);
  const [quickStockProductId, setQuickStockProductId] = useState<string | null>(null);
  const [quickStockCartons, setQuickStockCartons] = useState<number>(20);
  const [quickStockWhId, setQuickStockWhId] = useState<string>(warehouses[0]?.id || 'main_warehouse');
  const [quickStockBusy, setQuickStockBusy] = useState(false);

  // Category form (create & edit)
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catImg, setCatImg] = useState('');
  const [catOrder, setCatOrder] = useState(1);

  // Product form (create & edit)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCatId, setPCatId] = useState(categories[0]?.id || 'cat_floors');
  const [pBrand, setPBrand] = useState('');
  const [pOrigin, setPOrigin] = useState('إيطاليا');
  const [pColor, setPColor] = useState('');
  const [pDesign, setPDesign] = useState('');
  const [pDims, setPDims] = useState('30×50 سم');
  const [pUsage, setPUsage] = useState('أرضيات وجدران');
  const [pFinish, setPFinish] = useState('مطفي');
  const [pDesc, setPDesc] = useState('');
  const [pImagesRaw, setPImagesRaw] = useState('');
  const [pPieces, setPPieces] = useState(12);
  const [pSqm, setPSqm] = useState(1.8);
  const [pSaleUnits, setPSaleUnits] = useState<SaleUnit[]>(['carton', 'sqm', 'piece']);
  const [pAvail, setPAvail] = useState<ProductAvailability>('in_stock');
  const [pIsFeatured, setPIsFeatured] = useState(true);
  const [pIsPublished, setPIsPublished] = useState(true);
  const [pMeterPrice, setPMeterPrice] = useState(0);
  const [pCartonPrice, setPCartonPrice] = useState(0);
  const [pPiecePrice, setPPiecePrice] = useState(0);
  const [pCostCarton, setPCostCarton] = useState(0);
  const [pShipCarton, setPShipCarton] = useState(0);
  const [pOpeningStock, setPOpeningStock] = useState(0);
  const [pOpeningWhId, setPOpeningWhId] = useState(warehouses[0]?.id || 'main_warehouse');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [testSqmDraft, setTestSqmDraft] = useState('1.20');
  const dimsInputRef = useRef<HTMLInputElement>(null);

  const inventoryByProduct = useMemo(() => {
    const map: Record<string, { cartons: number; sqm: number }> = {};
    for (const inv of inventory) {
      if (!map[inv.productId]) map[inv.productId] = { cartons: 0, sqm: 0 };
      map[inv.productId].cartons += Number(inv.cartonsAvailable || 0);
      map[inv.productId].sqm += Number(inv.totalSqmAvailable || 0);
    }
    return map;
  }, [inventory]);

  const previewImages = useMemo(
    () =>
      pImagesRaw
        .split(/\r?\n/)
        .map((line) => sanitizeImageUrl(line))
        .filter(Boolean)
        .slice(0, 8),
    [pImagesRaw]
  );

  const previewCatImg = sanitizeImageUrl(catImg);

  const resetCategoryForm = () => {
    setEditingCatId(null);
    setCatName('');
    setCatDesc('');
    setCatImg('');
    setCatOrder(categories.length + 1);
  };

  const resetProductForm = () => {
    setEditingId(null);
    setPName('');
    setPSku('');
    setPBarcode('');
    setPBrand('');
    setPColor('');
    setPDesign('');
    setPFinish('مطفي');
    setPDesc('');
    setPImagesRaw('');
    setPDims('30×50 سم');
    setPPieces(12);
    setPSqm(1.8);
    setPSaleUnits(['carton', 'sqm', 'piece']);
    setPIsFeatured(true);
    setPIsPublished(true);
    setPMeterPrice(0);
    setPCartonPrice(0);
    setPPiecePrice(0);
    setPCostCarton(0);
    setPShipCarton(0);
    setPOpeningStock(0);
  };

  const handleEditCategory = (c: CategoryRecord) => {
    setEditingCatId(c.id);
    setCatName(c.name);
    setCatDesc(c.description || '');
    setCatImg(c.imageUrl || '');
    setCatOrder(c.sortOrder ?? 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleEditProduct = (p: ProductRecord) => {
    const pr = pricingMap[p.id];
    const ct = costsMap[p.id];
    setEditingId(p.id);
    setPName(p.name);
    setPSku(p.sku);
    setPBarcode(p.barcode);
    setPCatId(p.categoryId);
    setPBrand(p.brand);
    setPOrigin(p.origin);
    setPColor(p.color || '');
    setPDesign(p.design || '');
    setPDims(p.dimensions);
    setPUsage(p.usage || '');
    setPFinish(p.finish || '');
    setPDesc(p.description || '');
    setPImagesRaw(p.imageUrls.join('\n'));
    setPPieces(p.piecesPerCarton);
    setPSqm(p.sqmPerCarton);
    setPSaleUnits(p.saleUnits && p.saleUnits.length > 0 ? p.saleUnits : ['carton', 'sqm', 'piece']);
    setPAvail(p.availability);
    setPIsFeatured(Boolean(p.isFeatured));
    setPIsPublished(p.isPublished);
    const cartonP = pr?.pricePerCarton ?? 0;
    setPMeterPrice(pr?.pricePerMeter ?? 0);
    setPCartonPrice(cartonP);
    setPPiecePrice(pr?.pricePerPiece ?? (p.piecesPerCarton > 0 ? Math.round(cartonP / p.piecesPerCarton) : 0));
    setPCostCarton(ct?.purchaseCostPerCarton ?? 0);
    setPShipCarton(ct?.shippingCostPerCarton ?? 0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const internalCost = useMemo(
    () => calculateInternalCostBreakdown(pCostCarton, pShipCarton, pSqm, pPieces),
    [pCostCarton, pShipCarton, pSqm, pPieces]
  );

  const computedProfitCarton = pCartonPrice > 0 && internalCost.landedCostPerCarton > 0
    ? Math.round(pCartonPrice - internalCost.landedCostPerCarton)
    : 0;
  const computedMarginPct = pCartonPrice > 0 && internalCost.landedCostPerCarton > 0
    ? Math.round(((pCartonPrice - internalCost.landedCostPerCarton) / pCartonPrice) * 1000) / 10
    : 0;

  const handleExportCatalogPdf = async () => {
    setExportingPdf(true);
    try {
      await exportTablePdf({
        titleAr: 'كتالوج المنتجات والأسعار والتكاليف الداخلية',
        titleEn: 'PRODUCT CATALOG & INTERNAL COSTING SHEET',
        storeName: 'قصر السيراميك',
        columns: [
          { headerAr: 'المنتج', headerEn: 'Product', align: 'right' },
          { headerAr: 'SKU', headerEn: 'Code', align: 'center' },
          { headerAr: 'القياس / التغطية', headerEn: 'Size / m²', align: 'center' },
          { headerAr: 'الرصيد', headerEn: 'Stock', align: 'center' },
          { headerAr: 'سعر المتر', headerEn: 'Price / m²', align: 'center' },
          { headerAr: 'سعر القطعة', headerEn: 'Price / PCS', align: 'center' },
          { headerAr: 'سعر الكارتون', headerEn: 'Price / CTN', align: 'center' },
          { headerAr: 'التكلفة الداخلية', headerEn: 'Cost / CTN', align: 'center' },
        ],
        rows: products.map((p) => {
          const pr = pricingMap[p.id];
          const ct = costsMap[p.id];
          const inv = inventoryByProduct[p.id] || { cartons: 0, sqm: 0 };
          const piecePrice = pr?.pricePerPiece || (pr && p.piecesPerCarton > 0 ? Math.round(pr.pricePerCarton / p.piecesPerCarton) : 0);
          return [
            `${p.name} (${p.origin})`,
            p.sku,
            `${p.dimensions} / ${p.sqmPerCarton}m²`,
            `${inv.cartons} ك`,
            pr ? formatIQD(pr.pricePerMeter) : '—',
            piecePrice ? formatIQD(piecePrice) : '—',
            pr ? formatIQD(pr.pricePerCarton) : '—',
            ct ? formatIQD((ct.purchaseCostPerCarton || 0) + (ct.shippingCostPerCarton || 0)) : '—',
          ];
        }),
        summaryCards: [
          { labelAr: 'إجمالي المنتجات', labelEn: 'Total Products', value: String(products.length), accent: true },
          { labelAr: 'الأقسام', labelEn: 'Categories', value: String(categories.length) },
          { labelAr: 'إجمالي الكراتين', labelEn: 'Total Cartons', value: String(products.reduce((s, p) => s + (inventoryByProduct[p.id]?.cartons || 0), 0)) },
        ],
        filename: `Catalog-${new Date().toISOString().slice(0, 10)}.pdf`,
        orientation: 'landscape',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const toggleSaleUnit = (unit: SaleUnit) => {
    setPSaleUnits((prev) => {
      if (prev.includes(unit)) {
        if (prev.length === 1) return prev; // at least one sale unit required by rules
        return prev.filter((u) => u !== unit);
      }
      return [...prev, unit];
    });
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = sanitizeImageUrl(catImg);
    if (catImg.trim() && !cleanUrl) {
      onNotify('رابط صورة القسم غير صالح. استخدم رابط http/https مباشر.');
      return;
    }
    try {
      if (editingCatId) {
        await updateDoc(doc(db, 'categories', editingCatId), {
          name: catName.trim(),
          description: catDesc.trim(),
          imageUrl: cleanUrl,
          sortOrder: Math.max(0, Number(catOrder) || 0),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          actorRole,
          action: 'update_category',
          targetCollection: 'categories',
          targetId: editingCatId,
          summary: `تعديل قسم: ${catName}`,
        });
        onNotify('تم تحديث القسم بنجاح.');
      } else {
        const id = sanitizeDocId(catName, 'cat');
        await setDoc(doc(db, 'categories', id), {
          name: catName.trim(),
          description: catDesc.trim(),
          imageUrl: cleanUrl,
          sortOrder: Math.max(0, Number(catOrder) || 1),
          isVisible: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          actorRole,
          action: 'create_category',
          targetCollection: 'categories',
          targetId: id,
          summary: `إضافة قسم: ${catName}`,
        });
        onNotify('تم حفظ القسم بنجاح.');
      }
      resetCategoryForm();
      schedulePublicCatalogRebuild();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل حفظ القسم.');
    }
  };

  const toggleCategoryVisible = async (c: CategoryRecord) => {
    await updateDoc(doc(db, 'categories', c.id), {
      isVisible: !c.isVisible,
      updatedAt: serverTimestamp(),
    });
    schedulePublicCatalogRebuild();
    await onRefresh();
  };

  const deleteCategory = async (c: CategoryRecord) => {
    if (!window.confirm(`هل أنت متأكد من حذف القسم "${c.name}"؟`)) return;
    await deleteDoc(doc(db, 'categories', c.id));
    schedulePublicCatalogRebuild();
    await onRefresh();
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    if (previewImages.length === 0) {
      onNotify('يرجى إدخال رابط صورة واحد صحيح على الأقل (https://...). لا يتم رفع الصور إلى Firebase Storage.');
      return;
    }

    const cleanSku = pSku.trim().replace(/[^a-zA-Z0-9_-]/g, '-').toUpperCase() || `SKU-${Date.now()}`;
    const cleanBarcode = pBarcode.trim().replace(/[^a-zA-Z0-9_-]/g, '') || String(Date.now()).slice(-12);
    const id = editingId || sanitizeDocId(`prod_${cleanSku}`, 'prod');
    const sqmVal = Math.max(0.01, Number(pSqm) || 1);
    const piecesVal = Math.max(1, Number(pPieces) || 1);
    const saleUnits: SaleUnit[] = pSaleUnits.length > 0 ? pSaleUnits : ['carton'];

    try {
      if (editingId) {
        await updateDoc(doc(db, 'products', id), {
          name: pName.trim(),
          sku: cleanSku,
          barcode: cleanBarcode,
          categoryId: pCatId || categories[0]?.id || 'cat_floors',
          brand: pBrand.trim(),
          origin: pOrigin.trim(),
          color: pColor.trim(),
          design: pDesign.trim(),
          dimensions: pDims.trim(),
          usage: pUsage.trim(),
          finish: pFinish.trim(),
          description: pDesc.trim(),
          imageUrls: previewImages,
          piecesPerCarton: piecesVal,
          sqmPerCarton: sqmVal,
          saleUnits,
          availability: pAvail,
          isPublished: pIsPublished,
          isFeatured: pIsFeatured,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'products', id), {
          name: pName.trim(),
          sku: cleanSku,
          barcode: cleanBarcode,
          categoryId: pCatId || categories[0]?.id || 'cat_floors',
          brand: pBrand.trim(),
          origin: pOrigin.trim(),
          color: pColor.trim(),
          design: pDesign.trim(),
          dimensions: pDims.trim(),
          usage: pUsage.trim(),
          finish: pFinish.trim(),
          description: pDesc.trim(),
          imageUrls: previewImages,
          piecesPerCarton: piecesVal,
          sqmPerCarton: sqmVal,
          saleUnits,
          availability: pAvail,
          isPublished: pIsPublished,
          isFeatured: pIsFeatured,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Write separated selling prices (meter + carton + single piece)
      const resolvedCartonPrice = Math.max(0, Number(pCartonPrice) || Math.round((Number(pMeterPrice) || 0) * sqmVal));
      const resolvedPiecePrice = Math.max(0, Number(pPiecePrice) || Math.round(resolvedCartonPrice / piecesVal));
      await setDoc(doc(db, 'productPricing', id), {
        productId: id,
        pricePerMeter: Math.max(0, Number(pMeterPrice) || 0),
        pricePerCarton: resolvedCartonPrice,
        pricePerPiece: resolvedPiecePrice,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });

      // Write separated internal costs (NEVER exposed on public storefront)
      await setDoc(doc(db, 'productCosts', id), {
        productId: id,
        purchaseCostPerMeter: Math.max(0, Math.round((Number(pCostCarton) || 0) / sqmVal)),
        purchaseCostPerCarton: Math.max(0, Number(pCostCarton) || 0),
        shippingCostPerCarton: Math.max(0, Number(pShipCarton) || 0),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });

      // If creating a new product with opening stock > 0, record it atomically in the ledger!
      if (!editingId && pOpeningStock > 0) {
        const whId = pOpeningWhId || warehouses[0]?.id || 'main_warehouse';
        await adjustInventoryWithLedger({
          productId: id,
          warehouseId: whId,
          sqmPerCarton: sqmVal,
          piecesPerCarton: piecesVal,
          type: 'opening',
          cartonsDelta: Math.abs(Math.round(pOpeningStock)),
          note: `رصيد افتتاحي عند إضافة المنتج ${pName.trim()}`,
          actorRole,
        });
      }

      await writeAuditLog({
        actorRole,
        action: editingId ? 'update_product' : 'create_product',
        targetCollection: 'products',
        targetId: id,
        summary: `${editingId ? 'تعديل' : 'إضافة'} المنتج: ${pName} (${cleanSku})${!editingId && pOpeningStock > 0 ? ` — مخزون افتتاحي: ${pOpeningStock} ك` : ''}`,
      });

      resetProductForm();
      onNotify(
        editingId
          ? 'تم تحديث بيانات المنتج والأسعار والتكاليف.'
          : pOpeningStock > 0
          ? `تمت إضافة المنتج مع ${pOpeningStock} كارتون رصيد افتتاحي في المخزون.`
          : 'تمت إضافة المنتج وحفظ الأسعار والتكاليف بشكل منفصل.'
      );
      schedulePublicCatalogRebuild();
      scheduleMainPricingRebuild();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل حفظ المنتج.');
    }
  };

  const handleQuickAddStock = async (p: ProductRecord, direction: 1 | -1) => {
    setQuickStockBusy(true);
    try {
      const whId = quickStockWhId || warehouses[0]?.id || 'main_warehouse';
      const qty = Math.max(1, Math.round(quickStockCartons || 0));
      await adjustInventoryWithLedger({
        productId: p.id,
        warehouseId: whId,
        sqmPerCarton: p.sqmPerCarton,
        piecesPerCarton: p.piecesPerCarton,
        type: direction > 0 ? 'purchase_in' : 'adjustment_out',
        cartonsDelta: direction * qty,
        note: direction > 0 ? `إضافة مخزون سريعة للمنتج ${p.name}` : `خصم مخزون سريع للمنتج ${p.name}`,
        actorRole,
      });
      onNotify(
        direction > 0
          ? `تمت إضافة ${qty} كارتون إلى مخزون "${p.name}".`
          : `تم خصم ${qty} كارتون من مخزون "${p.name}".`
      );
      setQuickStockProductId(null);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل تعديل المخزون.');
    } finally {
      setQuickStockBusy(false);
    }
  };

  const toggleProductPublish = async (p: ProductRecord) => {
    await updateDoc(doc(db, 'products', p.id), {
      isPublished: !p.isPublished,
      updatedAt: serverTimestamp(),
    });
    schedulePublicCatalogRebuild();
    await onRefresh();
  };

  const deleteProduct = async (p: ProductRecord) => {
    if (!window.confirm(`حذف المنتج "${p.name}"؟`)) return;
    await deleteDoc(doc(db, 'products', p.id));
    await writeAuditLog({
      actorRole,
      action: 'delete_product',
      targetCollection: 'products',
      targetId: p.id,
      summary: `حذف المنتج ${p.name}`,
    });
    schedulePublicCatalogRebuild();
    scheduleMainPricingRebuild();
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#F4F4F5] p-1">
          <button
            type="button"
            onClick={() => setSub('products')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition ${sub === 'products' ? 'bg-white text-[#09090B] shadow-xs' : 'text-[#71717A] hover:text-[#09090B]'}`}
          >
            المنتجات ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setSub('categories')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition ${sub === 'categories' ? 'bg-white text-[#09090B] shadow-xs' : 'text-[#71717A] hover:text-[#09090B]'}`}
          >
            الأقسام ({categories.length})
          </button>
        </div>
        {sub === 'products' && products.length > 0 && (
          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportCatalogPdf()}
            className="flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3.5 py-2 text-xs font-medium text-[#18181B] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:bg-[#18181B] hover:text-white disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            {exportingPdf ? 'جارٍ تصدير PDF...' : 'تصدير كتالوج المنتجات PDF'}
          </button>
        )}
      </div>

      {sub === 'categories' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleSaveCategory} className="space-y-3 rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#09090B]">
                {editingCatId ? <Edit3 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editingCatId ? 'تعديل القسم' : 'إضافة قسم جديد'}
              </h3>
              {editingCatId && (
                <button type="button" onClick={resetCategoryForm} className="text-xs text-[#71717A] underline hover:text-[#09090B]">
                  إلغاء
                </button>
              )}
            </div>
            <input required placeholder="اسم القسم" value={catName} onChange={(e) => setCatName(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            <input placeholder="وصف مختصر" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            <input placeholder="رابط صورة القسم (URL فقط)" value={catImg} onChange={(e) => setCatImg(e.target.value)} dir="ltr" className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            {previewCatImg && (
              <div className="overflow-hidden rounded-lg border border-[#E4E4E7] bg-[#FAFAFA]">
                <SafeImage src={previewCatImg} alt="معاينة القسم" className="h-24 w-full object-cover" />
              </div>
            )}
            <div>
              <label className="mb-1 block text-[11px] text-[#71717A]">ترتيب العرض</label>
              <input type="number" min={0} placeholder="ترتيب العرض (مثال: 1)" value={numInputValue(catOrder)} onChange={(e) => setCatOrder(parseNumInput(e.target.value))} className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#18181B] py-2.5 text-sm font-medium text-white transition hover:bg-[#27272A]">
              {editingCatId ? 'حفظ تعديلات القسم' : 'حفظ القسم'}
            </button>
          </form>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-8">
            {categories.map((c) => (
              <div key={c.id} className="flex gap-4 rounded-xl border border-[#E4E4E7] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <SafeImage src={c.imageUrl} alt={c.name} className="h-20 w-24 shrink-0 rounded-lg object-cover bg-[#F4F4F5]" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-[#09090B]">{c.name}</p>
                  {c.description && <p className="mt-0.5 line-clamp-1 text-[11px] text-[#71717A]">{c.description}</p>}
                  <p className="mt-1 text-xs text-[#71717A]">الترتيب: {c.sortOrder} · {c.isVisible ? 'ظاهر' : 'مخفي'}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => handleEditCategory(c)} className="flex items-center gap-1 rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-xs hover:bg-[#F4F4F5]">
                      <Edit3 className="h-3 w-3" /> تعديل
                    </button>
                    <button type="button" onClick={() => toggleCategoryVisible(c)} className="rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-xs hover:bg-[#F4F4F5]">
                      {c.isVisible ? 'إخفاء' : 'إظهار'}
                    </button>
                    <button type="button" onClick={() => deleteCategory(c)} className="rounded-lg border border-red-200 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50">
                      حذف
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {sub === 'products' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveProduct} className="space-y-4 rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#09090B]">{editingId ? 'تعديل المنتج' : 'إضافة منتج سيراميك جديد'}</h3>
              {editingId && (
                <button type="button" onClick={resetProductForm} className="text-xs text-[#71717A] underline hover:text-[#09090B]">
                  إلغاء التعديل
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <input required placeholder="اسم المنتج *" value={pName} onChange={(e) => setPName(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm md:col-span-2 focus:border-[#18181B] focus:outline-none" />
              <input required placeholder="SKU *" value={pSku} onChange={(e) => setPSku(e.target.value)} dir="ltr" className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
              <input placeholder="الباركود (يُنشأ تلقائياً)" value={pBarcode} onChange={(e) => setPBarcode(e.target.value)} dir="ltr" className="rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none" />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <select value={pCatId} onChange={(e) => setPCatId(e.target.value)} className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input required placeholder="الشركة المصنعة" value={pBrand} onChange={(e) => setPBrand(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input required placeholder="بلد المنشأ" value={pOrigin} onChange={(e) => setPOrigin(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input ref={dimsInputRef} required placeholder="القياس (مثال: 30×50 سم)" value={pDims} onChange={(e) => setPDims(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
              <input placeholder="اللون" value={pColor} onChange={(e) => setPColor(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input placeholder="التصميم" value={pDesign} onChange={(e) => setPDesign(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input placeholder="الاستخدام" value={pUsage} onChange={(e) => setPUsage(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <input placeholder="السطح / التشطيب (مطفي، لامع...)" value={pFinish} onChange={(e) => setPFinish(e.target.value)} className="rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none" />
              <select value={pAvail} onChange={(e) => setPAvail(e.target.value as ProductAvailability)} className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none">
                <option value="in_stock">متوفر</option>
                <option value="low_stock">كمية محدودة</option>
                <option value="out_of_stock">نفذت الكمية</option>
                <option value="pre_order">حجز مسبق</option>
              </select>
            </div>

            {/* Real-World Ceramic Box Presets Quick-Fill */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3">
              <p className="mb-2 text-[11px] font-medium text-[#52525B]">
                مقاسات وتعبئات كارتون السيراميك الشائعة (تعبئة فورية بضغطة واحدة):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {CERAMIC_PACK_PRESETS.map((preset) => {
                  const isActive =
                    pDims === preset.dimensions &&
                    pSqm === preset.sqmPerCarton &&
                    pPieces === preset.piecesPerCarton;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setPDims(preset.dimensions);
                        setPSqm(preset.sqmPerCarton);
                        setPPieces(preset.piecesPerCarton);
                        if (pMeterPrice > 0) {
                          const nextCarton = Math.round(pMeterPrice * preset.sqmPerCarton);
                          setPCartonPrice(nextCarton);
                          setPPiecePrice(Math.round(nextCarton / preset.piecesPerCarton));
                        } else if (pCartonPrice > 0) {
                          setPMeterPrice(Math.round(pCartonPrice / preset.sqmPerCarton));
                          setPPiecePrice(Math.round(pCartonPrice / preset.piecesPerCarton));
                        }
                      }}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        isActive
                          ? 'border-[#18181B] bg-[#18181B] text-white'
                          : 'border-[#E4E4E7] bg-white text-[#3F3F46] hover:border-[#18181B]/40 hover:bg-[#F4F4F5]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setPDims('');
                    dimsInputRef.current?.focus();
                  }}
                  className="rounded-md border border-dashed border-[#18181B] bg-white px-3 py-1 text-[11px] font-semibold text-[#18181B] transition hover:bg-[#18181B] hover:text-white"
                >
                  + اكتب مقاس
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] text-[#71717A]">قطع/كارتون</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  placeholder="مثال: 12"
                  value={numInputValue(pPieces)}
                  onChange={(e) => {
                    const val = parseNumInput(e.target.value);
                    setPPieces(val);
                    if (val > 0 && pCartonPrice > 0) setPPiecePrice(Math.round(pCartonPrice / val));
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#71717A]">م²/كارتون</label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  placeholder="مثال: 1.20"
                  value={numInputValue(pSqm)}
                  onChange={(e) => {
                    const val = parseNumInput(e.target.value);
                    setPSqm(val);
                    if (val > 0 && pMeterPrice > 0) {
                      const nextCarton = Number((pMeterPrice * val).toFixed(2));
                      setPCartonPrice(Math.round(nextCarton));
                      if (pPieces > 0) setPPiecePrice(Math.round(nextCarton / pPieces));
                    }
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#09090B]">سعر بيع المتر (IQD)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="مثال: 25000"
                  value={numInputValue(pMeterPrice)}
                  onChange={(e) => {
                    const val = parseNumInput(e.target.value);
                    setPMeterPrice(val);
                    const nextCarton = pSqm > 0 ? Math.round(val * pSqm) : 0;
                    setPCartonPrice(nextCarton);
                    setPPiecePrice(pPieces > 0 ? Math.round(nextCarton / pPieces) : 0);
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#09090B]">سعر بيع الكارتون</label>
                <input
                  type="number"
                  min="0"
                  placeholder="تلقائي أو يدوي"
                  value={numInputValue(pCartonPrice)}
                  onChange={(e) => {
                    const val = parseNumInput(e.target.value);
                    setPCartonPrice(val);
                    if (pSqm > 0) setPMeterPrice(Math.round(val / pSqm));
                    if (pPieces > 0) setPPiecePrice(Math.round(val / pPieces));
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#09090B]">سعر بيع القطعة الواحدة</label>
                <input
                  type="number"
                  min="0"
                  placeholder="يحسب تلقائياً"
                  value={numInputValue(pPiecePrice)}
                  onChange={(e) => {
                    const val = parseNumInput(e.target.value);
                    setPPiecePrice(val);
                    if (pPieces > 0) {
                      const nextCarton = Math.round(val * pPieces);
                      setPCartonPrice(nextCarton);
                      if (pSqm > 0) setPMeterPrice(Math.round(nextCarton / pSqm));
                    }
                  }}
                  className="w-full rounded-lg border border-[#E4E4E7] px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
            </div>

            {/* Internal Purchase Cost Calculator (Strictly Private — Never Shown on Storefront) */}
            <div className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#09090B]">
                  حاسبة تكلفة الشراء الداخلية (سرية للإدارة فقط — لا تظهر في الواجهة الأمامية)
                </p>
                {pCartonPrice > 0 && internalCost.landedCostPerCarton > 0 && (
                  <span
                    className={`rounded-md px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      computedProfitCarton >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'
                    }`}
                  >
                    الربح المتوقع / كارتون: {formatIQD(computedProfitCarton)} ({computedMarginPct}%)
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3F3F46]">سعر شراء الكارتون (IQD)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="مثال: 30000"
                    value={numInputValue(pCostCarton)}
                    onChange={(e) => setPCostCarton(parseNumInput(e.target.value))}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3F3F46]">سعر شراء المتر م² (عشري)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="مثال: 16666.67"
                    value={
                      pSqm > 0 && pCostCarton > 0
                        ? String(Number((pCostCarton / pSqm).toFixed(2)))
                        : ''
                    }
                    onChange={(e) => {
                      const val = parseNumInput(e.target.value);
                      if (pSqm > 0) setPCostCarton(Number((val * pSqm).toFixed(2)));
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3F3F46]">سعر شراء القطعة الواحدة</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="يحسب تلقائياً"
                    value={
                      pPieces > 0 && pCostCarton > 0
                        ? String(Number((pCostCarton / pPieces).toFixed(2)))
                        : ''
                    }
                    onChange={(e) => {
                      const val = parseNumInput(e.target.value);
                      if (pPieces > 0) setPCostCarton(Number((val * pPieces).toFixed(2)));
                    }}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#3F3F46]">نقل وشحن / كارتون</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="تكلفة النقل"
                    value={numInputValue(pShipCarton)}
                    onChange={(e) => setPShipCarton(parseNumInput(e.target.value))}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-[11px]">
                  <span className="block text-[#71717A]">التكلفة الصافية / كارتون</span>
                  <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">{formatIQD(internalCost.landedCostPerCarton)}</span>
                </div>
                <div className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-[11px]">
                  <span className="block text-[#71717A]">التكلفة الصافية / م²</span>
                  <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">{formatIQD(internalCost.landedCostPerMeter)}</span>
                </div>
                <div className="rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-[11px]">
                  <span className="block text-[#71717A]">التكلفة الصافية / قطعة</span>
                  <span className="font-mono text-xs font-bold tabular-nums text-[#09090B]">{formatIQD(internalCost.landedCostPerPiece)}</span>
                </div>
              </div>

              {/* Live decimal area converter inside the secret calculator */}
              {(() => {
                const reqSqm = parseFloat(testSqmDraft.replace(/[,،]/g, '.')) || 0;
                const sqmPerPiece = pSqm > 0 && pPieces > 0 ? pSqm / pPieces : 0;
                const exactPieces = sqmPerPiece > 0 && reqSqm > 0 ? Math.ceil((reqSqm - 1e-9) / sqmPerPiece) : 0;
                const fullCartons = pPieces > 0 ? Math.floor(exactPieces / pPieces) : 0;
                const loosePieces = pPieces > 0 ? exactPieces % pPieces : 0;
                const actualSqm = Number((exactPieces * sqmPerPiece).toFixed(2));
                const estCost = Number((exactPieces * (pPieces > 0 ? internalCost.landedCostPerPiece : 0)).toFixed(0));
                return (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#D4D4D8] bg-white px-3.5 py-2.5 text-xs">
                    <span className="font-semibold text-[#18181B]">فحص مساحة (أرقام صحيحة أو عشرية):</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={testSqmDraft}
                      onChange={(e) =>
                        setTestSqmDraft(e.target.value.replace(/[,،]/g, '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))
                      }
                      placeholder="مثال: 1.20"
                      className="h-8 w-24 rounded-md border border-[#E4E4E7] px-2 text-center font-mono text-xs focus:border-[#18181B] focus:outline-none"
                    />
                    <span className="text-[#52525B]">م² =</span>
                    <span className="rounded-md bg-[#18181B] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                      {fullCartons} كارتون و {loosePieces} قطعة
                    </span>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      (الإجمالي: {exactPieces} قطعة · {actualSqm} م²{estCost > 0 ? ` · التكلفة: ${formatIQD(estCost)}` : ''})
                    </span>
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-6 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-[#09090B]">وحدات البيع المتاحة:</span>
                {ALL_SALE_UNITS.map((unit) => (
                  <label key={unit} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={pSaleUnits.includes(unit)}
                      onChange={() => toggleSaleUnit(unit)}
                      className="accent-[#18181B]"
                    />
                    {SALE_UNIT_LABELS[unit]}
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={pIsFeatured}
                  onChange={(e) => setPIsFeatured(e.target.checked)}
                  className="accent-[#18181B]"
                />
                منتج مميز
              </label>
              <label className="flex items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={pIsPublished}
                  onChange={(e) => setPIsPublished(e.target.checked)}
                  className="accent-[#18181B]"
                />
                منشور في المعرض
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#09090B]">روابط صور المنتج (رابط واحد في كل سطر — بدون رفع للمخزن)</label>
                <textarea
                  rows={2}
                  required
                  dir="ltr"
                  placeholder="https://example.com/tile-image.jpg"
                  value={pImagesRaw}
                  onChange={(e) => setPImagesRaw(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 font-mono text-xs focus:border-[#18181B] focus:outline-none"
                />
                {previewImages.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {previewImages.map((url, idx) => (
                      <SafeImage
                        key={`${url}-${idx}`}
                        src={url}
                        alt={`معاينة ${idx + 1}`}
                        className="h-14 w-16 rounded-lg border border-[#E4E4E7] object-cover bg-[#F4F4F5]"
                      />
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#09090B]">وصف المنتج</label>
                <textarea
                  rows={2}
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  className="w-full rounded-lg border border-[#E4E4E7] px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none"
                />
              </div>
            </div>

            {!editingId && (
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 sm:grid-cols-3">
                <div className="sm:col-span-1">
                  <label className="mb-1 block text-xs font-semibold text-[#09090B]">شكد متوفر حالياً (كارتون)</label>
                  <input
                    type="number"
                    min={0}
                    value={numInputValue(pOpeningStock)}
                    onChange={(e) => setPOpeningStock(Math.max(0, parseNumInput(e.target.value)))}
                    placeholder="اتركه فارغاً أو أدخل الكمية"
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 font-mono text-sm focus:border-[#18181B] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-[#09090B]">المخزن (يدعم أكثر من مخزن)</label>
                  <select
                    value={pOpeningWhId || warehouses[0]?.id || 'main_warehouse'}
                    onChange={(e) => setPOpeningWhId(e.target.value)}
                    className="w-full rounded-lg border border-[#E4E4E7] bg-white px-3 py-2 text-sm focus:border-[#18181B] focus:outline-none"
                  >
                    {warehouses.length === 0 ? (
                      <option value="main_warehouse">المخزن الرئيسي</option>
                    ) : (
                      warehouses.map((w) => (
                        <option key={w.id} value={w.id}>{w.name}</option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            )}

            <button type="submit" className="rounded-lg bg-[#18181B] px-8 py-2.5 text-sm font-medium text-white transition hover:bg-[#27272A]">
              {editingId ? 'تحديث المنتج' : 'حفظ المنتج'}
            </button>
          </form>

          {barcodeProduct && (
            <div className="flex flex-col items-center rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <ProductBarcodeLabel
                code={barcodeProduct.barcode}
                productName={barcodeProduct.name}
                dimensions={barcodeProduct.dimensions}
                sku={barcodeProduct.sku}
                productId={barcodeProduct.id}
              />
              <button type="button" onClick={() => setBarcodeProduct(null)} className="mt-3 text-xs text-[#71717A] underline hover:text-[#09090B]">
                إغلاق
              </button>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                <tr>
                  <th className="p-3 font-medium">الصورة</th>
                  <th className="p-3 font-medium">المنتج</th>
                  <th className="p-3 font-medium">SKU / الباركود</th>
                  <th className="p-3 font-medium">القياس / الكارتون</th>
                  <th className="p-3 font-medium">الرصيد المخزني</th>
                  <th className="p-3 font-medium">المبيع (م² / قطعة / كارتون)</th>
                  <th className="p-3 font-medium">التكلفة الداخلية</th>
                  <th className="p-3 font-medium">تاريخ الإضافة</th>
                  <th className="p-3 font-medium">الحالة</th>
                  <th className="p-3 font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4F4F5]">
                {products.map((p) => {
                  const pr = pricingMap[p.id];
                  const ct = costsMap[p.id];
                  const inv = inventoryByProduct[p.id] || { cartons: 0, sqm: 0 };
                  const pieceSell = pr?.pricePerPiece || (pr && p.piecesPerCarton > 0 ? Math.round(pr.pricePerCarton / p.piecesPerCarton) : 0);
                  const landedCartonCost = ct ? (ct.purchaseCostPerCarton || 0) + (ct.shippingCostPerCarton || 0) : 0;
                  return (
                    <React.Fragment key={p.id}>
                    <tr className="hover:bg-[#FAFAFA]">
                      <td className="p-2.5">
                        <SafeImage src={p.imageUrls[0]} alt={p.name} className="h-12 w-14 rounded-lg object-cover bg-[#F4F4F5]" />
                      </td>
                      <td className="p-3">
                        <p className="font-semibold text-[#09090B]">{p.name}{p.isFeatured ? ' ★' : ''}</p>
                        <p className="text-[11px] text-[#71717A]">{p.brand} · {p.origin}{p.finish ? ` · ${p.finish}` : ''}</p>
                      </td>
                      <td className="p-3 font-mono text-[11px]" dir="ltr">
                        <div>{p.sku}</div>
                        <div className="text-[#71717A]">{p.barcode}</div>
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        {p.dimensions} · {p.sqmPerCarton}م² ({p.piecesPerCarton}ق)
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        <div>{inv.cartons} كارتون</div>
                        <div className="text-[11px] text-[#71717A]">{inv.sqm.toFixed(2)} م²</div>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickStockProductId(quickStockProductId === p.id ? null : p.id);
                            setQuickStockWhId(warehouses[0]?.id || 'main_warehouse');
                            setQuickStockCartons(0);
                          }}
                          className="mt-1 rounded-md border border-[#E4E4E7] px-2 py-0.5 font-sans text-[10px] font-medium hover:bg-[#18181B] hover:text-white"
                        >
                          + / - مخزون
                        </button>
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        <div>{pr ? formatIQD(pr.pricePerMeter) : '—'} / م²</div>
                        <div className="text-emerald-700">{pieceSell ? formatIQD(pieceSell) : '—'} / قطعة</div>
                        <div className="text-[#71717A]">{pr ? formatIQD(pr.pricePerCarton) : '—'} / ك</div>
                      </td>
                      <td className="p-3 font-mono tabular-nums text-[#71717A]">
                        <div>{ct ? formatIQD(landedCartonCost) : '—'} / ك</div>
                        {ct && p.piecesPerCarton > 0 && (
                          <div className="text-[10px]">{formatIQD(Math.round(landedCartonCost / p.piecesPerCarton))} / ق</div>
                        )}
                      </td>
                      <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#71717A]">
                        {formatDate(p.createdAt)}
                      </td>
                      <td className="p-3">
                        <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-medium ${p.isPublished ? 'bg-emerald-50 text-emerald-700' : 'bg-[#F4F4F5] text-[#71717A]'}`}>
                          {p.isPublished ? 'منشور' : 'مخفي'}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => handleEditProduct(p)} className="rounded-md border border-[#E4E4E7] px-2 py-1 hover:bg-[#F4F4F5]">
                            تعديل
                          </button>
                          <button type="button" onClick={() => setBarcodeProduct(p)} title="باركود و QR" className="rounded-md border border-[#E4E4E7] p-1 hover:bg-[#F4F4F5]">
                            <Printer className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => toggleProductPublish(p)} title="إخفاء/إظهار" className="rounded-md border border-[#E4E4E7] p-1 hover:bg-[#F4F4F5]">
                            {p.isPublished ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                          <button type="button" onClick={() => deleteProduct(p)} title="حذف" className="rounded-md border border-red-200 p-1 text-red-700 hover:bg-red-50">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {quickStockProductId === p.id && (
                      <tr className="bg-[#FAFAFA]">
                        <td colSpan={10} className="p-3">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold">تعديل سريع لمخزون «{p.name}»:</span>
                            <select
                              value={quickStockWhId}
                              onChange={(e) => setQuickStockWhId(e.target.value)}
                              className="rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5"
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
                              placeholder="الكمية"
                              value={numInputValue(quickStockCartons)}
                              onChange={(e) => setQuickStockCartons(Math.max(0, parseNumInput(e.target.value)))}
                              className="w-24 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-1.5 font-mono"
                            />
                            <span className="text-[#71717A]">كارتون</span>
                            <button
                              type="button"
                              disabled={quickStockBusy}
                              onClick={() => void handleQuickAddStock(p, 1)}
                              className="rounded-lg bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              + إضافة للمخزون
                            </button>
                            <button
                              type="button"
                              disabled={quickStockBusy}
                              onClick={() => void handleQuickAddStock(p, -1)}
                              className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              - خصم
                            </button>
                            <button
                              type="button"
                              onClick={() => setQuickStockProductId(null)}
                              className="mr-auto text-[#71717A] underline"
                            >
                              إلغاء
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
