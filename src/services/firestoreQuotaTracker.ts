/* -------------------------------------------------------------------------- */
/*  Real Zero-Read Daily Firestore Quota & Usage Meter                         */
/*  Tracks literal read / write / delete / listener operations performed by    */
/*  this client in localStorage, keyed by Firebase reset day (America/LA).     */
/* -------------------------------------------------------------------------- */

export type QuotaOpKind = 'reads' | 'writes' | 'deletes' | 'listeners';

export interface CollectionUsageBucket {
  reads: number;
  writes: number;
  deletes: number;
  listeners: number;
}

export interface DailyQuotaRecord {
  dateKey: string; // YYYY-MM-DD in America/Los_Angeles (matches Firebase midnight PT reset)
  reads: number;
  writes: number;
  deletes: number;
  listeners: number;
  savedReads: number;
  byCollection: Record<string, CollectionUsageBucket>;
  updatedAt: number;
}

export interface QuotaSnapshot {
  today: DailyQuotaRecord;
  history: DailyQuotaRecord[]; // last 7 days sorted oldest -> newest
  limits: {
    reads: number;
    writes: number;
    deletes: number;
  };
  nextResetAtMs: number;
}

// Official Firebase Spark / Enterprise free-tier daily limits (reset midnight Pacific Time)
export const FREE_TIER_LIMITS = {
  reads: 50_000,
  writes: 20_000, // Standard Spark = 20,000 (Enterprise = 40,000 write units)
  deletes: 20_000,
} as const;

const STORAGE_KEY = 'firestore_quota_meter_v1';
const MAX_HISTORY_DAYS = 7;

export const COLLECTION_LABELS: Record<string, string> = {
  systemSettings: 'إعدادات المتجر',
  categories: 'الأقسام',
  products: 'المنتجات',
  productPricing: 'الأسعار الرئيسية',
  productCosts: 'التكاليف السرية',
  advertisements: 'الإعلانات',
  catalogCache: 'الكاش التلقائي (كتالوج)',
  branchPriceCache: 'الكاش التلقائي (فروع)',
  branches: 'الفروع والروابط',
  branchPricing: 'أسعار الفروع',
  branchUsers: 'حسابات الفروع',
  branchVisits: 'زيارات الفروع',
  orders: 'الطلبات والمبيعات',
  customers: 'العملاء',
  warehouses: 'المخازن',
  inventory: 'أرصدة المخزن',
  inventoryMovements: 'حركات المخزن',
  suppliers: 'الموردون',
  purchases: 'المشتريات',
  expenses: 'المصروفات والرواتب',
  invoices: 'الفواتير والأقساط',
  financialTransactions: 'الحركات المالية',
  discounts: 'الخصومات',
  administrators: 'المديرون',
  systemOwners: 'المبرمج الأعلى',
  pendingInvites: 'الدعوات',
  auditLogs: 'سجل التدقيق',
  test: 'فحص الاتصال',
  other: 'عمليات أخرى',
};

type QuotaListener = () => void;
const listeners = new Set<QuotaListener>();
let notifyTimer: ReturnType<typeof setTimeout> | null = null;

function notifyListenersSoon() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    });
  }, 350);
}

export function getPacificDateKey(ts = Date.now()): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

export function getMsUntilNextPacificMidnight(now = Date.now()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(now));
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    const s = Number(parts.find((p) => p.type === 'second')?.value ?? 0);
    const elapsedSec = h * 3600 + m * 60 + s;
    const remainingSec = Math.max(60, 86400 - elapsedSec);
    return now + remainingSec * 1000;
  } catch {
    const d = new Date(now);
    d.setUTCHours(24, 0, 0, 0);
    return d.getTime();
  }
}

function emptyDay(dateKey: string): DailyQuotaRecord {
  return {
    dateKey,
    reads: 0,
    writes: 0,
    deletes: 0,
    listeners: 0,
    savedReads: 0,
    byCollection: {},
    updatedAt: Date.now(),
  };
}

interface StoredMeter {
  days: Record<string, DailyQuotaRecord>;
}

let memoryStore: StoredMeter | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function readStore(): StoredMeter {
  if (memoryStore) return memoryStore;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredMeter;
      if (parsed && typeof parsed.days === 'object' && parsed.days) {
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch {
    // ignore storage errors
  }
  memoryStore = { days: {} };
  return memoryStore;
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (!memoryStore) return;
    try {
      // Keep only the latest MAX_HISTORY_DAYS days
      const keys = Object.keys(memoryStore.days).sort();
      if (keys.length > MAX_HISTORY_DAYS) {
        keys.slice(0, keys.length - MAX_HISTORY_DAYS).forEach((k) => {
          delete memoryStore!.days[k];
        });
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryStore));
    } catch {
      // ignore storage quota errors
    }
  }, 500);
}

export function trackFirestoreOp(
  kind: QuotaOpKind,
  collectionName: string,
  count = 1
): void {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  if (safeCount <= 0) return;

  const store = readStore();
  const key = getPacificDateKey();
  const day = store.days[key] ?? emptyDay(key);
  store.days[key] = day;

  const col = (collectionName || 'other').split('/')[0] || 'other';
  const bucket = day.byCollection[col] ?? {
    reads: 0,
    writes: 0,
    deletes: 0,
    listeners: 0,
  };
  day.byCollection[col] = bucket;

  day[kind] += safeCount;
  bucket[kind] += safeCount;
  day.updatedAt = Date.now();

  scheduleFlush();
  notifyListenersSoon();
}

export function trackSavedReads(count = 1): void {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  if (safeCount <= 0) return;
  const store = readStore();
  const key = getPacificDateKey();
  const day = store.days[key] ?? emptyDay(key);
  day.savedReads = (day.savedReads || 0) + safeCount;
  day.updatedAt = Date.now();
  store.days[key] = day;
  scheduleFlush();
  notifyListenersSoon();
}

export function getQuotaSnapshot(): QuotaSnapshot {
  const store = readStore();
  const todayKey = getPacificDateKey();
  const today = store.days[todayKey] ?? emptyDay(todayKey);

  // Ensure continuous 7-day timeline ending today
  const history: DailyQuotaRecord[] = [];
  const now = Date.now();
  for (let i = MAX_HISTORY_DAYS - 1; i >= 0; i--) {
    const dk = getPacificDateKey(now - i * 86_400_000);
    if (!history.some((h) => h.dateKey === dk)) {
      history.push(store.days[dk] ?? emptyDay(dk));
    }
  }

  return {
    today,
    history,
    limits: FREE_TIER_LIMITS,
    nextResetAtMs: getMsUntilNextPacificMidnight(now),
  };
}

export function resetQuotaMeter(): void {
  memoryStore = { days: {} };
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  notifyListenersSoon();
}

export function subscribeQuotaMeter(listener: QuotaListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
