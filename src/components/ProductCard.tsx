import React from 'react';
import { Heart, Plus } from 'lucide-react';
import type { StoreProduct } from '../types/store.ts';
import { formatIdr, type AppLanguage } from '../lib/format.ts';
import { ImageWithFallback } from './ImageWithFallback.tsx';

interface Props {
  product: StoreProduct;
  lang: AppLanguage;
  wishlisted?: boolean;
  onToggleWishlist?: (productId: string) => void;
  onOpen: (slug: string) => void;
  onQuickAdd: (product: StoreProduct) => void;
}

const RARITY_STYLES: Record<string, string> = {
  'Special Illustration Rare': 'text-amber-700 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/70',
  'Hyper Rare': 'text-amber-800 dark:text-amber-200 bg-yellow-200/90 dark:bg-yellow-950/70',
  'Illustration Rare': 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70',
  'Ultra Rare': 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70',
  'Double Rare': 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/70',
  Promo: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/70',
};

export const ProductCard: React.FC<Props> = ({
  product,
  lang,
  wishlisted = false,
  onToggleWishlist,
  onOpen,
  onQuickAdd,
}) => {
  const firstAvailable = product.variants.find((v) => v.quantityAvailable > 0) ?? product.variants[0];
  const inStock = product.totalAvailable > 0;
  const primaryCondition = firstAvailable?.condition?.code ?? null;
  const rarityLabel = product.card?.rarity ?? null;
  const setLabel = product.card?.set?.name ?? (product.category ? (lang === 'id' ? product.category.nameId : product.category.nameEn) : '');
  const rarityTone = rarityLabel
    ? RARITY_STYLES[rarityLabel] ?? 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800'
    : '';

  return (
    <article className="group flex flex-col rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-[0_1px_2px_rgba(11,18,32,0.04)] hover:shadow-[0_12px_28px_rgba(11,18,32,0.10)] dark:hover:shadow-[0_12px_28px_rgba(0,0,0,0.45)] transition-all duration-200 hover:-translate-y-0.5">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-[#0b1220]">
        <button
          type="button"
          onClick={() => onOpen(product.slug)}
          className="block h-full w-full text-left cursor-pointer"
          aria-label={`View ${product.title}`}
        >
          <ImageWithFallback
            src={product.primaryImage}
            alt={product.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        </button>

        {onToggleWishlist && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWishlist(product.id);
            }}
            aria-label={wishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
            className="absolute top-3 right-3 h-9 w-9 rounded-full bg-white/95 dark:bg-[#0b1220]/90 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-yellow-400 transition-colors cursor-pointer"
          >
            <Heart className={`w-4 h-4 ${wishlisted ? 'fill-red-500 text-red-500' : ''}`} />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        {/* Set name + compact rarity indicator */}
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
          <span className="text-slate-500 dark:text-slate-400 truncate">{setLabel}</span>
          {rarityLabel && (
            <span className={`px-2 py-0.5 rounded font-semibold whitespace-nowrap shrink-0 ${rarityTone}`}>
              {rarityLabel.replace('Special Illustration Rare', 'SIR').replace('Illustration Rare', 'IR')}
            </span>
          )}
        </div>

        {/* Product name */}
        <button
          type="button"
          onClick={() => onOpen(product.slug)}
          className="mt-2 text-left text-[15px] font-semibold leading-snug text-[#0b1220] dark:text-white hover:text-[#2563eb] dark:hover:text-[#facc15] transition-colors line-clamp-2 cursor-pointer"
        >
          {product.title}
        </button>

        {/* Unboxed card attributes: Language · Condition · Card Number */}
        <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
          {[
            product.card?.language,
            primaryCondition ? (lang === 'id' ? `Kondisi ${primaryCondition}` : primaryCondition) : null,
            product.card?.cardNumber ? `#${product.card.cardNumber}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || (product.category ? (lang === 'id' ? product.category.nameId : product.category.nameEn) : 'Sealed')}
        </div>

        {/* Price + Stock + Electric Blue Add button */}
        <div className="mt-auto pt-4 flex items-end justify-between gap-3 border-t border-slate-100 dark:border-slate-800/80">
          <div className="min-w-0">
            <div className="text-base font-bold tabular-nums text-[#0b1220] dark:text-white">
              {formatIdr(product.displayPriceIdr)}
            </div>
            <div className={`text-xs mt-0.5 font-medium ${inStock ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
              {inStock
                ? lang === 'id'
                  ? `Stok ${product.totalAvailable}`
                  : `${product.totalAvailable} available`
                : lang === 'id'
                  ? 'Stok habis'
                  : 'Out of stock'}
            </div>
          </div>

          <button
            type="button"
            disabled={!inStock || !firstAvailable}
            onClick={() => onQuickAdd(product)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {lang === 'id' ? 'Tambah' : 'Add'}
          </button>
        </div>
      </div>
    </article>
  );
};
