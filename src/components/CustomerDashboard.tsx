import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Heart, MapPin, Package, Trash2, User } from 'lucide-react';
import type { AuthUserProfile, CustomerAddress, OrderRecord } from '../types/store.ts';
import { formatIdr, formatJakartaDateTime, ORDER_STATUS_LABELS, type AppLanguage } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { authFetch } from '../lib/firebase.ts';
import { ImageWithFallback } from './ImageWithFallback.tsx';

interface Props {
  user: AuthUserProfile | null;
  lang: AppLanguage;
  onSignIn: () => void;
  onOpenOrder: (orderId: string) => void;
  onOpenProduct: (slug: string) => void;
  onAddressesChanged: (addrs: CustomerAddress[]) => void;
}

export const CustomerDashboard: React.FC<Props> = ({
  user,
  lang,
  onSignIn,
  onOpenOrder,
  onOpenProduct,
  onAddressesChanged,
}) => {
  const [tab, setTab] = useState<'orders' | 'addresses' | 'wishlist' | 'profile' | 'notifications'>('orders');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [wishlist, setWishlist] = useState<Array<{ productId: string; slug: string; title: string; sellingPriceIdr: number; primaryImage: string }>>([]);
  const [notifs, setNotifs] = useState<Array<{ id: string; title: string; message: string; isRead: boolean; createdAt: string }>>([]);
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [newAddr, setNewAddr] = useState({
    label: 'Home',
    recipientName: '',
    phone: '',
    province: 'Jawa Timur',
    city: 'Mojokerto',
    district: '',
    postalCode: '',
    fullAddress: '',
    isDefault: true,
  });
  const [msg, setMsg] = useState('');

  const loadAll = useCallback(async () => {
    if (!user) return;
    try {
      const [meRes, ordRes, wishRes] = await Promise.all([
        authFetch('/api/me'),
        authFetch('/api/orders'),
        authFetch('/api/wishlist'),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        setAddresses(me.addresses ?? []);
        setNotifs(me.notifications ?? []);
        setFullName(me.user.fullName);
        setPhone(me.user.phone);
        onAddressesChanged(me.addresses ?? []);
      }
      if (ordRes.ok) {
        const od = await ordRes.json();
        setOrders(od.orders ?? []);
      }
      if (wishRes.ok) {
        const wd = await wishRes.json();
        setWishlist(wd.items ?? []);
      }
    } catch (err) {
      console.error('Customer dashboard load error:', err);
    }
  }, [user, onAddressesChanged]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-6 py-24 text-center space-y-5">
        <User className="w-10 h-10 mx-auto text-slate-400" />
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{t(lang, 'accountTitle')}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {lang === 'id'
            ? 'Masuk dengan akun Google untuk melihat pesanan, alamat pengiriman, wishlist, dan status pembayaran.'
            : 'Sign in with Google to view your orders, saved addresses, wishlist, and payment history.'}
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="rounded-lg bg-red-600 hover:bg-red-700 px-6 py-3 text-sm font-semibold text-white cursor-pointer"
        >
          {t(lang, 'signIn')} with Google
        </button>
      </div>
    );
  }

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify({ fullName, phone }),
    });
    setMsg(res.ok ? 'Profile updated.' : 'Unable to save profile.');
  };

  const addAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/addresses', {
      method: 'POST',
      body: JSON.stringify(newAddr),
    });
    if (res.ok) {
      setNewAddr({
        label: 'Home',
        recipientName: '',
        phone: '',
        province: 'Jawa Timur',
        city: 'Mojokerto',
        district: '',
        postalCode: '',
        fullAddress: '',
        isDefault: false,
      });
      setMsg('Address saved.');
      loadAll();
    } else {
      setMsg('Please check all required address fields.');
    }
  };

  const removeAddress = async (id: string) => {
    await authFetch(`/api/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' });
    loadAll();
  };

  const cancelOrder = async (orderId: string) => {
    const res = await authFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Cancelled from customer dashboard' }),
    });
    if (res.ok) loadAll();
  };

  const tabs: Array<{ id: typeof tab; label: string; icon: React.ReactNode }> = [
    { id: 'orders', label: 'Orders', icon: <Package className="w-4 h-4" /> },
    { id: 'addresses', label: 'Addresses', icon: <MapPin className="w-4 h-4" /> },
    { id: 'wishlist', label: 'Wishlist', icon: <Heart className="w-4 h-4" /> },
    { id: 'notifications', label: 'Updates', icon: <Bell className="w-4 h-4" /> },
    { id: 'profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
  ];

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{t(lang, 'accountTitle')}</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {user.fullName} · {user.email}
          </p>
        </div>
        {msg && <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{msg}</span>}
      </div>

      <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => {
              setTab(tb.id);
              setMsg('');
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === tb.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {tb.icon}
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'orders' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          {orders.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">No orders placed yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Order</th>
                  <th className="py-3 px-4 font-medium">Date (WIB)</th>
                  <th className="py-3 px-4 font-medium">Method</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 dark:text-slate-100">{o.orderNumber}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">{formatJakartaDateTime(o.createdAt, lang)}</td>
                    <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300">{o.paymentMethod === 'QRIS' ? 'QRIS' : 'Bank Transfer'}</td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-900 dark:text-slate-100">
                      {ORDER_STATUS_LABELS[o.status]?.[lang] ?? o.status}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatIdr(o.totalIdr)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onOpenOrder(o.id)}
                        className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        View / Pay
                      </button>
                      {o.status === 'PENDING_PAYMENT' && (
                        <button
                          type="button"
                          onClick={() => cancelOrder(o.id)}
                          className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'addresses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 space-y-3">
            {addresses.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-sm text-slate-500">
                No saved addresses yet.
              </div>
            ) : (
              addresses.map((a) => (
                <div key={a.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex justify-between gap-3">
                  <div className="text-sm">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {a.label}{a.isDefault ? ' · Default' : ''}
                    </div>
                    <div className="text-slate-700 dark:text-slate-300 mt-0.5">{a.recipientName} ({a.phone})</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {a.fullAddress}, {a.city}, {a.province} {a.postalCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAddress(a.id)}
                    aria-label="Delete address"
                    className="p-2 text-slate-400 hover:text-red-600 cursor-pointer h-fit"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form onSubmit={addAddress} className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Add Delivery Address</h2>
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="Label (Home / Office)" value={newAddr.label} onChange={(e) => setNewAddr((p) => ({ ...p, label: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <input required placeholder="Recipient Name" value={newAddr.recipientName} onChange={(e) => setNewAddr((p) => ({ ...p, recipientName: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <input required placeholder="Phone" value={newAddr.phone} onChange={(e) => setNewAddr((p) => ({ ...p, phone: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <input required placeholder="Province" value={newAddr.province} onChange={(e) => setNewAddr((p) => ({ ...p, province: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <input required placeholder="City" value={newAddr.city} onChange={(e) => setNewAddr((p) => ({ ...p, city: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <input required placeholder="Postal Code" value={newAddr.postalCode} onChange={(e) => setNewAddr((p) => ({ ...p, postalCode: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            </div>
            <textarea required rows={2} placeholder="Street address" value={newAddr.fullAddress} onChange={(e) => setNewAddr((p) => ({ ...p, fullAddress: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-slate-900 dark:bg-slate-100 px-5 py-2.5 text-sm font-medium text-white dark:text-slate-900 cursor-pointer">
              Save Address
            </button>
          </form>
        </div>
      )}

      {tab === 'wishlist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {wishlist.length === 0 ? (
            <div className="col-span-full p-12 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-500">
              Your wishlist is empty.
            </div>
          ) : (
            wishlist.map((w) => (
              <button
                key={w.productId}
                type="button"
                onClick={() => onOpenProduct(w.slug)}
                className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden hover:border-slate-400 transition cursor-pointer"
              >
                <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-800">
                  <ImageWithFallback src={w.primaryImage} alt={w.title} className="h-full w-full object-cover" />
                </div>
                <div className="p-4">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">{w.title}</div>
                  <div className="mt-1 text-sm tabular-nums text-slate-600 dark:text-slate-400">{formatIdr(w.sellingPriceIdr)}</div>
                </div>
              </button>
            ))
          )}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {notifs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">No notifications yet.</div>
          ) : (
            notifs.map((n) => (
              <div key={n.id} className="p-4 flex justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{n.title}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{n.message}</p>
                </div>
                <span className="text-xs text-slate-400 shrink-0">{formatJakartaDateTime(n.createdAt, lang)}</span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'profile' && (
        <form onSubmit={saveProfile} className="max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Account Profile</h2>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Email</label>
            <input disabled value={user.email} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-sm text-slate-500" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Full Name</label>
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Phone / WhatsApp</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
          </div>
          <div className="text-xs text-slate-500">Assigned Roles: {user.roles.join(', ')}</div>
          <button type="submit" className="rounded-lg bg-slate-900 dark:bg-slate-100 px-5 py-2.5 text-sm font-medium text-white dark:text-slate-900 cursor-pointer">
            Save Changes
          </button>
        </form>
      )}
    </div>
  );
};
