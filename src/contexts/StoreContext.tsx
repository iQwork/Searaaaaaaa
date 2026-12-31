import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { db, DEFAULT_WHATSAPP_NUMBER } from '../firebase';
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
  ordersEnabled: true,
};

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
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { authReady, role } = useAuth();
  const [settings, setSettings] = useState<SystemSettingsRecord>(DEFAULT_SETTINGS);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [pricingMap, setPricingMap] = useState<Record<string, ProductPricingRecord>>({});
  const [ads, setAds] = useState<AdvertisementRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [subVersion, setSubVersion] = useState(0);

  const pricingReadyRef = useRef(false);
  const isPrivileged = role === 'root_owner' || role === 'main_admin';

  // Keep global document accent variable live across every page without refresh
  useEffect(() => {
    const accent = settings.accentColor && /^#[0-9a-fA-F]{6}$/.test(settings.accentColor.trim())
      ? settings.accentColor.trim()
      : '#1E1D1B';
    document.documentElement.style.setProperty('--store-accent', accent);
    if (settings.storeName) {
      document.title = `${settings.storeName} — منظومة تجارة السيراميك والبورسلان`;
    }
  }, [settings.accentColor, settings.storeName]);

  // Real-time listener for systemSettings/global (zero refresh propagation!)
  useEffect(() => {
    if (!authReady) return;
    setError(null);
    const unsubSettings = onSnapshot(
      doc(db, 'systemSettings', 'global'),
      (snap) => {
        if (snap.exists()) {
          setSettings({
            ...DEFAULT_SETTINGS,
            ...(snap.data() as SystemSettingsRecord),
          });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
        setLoading(false);
      },
      () => {
        setSettings(DEFAULT_SETTINGS);
        setLoading(false);
      }
    );
    return () => unsubSettings();
  }, [authReady, subVersion]);

  // Real-time listeners for categories, products, and advertisements
  useEffect(() => {
    if (!authReady) return;

    const catQ = isPrivileged
      ? query(collection(db, 'categories'), limit(80))
      : query(collection(db, 'categories'), where('isVisible', '==', true), limit(80));
    const unsubCats = onSnapshot(
      catQ,
      (snap) => {
        const cats = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryRecord, 'id'>) }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        setCategories(cats);
      },
      (err) => setError(err.message)
    );

    const prodQ = isPrivileged
      ? query(collection(db, 'products'), limit(150))
      : query(collection(db, 'products'), where('isPublished', '==', true), limit(150));
    const unsubProds = onSnapshot(
      prodQ,
      (snap) => {
        setProducts(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ProductRecord, 'id'>),
          }))
        );
      },
      (err) => setError(err.message)
    );

    const adsQ = isPrivileged
      ? query(collection(db, 'advertisements'), limit(50))
      : query(collection(db, 'advertisements'), where('isActive', '==', true), limit(50));
    const unsubAds = onSnapshot(
      adsQ,
      (snap) => {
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
  }, [authReady, isPrivileged, subVersion]);

  // Real-time listener for productPricing — strictly subscribed ONLY when authorized or globally shown
  useEffect(() => {
    if (!authReady) return;
    const canReadPricing = isPrivileged || settings.showMainStorePrices;
    if (!canReadPricing) {
      setPricingMap({});
      setCart([]);
      pricingReadyRef.current = false;
      return;
    }

    const unsubPricing = onSnapshot(
      query(collection(db, 'productPricing'), limit(150)),
      (snap) => {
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
  }, [authReady, isPrivileged, settings.showMainStorePrices, subVersion]);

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
