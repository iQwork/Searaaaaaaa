import { useEffect, useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Eye, EyeOff, Search, Check } from 'lucide-react';
import { auth, db, writeAuditLog } from '../../firebase';
import type {
  BranchPricingRecord,
  BranchRecord,
  ProductPricingRecord,
  ProductRecord,
} from '../../types/commerce';
import { formatCurrencyAmount } from '../../utils/ceramic';
import { scheduleBranchPricingRebuild } from '../../services/catalogCacheService';
import { SafeImage } from './SafeImage';

interface BranchPricingEditorProps {
  branch: BranchRecord;
  products: ProductRecord[];
  mainPricingMap?: Record<string, ProductPricingRecord>;
  branchPricingMap: Record<string, BranchPricingRecord>;
  currency?: string;
  actorRole: 'root_owner' | 'main_admin' | 'branch_user';
  dark?: boolean;
  onSaved: () => Promise<void>;
  onNotify: (msg: string) => void;
}

interface DraftRow {
  meter: string;
  carton: string;
  piece: string;
  visible: boolean;
  dirty?: boolean;
}

export function BranchPricingEditor({
  branch,
  products,
  mainPricingMap,
  branchPricingMap,
  currency = 'IQD',
  actorRole,
  dark = false,
  onSaved,
  onNotify,
}: BranchPricingEditorProps) {
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [togglingVisibility, setTogglingVisibility] = useState(false);
  const isReadOnlyForBranchOwner =
    actorRole === 'branch_user' && branch.allowBranchPriceToggle !== true;

  const visibleProducts = useMemo(() => {
    const allowed =
      branch.assignedProductIds && branch.assignedProductIds.length > 0
        ? new Set(branch.assignedProductIds)
        : null;
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (allowed && !allowed.has(p.id)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.dimensions.toLowerCase().includes(q)
      );
    });
  }, [products, branch.assignedProductIds, search]);

  useEffect(() => {
    setDrafts({});
  }, [branch.slug]);

  const getRow = (p: ProductRecord): DraftRow => {
    if (drafts[p.id]) return drafts[p.id];
    const existing = branchPricingMap[`${branch.slug}__${p.id}`];
    return {
      meter: existing ? String(existing.pricePerMeter) : '',
      carton: existing ? String(existing.pricePerCarton) : '',
      piece: existing ? String(existing.pricePerPiece) : '',
      visible: existing ? existing.isVisibleInBranch : true,
      dirty: false,
    };
  };

  const updateRow = (p: ProductRecord, patch: Partial<DraftRow>) => {
    setDrafts((prev) => {
      const current = prev[p.id] ?? getRow(p);
      return { ...prev, [p.id]: { ...current, ...patch, dirty: true } };
    });
  };

  const handleToggleBranchPrices = async () => {
    if (isReadOnlyForBranchOwner) {
      onNotify('صلاحية إظهار وإخفاء الأسعار غير مفعّلة لفرعك من الإدارة الرئيسية حالياً.');
      return;
    }
    setTogglingVisibility(true);
    const nextHideAll = !branch.hideAllPrices;
    try {
      await updateDoc(doc(db, 'branches', branch.slug), {
        hideAllPrices: nextHideAll,
        updatedAt: serverTimestamp(),
      });
      const viewLabel = branch.displayLabel?.trim() || 'واجهة مبيعات';
      await writeAuditLog({
        actorRole,
        action: 'toggle_branch_prices',
        targetCollection: 'branches',
        targetId: branch.slug,
        summary: `${nextHideAll ? 'إخفاء' : 'إظهار'} الأسعار في ${viewLabel}: ${branch.name}`,
        previousValue: String(branch.hideAllPrices),
        newValue: String(nextHideAll),
      });
      onNotify(
        nextHideAll
          ? `تم إخفاء الأسعار في ${viewLabel} "${branch.name}".`
          : `تم تفعيل عرض الأسعار مباشرة في ${viewLabel} "${branch.name}" (/branch/${branch.slug}).`
      );
      await onSaved();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تغيير حالة عرض الأسعار للفرع.');
    } finally {
      setTogglingVisibility(false);
    }
  };

  const saveSingleProduct = async (p: ProductRecord, silent = false) => {
    if (isReadOnlyForBranchOwner) {
      if (!silent) onNotify('صلاحية تعديل الأسعار غير مفعّلة لفرعك من الإدارة الرئيسية حالياً.');
      return;
    }
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const row = getRow(p);
    const sqm = p.sqmPerCarton > 0 ? p.sqmPerCarton : 1;
    const pieces = p.piecesPerCarton > 0 ? p.piecesPerCarton : 1;
    const meterVal = Math.max(0, Number(row.meter) || 0);
    const cartonVal = Math.max(0, Number(row.carton) || Math.round(meterVal * sqm));
    const pieceVal = Math.max(0, Number(row.piece) || Math.round(cartonVal / pieces));

    // Enforce published main store price as minimum allowed price for branches
    const mainPrice = mainPricingMap?.[p.id];
    if (mainPrice) {
      if (mainPrice.pricePerMeter > 0 && meterVal > 0 && meterVal < mainPrice.pricePerMeter) {
        const msg = `لا يمكن تسعير "${p.name}" بأقل من سعر المتر المنشور في المتجر الرئيسي (${formatCurrencyAmount(mainPrice.pricePerMeter, currency)}).`;
        if (!silent) onNotify(msg);
        else throw new Error(msg);
        return;
      }
      if (mainPrice.pricePerCarton > 0 && cartonVal > 0 && cartonVal < mainPrice.pricePerCarton) {
        const msg = `لا يمكن تسعير "${p.name}" بأقل من سعر الكارتون المنشور في المتجر الرئيسي (${formatCurrencyAmount(mainPrice.pricePerCarton, currency)}).`;
        if (!silent) onNotify(msg);
        else throw new Error(msg);
        return;
      }
      if (mainPrice.pricePerPiece > 0 && pieceVal > 0 && pieceVal < mainPrice.pricePerPiece) {
        const msg = `لا يمكن تسعير "${p.name}" بأقل من سعر القطعة المنشور في المتجر الرئيسي (${formatCurrencyAmount(mainPrice.pricePerPiece, currency)}).`;
        if (!silent) onNotify(msg);
        else throw new Error(msg);
        return;
      }
    }

    const docId = `${branch.slug}__${p.id}`;

    if (!silent) setSavingId(p.id);
    try {
      await setDoc(doc(db, 'branchPricing', docId), {
        branchId: branch.slug,
        productId: p.id,
        pricePerMeter: meterVal,
        pricePerCarton: cartonVal,
        pricePerPiece: pieceVal,
        isVisibleInBranch: row.visible,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actorRole,
        action: 'update_branch_price',
        targetCollection: 'branchPricing',
        targetId: docId,
        summary: `تعديل سعر (${p.name}) للفرع ${branch.slug}: ${formatCurrencyAmount(meterVal, currency)}/م² (${row.visible ? 'ظاهر' : 'مخفي'})`,
      });
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[p.id];
        return copy;
      });
      if (!silent) {
        scheduleBranchPricingRebuild(branch.slug);
        onNotify(`تم حفظ سعر "${p.name}" لفرع ${branch.name}.`);
        await onSaved();
      }
    } catch (err) {
      if (!silent) {
        onNotify(err instanceof Error ? err.message : 'فشل حفظ السعر.');
      } else {
        throw err;
      }
    } finally {
      if (!silent) setSavingId(null);
    }
  };

  const dirtyProducts = useMemo(
    () => visibleProducts.filter((p) => drafts[p.id]?.dirty),
    [visibleProducts, drafts]
  );

  const handleSaveAllDirty = async () => {
    if (dirtyProducts.length === 0) return;
    setSavingAll(true);
    try {
      for (const p of dirtyProducts) {
        await saveSingleProduct(p, true);
      }
      scheduleBranchPricingRebuild(branch.slug);
      onNotify(`تم حفظ أسعار ${dirtyProducts.length} منتج لفرع ${branch.name}.`);
      await onSaved();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ بعض الأسعار.');
    } finally {
      setSavingAll(false);
    }
  };

  const panelClass = dark
    ? 'border border-[#2E2C28] bg-[#1C1A17] text-[#F7F6F3]'
    : 'border border-[#E2DFD9] bg-white text-[#171717]';
  const subTextClass = dark ? 'text-[#A39E93]' : 'text-[#6B6760]';
  const borderClass = dark ? 'border-[#2E2C28]' : 'border-[#E2DFD9]';
  const inputClass = dark
    ? 'border border-[#3E3B35] bg-[#141311] text-white'
    : 'border border-[#D4D0C8] bg-white text-[#171717]';
  const btnPrimary = dark
    ? 'bg-[#F7F6F3] text-[#171717] hover:bg-white'
    : 'bg-[#1E1D1B] text-white hover:bg-[#35332E]';

  const pricesShown = !branch.hideAllPrices;

  return (
    <div className="space-y-4">
      {/* Master Branch Price Visibility Switch */}
      <div className={`p-5 ${panelClass}`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">
              عرض الأسعار في {branch.displayLabel?.trim() || 'واجهة مبيعات'}: {branch.name}
            </p>
            <p className={`mt-1 text-xs leading-relaxed ${subTextClass}`}>
              المنتجات مشتركة تلقائياً مع الكتالوج الرئيسي ولا حاجة لإعادة إضافتها — عدّل الأسعار الخاصة بهذا الفرع فقط.
              عند تفعيل عرض الأسعار تظهر للعملاء في{' '}
              <span className="font-mono" dir="ltr">/branch/{branch.slug}</span> مع سلة وطلبات مباشرة.
            </p>
          </div>
            <button
            type="button"
            disabled={togglingVisibility || isReadOnlyForBranchOwner}
            onClick={handleToggleBranchPrices}
            className={`flex shrink-0 items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              pricesShown
                ? dark
                  ? 'bg-emerald-900/60 text-emerald-100 border border-emerald-700'
                  : 'bg-[#1E1D1B] text-white'
                : dark
                ? 'border border-[#3E3B35] bg-[#141311] text-[#D8D4CC]'
                : 'border border-[#1E1D1B] bg-white text-[#171717]'
            }`}
          >
            {pricesShown ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            {togglingVisibility
              ? 'جارٍ التحديث...'
              : pricesShown
              ? 'الأسعار ظاهرة للعملاء (إضغط للإخفاء)'
              : 'الأسعار مخفية (إضغط لإظهارها الآن)'}
          </button>
        </div>
        {isReadOnlyForBranchOwner && (
          <p className="mt-4 border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            تم تقييد صلاحية التحكم بعرض وتعديل الأسعار من الإدارة الرئيسية. يمكنك حالياً الاطلاع على الأسعار المسجلة فقط حتى يمنحك المدير أو المالك الصلاحية.
          </p>
        )}
      </div>

      {/* Search & Bulk Save Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-3 p-4 ${panelClass}`}>
        <div className="relative min-w-[220px] flex-1">
          <Search className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 ${subTextClass}`} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم المنتج، SKU أو القياس..."
            className={`w-full py-2 pl-3 pr-9 text-xs focus:outline-none ${inputClass}`}
          />
        </div>
        {!isReadOnlyForBranchOwner && dirtyProducts.length > 0 && (
          <button
            type="button"
            disabled={savingAll}
            onClick={handleSaveAllDirty}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 ${btnPrimary}`}
          >
            <Check className="h-3.5 w-3.5" />
            {savingAll ? 'جارٍ الحفظ...' : `حفظ جميع التعديلات (${dirtyProducts.length})`}
          </button>
        )}
      </div>

      {/* Shared Catalog Pricing Table */}
      <div className={`overflow-x-auto ${panelClass}`}>
        <table className="w-full text-right text-xs">
          <thead className={`border-b ${borderClass} ${dark ? 'text-[#A39E93]' : 'bg-[#FAF9F6] text-[#6B6760]'}`}>
            <tr>
              <th className="p-3">المنتج (من الكتالوج الموحّد)</th>
              <th className="p-3">سعر المتر ({currency})</th>
              <th className="p-3">سعر الكارتون ({currency})</th>
              <th className="p-3">سعر القطعة ({currency})</th>
              <th className="p-3">إظهار السعر</th>
              <th className="p-3">السعر المحفوظ</th>
              <th className="p-3">حفظ</th>
            </tr>
          </thead>
          <tbody className={`divide-y ${borderClass}`}>
            {visibleProducts.map((p) => {
              const existing = branchPricingMap[`${branch.slug}__${p.id}`];
              const mainPrice = mainPricingMap?.[p.id];
              const row = getRow(p);
              const meterNum = Number(row.meter) || 0;
              const cartonNum = Number(row.carton) || 0;
              const pieceNum = Number(row.piece) || 0;
              const belowMainMeter = Boolean(mainPrice && mainPrice.pricePerMeter > 0 && meterNum > 0 && meterNum < mainPrice.pricePerMeter);
              const belowMainCarton = Boolean(mainPrice && mainPrice.pricePerCarton > 0 && cartonNum > 0 && cartonNum < mainPrice.pricePerCarton);
              const belowMainPiece = Boolean(mainPrice && mainPrice.pricePerPiece > 0 && pieceNum > 0 && pieceNum < mainPrice.pricePerPiece);
              return (
                <tr key={p.id}>
                  <td className="p-3">
                    <div className="flex items-center gap-3">
                      <SafeImage
                        src={p.imageUrls[0]}
                        alt={p.name}
                        className="h-10 w-12 shrink-0 object-cover bg-[#ECEAE4]"
                      />
                      <div className="min-w-0">
                        <p className="font-medium">{p.name}</p>
                        <p className={`font-mono text-[10px] ${subTextClass}`} dir="ltr">
                          {p.sku} · {p.dimensions} · {p.sqmPerCarton} m²/carton
                        </p>
                        {mainPrice && (mainPrice.pricePerMeter > 0 || mainPrice.pricePerCarton > 0) && (
                          <p className="mt-0.5 text-[10px] text-amber-700">
                            الحد الأدنى (الرئيسي):{' '}
                            {mainPrice.pricePerMeter > 0 ? `${formatCurrencyAmount(mainPrice.pricePerMeter, currency)}/م²` : ''}
                            {mainPrice.pricePerMeter > 0 && mainPrice.pricePerCarton > 0 ? ' · ' : ''}
                            {mainPrice.pricePerCarton > 0 ? `${formatCurrencyAmount(mainPrice.pricePerCarton, currency)}/كارتون` : ''}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="p-3">
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnlyForBranchOwner}
                      placeholder="سعر المتر"
                      value={row.meter}
                      onChange={(e) => {
                        const val = e.target.value;
                        const num = Number(val);
                        const sqm = p.sqmPerCarton > 0 ? p.sqmPerCarton : 1;
                        const pieces = p.piecesPerCarton > 0 ? p.piecesPerCarton : 1;
                        const nextCarton = val !== '' && Number.isFinite(num) ? String(Math.round(num * sqm)) : '';
                        const nextPiece =
                          nextCarton !== '' ? String(Math.round(Number(nextCarton) / pieces)) : '';
                        updateRow(p, { meter: val, carton: nextCarton, piece: nextPiece });
                      }}
                      className={`w-28 px-2 py-1.5 font-mono tabular-nums disabled:opacity-60 ${inputClass} ${belowMainMeter ? '!border-rose-500 !text-rose-700' : ''}`}
                    />
                  </td>
                  <td className="p-3">
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnlyForBranchOwner}
                      placeholder="سعر الكارتون"
                      value={row.carton}
                      onChange={(e) => {
                        const val = e.target.value;
                        const num = Number(val);
                        const pieces = p.piecesPerCarton > 0 ? p.piecesPerCarton : 1;
                        const nextPiece = val !== '' && Number.isFinite(num) ? String(Math.round(num / pieces)) : '';
                        updateRow(p, { carton: val, piece: nextPiece });
                      }}
                      className={`w-28 px-2 py-1.5 font-mono tabular-nums disabled:opacity-60 ${inputClass} ${belowMainCarton ? '!border-rose-500 !text-rose-700' : ''}`}
                    />
                  </td>
                  <td className="p-3">
                    <input
                      type="number"
                      min={0}
                      disabled={isReadOnlyForBranchOwner}
                      placeholder="سعر القطعة"
                      value={row.piece}
                      onChange={(e) => updateRow(p, { piece: e.target.value })}
                      className={`w-24 px-2 py-1.5 font-mono tabular-nums disabled:opacity-60 ${inputClass} ${belowMainPiece ? '!border-rose-500 !text-rose-700' : ''}`}
                    />
                  </td>
                  <td className="p-3">
                    <label className={`inline-flex items-center gap-1.5 ${isReadOnlyForBranchOwner ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        disabled={isReadOnlyForBranchOwner}
                        checked={row.visible}
                        onChange={(e) => updateRow(p, { visible: e.target.checked })}
                        className="h-4 w-4 accent-[#1E1D1B]"
                      />
                      <span className="text-[11px]">{row.visible ? 'ظاهر' : 'مخفي'}</span>
                    </label>
                  </td>
                  <td className={`p-3 font-mono tabular-nums ${subTextClass}`}>
                    {existing && existing.pricePerMeter > 0
                      ? `${formatCurrencyAmount(existing.pricePerMeter, currency)} / م²`
                      : 'غير مسعّر'}
                  </td>
                  <td className="p-3">
                    <button
                      type="button"
                      disabled={savingId === p.id || isReadOnlyForBranchOwner}
                      onClick={() => saveSingleProduct(p)}
                      className={`px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${btnPrimary}`}
                    >
                      {savingId === p.id ? '...' : row.dirty ? 'حفظ *' : 'حفظ'}
                    </button>
                  </td>
                </tr>
              );
            })}
            {visibleProducts.length === 0 && (
              <tr>
                <td colSpan={7} className={`p-8 text-center ${subTextClass}`}>
                  لا توجد منتجات مطابقة.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
