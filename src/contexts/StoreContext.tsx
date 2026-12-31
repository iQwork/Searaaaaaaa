import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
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
  whatsappNumber: DEFAULT_WHATSAPP_NUMBER,
  phone: DEFAULT_WHATSAPP_NUMBER,
  address: 'بغداد — شارع السعدون',
  mapUrl: '',
  instagramUrl: '',
  facebookUrl: '',
  currency: 'IQD',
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

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // 1. Fetch global settings first (determines whether productPricing is allowed by rules)
      let resolvedSettings = DEFAULT_SETTINGS;
      try {
        const sSnap = await getDoc(doc(db, 'systemSettings', 'global'));
        if (sSnap.exists()) {
          resolvedSettings = {
            ...DEFAULT_SETTINGS,
            ...(sSnap.data() as SystemSettingsRecord),
          };
        }
      } catch {
        // Fallback to safe defaults before admin initializes settings
      }
      setSettings(resolvedSettings);

      // 2. Fetch visible categories (or all if admin/owner)
      const isPrivileged = role === 'root_owner' || role === 'main_admin';
      const catQ = isPrivileged
        ? query(collection(db, 'categories'), limit(60))
        : query(collection(db, 'categories'), where('isVisible', '==', true), limit(60));
      const catSnap = await getDocs(catQ);
      const cats = catSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<CategoryRecord, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      setCategories(cats);

      // 3. Fetch published products (or all if admin/owner)
      const prodQ = isPrivileged
        ? query(collection(db, 'products'), limit(120))
        : query(collection(db, 'products'), where('isPublished', '==', true), limit(120));
      const prodSnap = await getDocs(prodQ);
      const prods = prodSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ProductRecord, 'id'>),
      }));
      setProducts(prods);

      // 4. Fetch ads
      const adsQ = isPrivileged
        ? query(collection(db, 'advertisements'), limit(40))
        : query(collection(db, 'advertisements'), where('isActive', '==', true), limit(40));
      const adsSnap = await getDocs(adsQ);
      const adList = adsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AdvertisementRecord, 'id'>) }))
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      setAds(adList);

      // 5. Fetch productPricing ONLY if privileged OR main store prices are globally visible
      // Server-side rules enforce this even if client attempts otherwise.
      if (isPrivileged || resolvedSettings.showMainStorePrices) {
        try {
          const priceSnap = await getDocs(query(collection(db, 'productPricing'), limit(120)));
          const map: Record<string, ProductPricingRecord> = {};
          for (const d of priceSnap.docs) {
            map[d.id] = d.data() as ProductPricingRecord;
          }
          setPricingMap(map);
        } catch {
          setPricingMap({});
        }
      } else {
        setPricingMap({});
        setCart([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات المعرض حالياً.');
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    if (!authReady) return;
    void loadCatalog();
  }, [authReady, loadCatalog]);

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
        refreshCatalog: loadCatalog,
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
