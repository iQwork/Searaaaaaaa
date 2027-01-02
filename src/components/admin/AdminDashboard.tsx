import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import {
  collection,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BellRing,
  Box,
  Building2,
  CreditCard,
  Database,
  HandCoins,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Package,
  RefreshCw,
  ScanLine,
  Search,
  Settings,
  ShoppingCart,
  TrendingUp,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { initializeStorefrontCatalog } from '../../services/firestoreService';
import { singleFlight } from '../../services/browserComputeEngine';
import { trackFirestoreOp } from '../../services/firestoreQuotaTracker';
import { useSmartAlertRunner } from '../../services/useSmartAlertRunner';
import { QuotaUsagePanel } from '../common/QuotaUsagePanel';
import { NotificationCenterBell } from '../common/NotificationCenterBell';
import { NotificationSettingsPanel } from '../common/NotificationSettingsPanel';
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
import {
  formatCurrencyAmount,
  formatDateTime,
  ORDER_STATUS_LABELS,
} from '../../utils/ceramic';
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
  | 'debts'
  | 'branches'
  | 'customers'
  | 'ads'
  | 'notifications'
  | 'quota'
  | 'settings';

interface NavGroup {
  title: string;
  items: {
    id: AdminSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'نظرة عامة',
    items: [
      { id: 'overview', label: 'لوحة المؤشرات', icon: LayoutDashboard },
    ],
  },
  {
    title: 'المبيعات والعملاء',
    items: [
      { id: 'orders', label: 'الطلبات والمبيعات', icon: ShoppingCart },
      { id: 'customers', label: 'سجل العملاء', icon: Users },
      { id: 'branches', label: 'الفروع والتتبع', icon: Building2 },
    ],
  },
  {
    title: 'الكتالوج والمخزن',
    items: [
      { id: 'catalog', label: 'المنتجات والأقسام', icon: Package },
      { id: 'inventory', label: 'المخزن والتدقيق', icon: Warehouse },
    ],
  },
  {
    title: 'المالية والنظام',
    items: [
      { id: 'debts', label: 'الديون والأقساط', icon: HandCoins },
      { id: 'accounting', label: 'المحاسبة والمصاريف', icon: CreditCard },
      { id: 'ads', label: 'الإعلانات والخصومات', icon: Megaphone },
      { id: 'notifications', label: 'الإشعارات والتذكيرات', icon: BellRing },
      { id: 'quota', label: 'استهلاك الخطة اليومي', icon: Database },
      { id: 'settings', label: 'إعدادات المتجر', icon: Settings },
    ],
  },
];

const STATUS_BADGE_CLASS: Record<string, string> = {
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

const CHART_COLORS = ['#18181B', '#3F3F46', '#71717A', '#A1A1AA', '#D4D4D8'];

function canAccessAdminSection(
  target: AdminSection,
  role: string,
  perms: {
    canTogglePrices: boolean;
    canManageBranches: boolean;
    canManageBranchPricing: boolean;
    canManageInventory: boolean;
    canManageAccounting: boolean;
    canManageCatalog: boolean;
    canManageOrders: boolean;
    canManageAds: boolean;
    canManageSettings: boolean;
    canManageDebts?: boolean;
    canViewQuotaStats?: boolean;
  }
): boolean {
  if (role === 'root_owner') return true;
  if (role !== 'main_admin') return false;
  switch (target) {
    case 'overview':
      return true;
    case 'orders':
      return perms.canManageOrders;
    case 'customers':
      return perms.canManageOrders || perms.canManageAccounting || Boolean(perms.canManageDebts);
    case 'branches':
      return perms.canManageBranches || perms.canManageBranchPricing || perms.canTogglePrices;
    case 'catalog':
      return perms.canManageCatalog;
    case 'inventory':
      return perms.canManageInventory;
    case 'accounting':
      return perms.canManageAccounting;
    case 'debts':
      return Boolean(perms.canManageDebts) || perms.canManageAccounting;
    case 'ads':
      return perms.canManageAds;
    case 'notifications':
      return true;
    case 'quota':
      return Boolean(perms.canViewQuotaStats);
    case 'settings':
      return perms.canManageSettings;
    default:
      return false;
  }
}

export function AdminDashboard({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, role, permissions, signInWithEmail, sendPasswordReset, logout } = useAuth();
  const { settings, categories, products, pricingMap, refreshCatalog } = useStore();

  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [globalOrderSearch, setGlobalOrderSearch] = useState('');
  const [orderSearchTrigger, setOrderSearchTrigger] = useState<{ q: string; seq: number }>({ q: '', seq: 0 });
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [resetMsg, setResetMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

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
  const branchesRef = useRef<BranchRecord[]>([]);
  branchesRef.current = branches;
  const isAuthorized = role === 'root_owner' || role === 'main_admin';
  const actorRole: 'root_owner' | 'main_admin' = role === 'root_owner' ? 'root_owner' : 'main_admin';
  const canUsePosScanner =
    role === 'root_owner' || permissions.canManageInventory || permissions.canManageOrders;
  const visibleNavGroups = useMemo(
    () =>
      NAV_GROUPS.map((g) => ({
        ...g,
        items: g.items.filter((i) => canAccessAdminSection(i.id, role, permissions)),
      })).filter((g) => g.items.length > 0),
    [role, permissions]
  );

  useEffect(() => {
    if (!isAuthorized) return;
    if (!canAccessAdminSection(section, role, permissions)) {
      const firstAllowed = visibleNavGroups[0]?.items[0]?.id || 'overview';
      setSection(firstAllowed);
    }
  }, [isAuthorized, section, role, permissions, visibleNavGroups]);

  // Fetch only the collections required for a specific authorized admin section (minimal Firestore reads)
  const loadSectionData = useCallback(
    async (target: AdminSection, force = false) => {
      if (!isAuthorized) return;
      if (!canAccessAdminSection(target, role, permissions)) return;
      if (!force && loadedTabsRef.current.has(target)) return;

      try {
        if (target === 'overview') {
          if (role === 'root_owner' || permissions.canManageAccounting) {
            const txSnap = await getDocs(query(collection(db, 'financialTransactions'), limit(120)));
            trackFirestoreOp('reads', 'financialTransactions', Math.max(1, txSnap.size));
            setTransactions(txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FinancialTxRecord, 'id'>) })));
          } else {
            setTransactions([]);
          }
        }

        if (target === 'catalog' || target === 'orders' || (scannerOpen && canUsePosScanner)) {
          const tasks: Promise<void>[] = [];
          if (force || !loadedTabsRef.current.has('costs')) {
            tasks.push(
              getDocs(query(collection(db, 'productCosts'), limit(150))).then((snap) => {
                trackFirestoreOp('reads', 'productCosts', Math.max(1, snap.size));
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
                trackFirestoreOp('reads', 'warehouses', Math.max(1, snap.size));
                setWarehouses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseRecord, 'id'>) })));
                loadedTabsRef.current.add('warehouses');
              })
            );
          }
          await Promise.all(tasks);
        }

        if (target === 'inventory') {
          const tasks: Promise<void>[] = [
            getDocs(query(collection(db, 'warehouses'), limit(20))).then((wSnap) => {
              trackFirestoreOp('reads', 'warehouses', Math.max(1, wSnap.size));
              setWarehouses(wSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarehouseRecord, 'id'>) })));
              loadedTabsRef.current.add('warehouses');
            }),
            getDocs(query(collection(db, 'inventoryMovements'), limit(200))).then((mSnap) => {
              trackFirestoreOp('reads', 'inventoryMovements', Math.max(1, mSnap.size));
              const movList = mSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovementRecord, 'id'>) }));
              movList.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
              setMovements(movList);
            }),
          ];
          if (force || !loadedTabsRef.current.has('costs')) {
            tasks.push(
              getDocs(query(collection(db, 'productCosts'), limit(150))).then((snap) => {
                trackFirestoreOp('reads', 'productCosts', Math.max(1, snap.size));
                const cm: Record<string, ProductCostRecord> = {};
                for (const d of snap.docs) cm[d.id] = d.data() as ProductCostRecord;
                setCostsMap(cm);
                loadedTabsRef.current.add('costs');
              })
            );
          }
          await Promise.all(tasks);
        }

        if (target === 'accounting') {
          const [wSnap, suSnap, puSnap, exSnap, txSnap] = await Promise.all([
            getDocs(query(collection(db, 'warehouses'), limit(20))),
            getDocs(query(collection(db, 'suppliers'), limit(80))),
            getDocs(query(collection(db, 'purchases'), limit(120))),
            getDocs(query(collection(db, 'expenses'), limit(120))),
            getDocs(query(collection(db, 'financialTransactions'), limit(200))),
          ]);
          trackFirestoreOp('reads', 'warehouses', Math.max(1, wSnap.size));
          trackFirestoreOp('reads', 'suppliers', Math.max(1, suSnap.size));
          trackFirestoreOp('reads', 'purchases', Math.max(1, puSnap.size));
          trackFirestoreOp('reads', 'expenses', Math.max(1, exSnap.size));
          trackFirestoreOp('reads', 'financialTransactions', Math.max(1, txSnap.size));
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
              const bpSnap = await getDocs(query(collection(db, 'branchPricing'), limit(500)));
              trackFirestoreOp('reads', 'branchPricing', Math.max(1, bpSnap.size));
              const bpMap: Record<string, BranchPricingRecord> = {};
              for (const d of bpSnap.docs) {
                bpMap[d.id] = { id: d.id, ...(d.data() as Omit<BranchPricingRecord, 'id'>) };
              }
              setBranchPricingMap(bpMap);
            } catch {
              setBranchPricingMap({});
            }
          }
          const currentBranches = branchesRef.current;
          if (currentBranches.length > 0) {
            const vc: Record<string, number> = {};
            await Promise.all(
              currentBranches.map(async (b) => {
                try {
                  const cnt = await getCountFromServer(
                    query(collection(db, 'branchVisits'), where('branchId', '==', b.slug))
                  );
                  trackFirestoreOp('reads', 'branchVisits', 1);
                  vc[b.slug] = cnt.data().count;
                } catch {
                  vc[b.slug] = 0;
                }
              })
            );
            setBranchVisits(vc);
            visitsFetchedForRef.current = currentBranches.map((b) => b.slug).join('|');
          }
        }

        if (target === 'customers') {
          const cuSnap = await singleFlight('admin_customers_load', () =>
            getDocs(query(collection(db, 'customers'), limit(150)))
          );
          trackFirestoreOp('reads', 'customers', Math.max(1, cuSnap.size));
          setCustomers(cuSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CustomerRecord, 'id'>) })));
        }

        if (target === 'ads') {
          const [diSnap, adSnap] = await Promise.all([
            getDocs(query(collection(db, 'discounts'), limit(50))),
            getDocs(query(collection(db, 'advertisements'), limit(50))),
          ]);
          trackFirestoreOp('reads', 'discounts', Math.max(1, diSnap.size));
          trackFirestoreOp('reads', 'advertisements', Math.max(1, adSnap.size));
          setDiscounts(diSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DiscountRecord, 'id'>) })));
          setAllAds(adSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdvertisementRecord, 'id'>) })));
        }

        loadedTabsRef.current.add(target);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'تعذر تحميل بعض بيانات القسم.');
      }
    },
    [isAuthorized, role, permissions, canUsePosScanner, scannerOpen]
  );

  useEffect(() => {
    void loadSectionData(section);
  }, [section, loadSectionData]);

  useEffect(() => {
    if (scannerOpen && !loadedTabsRef.current.has('warehouses')) {
      void loadSectionData('catalog');
    }
  }, [scannerOpen, loadSectionData]);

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
            trackFirestoreOp('reads', 'branchVisits', 1);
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

  // Zero-read live alerts & custom scheduled reminders (in-app + browser/phone push)
  useSmartAlertRunner({
    enabled: isAuthorized,
    orders,
    invoices,
    inventory,
    lowStockThreshold: settings.lowStockThreshold ?? 20,
    onNavigateSection: (sec) => {
      const allowed = sec as AdminSection;
      if (canAccessAdminSection(allowed, role, permissions)) {
        setSection(allowed);
      }
    },
  });

  // Real-time listeners strictly gated by each admin's actual permissions (least-privilege + minimal reads)
  useEffect(() => {
    if (!isAuthorized) return;
    const unsubs: (() => void)[] = [];
    if (role === 'root_owner' || permissions.canManageOrders) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'orders'), limit(60)),
          (snap) => {
            trackFirestoreOp('listeners', 'orders', 1);
            trackFirestoreOp('reads', 'orders', Math.max(1, snap.docChanges().length));
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OrderRecord, 'id'>) }));
            list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
            setOrders(list);
          },
          () => {}
        )
      );
    } else {
      setOrders([]);
    }
    if (role === 'root_owner' || permissions.canManageInventory || permissions.canManageCatalog) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'inventory'), limit(120)),
          (snap) => {
            trackFirestoreOp('listeners', 'inventory', 1);
            trackFirestoreOp('reads', 'inventory', Math.max(1, snap.docChanges().length));
            setInventory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryRecord, 'id'>) })));
          },
          () => {}
        )
      );
    } else {
      setInventory([]);
    }
    if (role === 'root_owner' || permissions.canManageAccounting) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'invoices'), limit(80)),
          (snap) => {
            trackFirestoreOp('listeners', 'invoices', 1);
            trackFirestoreOp('reads', 'invoices', Math.max(1, snap.docChanges().length));
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) }));
            list.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
            setInvoices(list);
          },
          () => {}
        )
      );
    } else {
      setInvoices([]);
    }
    if (
      role === 'root_owner' ||
      permissions.canManageBranches ||
      permissions.canManageBranchPricing ||
      permissions.canTogglePrices
    ) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'branches'), limit(50)),
          (snap) => {
            trackFirestoreOp('listeners', 'branches', 1);
            trackFirestoreOp('reads', 'branches', Math.max(1, snap.docChanges().length));
            setBranches(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BranchRecord, 'id'>) })));
          },
          () => {}
        )
      );
    } else {
      setBranches([]);
    }
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [
    isAuthorized,
    role,
    permissions.canManageOrders,
    permissions.canManageInventory,
    permissions.canManageCatalog,
    permissions.canManageAccounting,
    permissions.canManageBranches,
    permissions.canManageBranchPricing,
    permissions.canTogglePrices,
  ]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshCatalog(), loadSectionData(section, true)]);
    } finally {
      setRefreshing(false);
    }
  };

  // Derived analytics strictly from already-loaded state (ZERO extra Firestore reads)
  const analytics = useMemo(() => {
    const collectedRevenue = transactions
      .filter((t) => t.type === 'sale_revenue' || t.type === 'customer_payment')
      .reduce((s, t) => s + t.amount, 0);
    const totalOutflow = transactions
      .filter((t) => t.direction === 'out')
      .reduce((s, t) => s + t.amount, 0);
    const receivables = invoices.reduce((s, inv) => s + Math.max(0, Number(inv.remainingAmount || 0)), 0);
    const openInvoicesCount = invoices.filter((inv) => Number(inv.remainingAmount || 0) > 0).length;
    const totalCartons = inventory.reduce((s, i) => s + Number(i.cartonsAvailable || 0), 0);
    const totalSqm = inventory.reduce((s, i) => s + Number(i.totalSqmAvailable || 0), 0);
    const lowStockThreshold = settings.lowStockThreshold ?? 20;
    const lowStockCount = inventory.filter((i) => i.cartonsAvailable <= lowStockThreshold).length;
    const pendingOrders = orders.filter((o) => o.status === 'pending' || o.status === 'under_review').length;

    const statusCounts = new Map<string, number>();
    for (const o of orders) {
      statusCounts.set(o.status, (statusCounts.get(o.status) || 0) + 1);
    }
    const orderStatusChart = Array.from(statusCounts.entries())
      .map(([status, count]) => ({
        status,
        label: ORDER_STATUS_LABELS[status as keyof typeof ORDER_STATUS_LABELS]?.split(' — ')[0] || status,
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const cashFlowChart = [
      { name: 'المبيعات المحصلة', value: Math.round(collectedRevenue) },
      { name: 'الذمم / الأقساط', value: Math.round(receivables) },
      { name: 'المصروفات والتكاليف', value: Math.round(totalOutflow) },
      { name: 'صافي التدفق', value: Math.max(0, Math.round(collectedRevenue - totalOutflow)) },
    ];

    return {
      collectedRevenue,
      totalOutflow,
      receivables,
      openInvoicesCount,
      totalCartons,
      totalSqm,
      lowStockCount,
      pendingOrders,
      orderStatusChart,
      cashFlowChart,
    };
  }, [transactions, invoices, inventory, orders, settings.lowStockThreshold]);

  // Studio Admin inspired Login Screen — STRICTLY 2 fields only (email + password)
  if (!user || !isAuthorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] px-4 text-[#09090B]">
        <div className="w-full max-w-[400px] rounded-2xl border border-[#E4E4E7] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#18181B] text-white">
              <LayoutDashboard className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[#09090B]">لوحة إدارة المعرض</h1>
              <p className="text-xs text-[#71717A]">{settings.storeName}</p>
            </div>
          </div>

          {user && !isAuthorized ? (
            <div className="space-y-4">
              {!user.emailVerified ? (
                <>
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs leading-relaxed text-sky-900">
                    تم تسجيل دخولك ({user.email})، لكن يجب تأكيد البريد الإلكتروني أولاً لتفعيل صلاحياتك الأمنية. افتح رسالة التأكيد في بريدك (أو مجلد Spam) واضغط الرابط ثم أعد تسجيل الدخول.
                  </div>
                  {resetMsg && (
                    <div
                      className={`rounded-lg border p-2.5 text-xs ${
                        resetMsg.type === 'ok'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-rose-200 bg-rose-50 text-rose-900'
                      }`}
                    >
                      {resetMsg.text}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={verifyBusy}
                    onClick={async () => {
                      setVerifyBusy(true);
                      setResetMsg(null);
                      try {
                        await sendEmailVerification(user);
                        setResetMsg({ type: 'ok', text: 'تم إرسال رابط تأكيد البريد الإلكتروني بنجاح.' });
                      } catch {
                        setResetMsg({ type: 'err', text: 'تعذر إرسال رابط التأكيد الآن. انتظر لحظة وحاول مجدداً.' });
                      } finally {
                        setVerifyBusy(false);
                      }
                    }}
                    className="h-10 w-full rounded-lg border border-[#E4E4E7] bg-white text-xs font-medium text-[#09090B] transition hover:bg-[#F4F4F5] disabled:opacity-50"
                  >
                    {verifyBusy ? 'جارٍ الإرسال...' : 'إعادة إرسال رابط تأكيد البريد'}
                  </button>
                </>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  الحساب الحالي ({user.email}) غير مصرح له بالدخول إلى لوحة الإدارة.
                </div>
              )}
              <button
                type="button"
                onClick={() => logout()}
                className="h-10 w-full rounded-lg bg-[#18181B] text-sm font-medium text-white transition hover:bg-[#27272A]"
              >
                تسجيل الخروج
              </button>
            </div>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setLoginErr('');
                try {
                  await signInWithEmail(email, password);
                } catch (err: unknown) {
                  const code =
                    typeof err === 'object' && err !== null && 'code' in err
                      ? String((err as { code?: unknown }).code)
                      : '';
                  if (code === 'auth/operation-not-allowed' || code.includes('PASSWORD_LOGIN_DISABLED')) {
                    setLoginErr('تسجيل الدخول بالبريد وكلمة المرور غير مفعّل بعد في Firebase Authentication.');
                  } else {
                    setLoginErr('بيانات الدخول غير صحيحة.');
                  }
                }
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#3F3F46]">البريد الإلكتروني</label>
                <input
                  type="email"
                  required
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  dir="ltr"
                  className="h-10 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#09090B] placeholder-[#A1A1AA] transition focus:border-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/10"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#3F3F46]">كلمة المرور</label>
                <input
                  type="password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  dir="ltr"
                  className="h-10 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#09090B] placeholder-[#A1A1AA] transition focus:border-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/10"
                />
              </div>
              {loginErr && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {loginErr}
                </p>
              )}
              {resetMsg && (
                <p
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    resetMsg.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {resetMsg.text}
                </p>
              )}
              <button
                type="submit"
                className="h-10 w-full rounded-lg bg-[#18181B] text-sm font-medium text-white transition hover:bg-[#27272A]"
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                disabled={resetBusy}
                onClick={async () => {
                  const target = email.trim();
                  if (!target) {
                    setResetMsg({ type: 'err', text: 'اكتب بريدك الإلكتروني في الحقل أعلاه ثم اضغط إعادة التعيين.' });
                    return;
                  }
                  setResetBusy(true);
                  setResetMsg(null);
                  try {
                    await sendPasswordReset(target);
                    setResetMsg({
                      type: 'ok',
                      text: `تم إرسال رابط إعادة تعيين كلمة المرور إلى: ${target}. تفقد صندوق الوارد والرسائل غير المرغوب فيها.`,
                    });
                  } catch {
                    setResetMsg({
                      type: 'err',
                      text: 'تعذر إرسال الرابط. تأكد من تفعيل Email/Password ووجود البريد في Firebase Authentication.',
                    });
                  } finally {
                    setResetBusy(false);
                  }
                }}
                className="block w-full pt-1 text-center text-[11px] text-[#71717A] underline-offset-4 hover:text-[#18181B] hover:underline disabled:opacity-50"
              >
                {resetBusy ? 'جارٍ الإرسال...' : 'نسيت كلمة المرور؟ إرسال رابط إعادة التعيين'}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-6 flex w-full items-center justify-center gap-1.5 text-xs text-[#71717A] transition hover:text-[#09090B]"
          >
            <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
            العودة إلى المتجر الرئيسي
          </button>
        </div>
      </div>
    );
  }

  const activeNavLabel =
    NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === section)?.label || 'لوحة المؤشرات';

  const selectSection = (id: AdminSection) => {
    setSection(id);
    setMobileNavOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#FAFAFA] text-[#09090B]">
      {/* Brand header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E4E4E7] px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#18181B] text-xs font-bold text-white">
            {settings.storeName.slice(0, 1)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight text-[#09090B]">{settings.storeName}</p>
            <p className="text-[11px] text-[#71717A]">
              {role === 'root_owner' ? 'المبرمج / المالك' : 'إدارة المعرض'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F4F5] lg:hidden"
          aria-label="إغلاق القائمة"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Grouped Navigation (Studio Admin sidebar pattern — strictly filtered by permissions) */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {visibleNavGroups.map((group) => (
          <div key={group.title}>
            <p className="mb-1.5 px-2.5 text-[11px] font-medium text-[#71717A]">{group.title}</p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const badgeCount =
                  item.id === 'orders' && analytics.pendingOrders > 0
                    ? analytics.pendingOrders
                    : item.id === 'inventory' && analytics.lowStockCount > 0
                    ? analytics.lowStockCount
                    : item.id === 'debts' && analytics.openInvoicesCount > 0
                    ? analytics.openInvoicesCount
                    : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSection(item.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-right text-[13px] transition ${
                      active
                        ? 'bg-[#18181B] font-medium text-white shadow-xs'
                        : 'text-[#3F3F46] hover:bg-[#F4F4F5] hover:text-[#09090B]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#71717A]'}`} />
                      <span>{item.label}</span>
                    </span>
                    {badgeCount > 0 && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-[#F4F4F5] text-[#3F3F46]'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Account Footer */}
      <div className="shrink-0 space-y-2 border-t border-[#E4E4E7] p-3">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white text-xs font-medium text-[#3F3F46] transition hover:bg-[#F4F4F5]"
        >
          عرض المتجر العام
        </button>
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E4E7] bg-white px-2.5 py-2">
          <div className="min-w-0">
            <p className="truncate font-mono text-[11px] font-medium text-[#09090B]" dir="ltr">
              {user.email}
            </p>
            <p className="text-[10px] text-[#71717A]">
              {role === 'root_owner' ? 'صلاحية كاملة' : 'مدير رئيسي'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => logout()}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#71717A] transition hover:bg-red-50 hover:text-red-700"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#FAFAFA] text-[#09090B]">
      {/* Desktop Sticky RTL Sidebar */}
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 border-l border-[#E4E4E7] lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Drawer Sidebar */}
      {mobileNavOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex justify-start bg-black/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="h-full w-72 max-w-[85vw] border-l border-[#E4E4E7] bg-[#FAFAFA] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Studio Admin Sticky Topbar */}
        <header className="no-print sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-[#E4E4E7] bg-white/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E4E7] bg-white text-[#3F3F46] hover:bg-[#F4F4F5] lg:hidden"
              aria-label="فتح القائمة"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm">
              <span className="hidden text-[#71717A] sm:inline">لوحة الإدارة</span>
              <span className="hidden text-[#D4D4D8] sm:inline">/</span>
              <h1 className="font-semibold tracking-tight text-[#09090B]">{activeNavLabel}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Quick Global Order Search (paste ORD-2027-XXXXXX from WhatsApp) */}
            {canAccessAdminSection('orders', role, permissions) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = globalOrderSearch.trim();
                  if (!q) return;
                  setSection('orders');
                  setOrderSearchTrigger((prev) => ({ q, seq: prev.seq + 1 }));
                }}
                className="relative hidden items-center sm:flex"
              >
                <Search className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[#71717A]" />
                <input
                  value={globalOrderSearch}
                  onChange={(e) => setGlobalOrderSearch(e.target.value)}
                  placeholder="بحث برقم الطلب (ORD-...)"
                  dir="ltr"
                  className="h-9 w-48 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] pl-3 pr-8 font-mono text-[11px] text-[#09090B] placeholder-[#A1A1AA] transition focus:w-56 focus:border-[#18181B] focus:bg-white focus:outline-none lg:w-56"
                />
              </form>
            )}
            <span className="hidden rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-[11px] font-medium text-[#52525B] xl:inline-flex">
              الأسعار: {settings.showMainStorePrices ? 'ظاهرة' : 'واتساب'}
            </span>
            {(role === 'root_owner' || permissions.canUseRoomVisualizer === true) && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const nextVal = !(settings.roomVisualizerEnabled !== false);
                    try {
                      await updateDoc(doc(db, 'systemSettings', 'global'), {
                        roomVisualizerEnabled: nextVal,
                        updatedAt: serverTimestamp(),
                      });
                      setNotice(
                        nextVal
                          ? 'تم تفعيل ميزة «جرّب السيراميك في غرفتك 3D» في الواجهة الرئيسية.'
                          : 'تم إخفاء ميزة «جرّب السيراميك في غرفتك 3D» من الواجهة الرئيسية.'
                      );
                    } catch {
                      setNotice('لا تملك صلاحية تعديل ميزة المعاينة ثلاثية الأبعاد.');
                    }
                  }}
                  title="إظهار أو إخفاء ميزة الغرفة 3D للزبائن"
                  className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                    settings.roomVisualizerEnabled !== false
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-[#E4E4E7] bg-white text-[#52525B] hover:bg-[#F4F4F5]'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">
                    غرفتك 3D: {settings.roomVisualizerEnabled !== false ? 'مفعّل' : 'مخفي'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/room-planner')}
                  title="معاينة الغرفة ثلاثية الأبعاد"
                  className="hidden h-9 items-center gap-1 rounded-lg border border-[#C8A97E] bg-[#18181B] px-2.5 text-[11px] font-bold text-[#F5E4C3] transition hover:bg-[#27272A] lg:flex"
                >
                  <span>فتح 3D</span>
                </button>
              </div>
            )}
            {canUsePosScanner && (
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-[#18181B] px-3 text-xs font-medium text-white shadow-xs transition hover:bg-[#27272A]"
              >
                <ScanLine className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">مسح باركود / نقطة بيع</span>
                <span className="sm:hidden">مسح</span>
              </button>
            )}
            <NotificationCenterBell
              theme="light"
              onNavigateSection={(sec) => {
                const target = sec as AdminSection;
                if (canAccessAdminSection(target, role, permissions)) {
                  setSection(target);
                }
              }}
              onOpenSettings={() => setSection('notifications')}
            />
            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={refreshing}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#3F3F46] transition hover:bg-[#F4F4F5] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">تحديث</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {notice && (
            <div className="no-print mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white px-4 py-3 text-xs text-[#09090B] shadow-xs">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice('')}
                className="shrink-0 rounded-md px-2 py-1 font-medium text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#09090B]"
              >
                إخفاء
              </button>
            </div>
          )}

          {section === 'overview' && (
            <div className="space-y-6">
              {/* Studio Admin 4-Card KPI Strip */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between text-xs text-[#71717A]">
                    <span>إيرادات المبيعات المحصلة</span>
                    <TrendingUp className="h-4 w-4 text-[#71717A]" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#09090B]">
                    {formatCurrencyAmount(analytics.collectedRevenue, settings.currency)}
                  </p>
                  <p className="mt-1.5 text-[11px] text-[#71717A]">
                    صافي التدفق: {formatCurrencyAmount(analytics.collectedRevenue - analytics.totalOutflow, settings.currency)}
                  </p>
                </div>

                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between text-xs text-[#71717A]">
                    <span>الذمم والأقساط المتبقية</span>
                    <CreditCard className="h-4 w-4 text-[#71717A]" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#09090B]">
                    {formatCurrencyAmount(analytics.receivables, settings.currency)}
                  </p>
                  <p className="mt-1.5 text-[11px] text-[#71717A]">
                    {analytics.openInvoicesCount} فاتورة مفتوحة بانتظار التحصيل
                  </p>
                </div>

                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between text-xs text-[#71717A]">
                    <span>الطلبات المسجلة</span>
                    <ShoppingCart className="h-4 w-4 text-[#71717A]" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#09090B]">
                    {orders.length}
                  </p>
                  <p className="mt-1.5 text-[11px] text-[#71717A]">
                    {analytics.pendingOrders} طلب جديد / قيد المراجعة
                  </p>
                </div>

                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between text-xs text-[#71717A]">
                    <span>الرصيد المتاح بالمخزون</span>
                    <Warehouse className="h-4 w-4 text-[#71717A]" />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-[#09090B]">
                    {analytics.totalCartons} كارتون
                  </p>
                  <p className="mt-1.5 text-[11px] text-[#71717A]">
                    {analytics.totalSqm.toFixed(1)} م² · {analytics.lowStockCount} صنف منخفض
                  </p>
                </div>
              </div>

              {/* Studio Admin Charts Grid */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-7">
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-[#09090B]">ملخص التدفق المالي</h2>
                      <p className="text-[11px] text-[#71717A]">مقارنة الإيرادات المحصلة مع الذمم والمصروفات المسجلة</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('accounting')}
                      className="rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                    >
                      تفاصيل المحاسبة
                    </button>
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.cashFlowChart} margin={{ top: 8, right: 12, left: 12, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#71717A' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: '#71717A' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          formatter={(val) => formatCurrencyAmount(Number(val), settings.currency)}
                          contentStyle={{
                            borderRadius: '8px',
                            border: '1px solid #E4E4E7',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={56}>
                          {analytics.cashFlowChart.map((entry, idx) => (
                            <Cell
                              key={entry.name}
                              fill={idx === 0 ? '#18181B' : idx === 1 ? '#52525B' : idx === 2 ? '#A1A1AA' : '#059669'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E4E4E7] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] lg:col-span-5">
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-[#09090B]">توزيع حالات الطلبات</h2>
                      <p className="text-[11px] text-[#71717A]">نظرة فورية على أحدث {orders.length} طلب مسجل</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('orders')}
                      className="rounded-lg border border-[#E4E4E7] px-2.5 py-1 text-[11px] font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                    >
                      عرض الكل
                    </button>
                  </div>
                  <div className="h-64 w-full">
                    {analytics.orderStatusChart.length === 0 ? (
                      <div className="flex h-full items-center justify-center text-xs text-[#71717A]">
                        لا توجد طلبات مسجلة بعد.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={analytics.orderStatusChart}
                          layout="vertical"
                          margin={{ top: 4, right: 20, left: 20, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" horizontal={false} />
                          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: '#71717A' }} axisLine={false} tickLine={false} />
                          <YAxis type="category" dataKey="label" width={90} tick={{ fontSize: 11, fill: '#3F3F46' }} axisLine={false} tickLine={false} />
                          <Tooltip
                            contentStyle={{
                              borderRadius: '8px',
                              border: '1px solid #E4E4E7',
                              fontSize: '12px',
                            }}
                          />
                          <Bar dataKey="count" radius={[0, 6, 6, 0]} maxBarSize={24}>
                            {analytics.orderStatusChart.map((entry, idx) => (
                              <Cell key={entry.status} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Barcode POS Callout */}
              {canUsePosScanner && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#18181B] bg-[#18181B] p-5 text-white">
                  <div>
                    <p className="text-sm font-semibold">نقطة بيع سريعة وماسح الباركود بالكاميرا</p>
                    <p className="mt-0.5 text-xs text-[#A1A1AA]">
                      امسح أي منتج لإظهار سعر المتر والكارتون والقطعة فوراً، وحساب الكارتون والقطع المتبقية مع خيار الدفع الكامل أو الجزئي أو الأقساط.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="flex h-10 items-center gap-2 rounded-lg bg-white px-5 text-xs font-semibold text-[#09090B] transition hover:bg-[#F4F4F5]"
                  >
                    <ScanLine className="h-4 w-4" />
                    فتح نقطة البيع والمسح الآن
                  </button>
                </div>
              )}

              {/* Recent Orders Data Table (Studio Admin aesthetic) */}
              <div className="overflow-hidden rounded-xl border border-[#E4E4E7] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <div className="flex items-center justify-between border-b border-[#E4E4E7] px-5 py-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#09090B]">أحدث الطلبات الواردة</h2>
                    <p className="text-[11px] text-[#71717A]">تحديث فوري للطلبات من المتجر الرئيسي والفروع</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('orders')}
                    className="rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#3F3F46] hover:bg-[#F4F4F5]"
                  >
                    إدارة الطلبات
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]">
                      <tr>
                        <th className="px-4 py-3 font-medium">رقم الطلب</th>
                        <th className="px-4 py-3 font-medium">العميل</th>
                        <th className="px-4 py-3 font-medium">المصدر</th>
                        <th className="px-4 py-3 font-medium">الحالة</th>
                        <th className="px-4 py-3 font-medium">الإجمالي</th>
                        <th className="px-4 py-3 font-medium">التاريخ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F4F4F5]">
                      {orders.slice(0, 6).map((o) => (
                        <tr
                          key={o.id}
                          onClick={() => setSection('orders')}
                          className="cursor-pointer transition hover:bg-[#FAFAFA]"
                        >
                          <td className="px-4 py-3 font-mono font-semibold text-[#09090B]" dir="ltr">
                            {o.orderNumber}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#09090B]">{o.customerName}</p>
                            <p className="font-mono text-[10px] text-[#71717A]" dir="ltr">{o.phone}</p>
                          </td>
                          <td className="px-4 py-3 text-[#52525B]">
                            {o.sourceType === 'branch' ? `فرع: ${o.branchId}` : 'المتجر الرئيسي'}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                STATUS_BADGE_CLASS[o.status] || 'bg-zinc-100 text-zinc-700 border-zinc-200'
                              }`}
                            >
                              {ORDER_STATUS_LABELS[o.status]}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold tabular-nums text-[#09090B]">
                            {o.hasPriceSnapshot ? formatCurrencyAmount(o.finalTotal, settings.currency) : '—'}
                          </td>
                          <td className="px-4 py-3 text-[11px] text-[#71717A]">
                            {formatDateTime(o.createdAt)}
                          </td>
                        </tr>
                      ))}
                      {orders.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-xs text-[#71717A]">
                            لا توجد طلبات مسجلة حالياً.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {products.length === 0 && (
                <div className="rounded-xl border border-[#E4E4E7] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <h2 className="text-lg font-bold text-[#09090B]">ابدأ بتهيئة كتالوج السيراميك</h2>
                  <p className="mt-1.5 text-xs text-[#71717A]">
                    قاعدة البيانات جاهزة وفارغة حالياً. يمكنك إنشاء الأقسام الأربعة والمنتجات الأساسية مع صورها ومواصفات الكارتون الحقيقية (مثل 30×50 سم · 1.80 م² / 12 قطعة) بنقرة واحدة.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      await initializeStorefrontCatalog(actorRole);
                      await handleRefreshAll();
                      setNotice('تمت تهيئة المعرض والمخزن الرئيسي بنجاح.');
                    }}
                    className="mt-4 h-10 rounded-lg bg-[#18181B] px-6 text-xs font-semibold text-white transition hover:bg-[#27272A]"
                  >
                    تهيئة الكتالوج والمخزن الأساسي
                  </button>
                </div>
              )}
            </div>
          )}

          {section === 'catalog' && canAccessAdminSection('catalog', role, permissions) && (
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

          {section === 'orders' && canAccessAdminSection('orders', role, permissions) && (
            <AdminOrdersTab
              orders={orders}
              products={products}
              costsMap={costsMap}
              warehouses={warehouses}
              actorRole={actorRole}
              initialOrderSearch={orderSearchTrigger}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {section === 'inventory' && canAccessAdminSection('inventory', role, permissions) && (
            <AdminInventoryTab
              products={products}
              warehouses={warehouses}
              inventory={inventory}
              movements={movements}
              costsMap={costsMap}
              currency={settings.currency}
              lowStockThreshold={settings.lowStockThreshold}
              onOpenScanner={() => setScannerOpen(true)}
              actorRole={actorRole}
              onRefresh={handleRefreshAll}
              onNotify={setNotice}
            />
          )}

          {(section === 'accounting' || section === 'debts') && canAccessAdminSection(section, role, permissions) && (
            <AdminAccountingTab
              key={section}
              initialSubTab={section === 'debts' ? 'receivables' : 'overview'}
              debtsOnlyMode={section === 'debts'}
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
            section === 'settings') &&
            canAccessAdminSection(section, role, permissions) && (
              <AdminOperationsTab
                activeSection={section}
                settings={settings}
                branches={branches}
                products={products}
                mainPricingMap={pricingMap}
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

          {section === 'notifications' && (
            <NotificationSettingsPanel theme="light" />
          )}

          {section === 'quota' && canAccessAdminSection('quota', role, permissions) && (
            <QuotaUsagePanel theme="light" />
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
            settings={settings}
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
