import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './contexts/AuthContext';
import { StoreProvider } from './contexts/StoreContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { StorefrontView } from './components/store/StorefrontView';
import { RootOwnerVault } from './components/owner/RootOwnerVault';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { BranchPortal } from './components/branch-portal/BranchPortal';

function RouterShell() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setPathname(nextPath);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // 1. Secret Root Owner Vault (zero links from storefront or admin dashboard)
  if (pathname === '/sys-root-vault') {
    return <RootOwnerVault onNavigate={navigate} />;
  }

  // 2. Main Administrator Commercial Dashboard
  if (pathname === '/admin') {
    return <AdminDashboard onNavigate={navigate} />;
  }

  // 3. Branch Operator Orders Portal (zero prices, scoped to single branchId)
  if (pathname === '/branch-portal') {
    return <BranchPortal onNavigate={navigate} />;
  }

  // 4. Independent Branch Storefront Link: /branch/:slug
  if (pathname.startsWith('/branch/')) {
    const slug = decodeURIComponent(pathname.replace('/branch/', '').split('/')[0] || '').trim();
    return <StorefrontView branchSlug={slug} onNavigate={navigate} />;
  }

  // 5. Main Luxury Ceramic & Porcelain Storefront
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
