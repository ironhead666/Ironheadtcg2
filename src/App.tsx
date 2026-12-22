import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { Moon, ShoppingBag, Sun } from 'lucide-react';
import type {
  ActiveRoute,
  AdBanner,
  AuthUserProfile,
  BankAccount,
  CardCondition,
  CardSet,
  CartState,
  CustomerAddress,
  ProductCategory,
  ShippingMethod,
  StoreProduct,
} from './types/store.ts';
import type { AppLanguage } from './lib/format.ts';
import { t } from './lib/i18n.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import { StorefrontView } from './components/StorefrontView.tsx';
import { CatalogView } from './components/CatalogView.tsx';
import { ProductDetailView } from './components/ProductDetailView.tsx';
import { CartDrawer } from './components/CartDrawer.tsx';
import { CheckoutView } from './components/CheckoutView.tsx';
import { PaymentView } from './components/PaymentView.tsx';
import { CustomerDashboard } from './components/CustomerDashboard.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstall.tsx';
import { MobileBottomNav } from './components/MobileBottomNav.tsx';

export default function App() {
  const [route, setRoute] = useState<ActiveRoute>({ view: 'store' });
  const [lang, setLang] = useState<AppLanguage>(() => {
    const saved = localStorage.getItem('ptcg_lang');
    return saved === 'id' ? 'id' : 'en';
  });
  const [dark, setDark] = useState<boolean>(() => {
    return localStorage.getItem('ptcg_theme') === 'dark';
  });

  // Public catalog data
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [sets, setSets] = useState<CardSet[]>([]);
  const [conditions, setConditions] = useState<CardCondition[]>([]);
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [shippingMethods, setShippingMethods] = useState<ShippingMethod[]>([]);
  const [adBanners, setAdBanners] = useState<AdBanner[]>([]);
  const [qrisMode, setQrisMode] = useState('sandbox');
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  // Auth & user data
  const [user, setUser] = useState<AuthUserProfile | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [cart, setCart] = useState<CartState>({ items: [], subtotalIdr: 0, totalWeightGrams: 0, itemCount: 0 });
  const [wishlistedIds, setWishlistedIds] = useState<Set<string>>(new Set());
  const [recentSlugs, setRecentSlugs] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('ptcg_recent');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? '' : curr)), 3200);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('ptcg_theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    localStorage.setItem('ptcg_lang', lang);
  }, [lang]);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const [metaRes, prodRes] = await Promise.all([
        fetch('/api/meta'),
        fetch('/api/products'),
      ]);
      if (metaRes.ok) {
        const meta = await metaRes.json();
        setCategories(meta.categories ?? []);
        setSets(meta.sets ?? []);
        setConditions(meta.conditions ?? []);
        setBanks(meta.banks ?? []);
        setShippingMethods(meta.shippingMethods ?? []);
        setAdBanners(Array.isArray(meta.adBanners) ? meta.adBanners : []);
        setQrisMode(meta.qrisMode ?? 'sandbox');
      }
      if (prodRes.ok) {
        const pd = await prodRes.json();
        setProducts(pd.products ?? []);
      }
    } catch (err) {
      console.error('Catalog fetch error:', err);
      showToast('Unable to load store catalog.');
    } finally {
      setLoadingCatalog(false);
    }
  }, [showToast]);

  const loadUserState = useCallback(async () => {
    try {
      const [meRes, cartRes, wishRes] = await Promise.all([
        authFetch('/api/me'),
        authFetch('/api/cart'),
        authFetch('/api/wishlist'),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        setUser(me.user);
        setAddresses(me.addresses ?? []);
      }
      if (cartRes.ok) setCart(await cartRes.json());
      if (wishRes.ok) {
        const wd = await wishRes.json();
        setWishlistedIds(new Set((wd.items ?? []).map((w: { productId: string }) => w.productId)));
      }
    } catch (err) {
      console.error('User sync failed:', err);
    }
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser) {
        loadUserState();
      } else {
        setUser(null);
        setAddresses([]);
        setCart({ items: [], subtotalIdr: 0, totalWeightGrams: 0, itemCount: 0 });
        setWishlistedIds(new Set());
      }
    });
    return () => unsub();
  }, [loadUserState]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      showToast(lang === 'id' ? 'Berhasil masuk.' : 'Signed in successfully.');
    } catch (err) {
      console.error('Sign in failed:', err);
      showToast('Sign-in was cancelled or blocked.');
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setRoute({ view: 'store' });
    showToast(lang === 'id' ? 'Berhasil keluar.' : 'Signed out.');
  };

  const handleAddToCart = async (
    product: StoreProduct,
    variantId?: string,
    quantity = 1,
    goCheckout = false,
  ) => {
    const targetVariant =
      variantId ??
      product.variants.find((v) => v.quantityAvailable > 0)?.id ??
      product.variants[0]?.id;
    if (!targetVariant) return;

    if (!auth.currentUser) {
      showToast(lang === 'id' ? 'Silakan masuk terlebih dahulu untuk berbelanja.' : 'Please sign in to add items to your bag.');
      await handleSignIn();
      if (!auth.currentUser) return;
    }

    setBusy(true);
    try {
      const res = await authFetch('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id, variantId: targetVariant, quantity }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not add item.');
        return;
      }
      setCart(data);
      if (goCheckout) {
        setRoute({ view: 'checkout' });
      } else {
        setCartOpen(true);
      }
    } catch {
      showToast('Unable to update bag.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateQty = async (itemId: string, quantity: number) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/cart/items/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      if (res.ok) setCart(await res.json());
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveCartItem = async (itemId: string) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      if (res.ok) setCart(await res.json());
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!auth.currentUser) {
      await handleSignIn();
      if (!auth.currentUser) return;
    }
    const res = await authFetch('/api/wishlist/toggle', {
      method: 'POST',
      body: JSON.stringify({ productId }),
    });
    if (res.ok) {
      const { wishlisted } = await res.json();
      setWishlistedIds((prev) => {
        const next = new Set(prev);
        if (wishlisted) next.add(productId);
        else next.delete(productId);
        return next;
      });
      showToast(wishlisted ? 'Saved to wishlist.' : 'Removed from wishlist.');
    }
  };

  const recordRecentlyViewed = useCallback((product: StoreProduct) => {
    setRecentSlugs((prev) => {
      const next = [product.slug, ...prev.filter((s) => s !== product.slug)].slice(0, 8);
      try {
        localStorage.setItem('ptcg_recent', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const recentlyViewed = recentSlugs
    .map((slug) => products.find((p) => p.slug === slug))
    .filter((p): p is StoreProduct => Boolean(p));

  const navigate = (next: ActiveRoute) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isStaff = Boolean(user?.roles.some((r) => r !== 'CUSTOMER'));

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f6fa] text-[#0b1220] dark:bg-[#0b1220] dark:text-slate-100 pb-16 md:pb-0 transition-colors">
      {/* Top Bar Contract: strictly 3 zones on one horizontal row */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-[#0b1220]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="h-full max-w-7xl mx-auto px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => navigate({ view: 'store' })}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t(lang, 'brand')}
          </button>

          {/* Zone 2: 4–5 clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={() => navigate({ view: 'catalog' })}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${route.view === 'catalog' && !route.category ? 'text-slate-900 dark:text-white underline underline-offset-4' : ''}`}
            >
              {t(lang, 'navCatalog')}
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'catalog', category: 'single-cards' })}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t(lang, 'navSingles')}
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'catalog', category: 'booster-boxes' })}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t(lang, 'navSealed')}
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'account' })}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${route.view === 'account' ? 'text-slate-900 dark:text-white underline underline-offset-4' : ''}`}
            >
              {t(lang, 'navAccount')}
            </button>
            {isStaff && (
              <button
                type="button"
                onClick={() => navigate({ view: 'admin' })}
                className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${route.view === 'admin' ? 'text-slate-900 dark:text-white underline underline-offset-4' : ''}`}
              >
                {t(lang, 'navAdmin')}
              </button>
            )}
          </nav>

          {/* Zone 3: 1 primary action */}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>{t(lang, 'cart')} ({cart.itemCount})</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {loadingCatalog && route.view === 'store' ? (
          <div className="max-w-7xl mx-auto px-6 py-16 animate-pulse space-y-8">
            <div className="h-[420px] rounded-2xl bg-slate-200 dark:bg-slate-800" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[1, 2, 3].map((i) => <div key={i} className="h-80 rounded-xl bg-slate-200 dark:bg-slate-800" />)}
            </div>
          </div>
        ) : route.view === 'store' ? (
          <StorefrontView
            products={products}
            categories={categories}
            recentlyViewed={recentlyViewed}
            adBanners={adBanners}
            wishlistedIds={wishlistedIds}
            lang={lang}
            onOpenCatalog={(cat, q) => navigate({ view: 'catalog', category: cat, search: q })}
            onOpenProduct={(slug) => navigate({ view: 'product', slug })}
            onQuickAdd={(p) => handleAddToCart(p)}
            onToggleWishlist={handleToggleWishlist}
          />
        ) : route.view === 'catalog' ? (
          <CatalogView
            key={`${route.category ?? 'all'}-${route.search ?? ''}`}
            products={products}
            categories={categories}
            sets={sets}
            conditions={conditions}
            initialCategory={route.category}
            initialSearch={route.search}
            wishlistedIds={wishlistedIds}
            lang={lang}
            onOpenProduct={(slug) => navigate({ view: 'product', slug })}
            onQuickAdd={(p) => handleAddToCart(p)}
            onToggleWishlist={handleToggleWishlist}
          />
        ) : route.view === 'product' ? (
          <ProductDetailView
            slug={route.slug}
            lang={lang}
            wishlistedIds={wishlistedIds}
            onBack={() => navigate({ view: 'catalog' })}
            onAddToCart={handleAddToCart}
            onToggleWishlist={handleToggleWishlist}
            onOpenProduct={(slug) => navigate({ view: 'product', slug })}
            onProductViewed={recordRecentlyViewed}
          />
        ) : route.view === 'checkout' ? (
          <CheckoutView
            cart={cart}
            addresses={addresses}
            banks={banks}
            shippingMethods={shippingMethods}
            qrisMode={qrisMode}
            lang={lang}
            onOrderCreated={(orderId) => {
              loadUserState();
              loadCatalog();
              navigate({ view: 'payment', orderId });
            }}
            onBack={() => navigate({ view: 'catalog' })}
          />
        ) : route.view === 'payment' ? (
          <PaymentView
            orderId={route.orderId}
            lang={lang}
            onBack={() => navigate({ view: 'account' })}
          />
        ) : route.view === 'account' ? (
          <CustomerDashboard
            user={user}
            lang={lang}
            onSignIn={handleSignIn}
            onOpenOrder={(orderId) => navigate({ view: 'payment', orderId })}
            onOpenProduct={(slug) => navigate({ view: 'product', slug })}
            onAddressesChanged={setAddresses}
          />
        ) : (
          <AdminDashboard
            user={user}
            lang={lang}
            categories={categories}
            sets={sets}
            products={products}
            onRefreshCatalog={loadCatalog}
            onSignIn={handleSignIn}
          />
        )}
      </main>

      {/* Footer with theme, language, auth, PWA install, and mobile navigation */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e]">
        <div className="max-w-7xl mx-auto px-6 py-10 flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              {t(lang, 'brand')}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Mojosari, Kabupaten Mojokerto, Jawa Timur · IDR · Asia/Jakarta (WIB) · Bank Transfer &amp; QRIS ({qrisMode})
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Mobile quick links */}
            <div className="flex md:hidden items-center gap-3 text-xs font-medium text-slate-600 dark:text-slate-300 w-full pb-2 border-b border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => navigate({ view: 'catalog' })} className="cursor-pointer">{t(lang, 'navCatalog')}</button>
              <button type="button" onClick={() => navigate({ view: 'account' })} className="cursor-pointer">{t(lang, 'navAccount')}</button>
              {isStaff && (
                <button type="button" onClick={() => navigate({ view: 'admin' })} className="cursor-pointer">{t(lang, 'navAdmin')}</button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'en' ? 'id' : 'en'))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {lang === 'en' ? 'EN / ID' : 'ID / EN'}
            </button>

            <button
              type="button"
              onClick={() => setDark((prev) => !prev)}
              aria-label="Toggle color theme"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {dark ? 'Light' : 'Dark'}
            </button>

            <PWAInstallButton label={t(lang, 'installApp')} />

            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {t(lang, 'signOut')}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="rounded-lg bg-slate-900 dark:bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
              >
                {t(lang, 'signIn')}
              </button>
            )}
          </div>
        </div>
      </footer>

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        lang={lang}
        busy={busy}
        onUpdateQty={handleUpdateQty}
        onRemove={handleRemoveCartItem}
        onCheckout={() => navigate({ view: 'checkout' })}
        onBrowse={() => navigate({ view: 'catalog' })}
      />

      <MobileBottomNav
        route={route}
        cartCount={cart.itemCount}
        isStaff={isStaff}
        lang={lang}
        onNavigate={navigate}
        onOpenCart={() => setCartOpen(true)}
      />

      <OfflineIndicator label={t(lang, 'offlineBanner')} />

      {toast && (
        <div className="fixed bottom-20 md:bottom-4 right-4 z-50 rounded-lg bg-[#0b1220] dark:bg-[#facc15] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#0b1220] shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
