import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { LogOut, RefreshCw, ScanLine } from 'lucide-react';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { initializeStorefrontCatalog } from '../../services/firestoreService';
import type {
  AdvertisementRecord,
  AuditLogRecord,
  BranchPricingRecord,
  BranchRecord,
  CustomerRecord,
  DiscountRecord,
  ExpenseRecord,
  FinancialTxRecord,
  InventoryMovementRecord,
  InventoryRecord,
  InvoiceRecord,
  OrderRecord,
  ProductCostRecord,
  PurchaseRecord,
  SupplierRecord,
  WarehouseRecord,
} from '../../types/commerce';
import { formatCurrencyAmount } from '../../utils/ceramic';
import { AdminCatalogTab } from './AdminCatalogTab';
import { AdminOrdersTab } from './AdminOrdersTab';
import { AdminInventoryTab } from './AdminInventoryTab';
import { AdminAccountingTab } from './AdminAccountingTab';
import { AdminOperationsTab } from './AdminOperationsTab';

const BarcodeScannerModal = lazy(() =>
  import('../common/BarcodeScannerModal').then((m) => ({
    default: m.BarcodeScannerModal,
  }))
);

type AdminSection =
  | 'overview'
  | 'catalog'
  | 'orders'
  | 'inventory'
  | 'accounting'
  | 'branches'
  | 'customers'
  | 'ads'
  | 'audit'
  | 'settings';

export function AdminDashboard({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, role, permissions, signInWithGoogle, signInWithEmail, sendPasswordReset, logout } = useAuth();
  const { settings, categories, products, pricingMap, refreshCatalog } = useStore();

  const [section, setSection] = useState<AdminSection>('overview');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  const [costsMap, setCostsMap] = useState<Record<string, ProductCostRecord>>({});
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [branchPricingMap, setBranchPricingMap] = useState<Record<string, BranchPricingRecord>>({});
  const [branchVisits, setBranchVisits] = useState<Record<string, number>>({});
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryRecord[]>([]);
  const [movements, setMovements] = useState<InventoryMovementRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [transactions, setTransactions] = useState<FinancialTxRecord[]>([]);
  const [discounts, setDiscounts] = useState<DiscountRecord[]>([]);
  const [allAds, setAllAds] = useState<AdvertisementRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const loadedTabsRef = useRef<Set<string>>(new Set());
  const isAuthorized = role === 'root_owner' || role === 'main_admin';
  const actorRole: 'root_owner' | 'main_admin' = role === 'root_owner' ? 'root_owner' : 'main_admin';

  // Fetch only the collections required for a specific admin section (cuts Firestore reads by ~80%+)
  const loadSectionData = useCallback(
    async (target: AdminSection, force = false) => {
      if (!isAuthorized) return;
      if (!force && loadedTabsRef.current.has(target)) return;

      try {
        if (target === 'overview') {
          // Revenue summary only needs recent financial transactions (orders/inventory/branches are already live!)
          const txSnap = await getDocs(query(collection(db, 'financialTransactions'), limit(100)));
          setTransactions(txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialTxRecord, 'id'>) })));
        }

        if (target === 'catalog' || target === 'orders' || scannerOpen) {
          const tasks: Promise<void>[] = [];
          if (force || !loadedTabsRef.current.has('costs')) {
            tasks.push(
              getDocs(query(collection(db, 'productCosts'), limit(150))).then((snap) => {
                const cm: Record<string, ProductCostRecord> = {};
                for (const d of snap.docs) cm[d.id] = d.data() as ProductCostRecord;
                setCostsMap(cm);
                loadedTabsRef.current.add('costs');
              })
            );
          }
          if (force || !loadedTabsRef.current.has('warehouses')) {
            tasks.push(
              getDocs(query(collection(db, 'warehouses'), limit(20))).then((snap) => {
                setWarehouses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseRecord, 'id'>) })));
                loadedTabsRef.current.add('warehouses');
              })
            );
          }
          await Promise.all(tasks);
        }

        if (target === 'inventory') {
          const [wSnap, mSnap] = await Promise.all([
            getDocs(query(collection(db, 'warehouses'), limit(20))),
            getDocs(query(collection(db, 'inventoryMovements'), limit(120))),
          ]);
          setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseRecord, 'id'>) })));
          const movList = mSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovementRecord, 'id'>) }));
          movList.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
          setMovements(movList);
          loadedTabsRef.current.add('warehouses');
        }

        if (target === 'accounting') {
          const [wSnap, suSnap, puSnap, exSnap, txSnap] = await Promise.all([
            getDocs(query(collection(db, 'warehouses'), limit(20))),
            getDocs(query(collection(db, 'suppliers'), limit(80))),
            getDocs(query(collection(db, 'purchases'), limit(120))),
            getDocs(query(collection(db, 'expenses'), limit(120))),
            getDocs(query(collection(db, 'financialTransactions'), limit(200))),
          ]);
          setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseRecord, 'id'>) })));
          setSuppliers(suSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupplierRecord, 'id'>) })));
          setPurchases(puSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseRecord, 'id'>) })));
          setExpenses(exSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExpenseRecord, 'id'>) })));
          setTransactions(txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialTxRecord, 'id'>) })));
          loadedTabsRef.current.add('warehouses');
        }

        if (target === 'branches') {
          if (role === 'root_owner' || permissions.canManageBranchPricing) {
            try {
              const bpSnap = await getDocs(query(collection(db, 'branchPricing'), limit(250)));
              const bpMap: Record<string, BranchPricingRecord> = {};
              for (const d of bpSnap.docs) {
                bpMap[d.id] = { id: d.id, ...(d.data() as Omit<BranchPricingRecord, 'id'>) };
              }
              setBranchPricingMap(bpMap);
            } catch {
              setBranchPricingMap({});
            }
          }
          // Count branch visits server-side (1 read per 1,000 docs instead of downloading 500 docs!)
          if (branches.length > 0) {
            const vc: Record<string, number> = {};
            await Promise.all(
              branches.map(async (b) => {
                try {
                  const cnt = await getCountFromServer(
                    query(collection(db, 'branchVisits'), where('branchId', '==', b.slug))
                  );
                  vc[b.slug] = cnt.data().count;
                } catch {
                  vc[b.slug] = 0;
                }
              })
            );
            setBranchVisits(vc);
          }
        }

        if (target === 'customers') {
          const cuSnap = await getDocs(query(collection(db, 'customers'), limit(150)));
          setCustomers(cuSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerRecord, 'id'>) })));
        }

        if (target === 'ads') {
          const [diSnap, adSnap] = await Promise.all([
            getDocs(query(collection(db, 'discounts'), limit(50))),
            getDocs(query(collection(db, 'advertisements'), limit(50))),
          ]);
          setDiscounts(diSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DiscountRecord, 'id'>) })));
          setAllAds(adSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdvertisementRecord, 'id'>) })));
        }

        if (target === 'audit') {
          const alSnap = await getDocs(query(collection(db, 'auditLogs'), limit(120)));
          const alList = alSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }));
          alList.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
          setAuditLogs(alList);
        }

        loadedTabsRef.current.add(target);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'تعذر تحميل بعض بيانات القسم.');
      }
    },
    [isAuthorized, role, permissions.canManageBranchPricing, scannerOpen, branches]
  );

  useEffect(() => {
    void loadSectionData(section);
  }, [section, loadSectionData]);

  // Also ensure warehouses/costs load when scanner opens directly from overview
  useEffect(() => {
    if (scannerOpen && !loadedTabsRef.current.has('warehouses')) {
      void loadSectionData('catalog');
    }
  }, [scannerOpen, loadSectionData]);

  // Fetch server-side branch visit counts once branches resolve on the branches tab
  const visitsFetchedForRef = useRef('');
  useEffect(() => {
    if (!isAuthorized || section !== 'branches' || branches.length === 0) return;
    const key = branches.map((b) => b.slug).join('|');
    if (visitsFetchedForRef.current === key) return;
    visitsFetchedForRef.current = key;
    let cancelled = false;
    (async () => {
      const vc: Record<string, number> = {};
      await Promise.all(
        branches.map(async (b) => {
          try {
            const cnt = await getCountFromServer(
              query(collection(db, 'branchVisits'), where('branchId', '==', b.slug))
            );
            vc[b.slug] = cnt.data().count;
          } catch {
            vc[b.slug] = 0;
          }
        })
      );
      if (!cancelled) setBranchVisits(vc);
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthorized, section, branches]);

  // Real-time listeners for core live tables ONLY (tight limits = minimal Spark reads)
  useEffect(() => {
    if (!isAuthorized) return;
    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), limit(60)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderRecord, 'id'>) }));
        list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setOrders(list);
      },
      () => {}
    );
    const unsubInv = onSnapshot(
      query(collection(db, 'inventory'), limit(120)),
      (snap) => {
        setInventory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryRecord, 'id'>) })));
      },
      () => {}
    );
    const unsubInvoices = onSnapshot(
      query(collection(db, 'invoices'), limit(60)),
      (snap) => {
        setInvoices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) })));
      },
      () => {}
    );
    const unsubBranches = onSnapshot(
      query(collection(db, 'branches'), limit(50)),
      (snap) => {
        setBranches(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BranchRecord, 'id'>) })));
      },
      () => {}
    );
    return () => {
      unsubOrders();
      unsubInv();
      unsubInvoices();
      unsubBranches();
    };
  }, [isAuthorized]);

  const handleRefreshAll = async () => {
    await Promise.all([refreshCatalog(), loadSectionData(section, true)]);
  };

  if (!user || !isAuthorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4">
        <div className="w-full max-w-md border border-[#E2DFD9] bg-white p-8">
          <h1 className="font-display text-3xl font-bold text-[#171717]">لوحة إدارة المعرض</h1>
          <p className="mt-2 text-xs text-[#6B6760]">
            دخول مخصص لمدير المعرض المصرح له من قِبل الإدارة العليا.
          </p>

          {user && !isAuthorized ? (
            <div className="mt-6 space-y-4">
              <p className="bg-[#ECEAE4] p-3 text-xs text-[#4A4741]">
                الحساب الحالي ({user.email}) غير مصرح له بالدخول إلى لوحة الإدارة.
              </p>
              <button type="button" onClick={() => logout()} className="w-full bg-[#1E1D1B] py-2.5 text-sm text-white">
                تسجيل الخروج
              </button>
            </div>
          ) : (
            <div className="mt-6 space-y-4">
              <button
                type="button"
                onClick={() => signInWithGoogle()}
                className="w-full bg-[#1E1D1B] py-3 text-sm font-medium text-white hover:bg-[#35332E]"
              >
                تسجيل الدخول بحساب Google (تفعيل فوري للدعوة)
              </button>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setLoginErr('');
                  setResetMsg('');
                  try {
                    await signInWithEmail(email, password);
                  } catch {
                    setLoginErr('بيانات الدخول غير صحيحة. يُفضّل الدخول بحساب Google المرتبط بدعوتك.');
                  }
                }}
                className="space-y-3 border-t border-[#E2DFD9] pt-4"
              >
                <input type="email" required placeholder="البريد الإلكتروني" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" className="w-full border border-[#D4D0C8] px-3 py-2 text-sm" />
                <input type="password" required placeholder="كلمة المرور" value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" className="w-full border border-[#D4D0C8] px-3 py-2 text-sm" />
                {loginErr && <p className="text-xs text-red-700">{loginErr}</p>}
                {resetMsg && <p className="text-xs text-emerald-700">{resetMsg}</p>}
                <button type="submit" className="w-full border border-[#1E1D1B] py-2.5 text-sm">دخول</button>
                <button
                  type="button"
                  onClick={async () => {
                    setLoginErr('');
                    setResetMsg('');
                    if (!email.trim()) {
                      setLoginErr('أدخل بريدك الإلكتروني أولاً لإرسال رابط الاستعادة.');
                      return;
                    }
                    try {
                      await sendPasswordReset(email);
                      setResetMsg('تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.');
                    } catch {
                      setLoginErr('تعذر إرسال رابط الاستعادة حالياً. استخدم الدخول بحساب Google.');
                    }
                  }}
                  className="block w-full text-center text-xs text-[#6B6760] underline hover:text-[#171717]"
                >
                  نسيت كلمة المرور؟
                </button>
              </form>
            </div>
          )}

          <button type="button" onClick={() => onNavigate('/')} className="mt-6 block w-full text-center text-xs text-[#6B6760] hover:text-[#171717]">
            العودة إلى المتجر الرئيسي
          </button>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminSection; label: string }[] = [
    { id: 'overview', label: 'نظرة عامة' },
    { id: 'orders', label: 'الطلبات والمبيعات' },
    { id: 'catalog', label: 'المنتجات والأقسام' },
    { id: 'inventory', label: 'المخزون والحركات' },
    { id: 'accounting', label: 'المحاسبة والفواتير' },
    { id: 'branches', label: 'الفروع والتتبع' },
    { id: 'customers', label: 'العملاء' },
    { id: 'ads', label: 'الإعلانات والخصومات' },
    { id: 'audit', label: 'سجل العمليات' },
    { id: 'settings', label: 'إعدادات المتجر' },
  ];

  const totalRevenue = transactions
    .filter((t) => t.type === 'sale_revenue' || t.type === 'customer_payment')
    .reduce((s, t) => s + t.amount, 0);
  const totalCartons = inventory.reduce((s, i) => s + i.cartonsAvailable, 0);
  const totalSqm = inventory.reduce((s, i) => s + i.totalSqmAvailable, 0);

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F6F3] text-[#171717] lg:flex-row">
      {/* Persistent RTL Sidebar — ZERO link to Root Owner Vault */}
      <aside className="no-print w-full shrink-0 border-b border-[#E2DFD9] bg-white lg:w-64 lg:border-b-0 lg:border-l">
        <div className="flex h-16 items-center justify-between border-b border-[#E2DFD9] px-5">
          <span className="font-display text-xl font-bold">{settings.storeName}</span>
          <button type="button" onClick={() => onNavigate('/')} className="text-xs text-[#6B6760] hover:text-[#171717]">
            المتجر
          </button>
        </div>
        <nav className="flex gap-1 overflow-x-auto p-3 lg:flex-col">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`shrink-0 whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-medium transition ${
                section === item.id ? 'bg-[#1E1D1B] text-white' : 'text-[#4A4741] hover:bg-[#F7F6F3]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="hidden border-t border-[#E2DFD9] p-4 lg:block">
          <p className="truncate font-mono text-[11px] text-[#6B6760]" dir="ltr">{user.email}</p>
          <button
            type="button"
            onClick={() => logout()}
            className="mt-3 flex w-full items-center justify-center gap-1.5 border border-[#D4D0C8] py-2 text-xs hover:bg-[#F7F6F3]"
          >
            <LogOut className="h-3.5 w-3.5" /> تسجيل الخروج
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="no-print flex h-16 items-center justify-between border-b border-[#E2DFD9] bg-white px-6">
          <h1 className="font-display text-xl font-bold">
            {navItems.find((n) => n.id === section)?.label}
          </h1>
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-[#6B6760] md:inline">
              الأسعار: {settings.showMainStorePrices ? 'ظاهرة' : 'واتساب'}
            </span>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-[#1E1D1B] px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#35332E]"
            >
              <ScanLine className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">مسح باركود / طلب سريع</span>
              <span className="sm:hidden">مسح</span>
            </button>
            <button
              type="button"
              onClick={handleRefreshAll}
              className="flex items-center gap-1.5 rounded-lg border border-[#D4D0C8] px-3 py-1.5 text-xs hover:bg-[#F7F6F3]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> تحديث
            </button>
          </div>
        </header>

        <main className="p-4 sm:p-6">
          {notice && (
            <div className="no-print mb-5 flex items-center justify-between border border-[#D4D0C8] bg-white px-4 py-3 text-xs text-[#171717]">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice('')} className="text-[#6B6760] underline">
                إخفاء
              </button>
            </div>
          )}

          {section === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="border border-[#E2DFD9] bg-white p-5">
                  <p className="text-xs text-[#6B6760]">إجمالي الطلبات</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{orders.length}</p>
                </div>
                <div className="border border-[#E2DFD9] bg-white p-5">
                  <p className="text-xs text-[#6B6760]">إيرادات المبيعات المحصلة</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{formatCurrencyAmount(totalRevenue, settings.currency)}</p>
                </div>
                <div className="border border-[#E2DFD9] bg-white p-5">
                  <p className="text-xs text-[#6B6760]">المخزون المتاح (كارتون / م²)</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums">
                    {totalCartons} ك · {totalSqm.toFixed(1)} م²
                  </p>
                </div>
                <div className="border border-[#E2DFD9] bg-white p-5">
                  <p className="text-xs text-[#6B6760]">الفروع النشطة</p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums">{branches.filter((b) => b.isActive).length}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1E1D1B] bg-[#1E1D1B] p-5 text-white">
                <div>
                  <p className="text-sm font-semibold">نقطة بيع سريعة وماسح الباركود بالكاميرا</p>
                  <p className="mt-0.5 text-xs text-[#CFCAC2]">
                    امسح أي باركود أو QR بكاميرا الهاتف أو الحاسوب لتجهيز الطلب مباشرةً أو إضافة/خصم المخزون فوراً.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-xs font-semibold text-[#171717] transition hover:bg-[#EDEBE5]"
                >
                  <ScanLine className="h-4 w-4" />
                  فتح كاميرا المسح الآن
                </button>
              </div>

              {products.length === 0 && (
                <div className="border border-[#1E1D1B] bg-white p-6">
                  <h2 className="font-display text-2xl font-bold">ابدأ بتهيئة كتالوج السيراميك</h2>
                  <p className="mt-2 text-xs text-[#6B6760]">
                    قاعدة البيانات جاهزة وفارغة حالياً. يمكنك إنشاء الأقسام الأربعة والمنتجات الخمسة الأساسية مع صورها وأرصدتها الافتتاحية بنقرة واحدة، أو إضافتها يدوياً من تبويب المنتجات.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      await initializeStorefrontCatalog(actorRole);
                      await handleRefreshAll();
                      setNotice('تمت تهيئة المعرض والمستودع الرئيسي بنجاح.');
                    }}
                    className="mt-4 bg-[#1E1D1B] px-6 py-2.5 text-sm font-medium text-white"
                  >
                    تهيئة الكتالوج والمستودع الأساسي
                  </button>
                </div>
              )}
            </div>
          )}

          {section === 'catalog' && (
            <AdminCatalogTab
              categories={categories}
              products={products}
              pricingMap={pricingMap}
              costsMap={costsMap}
              inventory={inventory}
              warehouses={warehouses}
              actorRole={actorRole}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {section === 'orders' && (
            <AdminOrdersTab
              orders={orders}
              products={products}
              costsMap={costsMap}
              warehouses={warehouses}
              actorRole={actorRole}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {section === 'inventory' && (
            <AdminInventoryTab
              products={products}
              warehouses={warehouses}
              inventory={inventory}
              movements={movements}
              lowStockThreshold={settings.lowStockThreshold}
              onOpenScanner={() => setScannerOpen(true)}
              actorRole={actorRole}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {section === 'accounting' && (
            <AdminAccountingTab
              settings={settings}
              products={products}
              warehouses={warehouses}
              orders={orders}
              suppliers={suppliers}
              purchases={purchases}
              expenses={expenses}
              invoices={invoices}
              transactions={transactions}
              actorRole={actorRole}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {(section === 'branches' ||
            section === 'customers' ||
            section === 'ads' ||
            section === 'audit' ||
            section === 'settings') && (
            <AdminOperationsTab
              activeSection={section}
              settings={settings}
              branches={branches}
              products={products}
              branchPricingMap={branchPricingMap}
              orders={orders}
              branchVisits={branchVisits}
              customers={customers}
              discounts={discounts}
              ads={allAds}
              auditLogs={auditLogs}
              actorRole={actorRole}
              actorUid={user.uid}
              canManageBranches={permissions.canManageBranches}
              canManageBranchPricing={role === 'root_owner' || permissions.canManageBranchPricing}
              canTogglePrices={permissions.canTogglePrices}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}
        </main>
      </div>

      {scannerOpen && (
        <Suspense fallback={null}>
          <BarcodeScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            products={products}
            pricingMap={pricingMap}
            inventory={inventory}
            warehouses={warehouses}
            currency={settings.currency}
            actorRole={actorRole}
            onCompleted={async (msg) => {
              setNotice(msg);
              await handleRefreshAll();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
