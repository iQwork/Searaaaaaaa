import { useEffect, useMemo, useRef, useState } from 'react';
import {
  motion,
  MotionConfig,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  MapPin,
  MessageCircle,
  Phone,
  Search,
  ShoppingBag,
  ArrowUpLeft,
  ChevronDown,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useStore } from '../../contexts/StoreContext';
import type {
  AdvertisementRecord,
  BranchPricingRecord,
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
      className="group relative overflow-hidden bg-[#1E1D1B] text-[#F7F6F3]"
    >
      <SafeImage
        src={ad.imageUrl}
        alt={ad.title}
        className="h-56 w-full object-cover opacity-75 transition duration-700 ease-out group-hover:scale-[1.05]"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-6 md:p-8">
        <h3 className="font-display text-2xl font-bold md:text-3xl">{ad.title}</h3>
        {ad.description && (
          <p className="mt-1.5 max-w-xl text-sm text-[#E2DFD9]">{ad.description}</p>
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
}

function HeroSection({ imageSrc, alt, eyebrow, title, description }: HeroSectionProps) {
  const heroRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });

  const bgY = useTransform(scrollYProgress, [0, 1], ['0%', '18%']);
  const bgScale = useTransform(scrollYProgress, [0, 1], [1.04, 1.16]);
  const textY = useTransform(scrollYProgress, [0, 1], [0, -48]);
  const textOpacity = useTransform(scrollYProgress, [0, 0.85], [1, 0.2]);
  const cueOpacity = useTransform(scrollYProgress, [0, 0.35], [1, 0]);

  return (
    <section
      ref={heroRef}
      className="relative h-[74vh] min-h-[500px] max-h-[760px] overflow-hidden bg-[#171614] text-[#F7F6F3]"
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
          className="h-full w-full object-cover object-center opacity-82"
        />
      </motion.div>

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/88 via-black/40 to-black/20" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-black/35 via-transparent to-transparent" />

      <motion.div
        style={{ y: textY, opacity: textOpacity }}
        className="relative z-10 mx-auto flex h-full max-w-7xl flex-col justify-end px-6 pb-14 will-change-transform sm:px-8 md:pb-20"
      >
        <motion.p
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.08, ease: APPLE_EASE }}
          className="text-xs font-medium tracking-wide text-[#DDD9D1]"
        >
          {eyebrow}
        </motion.p>

        <motion.h1
          initial={{ opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.16, ease: APPLE_EASE }}
          className="mt-3 max-w-3xl font-display text-4xl font-bold leading-[1.15] text-white md:text-6xl lg:text-[4.25rem]"
        >
          {title}
        </motion.h1>

        {description && (
          <motion.p
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.28, ease: APPLE_EASE }}
            className="mt-4 max-w-xl text-sm leading-relaxed text-[#E2DFD9] md:text-base"
          >
            {description}
          </motion.p>
        )}

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.38, ease: APPLE_EASE }}
          className="mt-8 flex flex-wrap items-center gap-4"
        >
          <motion.a
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.97 }}
            href="#catalog"
            className="group flex items-center gap-2 bg-[#F7F6F3] px-6 py-3 text-sm font-medium text-[#171717] transition-colors hover:bg-white"
          >
            تصفح المجموعات
            <ArrowUpLeft className="h-4 w-4 transition-transform duration-300 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5" />
          </motion.a>
          <motion.a
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.97 }}
            href="#categories"
            className="border border-white/40 px-6 py-3 text-sm font-medium text-white backdrop-blur-[2px] transition-colors hover:bg-white/12"
          >
            الأقسام
          </motion.a>
        </motion.div>
      </motion.div>

      <motion.a
        href="#categories"
        style={{ opacity: cueOpacity }}
        aria-label="الانتقال إلى الأقسام"
        className="absolute bottom-5 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-1 text-[10px] tracking-widest text-white/75 transition hover:text-white md:flex"
      >
        <motion.span
          animate={{ y: [0, 5, 0] }}
          transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
        >
          <ChevronDown className="h-4 w-4" />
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
  // Each branch website now independently controls whether its custom prices are visible
  const showPrices = isBranchMode
    ? branch?.hideAllPrices === false
    : settings.showMainStorePrices;
  const activePricingMap = isBranchMode ? branchPricingMap : pricingMap;
  const activeWhatsapp =
    isBranchMode && branch?.phone ? branch.phone : settings.whatsappNumber;

  useEffect(() => {
    if (!branchSlug) {
      setBranch(null);
      setBranchPricingMap({});
      setBranchLoading(false);
      setBranchNotFound(false);
      return;
    }

    let cancelled = false;
    setBranchLoading(true);
    setBranchNotFound(false);
    setBranchPricingMap({});

    (async () => {
      try {
        const snap = await getDoc(doc(db, 'branches', branchSlug));
        if (cancelled) return;
        if (!snap.exists() || snap.data()?.isActive !== true) {
          setBranchNotFound(true);
          setBranch(null);
          return;
        }

        const bData = { id: snap.id, ...(snap.data() as Omit<BranchRecord, 'id'>) };
        setBranch(bData);

        // Load public custom prices for this branch only when branch prices are enabled
        if (bData.hideAllPrices === false) {
          try {
            const bpSnap = await getDocs(
              query(
                collection(db, 'branchPricing'),
                where('branchId', '==', bData.slug),
                where('isVisibleInBranch', '==', true),
                limit(150)
              )
            );
            if (!cancelled) {
              const nextMap: Record<string, ProductPricingRecord> = {};
              bpSnap.docs.forEach((d) => {
                const row = d.data() as Omit<BranchPricingRecord, 'id'>;
                if (row.productId && Number(row.pricePerMeter || 0) > 0) {
                  nextMap[row.productId] = {
                    productId: row.productId,
                    pricePerMeter: Number(row.pricePerMeter || 0),
                    pricePerCarton: Number(row.pricePerCarton || 0),
                    pricePerPiece: Number(row.pricePerPiece || 0),
                    updatedBy: row.updatedBy || '',
                    updatedAt: row.updatedAt,
                  };
                }
              });
              setBranchPricingMap(nextMap);
            }
          } catch {
            if (!cancelled) setBranchPricingMap({});
          }
        } else if (!cancelled) {
          setBranchPricingMap({});
        }

        // Log branch visit event for real analytics
        const visitId = `vis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        void setDoc(doc(db, 'branchVisits', visitId), {
          branchId: bData.slug,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      } catch {
        if (!cancelled) setBranchNotFound(true);
      } finally {
        if (!cancelled) setBranchLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [branchSlug]);

  // Sync dynamic store accent color via CSS custom property (no inline JSX styles)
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

  const filteredProducts = useMemo(() => {
    if (!settings.showProducts) return [];
    const allowedSet =
      isBranchMode && branch?.assignedProductIds && branch.assignedProductIds.length > 0
        ? new Set(branch.assignedProductIds)
        : null;

    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.isPublished) return false;
      if (allowedSet && !allowedSet.has(p.id)) return false;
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
  }, [products, settings.showProducts, isBranchMode, branch, selectedCategoryId, searchQuery]);

  // Dynamic category layout rule:
  // 1 -> full width, 2 -> balanced half/half, 3+ -> responsive grid
  const categoryGridClass = useMemo(() => {
    const count = categories.length;
    if (count === 1) return 'grid-cols-1';
    if (count === 2) return 'grid-cols-1 md:grid-cols-2';
    if (count === 3) return 'grid-cols-1 md:grid-cols-3';
    return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  }, [categories.length]);

  const handleProductClick = (product: ProductRecord) => {
    // On main store when prices are hidden, clicking any product redirects immediately to WhatsApp inquiry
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

  const activeCart = isBranchMode ? branchDraftItems : cart;
  const heroAd = visibleAds.find((a) => a.placement === 'home_hero');
  const topProductsAd = visibleAds.find((a) => a.placement === 'top_products');
  const betweenProductsAd = visibleAds.find((a) => a.placement === 'between_products');
  const insideCategoriesAd = visibleAds.find((a) => a.placement === 'inside_categories');
  const footerAd = visibleAds.find((a) => a.placement === 'footer_banner');

  const catalogSubtitle = useMemo(() => {
    if (isBranchMode) {
      return showPrices
        ? `الأسعار الخاصة بفرع ${branch?.name || ''} بعملة (${settings.currency}) مع حاسبة الأمتار والكارتونات`
        : 'كتالوج الفرع الموحّد — يمكنك اختيار المنتج وإرسال طلب تجهيز مباشر';
    }
    return showPrices
      ? `جميع الأسعار بعملة (${settings.currency}) مع حاسبة الأمتار والكارتونات`
      : 'اضغط على أي منتج للاستفسار الفوري عن السعر عبر واتساب';
  }, [isBranchMode, showPrices, branch?.name, settings.currency]);

  if (branchLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] text-sm text-[#6B6760]">
        جارٍ تحميل واجهة الفرع...
      </div>
    );
  }

  if (isBranchMode && branchNotFound) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#F7F6F3] px-6 text-center">
        <h1 className="font-display text-4xl font-bold text-[#171717]">رابط الفرع غير متاح</h1>
        <p className="mt-3 max-w-md text-sm text-[#6B6760]">
          قد يكون هذا الرابط معطّلاً أو غير صحيح. يمكنك تصفح المعرض الرئيسي بدلاً من ذلك.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="mt-6 bg-[#1E1D1B] px-6 py-2.5 text-sm font-medium text-white hover:bg-[#35332E]"
        >
          الانتقال للمعرض الرئيسي
        </button>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#F7F6F3] text-[#171717]">
        {/* Strict 3-zone Frosted Sticky Header */}
        <header className="sticky top-0 z-40 border-b border-[#E2DFD9]/90 bg-[#F7F6F3]/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
            {/* Zone 1: Single wordmark */}
            <button
              type="button"
              onClick={() => onNavigate(isBranchMode && branch ? `/branch/${branch.slug}` : '/')}
              className="flex shrink-0 items-center gap-2.5 whitespace-nowrap font-display text-2xl font-bold tracking-tight text-[#171717] transition-opacity hover:opacity-80"
            >
              {settings.logoUrl ? (
                <SafeImage
                  src={settings.logoUrl}
                  alt={settings.storeName}
                  className="h-8 w-8 object-contain"
                />
              ) : null}
              <span>{settings.storeName}</span>
            </button>

            {/* Zone 2: Concise single-line navigation links */}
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

            {/* Zone 3: 1 primary action */}
            <div className="flex shrink-0 items-center gap-3">
              {showPrices ? (
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="flex shrink-0 items-center gap-2 whitespace-nowrap bg-[var(--store-accent,#1E1D1B)] px-4 py-2 text-xs font-medium text-[#F7F6F3] transition-opacity hover:opacity-90"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>السلة</span>
                  <span className="font-mono tabular-nums">({activeCart.length})</span>
                </motion.button>
              ) : (
                <motion.a
                  whileTap={{ scale: 0.96 }}
                  href={formatWhatsAppHref(activeWhatsapp)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex shrink-0 items-center gap-2 whitespace-nowrap bg-[var(--store-accent,#1E1D1B)] px-4 py-2 text-xs font-medium text-[#F7F6F3] transition-opacity hover:opacity-90"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>{isBranchMode ? 'واتساب الفرع' : 'واتساب المعرض'}</span>
                </motion.a>
              )}
            </div>
          </div>
        </header>

        {/* Ultra-thin scroll progress hairline under header (RTL right-origin) */}
        <motion.div
          style={{ scaleX: progressScaleX }}
          className="pointer-events-none fixed inset-x-0 top-16 z-50 h-[2px] origin-right bg-[var(--store-accent,#1E1D1B)]"
        />

        {/* Hero Section with scroll-linked Apple-style parallax */}
        <HeroSection
          imageSrc={heroAd?.imageUrl || HERO_FALLBACK}
          alt={settings.storeName}
          eyebrow={
            isBranchMode && branch
              ? `واجهة الفرع · ${branch.name}${branch.city ? ` · ${branch.city}` : ''}`
              : settings.storeTagline || 'معرض السيراميك والبورسلان'
          }
          title={heroAd?.title || 'فخامة الحجر والبورسلان في مساحة معمارية واحدة'}
          description={heroAd?.description || settings.description}
        />

        {/* Seamless Architectural Marquee Strip */}
        <div
          aria-hidden="true"
          className="showroom-marquee-wrap overflow-hidden border-b border-[#E2DFD9] bg-[#1E1D1B] py-3 text-[#EAE6DF]"
        >
          <div className="showroom-marquee-track items-center gap-10 whitespace-nowrap text-xs font-medium tracking-wide">
            {[...MARQUEE_HIGHLIGHTS, ...MARQUEE_HIGHLIGHTS].map((label, idx) => (
              <span key={idx} className="inline-flex items-center gap-10">
                <span>{label}</span>
                <span className="h-1 w-1 rounded-full bg-[#B5B0A6]/70" />
              </span>
            ))}
          </div>
        </div>

        {/* Dynamic Categories Grid */}
        {categories.length > 0 && (
          <section id="categories" className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.6, ease: APPLE_EASE }}
              className="mb-8 flex items-end justify-between border-b border-[#E2DFD9] pb-4"
            >
              <div>
                <h2 className="font-display text-3xl font-bold text-[#171717]">الأقسام</h2>
                <p className="mt-1 text-sm text-[#6B6760]">
                  اختر القسم لاستعراض المقاسات والتصاميم المتوفرة
                </p>
              </div>
              {selectedCategoryId !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className="text-xs font-medium text-[#1E1D1B] underline underline-offset-4 transition-opacity hover:opacity-70"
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
                    whileHover={{ y: -4 }}
                    whileTap={{ scale: 0.985 }}
                    onClick={() => {
                      setSelectedCategoryId(active ? 'all' : cat.id);
                      document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="group relative overflow-hidden bg-[#ECEAE4] text-right shadow-sm transition-shadow duration-300 hover:shadow-lg"
                  >
                    <div
                      className={
                        categories.length === 1
                          ? 'h-80 w-full overflow-hidden'
                          : 'aspect-[4/3] w-full overflow-hidden'
                      }
                    >
                      <SafeImage
                        src={cat.imageUrl}
                        alt={cat.name}
                        className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.06]"
                      />
                    </div>
                    <div className="relative bg-white p-4">
                      <h3 className="text-base font-semibold text-[#171717]">{cat.name}</h3>
                      {cat.description && (
                        <p className="mt-1 line-clamp-1 text-xs text-[#6B6760]">{cat.description}</p>
                      )}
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

        {/* Search & Catalog */}
        <section id="catalog" className="mx-auto max-w-7xl px-4 pb-20 pt-4 sm:px-6 lg:px-8">
          {topProductsAd && (
            <div className="mb-10">
              <AdBanner ad={topProductsAd} />
            </div>
          )}

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.6, ease: APPLE_EASE }}
            className="mb-8 flex flex-col gap-4 border-b border-[#E2DFD9] pb-5 md:flex-row md:items-end md:justify-between"
          >
            <div>
              <h2 className="font-display text-3xl font-bold text-[#171717]">المجموعات المتوفرة</h2>
              <p className="mt-1 text-xs text-[#6B6760]">{catalogSubtitle}</p>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6760]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث بالاسم، القياس، SKU أو الباركود..."
                className="w-full border border-[#D4D0C8] bg-white py-2.5 pl-4 pr-10 text-sm transition-colors focus:border-[var(--store-accent,#1E1D1B)] focus:outline-none"
              />
            </div>
          </motion.div>

          {loading ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="animate-pulse bg-[#ECEAE4]">
                  <div className="aspect-[4/3] w-full bg-[#E2DFD9]" />
                  <div className="space-y-2 p-4">
                    <div className="h-3 w-1/3 bg-[#D4D0C8]" />
                    <div className="h-5 w-2/3 bg-[#D4D0C8]" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              className="border border-[#E2DFD9] bg-white px-6 py-16 text-center"
            >
              <p className="text-base font-medium text-[#171717]">لا توجد منتجات مطابقة للعرض حالياً</p>
              <p className="mt-2 text-xs text-[#6B6760]">
                {products.length === 0
                  ? 'يمكن لمدير المعرض تهيئة الكتالوج أو إضافة المنتجات من لوحة التحكم.'
                  : 'جرّب تعديل كلمة البحث أو اختيار قسم آخر.'}
              </p>
            </motion.div>
          ) : (
            <div className="grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProducts.map((product, index) => {
                const pricing = showPrices ? activePricingMap[product.id] ?? null : null;
                const hasVisiblePrice = Boolean(showPrices && pricing && pricing.pricePerMeter > 0);
                return (
                  <div key={product.id} className="contents">
                    <motion.article
                      initial={{ opacity: 0, y: 24, scale: 0.985 }}
                      whileInView={{ opacity: 1, y: 0, scale: 1 }}
                      viewport={{ once: true, amount: 0.12 }}
                      transition={{
                        duration: 0.55,
                        delay: Math.min((index % 3) * 0.06, 0.18),
                        ease: APPLE_EASE,
                      }}
                      whileHover={{ y: -5 }}
                      onClick={() => handleProductClick(product)}
                      className="group flex cursor-pointer flex-col bg-white shadow-sm transition-shadow duration-300 hover:shadow-xl"
                    >
                      <div className="aspect-[4/3] w-full overflow-hidden bg-[#ECEAE4]">
                        <SafeImage
                          src={product.imageUrls[0]}
                          alt={product.name}
                          className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.06]"
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-5">
                        <div>
                          <p className="text-xs text-[#6B6760]">
                            {product.origin} · {product.dimensions} ·{' '}
                            {AVAILABILITY_LABELS[product.availability]}
                          </p>
                          <h3 className="mt-1.5 text-lg font-semibold text-[#171717] transition-colors group-hover:text-[var(--store-accent,#1E1D1B)]">
                            {product.name}
                          </h3>
                          <p className="mt-1 font-mono text-[11px] text-[#807C74]" dir="ltr">
                            {product.sku} · {product.sqmPerCarton} m²/carton
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-[#ECEAE4] pt-3.5">
                          {hasVisiblePrice && pricing ? (
                            <div>
                              <span className="block font-mono text-base font-semibold tabular-nums text-[#171717]">
                                {formatCurrencyAmount(pricing.pricePerMeter, settings.currency)}{' '}
                                <span className="text-xs font-normal text-[#6B6760]">/ م²</span>
                              </span>
                              <span className="font-mono text-xs tabular-nums text-[#6B6760]">
                                الكارتون:{' '}
                                {formatCurrencyAmount(pricing.pricePerCarton, settings.currency)}
                              </span>
                            </div>
                          ) : (
                            <span className="flex items-center gap-1.5 text-xs font-medium text-[#1E1D1B]">
                              {isBranchMode ? (
                                'اطلب عبر الفرع'
                              ) : (
                                <>
                                  <MessageCircle className="h-3.5 w-3.5" />
                                  الاستفسار عن السعر
                                </>
                              )}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 text-xs text-[#6B6760] transition-all duration-300 group-hover:-translate-x-1 group-hover:text-[#171717]">
                            التفاصيل ←
                          </span>
                        </div>
                      </div>
                    </motion.article>

                    {betweenProductsAd && index === 2 && (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <AdBanner ad={betweenProductsAd} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {footerAd && (
          <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
            <AdBanner ad={footerAd} />
          </section>
        )}

        {/* Policies Band */}
        <section id="policies" className="border-t border-[#E2DFD9] bg-[#ECEAE4]/60 py-14">
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 sm:px-6 md:grid-cols-3 lg:px-8">
            {[
              { title: 'سياسة التوصيل', body: settings.deliveryPolicy },
              { title: 'سياسة الاستبدال', body: settings.exchangePolicy },
              { title: 'سياسة الإرجاع', body: settings.returnPolicy },
            ].map((item, idx) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.55, delay: idx * 0.08, ease: APPLE_EASE }}
              >
                <h3 className="text-sm font-semibold text-[#171717]">{item.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-[#4A4741]">{item.body}</p>
              </motion.div>
            ))}
          </div>
        </section>

        {/* Clean Architectural Footer (Zero Root Owner link!) */}
        <footer id="contact" className="border-t border-[#2E2C28] bg-[#171614] py-14 text-[#E2DFD9]">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.6, ease: APPLE_EASE }}
            className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-4 sm:px-6 md:grid-cols-3 lg:px-8"
          >
            <div>
              <h4 className="font-display text-2xl font-bold text-white">{settings.storeName}</h4>
              <p className="mt-2 text-xs leading-relaxed text-[#B5B0A6]">{settings.description}</p>
            </div>
            <div className="space-y-2.5 text-xs">
              <h5 className="font-semibold text-white">معلومات التواصل</h5>
              {(isBranchMode && branch?.phone ? branch.phone : settings.phone) && (
                <p className="flex items-center gap-2 font-mono tabular-nums" dir="ltr">
                  <Phone className="h-3.5 w-3.5" />
                  {isBranchMode && branch?.phone ? branch.phone : settings.phone}
                </p>
              )}
              {(isBranchMode && branch?.address ? branch.address : settings.address) && (
                <p className="flex items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  {isBranchMode && branch?.address ? branch.address : settings.address}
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
              {(settings.instagramUrl || settings.facebookUrl) && (
                <div className="flex flex-wrap items-center gap-4 pt-2">
                  {settings.instagramUrl && (
                    <a
                      href={validateSafeHref(settings.instagramUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D8D4CC] underline underline-offset-4 hover:text-white"
                    >
                      إنستغرام
                    </a>
                  )}
                  {settings.facebookUrl && (
                    <a
                      href={validateSafeHref(settings.facebookUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D8D4CC] underline underline-offset-4 hover:text-white"
                    >
                      فيسبوك
                    </a>
                  )}
                </div>
              )}
            </div>
            <div className="space-y-2 text-xs">
              <h5 className="font-semibold text-white">بوابات العمل</h5>
              <div className="flex flex-col items-start gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/admin')}
                  className="text-[#B5B0A6] transition hover:text-white"
                >
                  لوحة إدارة المعرض
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/branch-portal')}
                  className="text-[#B5B0A6] transition hover:text-white"
                >
                  بوابة أصحاب الفروع
                </button>
              </div>
            </div>
          </motion.div>
          <div className="mx-auto mt-10 max-w-7xl border-t border-[#2E2C28] px-4 pt-6 text-xs text-[#8E8A82] sm:px-6 lg:px-8">
            © {new Date().getFullYear()} {settings.storeName} — جميع الحقوق محفوظة.
          </div>
        </footer>

        <ProductDetailModal
          product={selectedProduct}
          pricing={selectedProduct ? activePricingMap[selectedProduct.id] ?? null : null}
          showPrices={showPrices}
          currency={settings.currency}
          whatsappNumber={activeWhatsapp}
          isBranchMode={isBranchMode}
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
        />
      </div>
    </MotionConfig>
  );
}
