import React from 'react';
import { ArrowUpRight, Megaphone } from 'lucide-react';
import type { AdBanner, AdPlacement } from '../types/store.ts';
import type { AppLanguage } from '../lib/format.ts';
import { ImageWithFallback } from './ImageWithFallback.tsx';

const WA_AD_INQUIRY =
  'https://wa.me/6281338833736?text=' +
  encodeURIComponent('Halo IRONHEAD TCG STORE, saya tertarik memasang iklan di website storefront.');

const SLOT_META: Record<
  AdPlacement,
  { sizeHint: string; labelEn: string; labelId: string }
> = {
  TOP_LEADERBOARD: {
    sizeHint: '1200 × 200 px',
    labelEn: 'Top Banner Space Available',
    labelId: 'Ruang Banner Atas Tersedia',
  },
  MID_BANNER: {
    sizeHint: '1200 × 240 px',
    labelEn: 'Mid-Page Promo Space Available',
    labelId: 'Ruang Iklan Tengah Tersedia',
  },
  BOTTOM_LEFT: {
    sizeHint: '600 × 260 px',
    labelEn: 'Partner Spotlight Slot',
    labelId: 'Slot Partner / Sponsor',
  },
  BOTTOM_RIGHT: {
    sizeHint: '600 × 260 px',
    labelEn: 'Featured Sponsor Slot',
    labelId: 'Slot Sponsor Unggulan',
  },
};

function isExternalHref(href: string): boolean {
  return href.startsWith('https://');
}

interface Props {
  placement: AdPlacement;
  ad?: AdBanner | null;
  lang: AppLanguage;
  compact?: boolean;
  onInternalNavigate?: (path: string) => void;
}

export const AdBannerSlot: React.FC<Props> = ({
  placement,
  ad,
  lang,
  compact = false,
  onInternalNavigate,
}) => {
  const meta = SLOT_META[placement];

  if (!ad) {
    return (
      <div
        className={`rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111a2e] ${
          compact ? 'p-5 min-h-[156px]' : 'px-6 py-5 min-h-[112px]'
        } flex flex-col sm:flex-row sm:items-center justify-between gap-4`}
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 text-[#2563eb] dark:text-[#facc15]">
            <Megaphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {lang === 'id' ? 'Iklan' : 'Ad Space'}
              </span>
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                {meta.sizeHint}
              </span>
            </div>
            <h3 className="mt-0.5 text-sm font-semibold text-[#0b1220] dark:text-white">
              {lang === 'id' ? meta.labelId : meta.labelEn}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {lang === 'id'
                ? 'Promosikan toko, break live, turnamen, atau aksesori TCG Anda di IRONHEAD TCG STORE.'
                : 'Promote your TCG shop, live breaks, tournaments, or card accessories to active collectors.'}
            </p>
          </div>
        </div>
        <a
          href={WA_AD_INQUIRY}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-600 hover:border-[#2563eb] dark:hover:border-[#facc15] px-4 py-2 text-xs font-semibold text-[#0b1220] dark:text-white whitespace-nowrap shrink-0 transition-colors"
        >
          {lang === 'id' ? 'Pasang Iklan' : 'Advertise Here'}
          <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
      </div>
    );
  }

  const href = ad.linkUrl.trim();
  const content = (
    <div
      className={`group relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0b1220] text-white ${
        compact ? 'min-h-[190px]' : 'min-h-[136px] sm:min-h-[156px]'
      } flex items-stretch`}
    >
      {ad.imageUrl && (
        <ImageWithFallback
          src={ad.imageUrl}
          alt={ad.title}
          className="absolute inset-0 w-full h-full object-cover opacity-55 group-hover:scale-[1.02] transition-transform duration-300"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-[#0b1220]/95 via-[#0b1220]/80 to-[#0b1220]/35" />

      <div className="relative z-10 w-full px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="max-w-xl">
          <span className="inline-block text-[10px] font-semibold uppercase tracking-wider text-[#facc15]">
            {ad.sponsorLabel || (lang === 'id' ? 'Sponsor' : 'Sponsored')}
          </span>
          <h3 className="mt-1 text-lg sm:text-xl font-bold tracking-tight text-white">
            {ad.title}
          </h3>
          {ad.subtitle && (
            <p className="mt-1 text-xs sm:text-sm text-slate-200 line-clamp-2">
              {ad.subtitle}
            </p>
          )}
        </div>
        {href && (
          <span className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] group-hover:bg-[#1d4ed8] px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors">
            {ad.ctaLabel || (lang === 'id' ? 'Lihat Promo' : 'Learn More')}
            <ArrowUpRight className="w-3.5 h-3.5" />
          </span>
        )}
      </div>
    </div>
  );

  if (!href) return content;

  if (isExternalHref(href)) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer sponsored"
        className="block focus:outline-none focus:ring-2 focus:ring-[#2563eb] rounded-2xl"
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onInternalNavigate?.(href)}
      className="block w-full text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#2563eb] rounded-2xl"
    >
      {content}
    </button>
  );
};
