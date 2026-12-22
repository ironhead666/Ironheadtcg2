import { logAudit } from './helpers.ts';

export const DEFAULT_ADMIN_WA_LOCAL = '081338833736';
export const DEFAULT_ADMIN_WA_INTL = '6281338833736';

export function normalizeWaNumber(raw?: string): string {
  const digits = (raw || DEFAULT_ADMIN_WA_INTL).replace(/\D/g, '');
  if (!digits) return DEFAULT_ADMIN_WA_INTL;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

export function getAdminWaNumber(): string {
  return normalizeWaNumber(process.env['WHATSAPP_ADMIN_NUMBER'] || DEFAULT_ADMIN_WA_INTL);
}

export function buildWaMeUrl(message: string, targetOverride?: string): string {
  const target = normalizeWaNumber(targetOverride || getAdminWaNumber());
  return `https://wa.me/${target}?text=${encodeURIComponent(message)}`;
}

export function formatOrderWaMessage(params: {
  event: 'NEW_ORDER' | 'PROOF_UPLOADED' | 'PAYMENT_VERIFIED' | 'PAYMENT_REJECTED' | 'QRIS_PAID' | 'ORDER_STATUS' | 'ORDER_CANCELLED';
  orderNumber: string;
  totalIdr: number;
  paymentMethod?: string;
  referenceCode?: string;
  customerEmail?: string;
  customerName?: string;
  statusLabel?: string;
  note?: string;
}): string {
  const amount = `Rp${Math.round(params.totalIdr).toLocaleString('id-ID')}`;
  const headerMap: Record<typeof params.event, string> = {
    NEW_ORDER: 'Pesanan Baru — IRONHEAD TCG STORE (Mojokerto)',
    PROOF_UPLOADED: 'Bukti Transfer Diunggah — IRONHEAD TCG STORE (Mojokerto)',
    PAYMENT_VERIFIED: 'Pembayaran Diverifikasi — IRONHEAD TCG STORE (Mojokerto)',
    PAYMENT_REJECTED: 'Bukti Transfer Ditolak — IRONHEAD TCG STORE (Mojokerto)',
    QRIS_PAID: 'Pembayaran QRIS Berhasil — IRONHEAD TCG STORE (Mojokerto)',
    ORDER_STATUS: 'Update Status Pesanan — IRONHEAD TCG STORE (Mojokerto)',
    ORDER_CANCELLED: 'Pesanan Dibatalkan — IRONHEAD TCG STORE (Mojokerto)',
  };

  const lines = [
    `*${headerMap[params.event]}*`,
    `No. Pesanan: ${params.orderNumber}`,
    `Total: ${amount}`,
  ];
  if (params.paymentMethod) {
    lines.push(`Metode: ${params.paymentMethod === 'QRIS' ? 'QRIS' : 'Transfer Bank'}`);
  }
  if (params.referenceCode) {
    lines.push(`Ref Bayar: ${params.referenceCode}`);
  }
  if (params.customerName || params.customerEmail) {
    lines.push(`Pelanggan: ${[params.customerName, params.customerEmail].filter(Boolean).join(' / ')}`);
  }
  if (params.statusLabel) {
    lines.push(`Status: ${params.statusLabel}`);
  }
  if (params.note) {
    lines.push(`Catatan: ${params.note}`);
  }
  lines.push(`Waktu: ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }).format(new Date())} WIB`);
  return lines.join('\n');
}

export async function sendWhatsAppAdminAlert(params: {
  event: 'NEW_ORDER' | 'PROOF_UPLOADED' | 'PAYMENT_VERIFIED' | 'PAYMENT_REJECTED' | 'QRIS_PAID' | 'ORDER_STATUS' | 'ORDER_CANCELLED';
  orderId: string;
  orderNumber: string;
  totalIdr: number;
  paymentMethod?: string;
  referenceCode?: string;
  customerEmail?: string;
  customerName?: string;
  statusLabel?: string;
  note?: string;
}): Promise<{ dispatched: boolean; targetNumber: string; waLink: string }> {
  const targetNumber = getAdminWaNumber();
  const message = formatOrderWaMessage(params);
  const waLink = buildWaMeUrl(message, targetNumber);

  const gatewayUrl = (process.env['WHATSAPP_GATEWAY_URL'] ?? '').trim();
  const gatewayToken = (process.env['WHATSAPP_GATEWAY_TOKEN'] ?? '').trim();

  let dispatched = false;
  let deliveryStatus = 'QUEUED_NO_GATEWAY';

  if (gatewayUrl && gatewayToken) {
    try {
      const parsedUrl = new URL(gatewayUrl);
      if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
        const resp = await fetch(parsedUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: gatewayToken,
          },
          body: JSON.stringify({
            target: targetNumber,
            to: targetNumber,
            message,
          }),
          signal: AbortSignal.timeout(8000),
        });
        dispatched = resp.ok;
        deliveryStatus = resp.ok ? 'SENT_VIA_GATEWAY' : `GATEWAY_HTTP_${resp.status}`;
      }
    } catch (err) {
      console.error('WhatsApp gateway dispatch error:', err);
      deliveryStatus = 'GATEWAY_ERROR';
    }
  }

  await logAudit({
    actorEmail: 'system:whatsapp',
    action: dispatched ? 'WHATSAPP_NOTIFICATION_SENT' : 'WHATSAPP_NOTIFICATION_QUEUED',
    entityType: 'order',
    entityId: params.orderId,
    details: {
      event: params.event,
      targetNumber,
      orderNumber: params.orderNumber,
      deliveryStatus,
    },
  });

  return { dispatched, targetNumber, waLink };
}
