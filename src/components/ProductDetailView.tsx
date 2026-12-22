import React, { useEffect, useState } from 'react';
import { ArrowLeft, Heart, ShieldCheck, Truck } from 'lucide-react';
import type { StoreProduct } from '../types/store.ts';
import { formatIdr, type AppLanguage } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { ImageWithFallback } from './ImageWithFallback.tsx';
import { ProductCard } from './ProductCard.tsx';

interface Props {
  slug: string;
  lang: AppLanguage;
  wishlistedIds: Set<string>;
  onBack: () => void;
  onAddToCart: (product: StoreProduct, variantId: string, qty: number, goCheckout?: boolean) => void;
  onToggleWishlist: (productId: string) => void;
  onOpenProduct: (slug: string) => void;
  onProductViewed?: (product: StoreProduct) => void;
}

export const ProductDetailView: React.FC<Props> = ({
  slug,
  lang,
  wishlistedIds,
  onBack,
  onAddToCart,
  onToggleWishlist,
  onOpenProduct,
  onProductViewed,
}) => {
  const [product, setProduct] = useState<StoreProduct | null>(null);
  const [related, setRelated] = useState<StoreProduct[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [activeImage, setActiveImage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch(`/api/products/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (!res.ok) throw new Error('Product not found');
        return res.json();
      })
      .then((data: { product: StoreProduct; related: StoreProduct[] }) => {
        if (!active) return;
        setProduct(data.product);
        setRelated(data.related);
        setActiveImage(data.product.primaryImage);
        const firstAvail = data.product.variants.find((v) => v.quantityAvailable > 0) ?? data.product.variants[0];
        setSelectedVariantId(firstAvail?.id ?? '');
        setQuantity(1);
        onProductViewed?.(data.product);
      })
      .catch(() => {
        if (active) setError(lang === 'id' ? 'Produk tidak ditemukan.' : 'Unable to load product details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, lang]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 animate-pulse">
          <div className="lg:col-span-7 aspect-[4/3] rounded-2xl bg-slate-200 dark:bg-slate-800" />
          <div className="lg:col-span-5 space-y-4">
            <div className="h-6 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-10 w-full bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-8 w-40 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-28 w-full bg-slate-200 dark:bg-slate-800 rounded" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20 text-center">
        <p className="text-base text-slate-700 dark:text-slate-300">{error}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-sm text-white dark:text-slate-900 cursor-pointer"
        >
          Back to catalog
        </button>
      </div>
    );
  }

  const selectedVariant = product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0];
  const inStock = (selectedVariant?.quantityAvailable ?? 0) > 0;
  const price = selectedVariant?.effectivePriceIdr ?? product.sellingPriceIdr;
  const wishlisted = wishlistedIds.has(product.id);

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-16">
      <div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {lang === 'id' ? 'Kembali ke katalog' : 'Back to catalog'}
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Sticky gallery left */}
          <div className="lg:col-span-7 lg:sticky lg:top-24 space-y-4">
            <div className="aspect-[4/3] w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800">
              <ImageWithFallback src={activeImage || product.primaryImage} alt={product.title} className="h-full w-full object-cover" />
            </div>
            {product.images.length > 1 && (
              <div className="flex gap-3 overflow-x-auto pb-1">
                {product.images.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setActiveImage(img.url)}
                    className={`h-20 w-24 shrink-0 overflow-hidden rounded-lg border cursor-pointer ${
                      activeImage === img.url ? 'border-red-600' : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <ImageWithFallback src={img.url} alt={img.altText} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Contiguous purchase module right */}
          <div className="lg:col-span-5 space-y-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 lg:p-8">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {[
                  product.category ? (lang === 'id' ? product.category.nameId : product.category.nameEn) : null,
                  product.card?.set?.name,
                  product.card?.language,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
                {product.title}
              </h1>
              <div className="mt-3 flex items-baseline gap-3">
                <span className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatIdr(price)}
                </span>
                {product.marketPriceIdr > price && (
                  <span className="text-sm tabular-nums text-slate-400 line-through">
                    {formatIdr(product.marketPriceIdr)}
                  </span>
                )}
              </div>
              <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                SKU: {selectedVariant?.sku ?? product.sku}
              </div>
            </div>

            {/* Structured card specifications */}
            {product.card && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm py-4 border-y border-slate-200 dark:border-slate-800">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Pokémon</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">{product.card.pokemonName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Card Number</dt>
                  <dd className="font-mono text-slate-900 dark:text-slate-100">{product.card.cardNumber}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Rarity</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">{product.card.rarity}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Edition</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">{product.card.edition}</dd>
                </div>
                {product.card.hp && (
                  <div>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">HP</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">{product.card.hp}</dd>
                  </div>
                )}
                {product.card.illustrator && (
                  <div>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">Illustrator</dt>
                    <dd className="text-slate-900 dark:text-slate-100">{product.card.illustrator}</dd>
                  </div>
                )}
              </dl>
            )}

            {/* Condition / Physical Copy selector */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {t(lang, 'conditionNote')}
              </div>
              <div className="space-y-2">
                {product.variants.map((v) => {
                  const selected = v.id === selectedVariant?.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedVariantId(v.id);
                        setQuantity(1);
                      }}
                      className={`w-full flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-red-600 bg-red-50/50 dark:bg-red-950/30'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{v.label}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {v.quantityAvailable > 0
                            ? `${v.quantityAvailable} available${v.copySerial ? ` · Serial ${v.copySerial}` : ''}`
                            : 'Out of stock'}
                        </div>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatIdr(v.effectivePriceIdr)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {selectedVariant?.notes && (
                <p className="text-xs text-slate-500 dark:text-slate-400">Note: {selectedVariant.notes}</p>
              )}
            </div>

            {/* Qty + Actions */}
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <label className="text-xs text-slate-600 dark:text-slate-400" htmlFor="detail-qty">Qty</label>
                <input
                  id="detail-qty"
                  type="number"
                  min={1}
                  max={Math.max(1, selectedVariant?.quantityAvailable ?? 1)}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Math.min(selectedVariant?.quantityAvailable ?? 1, Number(e.target.value) || 1)))}
                  className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm tabular-nums text-slate-900 dark:text-slate-100"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedVariant?.quantityAvailable ?? 0} in stock
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!inStock || !selectedVariant}
                  onClick={() => selectedVariant && onAddToCart(product, selectedVariant.id, quantity, false)}
                  className="rounded-xl bg-[#0b1220] dark:bg-white py-3 text-sm font-semibold text-white dark:text-[#0b1220] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {inStock ? t(lang, 'addToCart') : t(lang, 'outOfStock')}
                </button>
                <button
                  type="button"
                  disabled={!inStock || !selectedVariant}
                  onClick={() => selectedVariant && onAddToCart(product, selectedVariant.id, quantity, true)}
                  className="rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] py-3 text-sm font-semibold text-white disabled:opacity-40 cursor-pointer"
                >
                  {t(lang, 'buyNow')}
                </button>
              </div>

              <button
                type="button"
                onClick={() => onToggleWishlist(product.id)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Heart className={`w-4 h-4 ${wishlisted ? 'fill-red-600 text-red-600' : ''}`} />
                {wishlisted ? t(lang, 'wishlistSaved') : t(lang, 'wishlistAdd')}
              </button>
            </div>

            <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              <p className="leading-relaxed">
                {lang === 'id' ? product.descriptionId || product.descriptionEn : product.descriptionEn}
              </p>
              <div className="flex gap-2.5">
                <ShieldCheck className="w-4 h-4 shrink-0 text-slate-800 dark:text-slate-200 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{t(lang, 'authenticityLabel')}</div>
                  <p className="mt-0.5">{product.authenticityNote}</p>
                </div>
              </div>
              <div className="flex gap-2.5">
                <Truck className="w-4 h-4 shrink-0 text-slate-800 dark:text-slate-200 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{t(lang, 'shippingLabel')}</div>
                  <p className="mt-0.5">{t(lang, 'shippingInfoText')}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {related.length > 0 && (
        <section className="pt-10 border-t border-slate-200 dark:border-slate-800">
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-6">{t(lang, 'relatedCards')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {related.map((r) => (
              <ProductCard
                key={r.id}
                product={r}
                lang={lang}
                onOpen={onOpenProduct}
                onQuickAdd={(prod) => {
                  const v = prod.variants.find((x) => x.quantityAvailable > 0);
                  if (v) onAddToCart(prod, v.id, 1, false);
                }}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
