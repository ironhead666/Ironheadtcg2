export type AppLanguage = 'en' | 'id';

export function formatIdr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatJakartaDateTime(iso: string | Date | null | undefined, lang: AppLanguage = 'en'): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date) + ' WIB';
}

export function formatJakartaDate(iso: string | Date | null | undefined, lang: AppLanguage = 'en'): string {
  if (!iso) return '—';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(date);
}

export function isSafeMediaUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  if (url.startsWith('data:image/png;base64,') || url.startsWith('data:image/jpeg;base64,') || url.startsWith('data:image/webp;base64,')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const ORDER_STATUS_LABELS: Record<string, { en: string; id: string }> = {
  PENDING_PAYMENT: { en: 'Pending Payment', id: 'Menunggu Pembayaran' },
  PAYMENT_VERIFICATION: { en: 'Payment Verification', id: 'Verifikasi Pembayaran' },
  PAID: { en: 'Paid', id: 'Dibayar' },
  PROCESSING: { en: 'Processing', id: 'Diproses' },
  PACKING: { en: 'Packing', id: 'Dikemas' },
  READY_TO_SHIP: { en: 'Ready to Ship', id: 'Siap Dikirim' },
  SHIPPED: { en: 'Shipped', id: 'Dikirim' },
  DELIVERED: { en: 'Delivered', id: 'Terkirim' },
  COMPLETED: { en: 'Completed', id: 'Selesai' },
  CANCELLED: { en: 'Cancelled', id: 'Dibatalkan' },
  EXPIRED: { en: 'Expired', id: 'Kedaluwarsa' },
  RETURN_REQUESTED: { en: 'Return Requested', id: 'Pengajuan Retur' },
  REFUNDED: { en: 'Refunded', id: 'Dana Dikembalikan' },
};

export const PAYMENT_STATUS_LABELS: Record<string, { en: string; id: string }> = {
  WAITING_PAYMENT: { en: 'Waiting Payment', id: 'Menunggu Transfer' },
  PROOF_UPLOADED: { en: 'Proof Uploaded', id: 'Bukti Diunggah' },
  UNDER_VERIFICATION: { en: 'Under Verification', id: 'Sedang Diverifikasi' },
  VERIFIED: { en: 'Verified', id: 'Terverifikasi' },
  REJECTED: { en: 'Rejected', id: 'Ditolak' },
  EXPIRED: { en: 'Expired', id: 'Kedaluwarsa' },
  PENDING: { en: 'Pending', id: 'Menunggu' },
  SUCCESS: { en: 'Success', id: 'Berhasil' },
  FAILED: { en: 'Failed', id: 'Gagal' },
  CANCELLED: { en: 'Cancelled', id: 'Dibatalkan' },
};

export const RARITY_OPTIONS = [
  'Common',
  'Uncommon',
  'Rare',
  'Double Rare',
  'Ultra Rare',
  'Illustration Rare',
  'Special Illustration Rare',
  'Hyper Rare',
  'Promo',
] as const;

export const LANGUAGE_OPTIONS = [
  { code: 'EN', label: 'English' },
  { code: 'JP', label: 'Japanese' },
  { code: 'ID', label: 'Indonesian' },
  { code: 'KR', label: 'Korean' },
  { code: 'ZH', label: 'Chinese' },
] as const;

export const PRODUCT_TYPES = [
  'SINGLE_CARD',
  'BOOSTER_PACK',
  'BOOSTER_BOX',
  'ETB',
  'COLLECTION_BOX',
  'PROMO',
  'GRADED',
  'ACCESSORY',
  'SLEEVES',
  'DECK_BOX',
  'PLAYMAT',
] as const;

export const ALL_ORDER_STATUSES = Object.keys(ORDER_STATUS_LABELS);
