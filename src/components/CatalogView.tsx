import React, { useMemo, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import type { CardCondition, CardSet, ProductCategory, StoreProduct } from '../types/store.ts';
import { LANGUAGE_OPTIONS, RARITY_OPTIONS, type AppLanguage } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { ProductCard } from './ProductCard.tsx';

interface Props {
  products: StoreProduct[];
  categories: ProductCategory[];
  sets: CardSet[];
  conditions: CardCondition[];
  initialCategory?: string;
  initialSearch?: string;
  wishlistedIds: Set<string>;
  lang: AppLanguage;
  onOpenProduct: (slug: string) => void;
  onQuickAdd: (product: StoreProduct) => void;
  onToggleWishlist: (productId: string) => void;
}

export const CatalogView: React.FC<Props> = ({
  products,
  categories,
  sets,
  conditions,
  initialCategory = 'all',
  initialSearch = '',
  wishlistedIds,
  lang,
  onOpenProduct,
  onQuickAdd,
  onToggleWishlist,
}) => {
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState(initialCategory || 'all');
  const [setCode, setSetCode] = useState('all');
  const [rarity, setRarity] = useState('all');
  const [language, setLanguage] = useState('all');
  const [condition, setCondition] = useState('all');
  const [maxPrice, setMaxPrice] = useState('');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<'featured' | 'price_asc' | 'price_desc' | 'newest'>('featured');

  const filtered = useMemo(() => {
    let list = [...products];
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => {
        const hay = [
          p.title,
          p.sku,
          p.card?.cardName ?? '',
          p.card?.pokemonName ?? '',
          p.card?.cardNumber ?? '',
          p.card?.set?.name ?? '',
          p.category?.nameEn ?? '',
          p.category?.nameId ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }
    if (category !== 'all') list = list.filter((p) => p.category?.slug === category);
    if (setCode !== 'all') list = list.filter((p) => p.card?.set?.code === setCode);
    if (rarity !== 'all') list = list.filter((p) => p.card?.rarity === rarity);
    if (language !== 'all') list = list.filter((p) => p.card?.language === language);
    if (condition !== 'all') {
      list = list.filter((p) => p.variants.some((v) => v.condition?.code === condition && v.quantityAvailable > 0));
    }
    if (inStockOnly) list = list.filter((p) => p.totalAvailable > 0);
    const maxNum = Number(maxPrice);
    if (maxPrice && Number.isFinite(maxNum) && maxNum > 0) {
      list = list.filter((p) => p.displayPriceIdr <= maxNum);
    }
    if (sort === 'price_asc') list.sort((a, b) => a.displayPriceIdr - b.displayPriceIdr);
    else if (sort === 'price_desc') list.sort((a, b) => b.displayPriceIdr - a.displayPriceIdr);
    else if (sort === 'newest') list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    else list.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
    return list;
  }, [products, search, category, setCode, rarity, language, condition, maxPrice, inStockOnly, sort]);

  const resetFilters = () => {
    setSearch('');
    setCategory('all');
    setSetCode('all');
    setRarity('all');
    setLanguage('all');
    setCondition('all');
    setMaxPrice('');
    setInStockOnly(false);
    setSort('featured');
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t(lang, 'navCatalog')}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 tabular-nums">
            {filtered.length} {lang === 'id' ? 'produk ditemukan' : 'items available'}
          </p>
        </div>

        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {lang === 'id' ? 'Reset filter' : 'Reset filters'}
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 mb-8">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'searchPlaceholder')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort products"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
          >
            <option value="featured">{t(lang, 'sortFeatured')}</option>
            <option value="price_asc">{t(lang, 'sortPriceAsc')}</option>
            <option value="price_desc">{t(lang, 'sortPriceDesc')}</option>
            <option value="newest">{t(lang, 'sortNewest')}</option>
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Category"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{t(lang, 'allCategories')}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.slug}>{lang === 'id' ? c.nameId : c.nameEn}</option>
            ))}
          </select>

          <select
            value={setCode}
            onChange={(e) => setSetCode(e.target.value)}
            aria-label="Set"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{t(lang, 'allSets')}</option>
            {sets.map((s) => (
              <option key={s.id} value={s.code}>{s.name} ({s.language})</option>
            ))}
          </select>

          <select
            value={rarity}
            onChange={(e) => setRarity(e.target.value)}
            aria-label="Rarity"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{t(lang, 'allRarities')}</option>
            {RARITY_OPTIONS.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>

          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            aria-label="Language"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{t(lang, 'allLanguages')}</option>
            {LANGUAGE_OPTIONS.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>

          <select
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
            aria-label="Condition"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{t(lang, 'allConditions')}</option>
            {conditions.map((c) => (
              <option key={c.id} value={c.code}>{lang === 'id' ? c.nameId : c.nameEn}</option>
            ))}
          </select>

          <input
            type="number"
            min={0}
            step={50000}
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder={lang === 'id' ? 'Maks Harga (IDR)' : 'Max Price (IDR)'}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-slate-100"
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(e) => setInStockOnly(e.target.checked)}
            className="rounded border-slate-300 text-red-600 focus:ring-red-500"
          />
          {t(lang, 'inStockOnly')}
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="py-16 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {lang === 'id' ? 'Tidak ada produk yang cocok dengan filter Anda.' : 'No products match your current filters.'}
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-medium text-white dark:text-slate-900 cursor-pointer"
          >
            {lang === 'id' ? 'Tampilkan semua' : 'Show all products'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {filtered.map((product) => (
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
      )}
    </div>
  );
};
