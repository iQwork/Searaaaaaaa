import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import { db, DEFAULT_WHATSAPP_NUMBER } from '../firebase';
import {
  buildSearchIndex,
  idbGet,
  idbSet,
  onVisibilityResume,
  querySearchIndex,
  singleFlight,
} from '../services/browserComputeEngine';
import {
  fetchMainPricingSmart,
  fetchPublicCatalogSmart,
  readLocalMainPricing,
  readLocalPublicCatalog,
  scheduleMainPricingRebuild,
  schedulePublicCatalogRebuild,
} from '../services/catalogCacheService';
import { trackFirestoreOp, trackSavedReads } from '../services/firestoreQuotaTracker';
import type {
  AdvertisementRecord,
  CartItem,
  CategoryRecord,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
  SystemSettingsRecord,
} from '../types/commerce';
import { useAuth } from './AuthContext';

export const DEFAULT_SETTINGS: SystemSettingsRecord = {
  storeName: 'قصر السيراميك',
  storeTagline: 'مجموعات البورسلان الإيطالي والإسباني للمشاريع السكنية والمعمارية',
  description:
    'معرض متخصص في استيراد وتجهيز أرقى ألواح البورسلان والسيراميك المعماري بمقاسات كبيرة، مع منظومة تجهيز فوري وتوزيع للفروع في عموم العراق.',
  logoUrl: '',
  accentColor: '#1E1D1B',
  heroTitle: 'مجموعات البورسلان الإيطالي والإسباني',
  heroSubtitle: 'ألواح معمارية بمقاسات كبيرة، تشطيبات مطفية ولامعة، وحاسبة دقيقة للمساحات والكارتونات.',
  heroImageUrl: '',
  heroCtaText: 'تصفح المجموعات',
  whatsappNumber: DEFAULT_WHATSAPP_NUMBER,
  phone: DEFAULT_WHATSAPP_NUMBER,
  address: 'بغداد — شارع السعدون',
  workingHours: 'يومياً من 9 صباحاً حتى 9 مساءً',
  mapUrl: '',
  instagramUrl: '',
  facebookUrl: '',
  currency: 'IQD',
  deliveryFee: 0,
  freeDeliveryThreshold: 0,
  taxPercent: 0,
  invoiceFooterNote: 'شكراً لتعاملكم مع قصر السيراميك — يُرجى فحص الكمية والمقاس عند الاستلام.',
  lowStockThreshold: 20,
  allowWhatsAppWhenPricesShown: true,
  deliveryPolicy: 'تجهيز وشحن لكافة المحافظات العراقية خلال 24 إلى 72 ساعة.',
  returnPolicy: 'إرجاع الكارتونات السليمة وغير المفتوحة خلال 7 أيام.',
  exchangePolicy: 'الاستبدال متاح بنفس الدفعة المتوفرة خلال 14 يوماً.',
  showMainStorePrices: false,
  showProducts: true,
  adsEnabled: true,
  roomVisualizerEnabled: true,
  ordersEnabled: true,
};

function detectIsBranchRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname || '';
  const hash = window.location.hash || '';
  const search = window.location.search || '';
  if (/\/b\/[^/]+/.test(path)) return true;
  if (/^#\/b\/[^/]+/.test(hash)) return true;
  if (search.includes('branch=')) return true;
  if (hash.includes('branch=')) return true;
  return false;
}

interface StoreContextValue {
  settings: SystemSettingsRecord;
  categories: CategoryRecord[];
  products: ProductRecord[];
  pricingMap: Record<string, ProductPricingRecord>;
  ads: AdvertisementRecord[];
  loading: boolean;
  error: string | null;
  cart: CartItem[];
  addToCart: (product: ProductRecord, saleUnit: SaleUnit, quantity: number) => void;
  updateCartQty: (productId: string, saleUnit: SaleUnit, quantity: number) => void;
  removeFromCart: (productId: string, saleUnit: SaleUnit) => void;
  clearCart: () => void;
  refreshCatalog: () => Promise<void>;
  searchProducts: (rawQuery: string) => ProductRecord[];
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { authReady, role } = useAuth();
  const [settings, setSettings] = useState<SystemSettingsRecord>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // Instant 0ms hydration from local browser snapshot before network completes
  const initialLocal = readLocalPublicCatalog();
  const initialLocalPricing = detectIsBranchRoute() ? null : readLocalMainPricing();

  const [categories, setCategories] = useState<CategoryRecord[]>(initialLocal?.categories || []);
  const [products, setProducts] = useState<ProductRecord[]>(initialLocal?.products || []);
  const [pricingMap, setPricingMap] = useState<Record<string, ProductPricingRecord>>(
    initialLocalPricing?.pricingMap || {}
  );
  const [ads, setAds] = useState<AdvertisementRecord[]>(initialLocal?.ads || []);
  const [loading, setLoading] = useState(!initialLocal);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [subVersion, setSubVersion] = useState(0);
  const [isBranchUrl, setIsBranchUrl] = useState<boolean>(() => detectIsBranchRoute());

  const pricingReadyRef = useRef(false);
  const autoCacheInitRef = useRef(false);
  const isPrivileged = role === 'root_owner' || role === 'main_admin';

  // Track SPA route changes so branch links skip loading main store pricing
  useEffect(() => {
    const syncRoute = () => setIsBranchUrl(detectIsBranchRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  // Keep global document accent variable live across every page without refresh
  useEffect(() => {
    const accent =
      settings.accentColor && /^#[0-9a-fA-F]{6}$/.test(settings.accentColor.trim())
        ? settings.accentColor.trim()
        : '#1E1D1B';
    document.documentElement.style.setProperty('--store-accent', accent);
    if (settings.storeName) {
      document.title = `${settings.storeName} — منظومة تجارة السيراميك والبورسلان`;
    }
  }, [settings.accentColor, settings.storeName]);

  // 1) systemSettings/global:
  //    - Privileged admins/owners: live single-doc listener for instant toggles.
  //    - Public visitors: smart cached 1-time getDoc (3 min TTL + visibility resume) to eliminate thousands of persistent listeners!
  useEffect(() => {
    if (!authReady) return;
    setError(null);

    if (isPrivileged) {
      const unsubSettings = onSnapshot(
        doc(db, 'systemSettings', 'global'),
        (snap) => {
          trackFirestoreOp('listeners', 'systemSettings', 1);
          trackFirestoreOp('reads', 'systemSettings', 1);
          if (snap.exists()) {
            const next = {
              ...DEFAULT_SETTINGS,
              ...(snap.data() as SystemSettingsRecord),
            };
            setSettings(next);
            void idbSet('system_settings_global_v1', next);
          } else {
            setSettings(DEFAULT_SETTINGS);
          }
          setSettingsLoaded(true);
          setLoading(false);
        },
        () => {
          setSettings(DEFAULT_SETTINGS);
          setSettingsLoaded(true);
          setLoading(false);
        }
      );
      return () => unsubSettings();
    }

    let cancelled = false;
    const SETTINGS_CACHE_KEY = 'system_settings_global_v1';
    const SETTINGS_TTL_MS = 3 * 60 * 1000;

    const loadPublicSettings = async (force = false) => {
      try {
        if (!force) {
          const cached = await idbGet<SystemSettingsRecord>(SETTINGS_CACHE_KEY, {
            maxAgeMs: SETTINGS_TTL_MS,
          });
          if (cached) {
            trackSavedReads(1);
            if (!cancelled) {
              setSettings({ ...DEFAULT_SETTINGS, ...cached });
              setSettingsLoaded(true);
              setLoading(false);
            }
            return;
          }
        }
        const fetched = await singleFlight(SETTINGS_CACHE_KEY, async () => {
          const snap = await getDoc(doc(db, 'systemSettings', 'global'));
          trackFirestoreOp('reads', 'systemSettings', 1);
          if (snap.exists()) {
            const merged = {
              ...DEFAULT_SETTINGS,
              ...(snap.data() as SystemSettingsRecord),
            };
            await idbSet(SETTINGS_CACHE_KEY, merged);
            return merged;
          }
          return DEFAULT_SETTINGS;
        });
        if (!cancelled) {
          setSettings(fetched);
          setSettingsLoaded(true);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setSettings(DEFAULT_SETTINGS);
          setSettingsLoaded(true);
          setLoading(false);
        }
      }
    };

    void loadPublicSettings(subVersion > 0);
    const unsubVis = onVisibilityResume(() => {
      void loadPublicSettings(false);
    });
    return () => {
      cancelled = true;
      unsubVis();
    };
  }, [authReady, isPrivileged, subVersion]);

  // 2) Catalog loading:
  //    - Admins/Owners: live listeners (limit 500) to see drafts immediately
  //    - Public visitors (main store + all 20+ sales links): Smart Versioned Snapshot + localStorage (0 reads on repeat visits!)
  useEffect(() => {
    if (!authReady) return;

    if (isPrivileged) {
      const unsubCats = onSnapshot(
        query(collection(db, 'categories'), limit(120)),
        (snap) => {
          trackFirestoreOp('listeners', 'categories', 1);
          trackFirestoreOp('reads', 'categories', Math.max(1, snap.docChanges().length));
          const cats = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryRecord, 'id'>) }))
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
          setCategories(cats);
        },
        (err) => setError(err.message)
      );

      const unsubProds = onSnapshot(
        query(collection(db, 'products'), limit(500)),
        (snap) => {
          trackFirestoreOp('listeners', 'products', 1);
          trackFirestoreOp('reads', 'products', Math.max(1, snap.docChanges().length));
          setProducts(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<ProductRecord, 'id'>),
            }))
          );
        },
        (err) => setError(err.message)
      );

      const unsubAds = onSnapshot(
        query(collection(db, 'advertisements'), limit(80)),
        (snap) => {
          trackFirestoreOp('listeners', 'advertisements', 1);
          trackFirestoreOp('reads', 'advertisements', Math.max(1, snap.docChanges().length));
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<AdvertisementRecord, 'id'>) }))
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
          setAds(list);
        },
        () => setAds([])
      );

      return () => {
        unsubCats();
        unsubProds();
        unsubAds();
      };
    }

    if (!settingsLoaded) return;

    let cancelled = false;
    void fetchPublicCatalogSmart(settings.catalogVersion, subVersion > 0)
      .then((res) => {
        if (cancelled) return;
        setCategories(res.categories);
        setProducts(res.products);
        setAds(res.ads);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, isPrivileged, settingsLoaded, settings.catalogVersion, subVersion]);

  // 3) Main-store pricing:
  //    - SKIPPED completely on branch/sales-point links (/b/:slug) to save 100% of main pricing reads!
  //    - Admins: live listener (limit 500)
  //    - Public main-store visitors: 1 tiny tuple snapshot doc (~7-9 KB) + localStorage version cache!
  useEffect(() => {
    if (!authReady) return;
    if (!isPrivileged && isBranchUrl) {
      setPricingMap({});
      pricingReadyRef.current = false;
      return;
    }

    const canReadPricing = isPrivileged || settings.showMainStorePrices;
    if (!canReadPricing) {
      setPricingMap({});
      setCart([]);
      pricingReadyRef.current = false;
      return;
    }

    if (isPrivileged) {
      const unsubPricing = onSnapshot(
        query(collection(db, 'productPricing'), limit(500)),
        (snap) => {
          trackFirestoreOp('listeners', 'productPricing', 1);
          trackFirestoreOp('reads', 'productPricing', Math.max(1, snap.docChanges().length));
          const map: Record<string, ProductPricingRecord> = {};
          for (const d of snap.docs) {
            map[d.id] = d.data() as ProductPricingRecord;
          }
          setPricingMap(map);
          pricingReadyRef.current = true;
        },
        () => {
          setPricingMap({});
        }
      );
      return () => unsubPricing();
    }

    if (!settingsLoaded) return;

    let cancelled = false;
    void fetchMainPricingSmart(settings.pricingVersion, subVersion > 0)
      .then((map) => {
        if (cancelled) return;
        setPricingMap(map);
        pricingReadyRef.current = true;
      })
      .catch(() => {
        if (cancelled) return;
        setPricingMap({});
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, isPrivileged, isBranchUrl, settingsLoaded, settings.showMainStorePrices, settings.pricingVersion, subVersion]);

  // Automatic silent cache acceleration (NO manual settings button required):
  // Once per privileged session, if compact snapshots haven't been built yet, build them automatically.
  useEffect(() => {
    if (!authReady || !settingsLoaded || !isPrivileged || autoCacheInitRef.current) return;
    if (products.length === 0) return;
    const missingPub = !settings.catalogVersion;
    const missingPrice = !settings.pricingVersion;
    if (missingPub || missingPrice) {
      autoCacheInitRef.current = true;
      if (missingPub) schedulePublicCatalogRebuild();
      if (missingPrice) scheduleMainPricingRebuild();
    }
  }, [authReady, settingsLoaded, isPrivileged, products.length, settings.catalogVersion, settings.pricingVersion]);

  // Keep cart item prices synchronized with live pricing updates
  useEffect(() => {
    if (!settings.showMainStorePrices) return;
    setCart((prev) =>
      prev.length === 0
        ? prev
        : prev.map((item) => ({
            ...item,
            pricing: pricingMap[item.product.id] ?? item.pricing,
          }))
    );
  }, [pricingMap, settings.showMainStorePrices]);

  const refreshCatalog = useCallback(async () => {
    setSubVersion((v) => v + 1);
  }, []);

  const addToCart = useCallback(
    (product: ProductRecord, saleUnit: SaleUnit, quantity: number) => {
      if (!settings.showMainStorePrices) return;
      const pricing = pricingMap[product.id] ?? null;
      setCart((prev) => {
        const idx = prev.findIndex((i) => i.product.id === product.id && i.saleUnit === saleUnit);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + quantity, pricing };
          return copy;
        }
        return [...prev, { product, pricing, saleUnit, quantity }];
      });
    },
    [pricingMap, settings.showMainStorePrices]
  );

  const updateCartQty = useCallback((productId: string, saleUnit: SaleUnit, quantity: number) => {
    if (quantity <= 0) {
      setCart((prev) => prev.filter((i) => !(i.product.id === productId && i.saleUnit === saleUnit)));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.product.id === productId && i.saleUnit === saleUnit ? { ...i, quantity } : i
      )
    );
  }, []);

  const removeFromCart = useCallback((productId: string, saleUnit: SaleUnit) => {
    setCart((prev) => prev.filter((i) => !(i.product.id === productId && i.saleUnit === saleUnit)));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  // Pre-indexed Arabic normalized product search (<0.5ms over 1000+ products)
  const productSearchIndex = useMemo(
    () =>
      buildSearchIndex(products, (p) => [
        p.name,
        p.sku,
        p.barcode,
        p.brand,
        p.origin,
        p.dimensions,
        p.color,
        p.finish,
        p.design,
        p.usage,
      ]),
    [products]
  );

  const searchProducts = useCallback(
    (rawQuery: string) => querySearchIndex(productSearchIndex, rawQuery),
    [productSearchIndex]
  );

  return (
    <StoreContext.Provider
      value={{
        settings,
        categories,
        products,
        pricingMap,
        ads,
        loading,
        error,
        cart,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
        refreshCatalog,
        searchProducts,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
