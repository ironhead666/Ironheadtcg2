import React, { useState } from 'react';
import { ArrowRight, Search, ShieldCheck, Truck, Wallet } from 'lucide-react';
import type { AdBanner, ProductCategory, StoreProduct } from '../types/store.ts';
import type { AppLanguage } from '../lib/format.ts';
import { ProductCard } from './ProductCard.tsx';
import { ImageWithFallback } from './ImageWithFallback.tsx';
import { AdBannerSlot } from './AdBannerSlot.tsx';

const HERO_IMAGE = '/src/assets/images/hero_tcg_collector_vault_1797944194934.jpg';

interface Props {
  products: StoreProduct[];
  categories: ProductCategory[];
  recentlyViewed: StoreProduct[];
  adBanners: AdBanner[];
  wishlistedIds: Set<string>;
  lang: AppLanguage;
  onOpenCatalog: (categorySlug?: string, searchQuery?: string) => void;
  onOpenProduct: (slug: string) => void;
  onQuickAdd: (product: StoreProduct) => void;
  onToggleWishlist: (productId: string) => void;
}

export const StorefrontView: React.FC<Props> = ({
  products,
  categories,
  recentlyViewed,
  adBanners,
  wishlistedIds,
  lang,
  onOpenCatalog,
  onOpenProduct,
  onQuickAdd,
  onToggleWishlist,
}) => {
  const [heroSearch, setHeroSearch] = useState('');

  const topAd = adBanners.find((a) => a.placement === 'TOP_LEADERBOARD' && a.isActive) ?? null;
  const midAd = adBanners.find((a) => a.placement === 'MID_BANNER' && a.isActive) ?? null;
  const bottomLeftAd = adBanners.find((a) => a.placement === 'BOTTOM_LEFT' && a.isActive) ?? null;
  const bottomRightAd = adBanners.find((a) => a.placement === 'BOTTOM_RIGHT' && a.isActive) ?? null;

  const handleInternalAdLink = (path: string) => {
    const clean = path.trim();
    if (clean.startsWith('/catalog/')) {
      onOpenCatalog(clean.replace('/catalog/', '').split('?')[0]);
    } else if (clean.startsWith('/product/')) {
      onOpenProduct(clean.replace('/product/', '').split('?')[0]);
    } else {
      onOpenCatalog();
    }
  };

  const featured = products.filter((p) => p.isFeatured).slice(0, 4);
  const trending = products.filter((p) => p.productType === 'SINGLE_CARD' || p.productType === 'GRADED').slice(0, 4);
  const rareCards = products
    .filter((p) =>
      ['Special Illustration Rare', 'Hyper Rare', 'Illustration Rare', 'Ultra Rare'].includes(p.card?.rarity ?? ''),
    )
    .slice(0, 4);
  const boosterAndSealed = products
    .filter((p) => ['BOOSTER_PACK', 'BOOSTER_BOX', 'ETB', 'COLLECTION_BOX'].includes(p.productType))
    .slice(0, 4);
  const newArrivals = [...products]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 4);
  const bestSellers = [...products].sort((a, b) => b.totalAvailable - a.totalAvailable).slice(0, 4);

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onOpenCatalog(undefined, heroSearch.trim());
  };

  const renderSection = (
    title: string,
    subtitle: string,
    items: StoreProduct[],
    categorySlug?: string,
  ) => {
    if (items.length === 0) return null;
    return (
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-[#0b1220] dark:text-white">
              {title}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => onOpenCatalog(categorySlug)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2563eb] dark:text-[#facc15] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {lang === 'id' ? 'Lihat semua' : 'View all'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {items.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              lang={lang}
              wishlisted={wishlistedIds.has(product.id)}
              onToggleWishlist={onToggleWishlist}
              onOpen={onOpenProduct}
              onQuickAdd={onQuickAdd}
            />
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-16 pb-20">
      {/* Hero Banner: Midnight Navy + Electric Blue CTA + Pokémon Yellow Accent + Live Search */}
      <section className="bg-[#0b1220] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-semibold text-[#facc15] tracking-wide">
              {lang === 'id'
                ? 'IRONHEAD TCG STORE · Mojokerto, Jawa Timur'
                : 'IRONHEAD TCG STORE · Mojokerto, East Java'}
            </p>
            <h1 className="mt-3 text-3xl sm:text-4xl lg:text-[3rem] font-bold tracking-tight leading-[1.1] [text-wrap:balance]">
              {lang === 'id'
                ? 'Marketplace Kartu Pokémon TCG & Koleksi Sealed'
                : 'The Collector Marketplace for Pokémon TCG & Sealed Editions'}
            </h1>
            <p className="mt-4 text-[15px] leading-relaxed text-slate-300 max-w-xl">
              {lang === 'id'
                ? 'Jelajahi kartu satuan langka, produk graded, booster box Jepang & Inggris, serta ekspansi Bahasa Indonesia dengan pembayaran Transfer Bank & QRIS.'
                : 'Discover rare singles, graded slabs, Japanese & English booster boxes, and Indonesian expansions with bank transfer verification and dynamic QRIS checkout.'}
            </p>

            {/* Direct marketplace search bar */}
            <form onSubmit={handleHeroSearch} className="mt-6 flex flex-col sm:flex-row gap-2.5 max-w-xl">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={heroSearch}
                  onChange={(e) => setHeroSearch(e.target.value)}
                  placeholder={
                    lang === 'id'
                      ? 'Cari Pokémon, nomor kartu (199/165), atau set...'
                      : 'Search Pokémon, card # (199/165), or set...'
                  }
                  className="w-full rounded-xl border border-slate-700 bg-[#111a2e] pl-10 pr-4 py-3 text-sm text-white placeholder:text-slate-400"
                />
              </div>
              <button
                type="submit"
                className="rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-6 py-3 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {lang === 'id' ? 'Cari Kartu' : 'Search'}
              </button>
            </form>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenCatalog('single-cards')}
                className="rounded-xl bg-[#facc15] hover:bg-[#eab308] px-5 py-2.5 text-sm font-bold text-[#0b1220] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {lang === 'id' ? 'Belanja Kartu Satuan' : 'Shop Singles'}
              </button>
              <button
                type="button"
                onClick={() => onOpenCatalog('booster-boxes')}
                className="rounded-xl border border-slate-600 hover:border-white px-5 py-2.5 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {lang === 'id' ? 'Booster Box & Sealed' : 'Sealed Boxes'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-[400px] rounded-2xl overflow-hidden border border-slate-800 bg-[#111a2e]">
            <ImageWithFallback
              src={HERO_IMAGE}
              alt="IRONHEAD TCG STORE Mojokerto collector vault display"
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* Shop by Category */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <h2 className="text-xl font-bold tracking-tight text-[#0b1220] dark:text-white mb-4">
          {lang === 'id' ? 'Kategori Koleksi' : 'Shop by Category'}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
          {categories.slice(0, 12).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onOpenCatalog(cat.slug)}
              className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] hover:border-[#2563eb] dark:hover:border-[#facc15] transition-colors cursor-pointer"
            >
              <div className="text-sm font-semibold text-[#0b1220] dark:text-white truncate">
                {lang === 'id' ? cat.nameId : cat.nameEn}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                {cat.description}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Advertising Slot: Top Leaderboard */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6" aria-label="Sponsored banner">
        <AdBannerSlot
          placement="TOP_LEADERBOARD"
          ad={topAd}
          lang={lang}
          onInternalNavigate={handleInternalAdLink}
        />
      </section>

      {/* Featured Collections */}
      {renderSection(
        lang === 'id' ? 'Koleksi Unggulan' : 'Featured Collections',
        lang === 'id' ? 'Pilihan utama dari inventaris vault kami.' : 'Curated highlights from our active IDR vault.',
        featured,
      )}

      {/* Trending Cards */}
      {renderSection(
        lang === 'id' ? 'Kartu Populer' : 'Trending Cards',
        lang === 'id' ? 'Kartu satuan & graded paling diminati kolektor.' : 'Most viewed singles and graded collector slabs.',
        trending,
        'single-cards',
      )}

      {/* Rare Card Collections Banner + Grid */}
      {renderSection(
        lang === 'id' ? 'Koleksi Kartu Langka' : 'Rare Card Collections',
        lang === 'id' ? 'Illustration Rare, Special Illustration Rare, dan Hyper Rare.' : 'Illustration Rare, Special Illustration Rare, and Hyper Rare singles.',
        rareCards,
        'single-cards',
      )}

      {/* Advertising Slot: Mid-Page Banner */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6" aria-label="Mid-page advertisement">
        <AdBannerSlot
          placement="MID_BANNER"
          ad={midAd}
          lang={lang}
          onInternalNavigate={handleInternalAdLink}
        />
      </section>

      {/* Booster Packs & Sealed */}
      {renderSection(
        lang === 'id' ? 'Booster Pack & Sealed' : 'Booster Packs & Sealed',
        lang === 'id' ? 'Display box, pack satuan, dan Elite Trainer Box tersegel.' : 'Factory-sealed display boxes, single packs, and Elite Trainer Boxes.',
        boosterAndSealed,
        'booster-boxes',
      )}

      {/* New Arrivals */}
      {renderSection(
        lang === 'id' ? 'Produk Terbaru' : 'New Arrivals',
        lang === 'id' ? 'Baru masuk dan siap dikirim dari Mojokerto, Jawa Timur.' : 'Freshly added inventory ready to ship from Mojokerto, East Java.',
        newArrivals,
      )}

      {/* Best Sellers */}
      {renderSection(
        lang === 'id' ? 'Terlaris & Siap Kirim' : 'Best Sellers',
        lang === 'id' ? 'Produk dengan stok aktif terbanyak dan pengiriman cepat.' : 'Popular staples with deep live stock availability.',
        bestSellers,
      )}

      {/* Recently Viewed Products */}
      {recentlyViewed.length > 0 &&
        renderSection(
          lang === 'id' ? 'Baru Saja Dilihat' : 'Recently Viewed',
          lang === 'id' ? 'Lanjutkan menjelajahi produk yang terakhir Anda buka.' : 'Pick up where you left off.',
          recentlyViewed.slice(0, 4),
        )}

      {/* Advertising Slots: Dual Partner / Sponsor Cards */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6" aria-label="Partner advertisements">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <AdBannerSlot
            placement="BOTTOM_LEFT"
            ad={bottomLeftAd}
            lang={lang}
            compact
            onInternalNavigate={handleInternalAdLink}
          />
          <AdBannerSlot
            placement="BOTTOM_RIGHT"
            ad={bottomRightAd}
            lang={lang}
            compact
            onInternalNavigate={handleInternalAdLink}
          />
        </div>
      </section>

      {/* Collector Trust & Assurance Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-8 grid grid-cols-1 md:grid-cols-3 gap-8">
          <div>
            <ShieldCheck className="w-6 h-6 text-[#2563eb] dark:text-[#facc15] mb-3" />
            <h3 className="text-base font-semibold text-[#0b1220] dark:text-white">
              {lang === 'id' ? 'Standar Kondisi Transparan' : 'Transparent Condition Grading'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {lang === 'id'
                ? 'Setiap kartu satuan diklasifikasikan NM, LP, MP, HP, atau DMG dengan opsi pelacakan nomor salinan fisik.'
                : 'Every single card is graded NM, LP, MP, HP, or DMG with optional individual physical copy records.'}
            </p>
          </div>
          <div>
            <Wallet className="w-6 h-6 text-[#2563eb] dark:text-[#facc15] mb-3" />
            <h3 className="text-base font-semibold text-[#0b1220] dark:text-white">
              {lang === 'id' ? 'Transfer Bank & QRIS Aman' : 'Bank Transfer & QRIS Verification'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {lang === 'id'
                ? 'Pembayaran diverifikasi manual oleh Finance untuk transfer bank dan webhook bertanda tangan untuk QRIS.'
                : 'Manual Finance verification for BCA, Mandiri, BNI, BRI transfers and signed webhook checks for QRIS.'}
            </p>
          </div>
          <div>
            <Truck className="w-6 h-6 text-[#2563eb] dark:text-[#facc15] mb-3" />
            <h3 className="text-base font-semibold text-[#0b1220] dark:text-white">
              {lang === 'id' ? 'Pengemasan Kolektor' : 'Collector-Grade Shipping'}
            </h3>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {lang === 'id'
                ? 'Top loader, team bag, bubble wrap, dan kardus pelindung dikirim dari Mojokerto melalui J&T Express atau JNE.'
                : 'Dispatched from Mojokerto inside rigid top loaders, team bags, and armored cartons via J&T Express or JNE.'}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
