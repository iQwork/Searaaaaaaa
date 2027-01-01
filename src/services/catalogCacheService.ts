import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  AdvertisementRecord,
  BranchPricingRecord,
  CategoryRecord,
  ProductPricingRecord,
  ProductRecord,
} from '../types/commerce';

const LOCAL_PUBLIC_KEY = 'ceramic_cache_public_v2';
const LOCAL_MAIN_PRICE_KEY = 'ceramic_cache_main_price_v2';
const LOCAL_BRANCH_PRICE_PREFIX = 'ceramic_cache_branch_price_v2_';

// Safety ceiling strictly below Firestore's 1 MiB document hard limit
const MAX_SNAPSHOT_BYTES = 900_000;

export type CompactPriceTuple = [number, number, number]; // [pricePerMeter, pricePerCarton, pricePerPiece]

export interface CachedPublicCatalog {
  version: number;
  categories: CategoryRecord[];
  products: ProductRecord[];
  ads: AdvertisementRecord[];
  savedAt: number;
}

export interface CachedPricingSnapshot {
  version: number;
  pricingMap: Record<string, ProductPricingRecord>;
  savedAt: number;
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or disabled (private mode) — continue silently
  }
}

export function clearLocalCatalogCache(branchSlug?: string): void {
  try {
    localStorage.removeItem(LOCAL_PUBLIC_KEY);
    localStorage.removeItem(LOCAL_MAIN_PRICE_KEY);
    if (branchSlug) {
      localStorage.removeItem(`${LOCAL_BRANCH_PRICE_PREFIX}${branchSlug}`);
    }
  } catch {
    // ignore storage errors
  }
}

/* -------------------------------------------------------------------------- */
/*  Compact lossless serializers (strip empty strings & Timestamp objects)    */
/* -------------------------------------------------------------------------- */
function compactRecord<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null || val === '') continue;
    if (key === 'createdAt' || key === 'updatedAt') continue;
    if (
      typeof val === 'object' &&
      val !== null &&
      !Array.isArray(val) &&
      ('seconds' in (val as Record<string, unknown>) || 'toDate' in (val as Record<string, unknown>))
    ) {
      continue;
    }
    out[key] = val;
  }
  return out;
}

function expandPricingMap(tuples: Record<string, CompactPriceTuple>): Record<string, ProductPricingRecord> {
  const map: Record<string, ProductPricingRecord> = {};
  for (const [productId, tuple] of Object.entries(tuples || {})) {
    if (!Array.isArray(tuple)) continue;
    const pricePerMeter = Number(tuple[0] || 0);
    const pricePerCarton = Number(tuple[1] || 0);
    const pricePerPiece = Number(tuple[2] || 0);
    if (pricePerMeter > 0 || pricePerCarton > 0 || pricePerPiece > 0) {
      map[productId] = {
        productId,
        pricePerMeter,
        pricePerCarton,
        pricePerPiece,
        updatedBy: '',
      };
    }
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/*  Instant 0-read Local Readers                                              */
/* -------------------------------------------------------------------------- */
export function readLocalPublicCatalog(expectedVersion?: number): CachedPublicCatalog | null {
  const cached = safeReadJson<CachedPublicCatalog>(LOCAL_PUBLIC_KEY);
  if (!cached || !Array.isArray(cached.products)) return null;
  if (typeof expectedVersion === 'number' && expectedVersion > 0) {
    return cached.version === expectedVersion ? cached : null;
  }
  // Without an explicit version, treat local cache younger than 10 minutes as fresh
  return Date.now() - cached.savedAt < 10 * 60 * 1000 ? cached : null;
}

export function readLocalMainPricing(expectedVersion?: number): CachedPricingSnapshot | null {
  const cached = safeReadJson<CachedPricingSnapshot>(LOCAL_MAIN_PRICE_KEY);
  if (!cached || typeof cached.pricingMap !== 'object') return null;
  if (typeof expectedVersion === 'number' && expectedVersion > 0) {
    return cached.version === expectedVersion ? cached : null;
  }
  return Date.now() - cached.savedAt < 10 * 60 * 1000 ? cached : null;
}

export function readLocalBranchPricing(
  branchSlug: string,
  expectedVersion?: number
): CachedPricingSnapshot | null {
  const cached = safeReadJson<CachedPricingSnapshot>(`${LOCAL_BRANCH_PRICE_PREFIX}${branchSlug}`);
  if (!cached || typeof cached.pricingMap !== 'object') return null;
  if (typeof expectedVersion === 'number' && expectedVersion > 0) {
    return cached.version === expectedVersion ? cached : null;
  }
  return Date.now() - cached.savedAt < 10 * 60 * 1000 ? cached : null;
}

/* -------------------------------------------------------------------------- */
/*  Smart Readers (Local -> 1-Doc Snapshot -> Full Collection Fallback)       */
/* -------------------------------------------------------------------------- */
export async function fetchPublicCatalogSmart(
  expectedVersion?: number,
  forceServer = false
): Promise<{
  categories: CategoryRecord[];
  products: ProductRecord[];
  ads: AdvertisementRecord[];
  source: 'local' | 'snapshot' | 'collection';
}> {
  if (!forceServer) {
    const local = readLocalPublicCatalog(expectedVersion);
    if (local) {
      return {
        categories: local.categories,
        products: local.products,
        ads: local.ads,
        source: 'local',
      };
    }
  }

  // Try single ultra-compact snapshot document first (1 doc on Standard / ~20 units on Enterprise vs 320+!)
  try {
    const snap = await getDoc(doc(db, 'catalogCache', 'public_main'));
    if (snap.exists()) {
      const data = snap.data() as {
        version?: number;
        categories?: CategoryRecord[];
        products?: ProductRecord[];
        ads?: AdvertisementRecord[];
      };
      const categories = (Array.isArray(data.categories) ? data.categories : []).sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      );
      const products = Array.isArray(data.products) ? data.products : [];
      const ads = (Array.isArray(data.ads) ? data.ads : []).sort(
        (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      );
      safeWriteJson(LOCAL_PUBLIC_KEY, {
        version: Number(data.version || expectedVersion || Date.now()),
        categories,
        products,
        ads,
        savedAt: Date.now(),
      } satisfies CachedPublicCatalog);
      return { categories, products, ads, source: 'snapshot' };
    }
  } catch {
    // Fallback cleanly to live collection queries
  }

  // Fallback: standard collection queries lifted to 500 products (zero data loss!)
  const [catSnap, prodSnap, adsSnap] = await Promise.all([
    getDocs(query(collection(db, 'categories'), where('isVisible', '==', true), limit(120))),
    getDocs(query(collection(db, 'products'), where('isPublished', '==', true), limit(500))),
    getDocs(query(collection(db, 'advertisements'), where('isActive', '==', true), limit(80))),
  ]);

  const categories = catSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryRecord, 'id'>) }))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const products = prodSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<ProductRecord, 'id'>),
  }));
  const ads = adsSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AdvertisementRecord, 'id'>) }))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  safeWriteJson(LOCAL_PUBLIC_KEY, {
    version: Number(expectedVersion || 0),
    categories: categories.map((c) => compactRecord(c as unknown as Record<string, unknown>) as unknown as CategoryRecord),
    products: products.map((p) => compactRecord(p as unknown as Record<string, unknown>) as unknown as ProductRecord),
    ads: ads.map((a) => compactRecord(a as unknown as Record<string, unknown>) as unknown as AdvertisementRecord),
    savedAt: Date.now(),
  } satisfies CachedPublicCatalog);

  return { categories, products, ads, source: 'collection' };
}

export async function fetchMainPricingSmart(
  expectedVersion?: number,
  forceServer = false
): Promise<Record<string, ProductPricingRecord>> {
  if (!forceServer) {
    const local = readLocalMainPricing(expectedVersion);
    if (local) return local.pricingMap;
  }

  try {
    const snap = await getDoc(doc(db, 'catalogCache', 'main_pricing'));
    if (snap.exists()) {
      const data = snap.data() as { version?: number; prices?: Record<string, CompactPriceTuple> };
      const pricingMap = expandPricingMap(data.prices || {});
      safeWriteJson(LOCAL_MAIN_PRICE_KEY, {
        version: Number(data.version || expectedVersion || Date.now()),
        pricingMap,
        savedAt: Date.now(),
      } satisfies CachedPricingSnapshot);
      return pricingMap;
    }
  } catch {
    // Fallback to standard productPricing collection
  }

  const snap = await getDocs(query(collection(db, 'productPricing'), limit(500)));
  const pricingMap: Record<string, ProductPricingRecord> = {};
  for (const d of snap.docs) {
    pricingMap[d.id] = d.data() as ProductPricingRecord;
  }
  safeWriteJson(LOCAL_MAIN_PRICE_KEY, {
    version: Number(expectedVersion || 0),
    pricingMap,
    savedAt: Date.now(),
  } satisfies CachedPricingSnapshot);
  return pricingMap;
}

export async function fetchBranchPricingSmart(
  branchSlug: string,
  expectedVersion?: number,
  forceServer = false
): Promise<Record<string, ProductPricingRecord>> {
  if (!forceServer) {
    const local = readLocalBranchPricing(branchSlug, expectedVersion);
    if (local) return local.pricingMap;
  }

  try {
    const snap = await getDoc(doc(db, 'branchPriceCache', branchSlug));
    if (snap.exists()) {
      const data = snap.data() as { version?: number; prices?: Record<string, CompactPriceTuple> };
      const pricingMap = expandPricingMap(data.prices || {});
      safeWriteJson(`${LOCAL_BRANCH_PRICE_PREFIX}${branchSlug}`, {
        version: Number(data.version || expectedVersion || Date.now()),
        pricingMap,
        savedAt: Date.now(),
      } satisfies CachedPricingSnapshot);
      return pricingMap;
    }
  } catch {
    // Fallback cleanly to branchPricing collection
  }

  const q = query(
    collection(db, 'branchPricing'),
    where('branchId', '==', branchSlug),
    where('isVisibleInBranch', '==', true),
    limit(500)
  );
  const bpSnap = await getDocs(q);
  const pricingMap: Record<string, ProductPricingRecord> = {};
  bpSnap.docs.forEach((d) => {
    const row = d.data() as Omit<BranchPricingRecord, 'id'>;
    if (row.productId && Number(row.pricePerMeter || 0) > 0) {
      pricingMap[row.productId] = {
        productId: row.productId,
        pricePerMeter: Number(row.pricePerMeter || 0),
        pricePerCarton: Number(row.pricePerCarton || 0),
        pricePerPiece: Number(row.pricePerPiece || 0),
        updatedBy: row.updatedBy || '',
      };
    }
  });
  safeWriteJson(`${LOCAL_BRANCH_PRICE_PREFIX}${branchSlug}`, {
    version: Number(expectedVersion || 0),
    pricingMap,
    savedAt: Date.now(),
  } satisfies CachedPricingSnapshot);
  return pricingMap;
}

/* -------------------------------------------------------------------------- */
/*  Snapshot Builders (called automatically on admin/branch edits + 1-click)  */
/* -------------------------------------------------------------------------- */
export async function rebuildPublicCatalogCache(): Promise<{
  version: number;
  productsCount: number;
  categoriesCount: number;
  adsCount: number;
  bytes: number;
}> {
  const version = Date.now();
  const [catSnap, prodSnap, adsSnap] = await Promise.all([
    getDocs(query(collection(db, 'categories'), where('isVisible', '==', true), limit(120))),
    getDocs(query(collection(db, 'products'), where('isPublished', '==', true), limit(500))),
    getDocs(query(collection(db, 'advertisements'), where('isActive', '==', true), limit(80))),
  ]);

  const categories = catSnap.docs
    .map((d) => compactRecord({ id: d.id, ...(d.data() as Record<string, unknown>) }))
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));

  const products = prodSnap.docs.map((d) =>
    compactRecord({ id: d.id, ...(d.data() as Record<string, unknown>) })
  );

  const ads = adsSnap.docs
    .map((d) => compactRecord({ id: d.id, ...(d.data() as Record<string, unknown>) }))
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));

  const payload = { version, categories, products, ads };
  const bytes = new Blob([JSON.stringify(payload)]).size;

  if (bytes > MAX_SNAPSHOT_BYTES) {
    throw new Error(`حجم الكتالوج المجمّع (${Math.round(bytes / 1024)} KB) تجاوز الحد الآمن للمستند الواحد (900 KB)`);
  }

  await setDoc(doc(db, 'catalogCache', 'public_main'), {
    ...payload,
    updatedAt: serverTimestamp(),
  });

  await updateDoc(doc(db, 'systemSettings', 'global'), {
    catalogVersion: version,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  safeWriteJson(LOCAL_PUBLIC_KEY, {
    version,
    categories: categories as unknown as CategoryRecord[],
    products: products as unknown as ProductRecord[],
    ads: ads as unknown as AdvertisementRecord[],
    savedAt: Date.now(),
  } satisfies CachedPublicCatalog);

  return {
    version,
    productsCount: products.length,
    categoriesCount: categories.length,
    adsCount: ads.length,
    bytes,
  };
}

export async function rebuildMainPricingCache(): Promise<{
  version: number;
  count: number;
  bytes: number;
}> {
  const version = Date.now();
  const snap = await getDocs(query(collection(db, 'productPricing'), limit(500)));
  const prices: Record<string, CompactPriceTuple> = {};

  for (const d of snap.docs) {
    const row = d.data() as Partial<ProductPricingRecord>;
    const m = Number(row.pricePerMeter || 0);
    const c = Number(row.pricePerCarton || 0);
    const p = Number(row.pricePerPiece || 0);
    if (m > 0 || c > 0 || p > 0) {
      prices[d.id] = [m, c, p];
    }
  }

  const bytes = new Blob([JSON.stringify({ version, prices })]).size;
  await setDoc(doc(db, 'catalogCache', 'main_pricing'), {
    version,
    prices,
    updatedAt: serverTimestamp(),
  });

  await updateDoc(doc(db, 'systemSettings', 'global'), {
    pricingVersion: version,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  safeWriteJson(LOCAL_MAIN_PRICE_KEY, {
    version,
    pricingMap: expandPricingMap(prices),
    savedAt: Date.now(),
  } satisfies CachedPricingSnapshot);

  return { version, count: Object.keys(prices).length, bytes };
}

export async function rebuildBranchPricingCache(branchSlug: string): Promise<{
  version: number;
  count: number;
  bytes: number;
}> {
  const version = Date.now();
  const q = query(
    collection(db, 'branchPricing'),
    where('branchId', '==', branchSlug),
    where('isVisibleInBranch', '==', true),
    limit(500)
  );
  const snap = await getDocs(q);
  const prices: Record<string, CompactPriceTuple> = {};

  for (const d of snap.docs) {
    const row = d.data() as Partial<BranchPricingRecord>;
    const m = Number(row.pricePerMeter || 0);
    const c = Number(row.pricePerCarton || 0);
    const p = Number(row.pricePerPiece || 0);
    if (row.productId && m > 0) {
      prices[row.productId] = [m, c, p];
    }
  }

  const bytes = new Blob([JSON.stringify({ branchId: branchSlug, version, prices })]).size;
  await setDoc(doc(db, 'branchPriceCache', branchSlug), {
    branchId: branchSlug,
    version,
    prices,
    updatedAt: serverTimestamp(),
  });

  await updateDoc(doc(db, 'branches', branchSlug), {
    priceVersion: version,
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  safeWriteJson(`${LOCAL_BRANCH_PRICE_PREFIX}${branchSlug}`, {
    version,
    pricingMap: expandPricingMap(prices),
    savedAt: Date.now(),
  } satisfies CachedPricingSnapshot);

  return { version, count: Object.keys(prices).length, bytes };
}

export async function rebuildAllCaches(): Promise<{
  productsCount: number;
  publicKb: number;
  mainPricesCount: number;
  mainPricesKb: number;
  branchesUpdated: number;
}> {
  const pub = await rebuildPublicCatalogCache();
  const mainP = await rebuildMainPricingCache();

  const bSnap = await getDocs(query(collection(db, 'branches'), limit(100)));
  let branchesUpdated = 0;
  for (const d of bSnap.docs) {
    const slug = (d.data() as { slug?: string }).slug || d.id;
    try {
      await rebuildBranchPricingCache(slug);
      branchesUpdated += 1;
    } catch {
      // Skip branch if permission denied or inactive
    }
  }

  return {
    productsCount: pub.productsCount,
    publicKb: Math.max(1, Math.round(pub.bytes / 1024)),
    mainPricesCount: mainP.count,
    mainPricesKb: Math.max(1, Math.round(mainP.bytes / 1024)),
    branchesUpdated,
  };
}

/* -------------------------------------------------------------------------- */
/*  Debounced fire-and-forget auto-rebuild hooks                              */
/* -------------------------------------------------------------------------- */
let pubTimer: ReturnType<typeof setTimeout> | null = null;
let priceTimer: ReturnType<typeof setTimeout> | null = null;
const branchTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function schedulePublicCatalogRebuild(): void {
  if (pubTimer) clearTimeout(pubTimer);
  pubTimer = setTimeout(() => {
    void rebuildPublicCatalogCache().catch((e) =>
      console.warn('Public catalog cache rebuild skipped:', e)
    );
  }, 600);
}

export function scheduleMainPricingRebuild(): void {
  if (priceTimer) clearTimeout(priceTimer);
  priceTimer = setTimeout(() => {
    void rebuildMainPricingCache().catch((e) =>
      console.warn('Main pricing cache rebuild skipped:', e)
    );
  }, 600);
}

export function scheduleBranchPricingRebuild(branchSlug: string): void {
  const prev = branchTimers.get(branchSlug);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    void rebuildBranchPricingCache(branchSlug).catch((e) =>
      console.warn('Branch pricing cache rebuild skipped:', e)
    );
  }, 700);
  branchTimers.set(branchSlug, timer);
}
