import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  motion,
  MotionConfig,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  ArrowUpLeft,
  Check,
  ChevronDown,
  Clock,
  Eye,
  LayoutGrid,
  List,
  MapPin,
  MessageCircle,
  Phone,
  Search,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { fetchBranchPricingSmart } from '../../services/catalogCacheService';
import { useStore } from '../../contexts/StoreContext';
import type {
  AdvertisementRecord,
  BranchRecord,
  CartItem,
  ProductPricingRecord,
  ProductRecord,
  SaleUnit,
} from '../../types/commerce';
import {
  AVAILABILITY_LABELS,
  buildWhatsAppInquiryUrl,
  formatCurrencyAmount,
  sanitizeHexColor,
  sanitizeImageUrl,
  validateSafeHref,
} from '../../utils/ceramic';
import { SafeImage } from '../common/SafeImage';
import { ProductDetailModal } from './ProductDetailModal';
import { CartAndCheckoutDrawer } from './CartAndCheckoutDrawer';

interface StorefrontViewProps {
  branchSlug?: string | null;
  onNavigate: (path: string) => void;
}

const HERO_FALLBACK = '/src/assets/images/hero_ceramic_showroom_1798713917738.jpg';
const APPLE_EASE = [0.16, 1, 0.3, 1] as const;

const MARQUEE_HIGHLIGHTS = [
  'بورسلان إيطالي وإسباني',
  'ألواح معمارية بمقاسات كبيرة',
  'تجهيز فوري لجميع المحافظات',
  'حاسبة دقيقة للأمتار والكارتونات',
  'ضمان الجودة والمطابقة الهندسية',
  'تصاميم حجر طبيعي ومات فاخر',
];

function formatWhatsAppHref(rawNumber?: string): string {
  const digits = (rawNumber || '07737734961').replace(/\D/g, '');
  if (!digits) return 'https://wa.me/9647737734961';
  if (digits.startsWith('964')) return `https://wa.me/${digits}`;
  return `https://wa.me/964${digits.replace(/^0/, '')}`;
}

function AdBanner({ ad }: { ad: AdvertisementRecord }) {
  const safeHref = validateSafeHref(ad.linkUrl);
  const content = (
    <motion.div
      initial={{ opacity: 0, y: 24, scale: 0.985 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.16 }}
      transition={{ duration: 0.65, ease: APPLE_EASE }}
      className="group relative overflow-hidden rounded-2xl bg-[#151412] text-[#F7F6F3] shadow-lg"
    >
      <SafeImage
        src={ad.imageUrl}
        alt={ad.title}
        className="h-60 w-full object-cover opacity-80 transition duration-700 ease-out group-hover:scale-[1.06]"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-4 p-6 md:p-8">
        <div>
          <h3 className="font-display text-2xl font-bold md:text-3xl">{ad.title}</h3>
          {ad.description && (
            <p className="mt-1.5 max-w-xl text-sm text-[#E2DFD9]">{ad.description}</p>
          )}
        </div>
        {safeHref !== '#' && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#171717] transition group-hover:bg-[#FAF9F6]">
            استكشف العرض
            <ArrowUpLeft className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
    </motion.div>
  );

  if (safeHref !== '#') {
    return (
      <a href={safeHref} target="_blank" rel="noopener noreferrer" className="block">
        {content}
      </a>
    );
  }
  return content;
}

interface HeroSectionProps {
  imageSrc: string;
  alt: string;
  eyebrow: string;
  title: string;
  description?: string;
  ctaText: string;
  showPrices: boolean;
  onQuickAction: () => void;
}

function HeroSection({
  imageSrc,
  alt,
  eyebrow,
  title,
  description,
  ctaText,
  showPrices,
  onQuickAction,
}: HeroSectionProps) {
  const heroRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });

  const bgY = useTransform(scrollYProgress, [0, 1], ['0%', '18%']);
  const bgScale = useTransform(scrollYProgress, [0, 1], [1.04, 1.15]);
  const textY = useTransform(scrollYProgress, [0, 1], [0, -52]);
  const textOpacity = useTransform(scrollYProgress, [0, 0.85], [1, 0.18]);
  const cueOpacity = useTransform(scrollYProgress, [0, 0.35], [1, 0]);

  return (
    <section
      ref={heroRef}
      className="relative h-[78vh] min-h-[540px] max-h-[820px] overflow-hidden bg-[#11100E] text-[#FAF9F6]"
    >
      <motion.div
        style={{ y: bgY, scale: bgScale }}
        initial={{ opacity: 0.72 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1.05, ease: APPLE_EASE }}
        className="absolute inset-0 will-change-transform"
      >
        <SafeImage
          src={imageSrc}
          alt={alt}
          className="h-full w-full object-cover object-center opacity-85"
        />
      </motion.div>

      {/* Luminous architectural scrim + subtle warm radial depth */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#11100E]/92 via-[#11100E]/42 to-[#11100E]/20" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-[#11100E]/65 via-transparent to-transparent" />
      <div className="pointer-events-none absolute -top-24 left-1/4 h-96 w-96 rounded-full bg-[#C8A97E]/15 blur-3xl" />

      <motion.div
        style={{ y: textY, opacity: textOpacity }}
        className="relative z-10 mx-auto flex h-full max-w-7xl flex-col justify-end px-6 pb-16 will-change-transform sm:px-8 md:pb-24"
      >
        <motion.p
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.08, ease: APPLE_EASE }}
          className="flex items-center gap-2 text-xs font-medium tracking-wide text-[#E6DFD3]"
        >
          <Sparkles className="h-3.5 w-3.5 text-[#D8BC94]" />
          <span>{eyebrow}</span>
        </motion.p>

        <motion.h1
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.85, delay: 0.16, ease: APPLE_EASE }}
          className="mt-4 max-w-3xl font-display text-4xl font-bold leading-[1.12] text-white sm:text-5xl md:text-6xl lg:text-[4.5rem]"
        >
          {title}
        </motion.h1>

        {description && (
          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.28, ease: APPLE_EASE }}
            className="mt-4 max-w-xl text-sm leading-relaxed text-[#E5E0D7] md:text-base"
          >
            {description}
          </motion.p>
        )}

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.38, ease: APPLE_EASE }}
          className="mt-8 flex flex-wrap items-center gap-3.5"
        >
          <motion.a
            whileHover={{ y: -3, scale: 1.02 }}
            whileTap={{ scale: 0.96 }}
            href="#catalog"
            className="btn-shimmer group flex items-center gap-2 rounded-full bg-white px-7 py-3.5 text-sm font-semibold text-[#11100E] shadow-[0_14px_34px_-10px_rgba(255,255,255,0.45)] transition hover:bg-[#FAF9F6]"
          >
            {ctaText}
            <ArrowUpLeft className="h-4 w-4 transition-transform duration-300 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5" />
          </motion.a>
          <motion.button
            whileHover={{ y: -3, scale: 1.01 }}
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={onQuickAction}
            className="rounded-full border border-white/45 bg-white/10 px-6 py-3.5 text-sm font-medium text-white backdrop-blur-md transition hover:bg-white/20"
          >
            {showPrices ? 'استعراض السلة والطلب' : 'استفسار سريع عبر واتساب'}
          </motion.button>
        </motion.div>
      </motion.div>

      <motion.a
        href="#categories"
        style={{ opacity: cueOpacity }}
        aria-label="الانتقال إلى الأقسام"
        className="absolute bottom-6 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-1 text-white/75 transition hover:text-white md:flex"
      >
        <motion.span
          animate={{ y: [0, 6, 0] }}
          transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
        >
          <ChevronDown className="h-5 w-5" />
        </motion.span>
      </motion.a>
    </section>
  );
}

export function StorefrontView({ branchSlug, onNavigate }: StorefrontViewProps) {
  const {
    settings,
    categories,
    products,
    pricingMap,
    ads,
    loading,
    cart,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
  } = useStore();

  const [branch, setBranch] = useState<BranchRecord | null>(null);
  const [branchLoading, setBranchLoading] = useState(Boolean(branchSlug));
  const [branchNotFound, setBranchNotFound] = useState(false);
  const [branchPricingMap, setBranchPricingMap] = useState<Record<string, ProductPricingRecord>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [quickAddedId, setQuickAddedId] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductRecord | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [branchDraftItems, setBranchDraftItems] = useState<CartItem[]>([]);

  const { scrollYProgress } = useScroll();
  const progressScaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 28,
    restDelta: 0.001,
  });

  const isBranchMode = Boolean(branchSlug);
  const showPrices = isBranchMode
    ? branch?.hideAllPrices === false
    : settings.showMainStorePrices;
  const activePricingMap = isBranchMode ? branchPricingMap : pricingMap;
  const activeWhatsapp =
    isBranchMode && branch?.phone ? branch.phone : settings.whatsappNumber;

  // Real-time branch listener (zero refresh when branch settings/price visibility changes)
  useEffect(() => {
    if (!branchSlug) {
      setBranch(null);
      setBranchPricingMap({});
      setBranchLoading(false);
      setBranchNotFound(false);
      return;
    }

    setBranchLoading(true);
    setBranchNotFound(false);
    let visitLogged = false;

    const unsubBranch = onSnapshot(
      doc(db, 'branches', branchSlug),
      (snap) => {
        if (!snap.exists() || snap.data()?.isActive !== true) {
          setBranchNotFound(true);
          setBranch(null);
          setBranchPricingMap({});
          setBranchLoading(false);
          return;
        }
        const bData = { id: snap.id, ...(snap.data() as Omit<BranchRecord, 'id'>) };
        setBranch(bData);
        setBranchNotFound(false);
        setBranchLoading(false);

        if (!visitLogged) {
          visitLogged = true;
          const sessionKey = `visited_branch_${bData.slug}`;
          let alreadyLogged = false;
          try {
            alreadyLogged = sessionStorage.getItem(sessionKey) === '1';
          } catch {
            alreadyLogged = false;
          }
          if (!alreadyLogged) {
            try {
              sessionStorage.setItem(sessionKey, '1');
            } catch {
              // ignore storage errors
            }
            const visitId = `vis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            void setDoc(doc(db, 'branchVisits', visitId), {
              branchId: bData.slug,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      },
      () => {
        setBranchNotFound(true);
        setBranch(null);
        setBranchLoading(false);
      }
    );

    return () => unsubBranch();
  }, [branchSlug]);

  // Ultra-low-read branch pricing (1 tiny tuple doc + localStorage version cache, auto-refreshes when priceVersion bumps!)
  useEffect(() => {
    if (!branch || branch.hideAllPrices !== false) {
      setBranchPricingMap({});
      return;
    }

    let cancelled = false;
    void fetchBranchPricingSmart(branch.slug, branch.priceVersion)
      .then((nextMap) => {
        if (!cancelled) setBranchPricingMap(nextMap);
      })
      .catch(() => {
        if (!cancelled) setBranchPricingMap({});
      });

    return () => {
      cancelled = true;
    };
  }, [branch?.slug, branch?.hideAllPrices, branch?.priceVersion]);

  // Sync dynamic store accent color via CSS custom property
  useEffect(() => {
    const accent = sanitizeHexColor(settings.accentColor, '#1E1D1B');
    document.documentElement.style.setProperty('--store-accent', accent);
  }, [settings.accentColor]);

  const visibleAds = useMemo(() => {
    if (settings.adsEnabled === false) return [];
    const today = new Date().toISOString().slice(0, 10);
    return ads.filter((a) => {
      if (!a.isActive) return false;
      if (isBranchMode && !a.showInBranches) return false;
      if (a.startDate && a.startDate > today) return false;
      if (a.endDate && a.endDate < today) return false;
      return true;
    });
  }, [ads, isBranchMode, settings.adsEnabled]);

  const publishedProducts = useMemo(() => {
    if (!settings.showProducts) return [];
    const allowedSet =
      isBranchMode && branch?.assignedProductIds && branch.assignedProductIds.length > 0
        ? new Set(branch.assignedProductIds)
        : null;
    return products.filter((p) => {
      if (!p.isPublished) return false;
      if (allowedSet && !allowedSet.has(p.id)) return false;
      return true;
    });
  }, [products, settings.showProducts, isBranchMode, branch]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return publishedProducts.filter((p) => {
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.dimensions.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.origin.toLowerCase().includes(q)
      );
    });
  }, [publishedProducts, selectedCategoryId, searchQuery]);

  const uniqueOriginsCount = useMemo(() => {
    const origins = new Set(publishedProducts.map((p) => (p.origin || '').trim()).filter(Boolean));
    return origins.size;
  }, [publishedProducts]);

  const categoryGridClass = useMemo(() => {
    const count = categories.length;
    if (count === 1) return 'grid-cols-1';
    if (count === 2) return 'grid-cols-1 md:grid-cols-2';
    if (count === 3) return 'grid-cols-1 md:grid-cols-3';
    return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  }, [categories.length]);

  const handleProductClick = (product: ProductRecord) => {
    if (!isBranchMode && !showPrices) {
      const url = buildWhatsAppInquiryUrl(activeWhatsapp, product);
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    setSelectedProduct(product);
  };

  const handleAddBranchToCart = (product: ProductRecord, unit: SaleUnit, qty: number) => {
    const branchPrice = branchPricingMap[product.id] ?? null;
    setBranchDraftItems((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id && i.saleUnit === unit);
      if (idx >= 0) {
        return prev.map((item, i) =>
          i === idx ? { ...item, pricing: branchPrice, quantity: item.quantity + qty } : item
        );
      }
      return [...prev, { product, pricing: branchPrice, saleUnit: unit, quantity: qty }];
    });
  };

  const handleUpdateBranchCartQty = (productId: string, unit: SaleUnit, qty: number) => {
    setBranchDraftItems((prev) =>
      qty <= 0
        ? prev.filter((i) => !(i.product.id === productId && i.saleUnit === unit))
        : prev.map((i) =>
            i.product.id === productId && i.saleUnit === unit ? { ...i, quantity: qty } : i
          )
    );
  };

  const handleRemoveBranchCartItem = (productId: string, unit: SaleUnit) => {
    setBranchDraftItems((prev) =>
      prev.filter((i) => !(i.product.id === productId && i.saleUnit === unit))
    );
  };

  const handleRequestBranchOrder = (product: ProductRecord, unit: SaleUnit, qty: number) => {
    setSelectedProduct(null);
    setBranchDraftItems([{ product, pricing: null, saleUnit: unit, quantity: qty }]);
    setDrawerOpen(true);
  };

  const handleQuickAdd = (e: React.MouseEvent, product: ProductRecord) => {
    e.stopPropagation();
    const defaultUnit: SaleUnit = product.saleUnits?.includes('carton')
      ? 'carton'
      : product.saleUnits?.[0] || 'carton';
    if (isBranchMode) {
      handleAddBranchToCart(product, defaultUnit, 1);
    } else {
      addToCart(product, defaultUnit, 1);
    }
    setQuickAddedId(product.id);
    setTimeout(() => {
      setQuickAddedId((curr) => (curr === product.id ? null : curr));
    }, 1400);
  };

  const activeCart = isBranchMode ? branchDraftItems : cart;
  const heroAd = visibleAds.find((a) => a.placement === 'home_hero');
  const topProductsAd = visibleAds.find((a) => a.placement === 'top_products');
  const betweenProductsAd = visibleAds.find((a) => a.placement === 'between_products');
  const insideCategoriesAd = visibleAds.find((a) => a.placement === 'inside_categories');
  const footerAd = visibleAds.find((a) => a.placement === 'footer_banner');

  const branchLabel = (isBranchMode && branch?.displayLabel?.trim()) || 'واجهة مبيعات';

  const heroImageSrc =
    heroAd?.imageUrl ||
    (isBranchMode && sanitizeImageUrl(branch?.heroImageUrl)) ||
    sanitizeImageUrl(settings.heroImageUrl) ||
    HERO_FALLBACK;
  const heroTitleText =
    heroAd?.title ||
    (isBranchMode && branch?.storefrontTitle?.trim()) ||
    settings.heroTitle ||
    'فخامة الحجر والبورسلان في مساحة معمارية واحدة';
  const heroSubtitleText =
    heroAd?.description ||
    (isBranchMode && branch?.storefrontSubtitle?.trim()) ||
    settings.heroSubtitle ||
    settings.description;
  const heroCtaLabel = settings.heroCtaText || 'تصفح المجموعات';

  const activeDescription =
    (isBranchMode && branch?.storefrontSubtitle?.trim()) || settings.description;
  const activeWorkingHours =
    (isBranchMode && branch?.workingHours?.trim()) || settings.workingHours;
  const activeInstagram =
    (isBranchMode && branch?.instagramUrl?.trim()) || settings.instagramUrl;
  const activeFacebook =
    (isBranchMode && branch?.facebookUrl?.trim()) || settings.facebookUrl;
  const activeCustomLinks = isBranchMode ? branch?.customLinks || [] : [];
  const activeDeliveryPolicy =
    (isBranchMode && branch?.deliveryPolicy?.trim()) || settings.deliveryPolicy;
  const activeExchangePolicy =
    (isBranchMode && branch?.exchangePolicy?.trim()) || settings.exchangePolicy;
  const activeReturnPolicy =
    (isBranchMode && branch?.returnPolicy?.trim()) || settings.returnPolicy;

  const catalogSubtitle = useMemo(() => {
    if (isBranchMode) {
      return showPrices
        ? `أسعار ${branch?.name || 'المبيعات'} بعملة (${settings.currency}) مع حاسبة الأمتار والكارتونات`
        : 'كتالوج المبيعات الموحّد — اختر المنتج وأرسل طلب تجهيز مباشر';
    }
    return showPrices
      ? `جميع الأسعار بعملة (${settings.currency}) مع حاسبة الأمتار والكارتونات`
      : 'اضغط على أي منتج للاستفسار الفوري عن السعر عبر واتساب';
  }, [isBranchMode, showPrices, branch?.name, settings.currency]);

  if (branchLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] text-sm text-[#6B6760]">
        جارٍ تحميل واجهة المبيعات...
      </div>
    );
  }

  if (isBranchMode && branchNotFound) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF9F6] px-6 text-center">
        <h1 className="font-display text-4xl font-bold text-[#171717]">رابط المبيعات غير متاح</h1>
        <p className="mt-3 max-w-md text-sm text-[#6B6760]">
          قد يكون هذا الرابط معطّلاً أو غير صحيح. يمكنك تصفح المعرض الرئيسي بدلاً من ذلك.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="btn-shimmer mt-6 rounded-full bg-[#1E1D1B] px-7 py-3 text-sm font-medium text-white hover:bg-[#35332E]"
        >
          الانتقال للمعرض الرئيسي
        </button>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#FAF9F6] text-[#171717]">
        {/* Strict 3-zone Frosted Sticky Header */}
        <header className="sticky top-0 z-40 border-b border-[#E6E2DA]/90 bg-[#FAF9F6]/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => onNavigate(isBranchMode && branch ? `/branch/${branch.slug}` : '/')}
              className="flex shrink-0 items-center gap-2.5 whitespace-nowrap font-display text-2xl font-bold tracking-tight text-[#171717] transition-opacity hover:opacity-80"
            >
              {settings.logoUrl ? (
                <SafeImage
                  src={settings.logoUrl}
                  alt={settings.storeName}
                  className="h-8 w-8 rounded object-contain"
                />
              ) : null}
              <span>{settings.storeName}</span>
            </button>

            <nav className="hidden items-center gap-7 text-sm font-medium text-[#4A4741] md:flex">
              <a href="#categories" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#171717]">
                الأقسام
              </a>
              <a href="#catalog" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#171717]">
                المجموعات
              </a>
              <a href="#policies" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#171717]">
                السياسات
              </a>
              <a href="#contact" className="shrink-0 whitespace-nowrap transition-colors hover:text-[#171717]">
                التواصل
              </a>
            </nav>

            <div className="flex shrink-0 items-center gap-3">
              {showPrices ? (
                <motion.button
                  whileHover={{ y: -1, scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="btn-shimmer flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[var(--store-accent,#1E1D1B)] px-5 py-2 text-xs font-medium text-[#FAF9F6] shadow-md transition hover:shadow-lg"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>السلة</span>
                  <motion.span
                    key={activeCart.length}
                    initial={{ scale: 0.65, opacity: 0.6 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                    className="font-mono tabular-nums"
                  >
                    ({activeCart.length})
                  </motion.span>
                </motion.button>
              ) : (
                <motion.a
                  whileHover={{ y: -1, scale: 1.02 }}
                  whileTap={{ scale: 0.95 }}
                  href={formatWhatsAppHref(activeWhatsapp)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-shimmer flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[var(--store-accent,#1E1D1B)] px-5 py-2 text-xs font-medium text-[#FAF9F6] shadow-md transition hover:shadow-lg"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>{isBranchMode ? 'واتساب المبيعات' : 'واتساب المعرض'}</span>
                </motion.a>
              )}
            </div>
          </div>
        </header>

        {/* Scroll progress hairline */}
        <motion.div
          style={{ scaleX: progressScaleX }}
          className="pointer-events-none fixed inset-x-0 top-16 z-50 h-[2px] origin-right bg-[var(--store-accent,#1E1D1B)]"
        />

        {/* Hero Section */}
        <HeroSection
          imageSrc={heroImageSrc}
          alt={settings.storeName}
          eyebrow={
            isBranchMode && branch
              ? `${branchLabel} · ${branch.name}${branch.city ? ` · ${branch.city}` : ''}`
              : settings.storeTagline || 'معرض السيراميك والبورسلان'
          }
          title={heroTitleText}
          description={heroSubtitleText}
          ctaText={heroCtaLabel}
          showPrices={showPrices}
          onQuickAction={() => {
            if (showPrices) {
              setDrawerOpen(true);
            } else {
              window.open(formatWhatsAppHref(activeWhatsapp), '_blank', 'noopener,noreferrer');
            }
          }}
        />

        {/* Seamless Architectural Marquee Strip */}
        <div
          aria-hidden="true"
          className="showroom-marquee-wrap overflow-hidden border-b border-[#252320] bg-[#161513] py-3.5 text-[#E8E3DA]"
        >
          <div className="showroom-marquee-track items-center gap-10 whitespace-nowrap text-xs font-medium tracking-wide">
            {[...MARQUEE_HIGHLIGHTS, ...MARQUEE_HIGHLIGHTS].map((label, idx) => (
              <span key={idx} className="inline-flex items-center gap-10">
                <span>{label}</span>
                <span className="h-1 w-1 rounded-full bg-[#C8A97E]" />
              </span>
            ))}
          </div>
        </div>

        {/* Real-Data Architectural Metrics Strip */}
        <section className="border-b border-[#E6E2DA] bg-white">
          <div className="mx-auto grid max-w-7xl grid-cols-2 divide-y divide-[#EEEBE4] px-4 sm:px-6 md:grid-cols-4 md:divide-x md:divide-x-reverse md:divide-y-0 lg:px-8">
            {[
              { label: 'تصميم متوفر', value: String(publishedProducts.length) },
              { label: 'قسم رئيسي', value: String(categories.length) },
              { label: 'مناشئ معتمدة', value: String(uniqueOriginsCount || 1) },
              {
                label: 'العملة المعتمدة',
                value: settings.currency === 'USD' ? 'USD' : 'IQD',
              },
            ].map((stat, idx) => (
              <motion.div
                key={stat.label}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.3 }}
                transition={{ duration: 0.45, delay: idx * 0.05, ease: APPLE_EASE }}
                className="flex flex-col items-center justify-center py-6 text-center"
              >
                <span className="font-mono text-2xl font-bold tabular-nums text-[#171717] md:text-3xl">
                  {stat.value}
                </span>
                <span className="mt-1 text-xs text-[#6B6760]">{stat.label}</span>
              </motion.div>
            ))}
          </div>
        </section>

        {/* Dynamic Categories Showcase */}
        {categories.length > 0 && (
          <section id="categories" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.6, ease: APPLE_EASE }}
              className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DFD9] pb-4"
            >
              <div>
                <h2 className="font-display text-3xl font-bold text-[#171717] md:text-4xl">الأقسام</h2>
                <p className="mt-1 text-sm text-[#6B6760]">
                  اختر القسم لاستعراض المقاسات والتصاميم المتوفرة
                </p>
              </div>
              {selectedCategoryId !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className="rounded-full border border-[#D4D0C8] bg-white px-4 py-1.5 text-xs font-medium text-[#1E1D1B] transition hover:bg-[#1E1D1B] hover:text-white"
                >
                  عرض جميع الأقسام
                </button>
              )}
            </motion.div>

            <div className={`grid gap-6 ${categoryGridClass}`}>
              {categories.map((cat, idx) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <motion.button
                    key={cat.id}
                    type="button"
                    initial={{ opacity: 0, y: 24, scale: 0.98 }}
                    whileInView={{ opacity: 1, y: 0, scale: 1 }}
                    viewport={{ once: true, amount: 0.14 }}
                    transition={{
                      duration: 0.55,
                      delay: Math.min(idx * 0.06, 0.24),
                      ease: APPLE_EASE,
                    }}
                    whileHover={{ y: -5 }}
                    whileTap={{ scale: 0.985 }}
                    onClick={() => {
                      setSelectedCategoryId(active ? 'all' : cat.id);
                      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className={`group relative overflow-hidden rounded-2xl bg-white text-right transition-shadow duration-300 ${
                      active
                        ? 'ring-2 ring-[var(--store-accent,#1E1D1B)] shadow-lg'
                        : 'shadow-[0_2px_12px_rgba(0,0,0,0.04)] hover:shadow-xl'
                    }`}
                  >
                    <div
                      className={
                        categories.length === 1
                          ? 'h-80 w-full overflow-hidden'
                          : 'aspect-[4/3] w-full overflow-hidden bg-[#EDEBE5]'
                      }
                    >
                      <SafeImage
                        src={cat.imageUrl}
                        alt={cat.name}
                        className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.07]"
                      />
                    </div>
                    <div className="relative flex items-center justify-between p-4">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-[#171717]">{cat.name}</h3>
                        {cat.description && (
                          <p className="mt-0.5 line-clamp-1 text-xs text-[#6B6760]">{cat.description}</p>
                        )}
                      </div>
                      <ArrowUpLeft className="h-4 w-4 shrink-0 text-[#7B776F] transition-transform duration-300 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#171717]" />
                      {active && (
                        <motion.span
                          layoutId="active-category-bar"
                          transition={{ duration: 0.35, ease: APPLE_EASE }}
                          className="absolute inset-x-0 bottom-0 h-[3px] bg-[var(--store-accent,#1E1D1B)]"
                        />
                      )}
                    </div>
                  </motion.button>
                );
              })}
            </div>

            {insideCategoriesAd && (
              <div className="mt-10">
                <AdBanner ad={insideCategoriesAd} />
              </div>
            )}
          </section>
        )}

        {/* Search & Catalog (ecommerce-react visual system) */}
        <section id="catalog" className="border-t border-[#E4E7EC] bg-[#F9FAFB] pb-20 pt-14">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            {topProductsAd && (
              <div className="mb-10">
                <AdBanner ad={topProductsAd} />
              </div>
            )}

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.55, ease: APPLE_EASE }}
              className="mb-8 flex flex-col gap-4 rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.05)] sm:p-5 lg:flex-row lg:items-center lg:justify-between"
            >
              <div>
                <h2 className="font-display text-2xl font-bold text-[#101828] md:text-3xl">
                  المجموعات المتوفرة
                </h2>
                <p className="mt-1 text-xs text-[#667085]">
                  {catalogSubtitle}
                  {filteredProducts.length > 0 && (
                    <span className="font-mono tabular-nums text-[#344054]">
                      {' '}
                      · {filteredProducts.length} صنف
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="relative w-full sm:w-80">
                  <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#667085]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ابحث بالاسم، القياس، SKU أو الباركود..."
                    className="h-10 w-full rounded-lg border border-[#D0D5DD] bg-[#F9FAFB] pl-4 pr-10 text-sm text-[#101828] placeholder-[#667085] shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition focus:border-[#465FFF] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#ECF3FF]"
                  />
                </div>

                {/* Grid / List view toggle matching danilo62x/ecommerce-react */}
                <div
                  role="group"
                  aria-label="طريقة عرض المنتجات"
                  className="inline-flex h-10 shrink-0 items-center self-start rounded-lg border border-[#E4E7EC] bg-[#F2F4F7] p-1 sm:self-auto"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="عرض شبكي"
                    aria-pressed={viewMode === 'grid'}
                    className={`flex h-8 w-9 items-center justify-center rounded-md transition ${
                      viewMode === 'grid'
                        ? 'bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.08)]'
                        : 'text-[#667085] hover:text-[#101828]'
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="عرض قائمة"
                    aria-pressed={viewMode === 'list'}
                    className={`flex h-8 w-9 items-center justify-center rounded-md transition ${
                      viewMode === 'list'
                        ? 'bg-white text-[#101828] shadow-[0_1px_2px_rgba(16,24,40,0.08)]'
                        : 'text-[#667085] hover:text-[#101828]'
                    }`}
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </motion.div>

            {loading ? (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="animate-pulse overflow-hidden rounded-2xl border border-[#E4E7EC] bg-white"
                  >
                    <div className="aspect-square w-full bg-[#F2F4F7]" />
                    <div className="space-y-2.5 p-4">
                      <div className="h-3 w-1/3 rounded bg-[#E4E7EC]" />
                      <div className="h-4 w-3/4 rounded bg-[#E4E7EC]" />
                      <div className="h-5 w-1/2 rounded bg-[#E4E7EC]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredProducts.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-2xl border border-[#E4E7EC] bg-white px-6 py-16 text-center shadow-[0_1px_2px_rgba(16,24,40,0.05)]"
              >
                <p className="text-base font-semibold text-[#101828]">
                  لا توجد منتجات مطابقة للعرض حالياً
                </p>
                <p className="mt-2 text-xs text-[#667085]">
                  {products.length === 0
                    ? 'يمكن لمدير المعرض تهيئة الكتالوج أو إضافة المنتجات من لوحة التحكم.'
                    : 'جرّب تعديل كلمة البحث أو اختيار قسم آخر.'}
                </p>
              </motion.div>
            ) : viewMode === 'list' ? (
              <div className="space-y-4">
                {filteredProducts.map((product, index) => {
                  const pricing = showPrices ? activePricingMap[product.id] ?? null : null;
                  const hasVisiblePrice = Boolean(showPrices && pricing && pricing.pricePerMeter > 0);
                  const justAdded = quickAddedId === product.id;
                  return (
                    <div key={product.id} className="contents">
                      <motion.article
                        initial={{ opacity: 0, y: 16 }}
                        whileInView={{ opacity: 1, y: 0 }}
                        viewport={{ once: true, amount: 0.1 }}
                        transition={{
                          duration: 0.4,
                          delay: Math.min((index % 4) * 0.04, 0.14),
                          ease: APPLE_EASE,
                        }}
                        onClick={() => handleProductClick(product)}
                        className="group flex cursor-pointer flex-col gap-4 rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition hover:border-[#D0D5DD] hover:shadow-[0_4px_8px_-2px_rgba(16,24,40,0.1),0_2px_4px_-2px_rgba(16,24,40,0.06)] sm:flex-row sm:items-center"
                      >
                        <div className="relative h-44 w-full shrink-0 overflow-hidden rounded-xl border border-[#F2F4F7] bg-[#F2F4F7] sm:h-36 sm:w-36">
                          <SafeImage
                            src={product.imageUrls[0]}
                            alt={product.name}
                            className="h-full w-full object-cover transition duration-500 ease-out group-hover:scale-105"
                          />
                        </div>

                        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                          <div>
                            <p className="text-xs font-medium text-[#667085]">
                              {product.brand || product.origin} · {product.dimensions} ·{' '}
                              {AVAILABILITY_LABELS[product.availability]}
                            </p>
                            <h3 className="mt-1 text-lg font-semibold leading-snug text-[#101828] transition-colors group-hover:text-[#465FFF]">
                              {product.name}
                            </h3>
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#667085]">
                              {product.description ||
                                `${product.origin} · ${product.sqmPerCarton} م² في الكارتون · ${product.piecesPerCarton} قطعة`}
                            </p>
                            <p className="mt-1.5 font-mono text-[11px] text-[#667085]" dir="ltr">
                              SKU: {product.sku} · {product.sqmPerCarton} m²/carton
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F2F4F7] pt-3">
                            {hasVisiblePrice && pricing ? (
                              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                                <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                                  {formatCurrencyAmount(pricing.pricePerMeter, settings.currency)}
                                  <span className="mr-1 font-sans text-xs font-normal text-[#667085]">
                                    / م²
                                  </span>
                                </span>
                                <span className="font-mono text-xs tabular-nums text-[#667085]">
                                  الكارتون:{' '}
                                  {formatCurrencyAmount(pricing.pricePerCarton, settings.currency)}
                                </span>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#344054]">
                                {isBranchMode ? (
                                  'اطلب عبر الفرع'
                                ) : (
                                  <>
                                    <MessageCircle className="h-3.5 w-3.5 text-[#465FFF]" />
                                    الاستفسار عن السعر عبر واتساب
                                  </>
                                )}
                              </span>
                            )}

                            <div className="flex items-center gap-2">
                              {hasVisiblePrice && (
                                <button
                                  type="button"
                                  onClick={(e) => handleQuickAdd(e, product)}
                                  className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-semibold transition ${
                                    justAdded
                                      ? 'bg-[#12B76A] text-white'
                                      : 'bg-[#465FFF] text-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] hover:bg-[#3641F5]'
                                  }`}
                                >
                                  {justAdded ? (
                                    <Check className="h-4 w-4" />
                                  ) : (
                                    <ShoppingBag className="h-4 w-4" />
                                  )}
                                  {justAdded ? 'تمت الإضافة' : 'أضف للسلة'}
                                </button>
                              )}
                              <span className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#D0D5DD] bg-white px-3.5 text-xs font-medium text-[#344054] transition group-hover:border-[#465FFF] group-hover:text-[#465FFF]">
                                <Eye className="h-4 w-4" />
                                التفاصيل
                              </span>
                            </div>
                          </div>
                        </div>
                      </motion.article>

                      {betweenProductsAd && index === 2 && (
                        <div>
                          <AdBanner ad={betweenProductsAd} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredProducts.map((product, index) => {
                  const pricing = showPrices ? activePricingMap[product.id] ?? null : null;
                  const hasVisiblePrice = Boolean(showPrices && pricing && pricing.pricePerMeter > 0);
                  const justAdded = quickAddedId === product.id;
                  return (
                    <div key={product.id} className="contents">
                      <motion.article
                        initial={{ opacity: 0, y: 18 }}
                        whileInView={{ opacity: 1, y: 0 }}
                        viewport={{ once: true, amount: 0.12 }}
                        transition={{
                          duration: 0.45,
                          delay: Math.min((index % 4) * 0.04, 0.14),
                          ease: APPLE_EASE,
                        }}
                        onClick={() => handleProductClick(product)}
                        className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#E4E7EC] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition duration-300 hover:border-[#D0D5DD] hover:shadow-[0_4px_8px_-2px_rgba(16,24,40,0.1),0_2px_4px_-2px_rgba(16,24,40,0.06)]"
                      >
                        {/* Square image well with hover zoom & slide-up quick action */}
                        <div className="relative aspect-square w-full overflow-hidden bg-[#F2F4F7]">
                          <SafeImage
                            src={product.imageUrls[0]}
                            alt={product.name}
                            className="h-full w-full object-cover transition duration-500 ease-out group-hover:scale-105"
                          />
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#101828]/40 via-[#101828]/10 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

                          {/* Slide-up floating quick-action bar matching ecommerce-react ProductCard */}
                          <div className="absolute inset-x-3 bottom-3 translate-y-2 opacity-0 transition-all duration-300 ease-out group-hover:translate-y-0 group-hover:opacity-100">
                            {hasVisiblePrice ? (
                              <button
                                type="button"
                                onClick={(e) => handleQuickAdd(e, product)}
                                className={`flex h-10 w-full items-center justify-center gap-2 rounded-lg text-xs font-semibold text-white shadow-[0_4px_8px_-2px_rgba(16,24,40,0.2)] transition ${
                                  justAdded
                                    ? 'bg-[#12B76A]'
                                    : 'bg-[#465FFF] hover:bg-[#3641F5]'
                                }`}
                              >
                                {justAdded ? (
                                  <>
                                    <Check className="h-4 w-4" />
                                    تمت الإضافة للسلة
                                  </>
                                ) : (
                                  <>
                                    <ShoppingBag className="h-4 w-4" />
                                    إضافة سريعة (كارتون)
                                  </>
                                )}
                              </button>
                            ) : (
                              <div className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#101828]/90 text-xs font-semibold text-white backdrop-blur-sm">
                                {isBranchMode ? (
                                  <>
                                    <Eye className="h-4 w-4" />
                                    عرض التفاصيل والطلب
                                  </>
                                ) : (
                                  <>
                                    <MessageCircle className="h-4 w-4" />
                                    استفسار عبر واتساب
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Crisp unboxed card metadata */}
                        <div className="flex flex-1 flex-col justify-between p-4">
                          <div>
                            <p className="text-[11px] font-medium text-[#667085]">
                              {product.origin} · {product.dimensions}
                            </p>
                            <h3 className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug text-[#101828] transition-colors group-hover:text-[#465FFF]">
                              {product.name}
                            </h3>
                            <p className="mt-1 text-[11px] text-[#667085]">
                              {AVAILABILITY_LABELS[product.availability]}
                              <span className="mx-1.5 text-[#D0D5DD]">·</span>
                              <span className="font-mono" dir="ltr">
                                {product.sqmPerCarton} m²/ctn
                              </span>
                            </p>
                          </div>

                          <div className="mt-4 flex items-end justify-between gap-2 border-t border-[#F2F4F7] pt-3">
                            {hasVisiblePrice && pricing ? (
                              <div className="min-w-0">
                                <span className="block font-mono text-base font-bold tabular-nums text-[#101828]">
                                  {formatCurrencyAmount(pricing.pricePerMeter, settings.currency)}
                                  <span className="mr-1 font-sans text-[11px] font-normal text-[#667085]">
                                    / م²
                                  </span>
                                </span>
                                <span className="block font-mono text-[11px] tabular-nums text-[#667085]">
                                  كارتون:{' '}
                                  {formatCurrencyAmount(pricing.pricePerCarton, settings.currency)}
                                </span>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#344054]">
                                {isBranchMode ? (
                                  'اطلب الآن'
                                ) : (
                                  <>
                                    <MessageCircle className="h-3.5 w-3.5 text-[#465FFF]" />
                                    اسأل عن السعر
                                  </>
                                )}
                              </span>
                            )}

                            {hasVisiblePrice ? (
                              <button
                                type="button"
                                aria-label="إضافة إلى السلة"
                                onClick={(e) => handleQuickAdd(e, product)}
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition sm:hidden ${
                                  justAdded
                                    ? 'border-[#12B76A] bg-[#12B76A] text-white'
                                    : 'border-[#E4E7EC] bg-[#F9FAFB] text-[#101828] hover:border-[#465FFF] hover:bg-[#ECF3FF] hover:text-[#465FFF]'
                                }`}
                              >
                                {justAdded ? (
                                  <Check className="h-4 w-4" />
                                ) : (
                                  <ShoppingBag className="h-4 w-4" />
                                )}
                              </button>
                            ) : (
                              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] transition group-hover:border-[#465FFF] group-hover:bg-[#ECF3FF] group-hover:text-[#465FFF]">
                                <ArrowUpLeft className="h-4 w-4" />
                              </span>
                            )}
                          </div>
                        </div>
                      </motion.article>

                      {betweenProductsAd && index === 3 && (
                        <div className="sm:col-span-2 lg:col-span-3 xl:col-span-4">
                          <AdBanner ad={betweenProductsAd} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {footerAd && (
          <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
            <AdBanner ad={footerAd} />
          </section>
        )}

        {/* Policies Band */}
        <section id="policies" className="border-t border-[#E2DFD9] bg-[#F2F0EB] py-16">
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 sm:px-6 md:grid-cols-3 lg:px-8">
            {[
              { title: 'سياسة التوصيل', body: activeDeliveryPolicy },
              { title: 'سياسة الاستبدال', body: activeExchangePolicy },
              { title: 'سياسة الإرجاع', body: activeReturnPolicy },
            ].map((item, idx) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.55, delay: idx * 0.08, ease: APPLE_EASE }}
                className="rounded-2xl border border-[#E2DFD9] bg-white p-6"
              >
                <h3 className="text-sm font-semibold text-[#171717]">{item.title}</h3>
                <p className="mt-2.5 text-xs leading-relaxed text-[#4A4741]">{item.body}</p>
              </motion.div>
            ))}
          </div>
        </section>

        {/* Clean Architectural Footer (Zero Root Owner link!) */}
        <footer id="contact" className="border-t border-[#262420] bg-[#11100E] py-16 text-[#E2DFD9]">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.6, ease: APPLE_EASE }}
            className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-4 sm:px-6 md:grid-cols-2 lg:px-8"
          >
            <div>
              <h4 className="font-display text-2xl font-bold text-white">
                {isBranchMode && branch ? branch.storefrontTitle?.trim() || branch.name : settings.storeName}
              </h4>
              <p className="mt-2.5 text-xs leading-relaxed text-[#B5B0A6]">{activeDescription}</p>
            </div>
            <div className="space-y-2.5 text-xs">
              <h5 className="font-semibold text-white">معلومات التواصل</h5>
              {(isBranchMode && branch?.phone ? branch.phone : settings.phone) && (
                <p className="flex items-center gap-2 font-mono tabular-nums" dir="ltr">
                  <Phone className="h-3.5 w-3.5 text-[#C8A97E]" />
                  {isBranchMode && branch?.phone ? branch.phone : settings.phone}
                </p>
              )}
              {(isBranchMode && branch?.address ? branch.address : settings.address) && (
                <p className="flex items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C8A97E]" />
                  {isBranchMode && branch?.address ? branch.address : settings.address}
                </p>
              )}
              {activeWorkingHours && (
                <p className="flex items-center gap-2 text-[#CFCAC2]">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#C8A97E]" />
                  {activeWorkingHours}
                </p>
              )}
              {(isBranchMode && branch?.mapUrl ? branch.mapUrl : settings.mapUrl) && (
                <a
                  href={validateSafeHref(
                    isBranchMode && branch?.mapUrl ? branch.mapUrl : settings.mapUrl
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block underline underline-offset-4 hover:text-white"
                >
                  عرض الموقع الجغرافي
                </a>
              )}
              {(activeInstagram || activeFacebook || activeCustomLinks.length > 0) && (
                <div className="flex flex-wrap items-center gap-4 pt-2">
                  {activeInstagram && (
                    <a
                      href={validateSafeHref(activeInstagram)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D8D4CC] underline underline-offset-4 hover:text-white"
                    >
                      إنستغرام
                    </a>
                  )}
                  {activeFacebook && (
                    <a
                      href={validateSafeHref(activeFacebook)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D8D4CC] underline underline-offset-4 hover:text-white"
                    >
                      فيسبوك
                    </a>
                  )}
                  {activeCustomLinks.map((lnk, idx) => (
                    <a
                      key={`${lnk.label}_${idx}`}
                      href={validateSafeHref(lnk.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D8D4CC] underline underline-offset-4 hover:text-white"
                    >
                      {lnk.label}
                    </a>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
          <div className="mx-auto mt-10 max-w-7xl border-t border-[#262420] px-4 pt-6 text-xs text-[#8E8A82] sm:px-6 lg:px-8">
            © {new Date().getFullYear()} {settings.storeName} — جميع الحقوق محفوظة.
          </div>
        </footer>

        <ProductDetailModal
          product={selectedProduct}
          pricing={selectedProduct ? activePricingMap[selectedProduct.id] ?? null : null}
          showPrices={showPrices}
          allowWhatsAppWhenPricesShown={settings.allowWhatsAppWhenPricesShown !== false}
          currency={settings.currency}
          whatsappNumber={activeWhatsapp}
          isBranchMode={isBranchMode}
          branchSlug={isBranchMode ? branch?.slug ?? null : null}
          branchLabel={branch?.name}
          onClose={() => setSelectedProduct(null)}
          onAddToCart={isBranchMode ? handleAddBranchToCart : addToCart}
          onRequestBranchOrder={handleRequestBranchOrder}
        />

        <CartAndCheckoutDrawer
          key={`${isBranchMode ? branch?.slug || 'branch' : 'main'}_${showPrices ? 'p' : 'n'}`}
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          cart={activeCart}
          onUpdateQty={isBranchMode ? handleUpdateBranchCartQty : updateCartQty}
          onRemove={isBranchMode ? handleRemoveBranchCartItem : removeFromCart}
          onClear={isBranchMode ? () => setBranchDraftItems([]) : clearCart}
          sourceType={isBranchMode ? 'branch' : 'main_store'}
          branchId={isBranchMode && branch ? branch.slug : 'main_store'}
          branchName={branch?.name}
          showPrices={showPrices}
          currency={settings.currency}
          ordersEnabled={settings.ordersEnabled}
          deliveryFee={isBranchMode ? 0 : settings.deliveryFee}
          whatsappNumber={activeWhatsapp}
        />
      </div>
    </MotionConfig>
  );
}
