import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, Clock, Copy, MessageCircle, RefreshCw, Upload } from 'lucide-react';
import type { OrderDetailPayload } from '../types/store.ts';
import {
  formatIdr,
  formatJakartaDateTime,
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  type AppLanguage,
} from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { authFetch } from '../lib/firebase.ts';

interface Props {
  orderId: string;
  lang: AppLanguage;
  onBack: () => void;
}

export const PaymentView: React.FC<Props> = ({ orderId, lang, onBack }) => {
  const [detail, setDetail] = useState<OrderDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // Proof upload state
  const [senderName, setSenderName] = useState('');
  const [senderBank, setSenderBank] = useState('BCA');
  const [transferNote, setTransferNote] = useState('');
  const [fileName, setFileName] = useState('');
  const [dataUrl, setDataUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [remainingText, setRemainingText] = useState('');

  const loadOrder = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch(`/api/orders/${encodeURIComponent(orderId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to load order.');
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load payment details.');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    const isPendingQris =
      detail?.order.paymentMethod === 'QRIS' &&
      detail?.order.status === 'PENDING_PAYMENT' &&
      detail?.payment &&
      !['SUCCESS', 'VERIFIED', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(detail.payment.status);
    if (!isPendingQris) return;
    const poll = window.setInterval(async () => {
      try {
        const res = await authFetch(`/api/orders/${encodeURIComponent(orderId)}`);
        if (res.ok) setDetail(await res.json());
      } catch {
        // Ignore transient poll errors
      }
    }, 10_000);
    return () => window.clearInterval(poll);
  }, [detail?.order.paymentMethod, detail?.order.status, detail?.payment?.status, orderId]);

  useEffect(() => {
    const deadlineIso = detail?.order.paymentDeadlineAt;
    if (!deadlineIso) return;
    const tick = () => {
      const diffMs = new Date(deadlineIso).getTime() - Date.now();
      if (diffMs <= 0) {
        setRemainingText('Expired');
        return;
      }
      const totalSec = Math.floor(diffMs / 1000);
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      setRemainingText(
        hrs > 0
          ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
          : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
      );
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [detail?.order.paymentDeadlineAt]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setUploadMsg('Please choose a JPEG, PNG, or WebP receipt image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setUploadMsg('Maximum file size is 2 MB.');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => setDataUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleProofSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataUrl) {
      setUploadMsg('Please attach a receipt image first.');
      return;
    }
    setUploading(true);
    setUploadMsg('');
    try {
      const res = await authFetch(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
        method: 'POST',
        body: JSON.stringify({ fileName, dataUrl, senderName, senderBank, transferNote }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadMsg(data.error || 'Upload failed.');
        return;
      }
      setDetail(data);
      setDataUrl('');
      setFileName('');
      setUploadMsg('Transfer proof submitted. Awaiting Finance Staff verification.');
    } catch (err) {
      setUploadMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const copyText = (val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (loading) {
    return <div className="max-w-4xl mx-auto px-6 py-16 text-sm text-slate-500">Loading payment instructions...</div>;
  }
  if (error || !detail) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20 text-center space-y-4">
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        <button type="button" onClick={onBack} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white cursor-pointer">
          Back
        </button>
      </div>
    );
  }

  const { order, payment, items, history, shipment } = detail;
  const canUpload =
    order.paymentMethod === 'BANK_TRANSFER' &&
    ['PENDING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(order.status) &&
    payment &&
    !['VERIFIED', 'SUCCESS'].includes(payment.status);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          {lang === 'id' ? 'Kembali ke pesanan' : 'Back to orders'}
        </button>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadOrder}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-[#2563eb] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {lang === 'id' ? 'Cek Status' : 'Check Status'}
          </button>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {order.orderNumber} · {ORDER_STATUS_LABELS[order.status]?.[lang] ?? order.status}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Payment instruction panel */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#2563eb] dark:text-[#facc15]">
                  {order.paymentMethod === 'QRIS' ? 'QRIS' : t(lang, 'bankTransfer')} ·{' '}
                  {payment ? PAYMENT_STATUS_LABELS[payment.status]?.[lang] ?? payment.status : '—'}
                </p>
                <h1 className="mt-1 text-3xl font-bold tabular-nums text-[#0b1220] dark:text-white">
                  {formatIdr(order.totalIdr)}
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'id' ? 'Batas pembayaran:' : 'Payment deadline:'}{' '}
                  {formatJakartaDateTime(order.paymentDeadlineAt, lang)}
                </p>
              </div>
              {remainingText && ['PENDING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(order.status) && (
                <div className="inline-flex items-center gap-2 rounded-xl bg-[#0b1220] dark:bg-[#facc15] px-4 py-2 text-white dark:text-[#0b1220]">
                  <Clock className="w-4 h-4" />
                  <span className="font-mono text-sm font-bold tabular-nums">{remainingText}</span>
                </div>
              )}
            </div>

            {payment?.rejectionReason && (
              <div className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
                Previous proof rejected: {payment.rejectionReason}
              </div>
            )}

            {order.paymentMethod === 'BANK_TRANSFER' && payment?.bankAccount && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{payment.bankAccount.bankName} ({payment.bankAccount.branch})</div>
                    <div className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {payment.bankAccount.accountNumber}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">{payment.bankAccount.accountHolder}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(payment.bankAccount!.accountNumber.replace(/\D/g, ''))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 flex flex-wrap justify-between gap-2">
                  <span>Reference: <strong className="font-mono text-slate-900 dark:text-slate-100">{payment.referenceCode}</strong></span>
                  <span>Unique Code: <strong className="font-mono text-slate-900 dark:text-slate-100">{order.uniqueCodeIdr}</strong></span>
                </div>
                {payment.bankAccount.instructions && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{payment.bankAccount.instructions}</p>
                )}
              </div>
            )}

            {order.paymentMethod === 'QRIS' && payment && (
              <div className="space-y-4">
                <div className="flex flex-col items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-6">
                  {payment.qrisDataUrl ? (
                    <img src={payment.qrisDataUrl} alt="Dynamic QRIS Code" className="w-56 h-56" />
                  ) : (
                    <div className="w-56 h-56 bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                      QR Code unavailable
                    </div>
                  )}
                  <div className="mt-3 text-xs font-mono text-slate-700">
                    Ref: {payment.referenceCode} · Provider: {payment.qrisProvider.toUpperCase()}
                  </div>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  <p>1. Open your Indonesian e-wallet or mobile banking app supporting QRIS (BCA, Mandiri, GoPay, OVO, Dana, ShopeePay).</p>
                  <p>2. Scan the dynamic QR code above and confirm the exact IDR amount.</p>
                  <p>3. Order status updates automatically once a verified server-to-server webhook is received.</p>
                </div>
                {payment.qrisProvider === 'sandbox' && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg p-3">
                    {t(lang, 'sandboxNotice')}
                  </p>
                )}
              </div>
            )}

            {detail.whatsapp && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-emerald-900 dark:text-emerald-200">
                  <div className="font-semibold">
                    {lang === 'id' ? 'Notifikasi WhatsApp Transaksi' : 'WhatsApp Transaction Notification'}
                  </div>
                  <p className="mt-0.5 text-emerald-800/80 dark:text-emerald-300/80">
                    {lang === 'id'
                      ? `Kirim konfirmasi pesanan & pembayaran ke WA Admin (${detail.whatsapp.displayNumber}).`
                      : `Send order & payment confirmation directly to Admin WA (${detail.whatsapp.displayNumber}).`}
                  </p>
                </div>
                <a
                  href={detail.whatsapp.waLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-4 h-4" />
                  {lang === 'id' ? 'Kirim ke WA 081338833736' : 'Notify WA 081338833736'}
                </a>
              </div>
            )}

            {/* Bank Transfer Proof Upload */}
            {canUpload && (
              <form onSubmit={handleProofSubmit} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Upload className="w-4 h-4" />
                  {t(lang, 'uploadProof')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Uploaded receipts are strictly reviewed manually by Finance Staff before payment is confirmed.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="Sender Account Name"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                  <input
                    required
                    value={senderBank}
                    onChange={(e) => setSenderBank(e.target.value)}
                    placeholder="Sender Bank (e.g. BCA)"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <input
                  type="text"
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="Optional transfer note"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="block w-full text-xs text-slate-600 dark:text-slate-400 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:file:bg-slate-100 dark:file:text-slate-900"
                />
                {uploadMsg && <p className="text-xs text-slate-700 dark:text-slate-300">{uploadMsg}</p>}
                <button
                  type="submit"
                  disabled={uploading || !dataUrl}
                  className="rounded-lg bg-slate-900 dark:bg-slate-100 px-5 py-2.5 text-sm font-medium text-white dark:text-slate-900 disabled:opacity-40 cursor-pointer"
                >
                  {uploading ? 'Uploading...' : 'Submit Transfer Proof'}
                </button>
              </form>
            )}

            {payment?.proofs && payment.proofs.length > 0 && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Submitted Receipts</h3>
                <div className="space-y-2">
                  {payment.proofs.map((pr) => (
                    <div key={pr.id} className="flex items-center gap-3 text-xs rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                      <img src={pr.dataUrl} alt={pr.fileName} className="w-14 h-14 object-cover rounded" />
                      <div>
                        <div className="font-medium text-slate-900 dark:text-slate-100">{pr.senderName} · {pr.senderBank}</div>
                        <div className="text-slate-500">{formatJakartaDateTime(pr.createdAt, lang)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Order Timeline */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Order History</h2>
            <ol className="space-y-3">
              {history.map((h) => (
                <li key={h.id} className="text-xs border-b border-slate-100 dark:border-slate-800 pb-2.5 last:border-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {ORDER_STATUS_LABELS[h.newStatus]?.[lang] ?? h.newStatus}
                    </span>
                    <span className="text-slate-500 tabular-nums">{formatJakartaDateTime(h.createdAt, lang)}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">{h.reason}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Summary & Shipping right */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Items ({items.length})</h2>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {items.map((item) => (
                <li key={item.id} className="py-2 flex justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{item.titleSnapshot}</div>
                    <div className="text-xs text-slate-500">{item.conditionSnapshot} × {item.quantity}</div>
                  </div>
                  <span className="tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatIdr(item.lineTotalIdr)}
                  </span>
                </li>
              ))}
            </ul>
            <dl className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Subtotal</dt><dd className="tabular-nums">{formatIdr(order.subtotalIdr)}</dd></div>
              {order.discountIdr > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400"><dt>Discount</dt><dd className="tabular-nums">−{formatIdr(order.discountIdr)}</dd></div>
              )}
              <div className="flex justify-between"><dt className="text-slate-500">Shipping</dt><dd className="tabular-nums">{formatIdr(order.shippingFeeIdr)}</dd></div>
              {order.uniqueCodeIdr > 0 && (
                <div className="flex justify-between"><dt className="text-slate-500">Unique Code</dt><dd className="tabular-nums">{formatIdr(order.uniqueCodeIdr)}</dd></div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 font-bold text-slate-900 dark:text-slate-100">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatIdr(order.totalIdr)}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 text-xs space-y-2 text-slate-600 dark:text-slate-400">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Delivery & Tracking</h2>
            <p className="font-medium text-slate-900 dark:text-slate-100">{order.shippingSnapshot.recipientName} · {order.shippingSnapshot.phone}</p>
            <p>{order.shippingSnapshot.fullAddress}, {order.shippingSnapshot.city}, {order.shippingSnapshot.province} {order.shippingSnapshot.postalCode}</p>
            <p>Courier: {order.shippingSnapshot.shippingMethodName}</p>
            {shipment?.trackingNumber && (
              <p className="pt-2 font-mono text-slate-900 dark:text-slate-100">
                Tracking: {shipment.courier} — {shipment.trackingNumber}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
