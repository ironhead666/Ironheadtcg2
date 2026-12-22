import React from 'react';
import { Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import type { CartState } from '../types/store.ts';
import { formatIdr, type AppLanguage } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { ImageWithFallback } from './ImageWithFallback.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  cart: CartState;
  lang: AppLanguage;
  busy: boolean;
  onUpdateQty: (itemId: string, quantity: number) => void;
  onRemove: (itemId: string) => void;
  onCheckout: () => void;
  onBrowse: () => void;
}

export const CartDrawer: React.FC<Props> = ({
  open,
  onClose,
  cart,
  lang,
  busy,
  onUpdateQty,
  onRemove,
  onCheckout,
  onBrowse,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-md flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-slate-900 dark:text-slate-100" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {t(lang, 'cart')} ({cart.itemCount})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bag"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {cart.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center py-12">
              <ShoppingBag className="w-10 h-10 text-slate-300 dark:text-slate-600 mb-3 stroke-[1.5]" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{t(lang, 'emptyCart')}</p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onBrowse();
                }}
                className="mt-4 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
              >
                {t(lang, 'continueShopping')}
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {cart.items.map((item) => (
                <li key={item.id} className="py-4 flex gap-4">
                  <div className="h-20 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">
                    <ImageWithFallback src={item.primaryImage} alt={item.title} className="h-full w-full object-cover" />
                  </div>
                  <div className="flex flex-1 flex-col min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 line-clamp-2">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {[item.variantLabel, item.language, item.cardNumber].filter(Boolean).join(' · ')}
                    </div>
                    <div className="mt-auto pt-2 flex items-center justify-between gap-2">
                      <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg">
                        <button
                          type="button"
                          disabled={busy || item.quantity <= 1}
                          onClick={() => onUpdateQty(item.id, item.quantity - 1)}
                          aria-label="Decrease quantity"
                          className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-2.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busy || item.quantity >= item.quantityAvailable}
                          onClick={() => onUpdateQty(item.id, item.quantity + 1)}
                          aria-label="Increase quantity"
                          className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatIdr(item.lineTotalIdr)}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRemove(item.id)}
                          aria-label="Remove item"
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {cart.items.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-6 space-y-4 bg-slate-50/70 dark:bg-slate-950/50">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600 dark:text-slate-400">{t(lang, 'subtotal')}</span>
              <span className="text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {formatIdr(cart.subtotalIdr)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCheckout();
              }}
              className="w-full rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] py-3 text-sm font-semibold text-white transition-colors cursor-pointer"
            >
              {t(lang, 'proceedCheckout')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
