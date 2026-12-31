import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { StoreProvider } from './contexts/StoreContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { StorefrontView } from './components/store/StorefrontView';

const StandaloneProductPage = lazy(() =>
  import('./components/store/StandaloneProductPage').then((m) => ({
    default: m.StandaloneProductPage,
  }))
);
const RootOwnerVault = lazy(() =>
  import('./components/owner/RootOwnerVault').then((m) => ({
    default: m.RootOwnerVault,
  }))
);
const AdminDashboard = lazy(() =>
  import('./components/admin/AdminDashboard').then((m) => ({
    default: m.AdminDashboard,
  }))
);
const BranchPortal = lazy(() =>
  import('./components/branch-portal/BranchPortal').then((m) => ({
    default: m.BranchPortal,
  }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] text-sm text-[#6B6760]">
      جارٍ التحميل...
    </div>
  );
}

const BASE_PATH = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');

function stripBase(fullPathname: string): string {
  const clean = fullPathname || '/';
  if (!BASE_PATH) return clean;
  const lowerClean = clean.toLowerCase();
  const lowerBase = BASE_PATH.toLowerCase();
  if (lowerClean === lowerBase || lowerClean === `${lowerBase}/`) return '/';
  if (lowerClean.startsWith(`${lowerBase}/`)) return clean.slice(BASE_PATH.length) || '/';
  return clean;
}

function withBase(routePath: string): string {
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  return `${BASE_PATH}${normalized}` || '/';
}

function RouterShell() {
  const [pathname, setPathname] = useState<string>(() => stripBase(window.location.pathname));

  useEffect(() => {
    const onPop = () => setPathname(stripBase(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const cleanNext = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    const targetUrl = withBase(cleanNext);
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({}, '', targetUrl);
    }
    setPathname(cleanNext);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  // 1. Secret Root Owner Vault (zero links from storefront or admin dashboard)
  if (normalizedPath === '/sys-root-vault') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <RootOwnerVault onNavigate={navigate} />
      </Suspense>
    );
  }

  // 2. Main Administrator Commercial Dashboard
  if (normalizedPath === '/admin') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminDashboard onNavigate={navigate} />
      </Suspense>
    );
  }

  // 3. Branch Operator Orders Portal (scoped to single branchId)
  if (normalizedPath === '/branch-portal') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <BranchPortal onNavigate={navigate} />
      </Suspense>
    );
  }

  // 4. Standalone External QR/Barcode Product Page: /p/:productId or /product/:productId
  if (normalizedPath.startsWith('/p/') || normalizedPath.startsWith('/product/')) {
    const rawSeg = normalizedPath.startsWith('/p/')
      ? normalizedPath.slice(3)
      : normalizedPath.slice(9);
    const idOrSku = decodeURIComponent(rawSeg.split('/')[0] || '').trim();
    if (idOrSku) {
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <StandaloneProductPage productIdOrSku={idOrSku} onNavigate={navigate} />
        </Suspense>
      );
    }
  }

  // 5. Independent Sales Storefront Link: /branch/:slug
  if (normalizedPath.startsWith('/branch/')) {
    const slug = decodeURIComponent(normalizedPath.replace('/branch/', '').split('/')[0] || '').trim();
    return <StorefrontView branchSlug={slug} onNavigate={navigate} />;
  }

  // 6. Main Luxury Ceramic & Porcelain Storefront
  return <StorefrontView branchSlug={null} onNavigate={navigate} />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <StoreProvider>
          <RouterShell />
        </StoreProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
