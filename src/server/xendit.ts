const DEFAULT_XENDIT_BASE_URL = 'https://api.xendit.co';

function getSafeXenditBaseUrl(): string {
  const raw = (process.env['XENDIT_BASE_URL'] ?? DEFAULT_XENDIT_BASE_URL).trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && parsed.hostname === 'api.xendit.co') {
      return parsed.origin;
    }
  } catch {
    // Fallback to hardcoded official host
  }
  return DEFAULT_XENDIT_BASE_URL;
}

export function isXenditQrisConfigured(): boolean {
  const provider = (process.env['QRIS_PROVIDER'] ?? 'sandbox').trim().toLowerCase();
  const secretKey = (process.env['XENDIT_SECRET_KEY'] ?? '').trim();
  return provider === 'xendit' && Boolean(secretKey);
}

export interface XenditQrResult {
  id: string;
  referenceId: string;
  qrString: string;
  status: string;
  expiresAt: string;
}

export async function createXenditQrisPayment(params: {
  referenceCode: string;
  amountIdr: number;
  expiresAt: Date;
  callbackUrl?: string;
}): Promise<XenditQrResult> {
  const secretKey = (process.env['XENDIT_SECRET_KEY'] ?? '').trim();
  if (!secretKey) {
    throw new Error('Xendit secret key is not configured on the server.');
  }

  const baseUrl = getSafeXenditBaseUrl();
  const authHeader = `Basic ${Buffer.from(`${secretKey}:`, 'utf8').toString('base64')}`;

  const body: Record<string, unknown> = {
    reference_id: params.referenceCode,
    type: 'DYNAMIC',
    currency: 'IDR',
    amount: Math.round(params.amountIdr),
    expires_at: params.expiresAt.toISOString(),
  };

  if (params.callbackUrl && params.callbackUrl.startsWith('https://')) {
    body['callback_url'] = params.callbackUrl;
  }

  const resp = await fetch(`${baseUrl}/qr_codes`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'api-version': '2022-07-31',
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.error('Xendit QRIS creation failed:', resp.status, errText.slice(0, 400));
    throw new Error(`Xendit QRIS API returned HTTP ${resp.status}.`);
  }

  const data = (await resp.json()) as {
    id?: string;
    reference_id?: string;
    qr_string?: string;
    status?: string;
    expires_at?: string;
  };

  if (!data.qr_string || !data.id) {
    throw new Error('Xendit did not return a valid dynamic QRIS string.');
  }

  return {
    id: data.id,
    referenceId: data.reference_id || params.referenceCode,
    qrString: data.qr_string,
    status: data.status || 'ACTIVE',
    expiresAt: data.expires_at || params.expiresAt.toISOString(),
  };
}

export async function getXenditQrisStatus(qrId: string): Promise<{ status: string } | null> {
  const secretKey = (process.env['XENDIT_SECRET_KEY'] ?? '').trim();
  if (!secretKey || !/^qr_[a-zA-Z0-9\-]+$/.test(qrId)) return null;

  const baseUrl = getSafeXenditBaseUrl();
  const authHeader = `Basic ${Buffer.from(`${secretKey}:`, 'utf8').toString('base64')}`;

  try {
    const resp = await fetch(`${baseUrl}/qr_codes/${encodeURIComponent(qrId)}`, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        'api-version': '2022-07-31',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { status?: string };
    return data.status ? { status: data.status } : null;
  } catch {
    return null;
  }
}
