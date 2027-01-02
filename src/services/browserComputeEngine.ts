/* -------------------------------------------------------------------------- */
/*  High-Speed Browser Compute & Zero-Read Persistence Engine                 */
/*  - IndexedDB async cache (hundreds of MB, non-blocking vs 5MB localStorage)*/
/*  - Single-flight request deduplication (prevents duplicate parallel reads) */
/*  - Pre-indexed Arabic normalized search engine (<0.5ms over 1000+ items)   */
/*  - Tab visibility helper (saves real-time reads & battery in background)   */
/* -------------------------------------------------------------------------- */

const IDB_NAME = 'ceramic_palace_engine_v1';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;

interface Envelope<T> {
  value: T;
  savedAt: number;
  version?: number;
}

/* ----------------------------- IndexedDB Core ----------------------------- */
let idbPromise: Promise<IDBDatabase | null> | null = null;
const memoryHotCache = new Map<string, Envelope<unknown>>();

function openEngineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

export async function idbGet<T>(
  key: string,
  options?: { maxAgeMs?: number; expectedVersion?: number }
): Promise<T | null> {
  const now = Date.now();

  // 1) Hot L1 RAM hit (instant, 0ms)
  const mem = memoryHotCache.get(key) as Envelope<T> | undefined;
  if (mem) {
    if (isEnvelopeValid(mem, now, options)) {
      return mem.value;
    }
  }

  // 2) L2 IndexedDB async structured clone hit
  const db = await openEngineDb();
  if (!db) return null;
  try {
    const env = await new Promise<Envelope<T> | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as Envelope<T> | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
    if (!env) return null;
    if (!isEnvelopeValid(env, now, options)) return null;
    memoryHotCache.set(key, env as Envelope<unknown>);
    return env.value;
  } catch {
    return null;
  }
}

export async function idbSet<T>(key: string, value: T, version?: number): Promise<void> {
  const env: Envelope<T> = { value, savedAt: Date.now(), version };
  memoryHotCache.set(key, env as Envelope<unknown>);
  const db = await openEngineDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(env, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore storage quota errors gracefully
  }
}

export async function idbDelete(key: string): Promise<void> {
  memoryHotCache.delete(key);
  const db = await openEngineDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

function isEnvelopeValid<T>(
  env: Envelope<T>,
  now: number,
  options?: { maxAgeMs?: number; expectedVersion?: number }
): boolean {
  if (typeof options?.expectedVersion === 'number' && options.expectedVersion > 0) {
    if (env.version !== options.expectedVersion) return false;
  }
  if (typeof options?.maxAgeMs === 'number' && options.maxAgeMs >= 0) {
    if (now - env.savedAt > options.maxAgeMs) return false;
  }
  return true;
}

/* --------------------- Single-Flight Deduplication ------------------------ */
const inFlightMap = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const existing = inFlightMap.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = factory().finally(() => {
    inFlightMap.delete(key);
  });
  inFlightMap.set(key, p);
  return p;
}

/* --------------------- Ultra-Fast Arabic Search Index --------------------- */
export function normalizeArabicText(raw: string): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // strip diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[×xX*]/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface SearchIndexEntry<T> {
  item: T;
  haystack: string;
  compact: string;
}

export function buildSearchIndex<T>(
  items: T[],
  extractFields: (item: T) => (string | number | undefined | null)[]
): SearchIndexEntry<T>[] {
  const out: SearchIndexEntry<T>[] = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const parts = extractFields(item);
    let joined = '';
    for (let j = 0; j < parts.length; j++) {
      const p = parts[j];
      if (p !== undefined && p !== null && p !== '') {
        joined += ` ${String(p)}`;
      }
    }
    const haystack = normalizeArabicText(joined);
    out[i] = {
      item,
      haystack,
      compact: haystack.replace(/\s+/g, ''),
    };
  }
  return out;
}

export function querySearchIndex<T>(
  index: SearchIndexEntry<T>[],
  rawQuery: string
): T[] {
  const norm = normalizeArabicText(rawQuery);
  if (!norm) return index.map((e) => e.item);
  const tokens = norm.split(' ').filter(Boolean);
  const compactQuery = norm.replace(/\s+/g, '');
  const result: T[] = [];
  for (let i = 0; i < index.length; i++) {
    const entry = index[i];
    if (entry.compact.includes(compactQuery)) {
      result.push(entry.item);
      continue;
    }
    let allMatch = true;
    for (let t = 0; t < tokens.length; t++) {
      if (!entry.haystack.includes(tokens[t])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) result.push(entry.item);
  }
  return result;
}

/* --------------------- Visibility & Battery Awareness --------------------- */
export function isDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

export function onVisibilityResume(callback: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const handler = () => {
    if (document.visibilityState === 'visible') {
      callback();
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}

/* --------------------- Idle Scheduler Helper ------------------------------ */
export function runWhenIdle(fn: () => void, timeoutMs = 1500): void {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(fn, { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, 60);
  }
}

/* --------------------- Memory Hot Cache Helpers --------------------------- */
export function clearEngineMemoryCache(prefix?: string): void {
  if (!prefix) {
    memoryHotCache.clear();
    return;
  }
  for (const key of Array.from(memoryHotCache.keys())) {
    if (key.startsWith(prefix)) memoryHotCache.delete(key);
  }
}
