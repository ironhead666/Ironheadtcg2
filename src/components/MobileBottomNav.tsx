import React from 'react';
import { Home, LayoutGrid, Shield, ShoppingBag, User } from 'lucide-react';
import type { ActiveRoute } from '../types/store.ts';
import type { AppLanguage } from '../lib/format.ts';

interface Props {
  route: ActiveRoute;
  cartCount: number;
  isStaff: boolean;
  lang: AppLanguage;
  onNavigate: (next: ActiveRoute) => void;
  onOpenCart: () => void;
}

export const MobileBottomNav: React.FC<Props> = ({
  route,
  cartCount,
  isStaff,
  lang,
  onNavigate,
  onOpenCart,
}) => {
  const items: Array<{ key: string; label: string; active: boolean; icon: React.ReactNode; onClick: () => void }> = [
    {
      key: 'home',
      label: lang === 'id' ? 'Beranda' : 'Home',
      active: route.view === 'store',
      icon: <Home className="w-5 h-5" />,
      onClick: () => onNavigate({ view: 'store' }),
    },
    {
      key: 'catalog',
      label: lang === 'id' ? 'Katalog' : 'Catalog',
      active: route.view === 'catalog' || route.view === 'product',
      icon: <LayoutGrid className="w-5 h-5" />,
      onClick: () => onNavigate({ view: 'catalog' }),
    },
    {
      key: 'bag',
      label: cartCount > 0 ? `${lang === 'id' ? 'Tas' : 'Bag'} (${cartCount})` : lang === 'id' ? 'Tas' : 'Bag',
      active: route.view === 'checkout' || route.view === 'payment',
      icon: <ShoppingBag className="w-5 h-5" />,
      onClick: onOpenCart,
    },
    {
      key: 'account',
      label: lang === 'id' ? 'Akun' : 'Account',
      active: route.view === 'account',
      icon: <User className="w-5 h-5" />,
      onClick: () => onNavigate({ view: 'account' }),
    },
  ];

  if (isStaff) {
    items.push({
      key: 'admin',
      label: 'Admin',
      active: route.view === 'admin',
      icon: <Shield className="w-5 h-5" />,
      onClick: () => onNavigate({ view: 'admin' }),
    });
  }

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 dark:bg-[#0b1220]/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 px-2 flex items-center justify-around"
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.onClick}
          className={`flex flex-col items-center justify-center gap-0.5 min-w-[56px] min-h-[44px] text-[11px] font-medium transition-colors cursor-pointer ${
            item.active
              ? 'text-[#2563eb] dark:text-[#facc15]'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          {item.icon}
          <span className="truncate max-w-[68px]">{item.label}</span>
        </button>
      ))}
    </nav>
  );
};
