import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { StoreProvider } from './contexts/StoreContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { StorefrontView } from './components/store/StorefrontView';
import { StandaloneProductPage } from './components/store/StandaloneProductPage';
import { RootOwnerVault } from './components/owner/RootOwnerVault';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { BranchPortal } from './components/branch-portal/BranchPortal';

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
    return <RootOwnerVault onNavigate={navigate} />;
  }

  // 2. Main Administrator Commercial Dashboard
  if (normalizedPath === '/admin') {
    return <AdminDashboard onNavigate={navigate} />;
  }

  // 3. Branch Operator Orders Portal (scoped to single branchId)
  if (normalizedPath === '/branch-portal') {
    return <BranchPortal onNavigate={navigate} />;
  }

  // 4. Standalone External QR/Barcode Product Page: /p/:productId or /product/:productId
  if (normalizedPath.startsWith('/p/') || normalizedPath.startsWith('/product/')) {
    const rawSeg = normalizedPath.startsWith('/p/')
      ? normalizedPath.slice(3)
      : normalizedPath.slice(9);
    const idOrSku = decodeURIComponent(rawSeg.split('/')[0] || '').trim();
    if (idOrSku) {
      return <StandaloneProductPage productIdOrSku={idOrSku} onNavigate={navigate} />;
    }
  }

  // 5. Independent Branch Storefront Link: /branch/:slug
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
