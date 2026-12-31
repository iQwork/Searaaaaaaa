import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { ChevronDown, ChevronUp, LogOut, QrCode, Search, Tag } from 'lucide-react';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import type {
  BranchPricingRecord,
  BranchRecord,
  OrderRecord,
  OrderStatus,
  OrderStatusHistoryRecord,
} from '../../types/commerce';
import { buildAppUrl, formatCurrencyAmount, formatDateTime, ORDER_STATUS_LABELS } from '../../utils/ceramic';
import { BranchQrCard } from '../common/CodeWidgets';
import { BranchPricingEditor } from '../common/BranchPricingEditor';

type StatusTab = 'all' | 'pending' | 'active' | 'delivered' | 'rejected';

export function BranchPortal({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, role, branchUserProfile, signInWithGoogle, signInWithEmail, sendPasswordReset, logout } = useAuth();
  const { products, settings } = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const [portalTab, setPortalTab] = useState<'orders' | 'pricing'>('orders');
  const [branch, setBranch] = useState<BranchRecord | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [branchPricingMap, setBranchPricingMap] = useState<Record<string, BranchPricingRecord>>({});
  const [visitsCount, setVisitsCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [statusTab, setStatusTab] = useState<StatusTab>('all');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [orderHistories, setOrderHistories] = useState<Record<string, OrderStatusHistoryRecord[]>>({});
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);

  const loadMyBranchData = useCallback(async () => {
    if (role !== 'branch_user' || !branchUserProfile?.branchId) return;
    setLoading(true);
    try {
      const bId = branchUserProfile.branchId;
      const [bSnap, oSnap, vSnap, bpSnap] = await Promise.all([
        getDoc(doc(db, 'branches', bId)),
        getDocs(query(collection(db, 'orders'), where('branchId', '==', bId), limit(100))),
        getDocs(query(collection(db, 'branchVisits'), where('branchId', '==', bId), limit(200))),
        getDocs(query(collection(db, 'branchPricing'), where('branchId', '==', bId), limit(200))),
      ]);
      if (bSnap.exists()) {
        setBranch({ id: bSnap.id, ...(bSnap.data() as Omit<BranchRecord, 'id'>) });
      }
      const list = oSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderRecord, 'id'>) }));
      list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      setOrders(list);
      setVisitsCount(vSnap.size);

      const bpMap: Record<string, BranchPricingRecord> = {};
      for (const d of bpSnap.docs) {
        bpMap[d.id] = { id: d.id, ...(d.data() as Omit<BranchPricingRecord, 'id'>) };
      }
      setBranchPricingMap(bpMap);
    } catch (err) {
      console.error('Branch portal load failed:', err);
    } finally {
      setLoading(false);
    }
  }, [role, branchUserProfile?.branchId]);

  useEffect(() => {
    void loadMyBranchData();
  }, [loadMyBranchData]);

  const toggleOrderTimeline = async (orderId: string) => {
    if (expandedOrderId === orderId) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(orderId);
    if (orderHistories[orderId]) return;
    setHistoryLoadingId(orderId);
    try {
      const snap = await getDocs(
        query(collection(db, 'orders', orderId, 'statusHistory'), limit(40))
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<OrderStatusHistoryRecord, 'id'>) }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      setOrderHistories((prev) => ({ ...prev, [orderId]: list }));
    } catch {
      setOrderHistories((prev) => ({ ...prev, [orderId]: [] }));
    } finally {
      setHistoryLoadingId(null);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusTab === 'pending' && o.status !== 'pending' && o.status !== 'under_review') return false;
      if (
        statusTab === 'active' &&
        !['approved', 'confirmed', 'preparing', 'ready', 'shipped'].includes(o.status)
      )
        return false;
      if (statusTab === 'delivered' && o.status !== 'delivered') return false;
      if (statusTab === 'rejected' && o.status !== 'rejected' && o.status !== 'cancelled') return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.phone.toLowerCase().includes(q)
      );
    });
  }, [orders, statusTab, search]);

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setResetMsg('');
    try {
      await signInWithEmail(email, password);
    } catch {
      setAuthError('بيانات الدخول غير صحيحة. يُفضّل الدخول بحساب Google المرتبط بدعوة فرعك.');
    }
  };

  if (!user || role !== 'branch_user') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4">
        <div className="w-full max-w-md border border-[#E2DFD9] bg-white p-8">
          <h1 className="font-display text-3xl font-bold text-[#171717]">بوابة أصحاب الفروع</h1>
          <p className="mt-2 text-xs text-[#6B6760]">
            مخصصة لإدارة أسعار وطلبات الرابط الفرعي الخاص بك فقط (بدون عرض التكاليف أو الفروع الأخرى).
          </p>

          {user && role !== 'branch_user' ? (
            <div className="mt-6 space-y-4">
              <p className="bg-[#ECEAE4] p-3 text-xs text-[#4A4741]">
                الحساب ({user.email}) غير مرتبط بأي فرع مفعّل حالياً. اطلب من المبرمج أو المدير ربط معرّفك.
              </p>
              <p className="font-mono text-[11px] text-[#6B6760]" dir="ltr">
                UID: {user.uid}
              </p>
              <button
                type="button"
                onClick={() => logout()}
                className="w-full bg-[#1E1D1B] py-2.5 text-sm font-medium text-white"
              >
                تسجيل الخروج
              </button>
            </div>
          ) : (
            <div className="mt-6 space-y-4">
              <button
                type="button"
                onClick={() => signInWithGoogle()}
                className="w-full bg-[#1E1D1B] py-3 text-sm font-medium text-white transition hover:bg-[#35332E]"
              >
                تسجيل الدخول بحساب Google (تفعيل فوري للدعوة)
              </button>

              <div className="border-t border-[#E2DFD9] pt-4">
                <p className="mb-3 text-xs text-[#6B6760]">أو بالبريد الإلكتروني وكلمة المرور:</p>
                <form onSubmit={handleEmailSignIn} className="space-y-3">
                  <input
                    type="email"
                    required
                    placeholder="البريد الإلكتروني"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    dir="ltr"
                    className="w-full border border-[#D4D0C8] px-3 py-2 text-sm"
                  />
                  <input
                    type="password"
                    required
                    placeholder="كلمة المرور"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    dir="ltr"
                    className="w-full border border-[#D4D0C8] px-3 py-2 text-sm"
                  />
                  {authError && <p className="text-xs text-red-700">{authError}</p>}
                  {resetMsg && <p className="text-xs text-emerald-700">{resetMsg}</p>}
                  <button
                    type="submit"
                    className="w-full border border-[#1E1D1B] py-2.5 text-sm font-medium hover:bg-[#F7F6F3]"
                  >
                    دخول
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setAuthError('');
                      setResetMsg('');
                      if (!email.trim()) {
                        setAuthError('أدخل بريدك الإلكتروني أولاً لإرسال رابط الاستعادة.');
                        return;
                      }
                      try {
                        await sendPasswordReset(email);
                        setResetMsg('تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.');
                      } catch {
                        setAuthError('تعذر إرسال رابط الاستعادة حالياً. استخدم الدخول بحساب Google.');
                      }
                    }}
                    className="block w-full text-center text-xs text-[#6B6760] underline hover:text-[#171717]"
                  >
                    نسيت كلمة المرور؟
                  </button>
                </form>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-6 block w-full text-center text-xs text-[#6B6760] hover:text-[#171717]"
          >
            العودة إلى المعرض الرئيسي
          </button>
        </div>
      </div>
    );
  }

  const branchUrl = branch ? buildAppUrl(`/branch/${branch.slug}`) : '';
  const stats = {
    total: orders.length,
    pending: orders.filter((o) => o.status === 'pending' || o.status === 'under_review').length,
    confirmed: orders.filter((o) => ['approved', 'confirmed', 'preparing', 'ready', 'shipped'].includes(o.status)).length,
    delivered: orders.filter((o) => o.status === 'delivered').length,
    rejected: orders.filter((o) => ['rejected', 'cancelled'].includes(o.status)).length,
  };

  const tabs: { id: StatusTab; label: string; count: number }[] = [
    { id: 'all', label: 'الكل', count: stats.total },
    { id: 'pending', label: 'جديد / مراجعة', count: stats.pending },
    { id: 'active', label: 'مؤكد / قيد التجهيز', count: stats.confirmed },
    { id: 'delivered', label: 'مكتمل', count: stats.delivered },
    { id: 'rejected', label: 'مرفوض / ملغي', count: stats.rejected },
  ];

  return (
    <div className="min-h-screen bg-[#F7F6F3] text-[#171717]">
      <header className="border-b border-[#E2DFD9] bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-bold">{branch?.name || branchUserProfile?.branchId}</h1>
            <p className="text-[11px] text-[#6B6760]">
              حالة الأسعار:{' '}
              <strong>{branch?.hideAllPrices === false ? 'ظاهرة للعملاء' : 'مخفية (استفسار واتساب)'}</strong>
              {' · '}
              صلاحية التحكم بالأسعار:{' '}
              <strong>{branch?.allowBranchPriceToggle === true ? 'مفعّلة لك' : 'للإدارة فقط'}</strong>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {branch && (
              <button
                type="button"
                onClick={() => onNavigate(`/branch/${branch.slug}`)}
                className="hidden border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium hover:bg-[#F7F6F3] sm:inline-flex"
              >
                معاينة واجهة فرعي
              </button>
            )}
            {branch && (
              <button
                type="button"
                onClick={() => setShowQr((v) => !v)}
                className="flex items-center gap-1.5 border border-[#D4D0C8] px-3 py-1.5 text-xs font-medium hover:bg-[#F7F6F3]"
              >
                <QrCode className="h-3.5 w-3.5" />
                QR
              </button>
            )}
            <button
              type="button"
              onClick={() => logout()}
              className="flex items-center gap-1.5 bg-[#1E1D1B] px-3 py-1.5 text-xs font-medium text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              خروج
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        {notice && (
          <div className="flex items-center justify-between border border-[#1E1D1B] bg-white px-4 py-3 text-xs">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice('')} className="underline">إخفاء</button>
          </div>
        )}

        {showQr && branch && (
          <div className="flex justify-center">
            <BranchQrCard branchName={branch.name} url={branchUrl} />
          </div>
        )}

        {/* Branch Stats Strip */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
          {[
            { label: 'الزيارات', val: visitsCount },
            { label: 'إجمالي الطلبات', val: stats.total },
            { label: 'جديد / مراجعة', val: stats.pending },
            { label: 'مؤكد / قيد التجهيز', val: stats.confirmed },
            { label: 'مكتمل', val: stats.delivered },
            { label: 'مرفوض / ملغي', val: stats.rejected },
          ].map((s) => (
            <div key={s.label} className="border border-[#E2DFD9] bg-white p-4">
              <p className="text-xs text-[#6B6760]">{s.label}</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{s.val}</p>
            </div>
          ))}
        </div>

        {/* Main Portal Switcher: Orders vs Branch Pricing & Visibility */}
        <div className="flex flex-wrap gap-2 border-b border-[#E2DFD9] pb-3">
          <button
            type="button"
            onClick={() => setPortalTab('orders')}
            className={`px-5 py-2.5 text-xs font-medium transition ${
              portalTab === 'orders' ? 'bg-[#1E1D1B] text-white' : 'border border-[#D4D0C8] bg-white'
            }`}
          >
            طلبات الفرع ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setPortalTab('pricing')}
            className={`flex items-center gap-1.5 px-5 py-2.5 text-xs font-medium transition ${
              portalTab === 'pricing' ? 'bg-[#1E1D1B] text-white' : 'border border-[#D4D0C8] bg-white'
            }`}
          >
            <Tag className="h-3.5 w-3.5" />
            أسعار الفرع وإظهارها للعملاء
          </button>
        </div>

        {portalTab === 'pricing' && branch && (
          <BranchPricingEditor
            branch={branch}
            products={products}
            branchPricingMap={branchPricingMap}
            currency={settings.currency}
            actorRole="branch_user"
            onSaved={loadMyBranchData}
            onNotify={setNotice}
          />
        )}

        {portalTab === 'orders' && (
          <>
            {/* Filter Tabs & Search */}
            <div className="flex flex-col gap-3 border border-[#E2DFD9] bg-white p-4 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setStatusTab(t.id)}
                    className={`px-3 py-1.5 text-xs font-medium transition ${
                      statusTab === t.id ? 'bg-[#1E1D1B] text-white' : 'border border-[#D4D0C8] bg-[#FAF9F6] text-[#4A4741]'
                    }`}
                  >
                    {t.label} <span className="font-mono">({t.count})</span>
                  </button>
                ))}
              </div>
              <div className="relative w-full md:w-72">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6760]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالاسم، الهاتف أو رقم الطلب..."
                  className="w-full border border-[#D4D0C8] bg-white py-2 pl-3 pr-9 text-xs"
                />
              </div>
            </div>

            {/* Orders List */}
            <div className="border border-[#E2DFD9] bg-white">
              <div className="border-b border-[#E2DFD9] px-5 py-4">
                <h2 className="text-base font-semibold">الطلبات الواردة من فرعك ({filteredOrders.length})</h2>
              </div>

              {loading ? (
                <p className="p-8 text-center text-xs text-[#6B6760]">جارٍ تحميل الطلبات...</p>
              ) : filteredOrders.length === 0 ? (
                <p className="p-10 text-center text-sm text-[#6B6760]">
                  {orders.length === 0
                    ? 'لا توجد طلبات مسجلة من رابط فرعك حتى الآن. شارك رابط الفرع أو رمز QR لاستقبال الطلبات.'
                    : 'لا توجد طلبات مطابقة للتصفية الحالية.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-[#E2DFD9] bg-[#FAF9F6] text-[#6B6760]">
                      <tr>
                        <th className="p-3">رقم الطلب</th>
                        <th className="p-3">التاريخ</th>
                        <th className="p-3">العميل</th>
                        <th className="p-3">الهاتف</th>
                        <th className="p-3">المحافظة / العنوان</th>
                        <th className="p-3">المنتجات والكميات</th>
                        <th className="p-3">الإجمالي</th>
                        <th className="p-3">الحالة</th>
                        <th className="p-3">سجل الحالة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2DFD9]">
                      {filteredOrders.map((o) => {
                        const isOpen = expandedOrderId === o.id;
                        const history = orderHistories[o.id] || [];
                        return (
                          <React.Fragment key={o.id}>
                            <tr className="hover:bg-[#FAF9F6]">
                              <td className="p-3 font-mono font-medium" dir="ltr">
                                {o.orderNumber}
                              </td>
                              <td className="p-3 font-mono text-[11px] whitespace-nowrap text-[#6B6760]">
                                {formatDateTime(o.createdAt)}
                              </td>
                              <td className="p-3 font-medium">{o.customerName}</td>
                              <td className="p-3 font-mono" dir="ltr">
                                {o.phone}
                              </td>
                              <td className="p-3 text-[#4A4741]">
                                {[o.governorate, o.district, o.area, o.address].filter(Boolean).join(' - ')}
                              </td>
                              <td className="p-3">
                                <ul className="space-y-1">
                                  {o.itemsSummary.map((it, idx) => (
                                    <li key={idx}>
                                      {it.name} — {it.cartons} كارتون ({it.sqm} م²)
                                    </li>
                                  ))}
                                </ul>
                              </td>
                              <td className="p-3 font-mono tabular-nums">
                                {o.hasPriceSnapshot && o.finalTotal > 0
                                  ? formatCurrencyAmount(o.finalTotal, settings.currency)
                                  : '—'}
                              </td>
                              <td className="p-3 font-medium text-[#1E1D1B]">
                                {ORDER_STATUS_LABELS[o.status]}
                              </td>
                              <td className="p-3">
                                <button
                                  type="button"
                                  onClick={() => toggleOrderTimeline(o.id)}
                                  className="flex items-center gap-1 border border-[#D4D0C8] px-2.5 py-1 hover:bg-[#ECEAE4]"
                                >
                                  {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                                  التفاصيل
                                </button>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-[#FAF9F6]">
                                <td colSpan={9} className="p-4">
                                  <p className="mb-2 text-xs font-semibold">سجل تغييرات حالة الطلب</p>
                                  {historyLoadingId === o.id ? (
                                    <p className="text-[11px] text-[#6B6760]">جارٍ تحميل السجل...</p>
                                  ) : history.length === 0 ? (
                                    <p className="text-[11px] text-[#6B6760]">لا توجد تغييرات حالة إضافية مسجلة حتى الآن.</p>
                                  ) : (
                                    <ul className="space-y-1.5 text-[11px]">
                                      {history.map((h) => (
                                        <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 border border-[#E2DFD9] bg-white px-3 py-1.5">
                                          <span>
                                            <strong>{ORDER_STATUS_LABELS[h.fromStatus as OrderStatus] || h.fromStatus}</strong>
                                            {' ← '}
                                            <strong>{ORDER_STATUS_LABELS[h.toStatus as OrderStatus] || h.toStatus}</strong>
                                            {h.note ? ` · ${h.note}` : ''}
                                          </span>
                                          <span className="font-mono text-[#6B6760]">
                                            {formatDateTime(h.createdAt)}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
