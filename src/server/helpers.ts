import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, inventory, inventoryMovements, notifications } from '../db/schema.ts';

export const PRODUCT_IMAGES = {
  hero: '/src/assets/images/hero_tcg_collector_vault_1797944194934.jpg',
  slab: '/src/assets/images/product_single_card_slab_1797944196025.jpg',
  boosterBox: '/src/assets/images/product_booster_box_1797944196732.jpg',
  etb: '/src/assets/images/product_elite_trainer_box_1797944195040.jpg',
  sleevesDeck: '/src/assets/images/product_card_sleeves_deckbox_1797944195869.jpg',
  playmat: '/src/assets/images/product_collection_playmat_1797944198791.jpg',
} as const;

export function generateOrderNumber(): string {
  const now = new Date();
  const jakarta = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .replaceAll('-', '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `PKM-${jakarta}-${rand}`;
}

export function generatePaymentReference(): string {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `PAY-${rand}`;
}

export function generateUniqueTransferCode(): number {
  return 100 + crypto.randomInt(0, 899);
}

export function getQrisProviderMode(): {
  provider: 'midtrans' | 'xendit' | 'sandbox';
  configured: boolean;
} {
  const preferred = (process.env['QRIS_PROVIDER'] ?? 'sandbox').toLowerCase();
  if (preferred === 'midtrans' && process.env['MIDTRANS_SERVER_KEY']) {
    return { provider: 'midtrans', configured: true };
  }
  if (preferred === 'xendit' && process.env['XENDIT_SECRET_KEY']) {
    return { provider: 'xendit', configured: true };
  }
  return { provider: 'sandbox', configured: false };
}

export function buildSandboxQrisPayload(referenceCode: string, amountIdr: number, merchant = 'IRONHEAD TCG STORE'): string {
  const amountStr = String(Math.round(amountIdr));
  const payload = [
    '000201',
    '010212',
    '26370016ID.CO.SANDBOX.QR01130000000000000',
    `52045945`,
    `5303360`,
    `54${String(amountStr.length).padStart(2, '0')}${amountStr}`,
    '5802ID',
    `59${String(merchant.slice(0, 25).length).padStart(2, '0')}${merchant.slice(0, 25)}`,
    '6009MOJOKERTO',
    `62${String(referenceCode.length + 4).padStart(2, '0')}05${String(referenceCode.length).padStart(2, '0')}${referenceCode}`,
    '6304',
  ].join('');
  const crc = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 4).toUpperCase();
  return `${payload}${crc}`;
}

export function verifyWebhookSignature(
  provider: string,
  headers: Request['headers'],
  rawBody: Record<string, unknown>,
): boolean {
  if (provider === 'midtrans') {
    const serverKey = process.env['MIDTRANS_WEBHOOK_SECRET'] || process.env['MIDTRANS_SERVER_KEY'];
    if (!serverKey) return false;
    const orderId = String(rawBody['order_id'] ?? '');
    const statusCode = String(rawBody['status_code'] ?? '');
    const grossAmount = String(rawBody['gross_amount'] ?? '');
    const sigKey = String(rawBody['signature_key'] ?? '');
    if (!orderId || !statusCode || !grossAmount || !sigKey) return false;
    const expected = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sigKey, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  if (provider === 'xendit') {
    const callbackToken = (
      process.env['XENDIT_WEBHOOK_TOKEN'] ||
      process.env['XENDIT_CALLBACK_TOKEN'] ||
      ''
    ).trim();
    if (!callbackToken) return false;
    const incoming = String(headers['x-callback-token'] ?? '');
    const a = Buffer.from(callbackToken, 'utf8');
    const b = Buffer.from(incoming, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // Sandbox mode rejects arbitrary unsigned webhooks unless explicit sandbox secret header matches in-memory dev key
  const sandboxKey = process.env['SANDBOX_WEBHOOK_SECRET'];
  if (!sandboxKey) return false;
  const provided = String(headers['x-sandbox-signature'] ?? '');
  const a = Buffer.from(sandboxKey, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PROOF_BYTES = 2 * 1024 * 1024; // 2 MB

export function validateProofImageDataUrl(dataUrl: string): {
  ok: boolean;
  mimeType?: string;
  sizeBytes?: number;
  error?: string;
} {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    return { ok: false, error: 'Only JPEG, PNG, or WebP images are accepted.' };
  }
  const mimeType = match[1];
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    return { ok: false, error: 'Unsupported image MIME type.' };
  }
  const base64Data = match[2];
  let buf: Buffer;
  try {
    buf = Buffer.from(base64Data, 'base64');
  } catch {
    return { ok: false, error: 'Invalid base64 image payload.' };
  }
  if (buf.length < 32 || buf.length > MAX_PROOF_BYTES) {
    return { ok: false, error: 'Image file size must be between 32 bytes and 2 MB.' };
  }
  // Inspect magic bytes
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';

  if (
    (mimeType === 'image/jpeg' && !isJpeg) ||
    (mimeType === 'image/png' && !isPng) ||
    (mimeType === 'image/webp' && !isWebp)
  ) {
    return { ok: false, error: 'File contents do not match declared image format.' };
  }

  return { ok: true, mimeType, sizeBytes: buf.length };
}

export async function logAudit(params: {
  actorUserId?: string | null;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail ?? 'system',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? '',
      details: params.details ?? {},
      ipAddress: params.ipAddress ?? '',
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}

export async function pushNotification(params: {
  userId: string;
  title: string;
  message: string;
  type?: string;
}): Promise<void> {
  try {
    await db.insert(notifications).values({
      userId: params.userId,
      title: params.title,
      message: params.message,
      type: params.type ?? 'ORDER',
    });
  } catch (error) {
    console.error('Notification insert failed:', error);
  }
}

export function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const record = hits.get(key);
    if (!record || record.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (v.resetAt < now) hits.delete(k);
        }
      }
      next();
      return;
    }
    record.count += 1;
    if (record.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      return;
    }
    next();
  };
}

export async function releaseOrderReservationTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    inventoryId: string;
    productId: string;
    quantity: number;
    referenceId: string;
    reason: string;
    actorUserId?: string | null;
  },
): Promise<void> {
  const [current] = await tx
    .select()
    .from(inventory)
    .where(eq(inventory.id, params.inventoryId))
    .limit(1);
  if (!current) return;

  const releaseQty = Math.min(params.quantity, current.quantityReserved);
  const nextAvail = current.quantityAvailable + releaseQty;
  const nextReserved = current.quantityReserved - releaseQty;

  await tx
    .update(inventory)
    .set({
      quantityAvailable: nextAvail,
      quantityReserved: nextReserved,
      updatedAt: new Date(),
    })
    .where(eq(inventory.id, params.inventoryId));

  await tx.insert(inventoryMovements).values({
    inventoryId: params.inventoryId,
    productId: params.productId,
    movementType: 'RELEASE',
    quantityDelta: releaseQty,
    previousAvailable: current.quantityAvailable,
    newAvailable: nextAvail,
    previousReserved: current.quantityReserved,
    newReserved: nextReserved,
    referenceType: 'ORDER',
    referenceId: params.referenceId,
    reason: params.reason,
    actorUserId: params.actorUserId ?? null,
  });
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return neutralized;
}

export { sql };
