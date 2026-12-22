import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Check, ExternalLink, QrCode, RefreshCw, ShieldCheck } from 'lucide-react';
import type { BankAccount, CartState, CustomerAddress, ShippingMethod } from '../types/store.ts';
import { formatIdr, type AppLanguage } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { authFetch } from '../lib/firebase.ts';

interface Props {
  cart: CartState;
  addresses: CustomerAddress[];
  banks: BankAccount[];
  shippingMethods: ShippingMethod[];
  qrisMode: string;
  lang: AppLanguage;
  onOrderCreated: (orderId: string) => void;
  onBack: () => void;
}

const STEPS = [
  { num: 1, en: 'Address', id: 'Alamat' },
  { num: 2, en: 'Shipping', id: 'Kurir' },
  { num: 3, en: 'Summary', id: 'Ringkasan' },
  { num: 4, en: 'Payment', id: 'Bayar' },
  { num: 5, en: 'Confirm', id: 'Konfirmasi' },
] as const;

interface ShippingRateOption {
  courier: 'jne' | 'jnt';
  courierName: 'JNE' | 'J&T Express';
  service: string;
  description: string;
  costIdr: number;
  etd: string;
  billableKg: number;
  source: 'live' | 'estimated';
  providerName?: 'biteship' | 'rajaongkir' | 'estimate';
  officialUrl: string;
}

interface ShippingQuote {
  live: boolean;
  provider?: 'biteship' | 'rajaongkir' | 'estimated';
  source: 'live' | 'estimated';
  originLabel: string;
  originConfigured?: boolean;
  destinationLabel: string;
  weightGrams: number;
  billableKg: number;
  notice: string;
  rates: ShippingRateOption[];
}

interface ShippingDestination {
  id: string;
  label: string;
}

export const CheckoutView: React.FC<Props> = ({
  cart,
  addresses,
  banks,
  shippingMethods,
  qrisMode,
  lang,
  onOrderCreated,
  onBack,
}) => {
  const defaultAddr = addresses.find((a) => a.isDefault) ?? addresses[0];
  const [step, setStep] = useState<number>(1);
  const [selectedAddrId, setSelectedAddrId] = useState<string>(defaultAddr?.id ?? 'new');
  const [newAddr, setNewAddr] = useState({
    recipientName: '',
    phone: '',
    province: 'Jawa Timur',
    city: 'Mojokerto',
    district: '',
    postalCode: '',
    fullAddress: '',
  });
  const [shippingMethodId, setShippingMethodId] = useState(shippingMethods[0]?.id ?? '');
  const [quote, setQuote] = useState<ShippingQuote | null>(null);
  const [selectedRate, setSelectedRate] = useState<ShippingRateOption | null>(null);
  const [courierFilter, setCourierFilter] = useState<'all' | 'jnt' | 'jne'>('all');
  const [loadingRates, setLoadingRates] = useState(false);
  const [ratesError, setRatesError] = useState('');
  const [destSearch, setDestSearch] = useState('');
  const [destResults, setDestResults] = useState<ShippingDestination[]>([]);
  const [selectedDestId, setSelectedDestId] = useState('');
  const [selectedDestLabel, setSelectedDestLabel] = useState('');

  const [paymentMethod, setPaymentMethod] = useState<'BANK_TRANSFER' | 'QRIS'>('BANK_TRANSFER');
  const [bankAccountId, setBankAccountId] = useState(banks[0]?.id ?? '');
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<{ code: string; discountIdr: number; name: string } | null>(null);
  const [promoError, setPromoError] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectedShipping = shippingMethods.find((s) => s.id === shippingMethodId) ?? shippingMethods[0];
  const selectedBank = banks.find((b) => b.id === bankAccountId) ?? banks[0];
  const savedSelectedAddr = addresses.find((a) => a.id === selectedAddrId);
  const targetCity = savedSelectedAddr?.city ?? newAddr.city;
  const targetProvince = savedSelectedAddr?.province ?? newAddr.province;
  const targetPostalCode = savedSelectedAddr?.postalCode ?? newAddr.postalCode;
  const rawWeightGrams = Math.max(100, cart.totalWeightGrams || 200);
  const billableKg = Math.max(1, Math.ceil(rawWeightGrams / 1000));

  const fetchRates = useCallback(async (destIdOverride?: string) => {
    setLoadingRates(true);
    setRatesError('');
    try {
      const res = await fetch('/api/shipping/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destinationId: destIdOverride || undefined,
          destinationPostalCode: targetPostalCode || undefined,
          destinationCity: targetCity,
          destinationProvince: targetProvince,
          weightGrams: rawWeightGrams,
          itemValueIdr: cart.subtotalIdr,
          couriers: ['jnt', 'jne'],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRatesError(data.error || 'Unable to fetch shipping rates.');
        return;
      }
      setQuote(data as ShippingQuote);
      if (Array.isArray(data.rates) && data.rates.length > 0) {
        setSelectedRate((prev) => {
          const match = prev
            ? (data.rates as ShippingRateOption[]).find(
                (r) => r.courier === prev.courier && r.service === prev.service,
              )
            : undefined;
          return match ?? data.rates[0];
        });
      }
    } catch {
      setRatesError('Unable to check J&T / JNE shipping rates right now.');
    } finally {
      setLoadingRates(false);
    }
  }, [targetCity, targetProvince, targetPostalCode, rawWeightGrams, cart.subtotalIdr]);

  const searchDestinations = async () => {
    if (destSearch.trim().length < 3) return;
    try {
      const res = await fetch(`/api/shipping/destinations?search=${encodeURIComponent(destSearch.trim())}`);
      if (res.ok) {
        const data = await res.json();
        setDestResults(data.destinations ?? []);
      }
    } catch {
      setRatesError('Destination search failed.');
    }
  };

  useEffect(() => {
    if (step === 2) {
      fetchRates(selectedDestId || undefined);
    }
  }, [step, fetchRates, selectedDestId]);

  const filteredRates = useMemo(() => {
    if (!quote) return [];
    if (courierFilter === 'all') return quote.rates;
    return quote.rates.filter((r) => r.courier === courierFilter);
  }, [quote, courierFilter]);

  const shippingFeeIdr = useMemo(() => {
    if (selectedRate) return selectedRate.costIdr;
    if (!selectedShipping) return 0;
    return selectedShipping.baseFeeIdr + Math.max(0, billableKg - 1) * selectedShipping.perKgFeeIdr;
  }, [selectedRate, selectedShipping, billableKg]);

  const estimatedTotal = Math.max(0, cart.subtotalIdr - (appliedPromo?.discountIdr ?? 0) + shippingFeeIdr);

  const validateAddressStep = (): boolean => {
    if (selectedAddrId !== 'new' && savedSelectedAddr) return true;
    if (
      newAddr.recipientName.trim().length < 2 ||
      newAddr.phone.trim().length < 6 ||
      newAddr.province.trim().length < 2 ||
      newAddr.city.trim().length < 2 ||
      newAddr.postalCode.trim().length < 4 ||
      newAddr.fullAddress.trim().length < 6
    ) {
      setError(lang === 'id' ? 'Mohon lengkapi seluruh kolom alamat pengiriman.' : 'Please complete all required delivery address fields.');
      return false;
    }
    return true;
  };

  const goNext = () => {
    setError('');
    if (step === 1 && !validateAddressStep()) return;
    if (step === 2 && !selectedRate && !shippingMethodId && !shippingMethods[0]?.id) {
      setError(lang === 'id' ? 'Pilih metode pengiriman J&T atau JNE terlebih dahulu.' : 'Please select a J&T or JNE shipping method.');
      return;
    }
    setStep((s) => Math.min(5, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const applyPromo = async () => {
    setPromoError('');
    if (!promoInput.trim()) return;
    try {
      const res = await fetch('/api/promos/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: promoInput.trim(), subtotalIdr: cart.subtotalIdr }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAppliedPromo(null);
        setPromoError(data.error || 'Invalid promo code.');
        return;
      }
      setAppliedPromo({ code: data.code, discountIdr: data.discountIdr, name: data.name });
    } catch {
      setPromoError('Unable to validate promo code.');
    }
  };

  const placeOrder = async () => {
    setError('');
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        shippingMethodId: shippingMethodId || shippingMethods[0]?.id,
        shippingSelection: selectedRate
          ? {
              courier: selectedRate.courier,
              service: selectedRate.service,
              destinationId: selectedDestId || undefined,
            }
          : undefined,
        paymentMethod,
        bankAccountId: paymentMethod === 'BANK_TRANSFER' ? bankAccountId : undefined,
        promoCode: appliedPromo?.code ?? '',
        notes,
      };
      if (selectedAddrId !== 'new') payload['addressId'] = selectedAddrId;
      else payload['shippingAddress'] = newAddr;

      const res = await authFetch('/api/checkout', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Checkout failed.');
        return;
      }
      onOrderCreated(data.order.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (cart.items.length === 0) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-20 text-center space-y-4">
        <p className="text-base text-slate-700 dark:text-slate-300">{t(lang, 'emptyCart')}</p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-xl bg-[#2563eb] px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
        >
          {t(lang, 'continueShopping')}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0b1220] dark:text-white">
          {t(lang, 'checkoutTitle')}
        </h1>

        {/* 5-step progress indicator */}
        <ol className="mt-6 grid grid-cols-5 gap-2">
          {STEPS.map((s) => {
            const done = step > s.num;
            const current = step === s.num;
            return (
              <li key={s.num}>
                <button
                  type="button"
                  onClick={() => s.num < step && setStep(s.num)}
                  className={`w-full text-left flex flex-col gap-1.5 ${s.num < step ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <div
                    className={`h-1.5 rounded-full transition-colors ${
                      done
                        ? 'bg-emerald-500'
                        : current
                          ? 'bg-[#2563eb]'
                          : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold">
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] shrink-0 ${
                        done
                          ? 'bg-emerald-500 text-white'
                          : current
                            ? 'bg-[#2563eb] text-white'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {done ? <Check className="w-3 h-3" /> : s.num}
                    </span>
                    <span className={`truncate ${current ? 'text-[#0b1220] dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}>
                      {lang === 'id' ? s.id : s.en}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {error && (
        <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-5">
          {/* Step 1: Address */}
          {step === 1 && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#0b1220] dark:text-white">
                1. {t(lang, 'deliveryAddress')}
              </h2>

              {addresses.length > 0 && (
                <div className="space-y-2.5">
                  {addresses.map((addr) => (
                    <label
                      key={addr.id}
                      className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer ${
                        selectedAddrId === addr.id
                          ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input type="radio" name="addr" checked={selectedAddrId === addr.id} onChange={() => setSelectedAddrId(addr.id)} className="mt-1" />
                      <div className="text-sm">
                        <div className="font-semibold text-[#0b1220] dark:text-white">
                          {addr.label} · {addr.recipientName} ({addr.phone})
                        </div>
                        <div className="text-slate-600 dark:text-slate-400">
                          {addr.fullAddress}, {addr.city}, {addr.province} {addr.postalCode}
                        </div>
                      </div>
                    </label>
                  ))}
                  <label
                    className={`flex items-center gap-3 rounded-xl border p-3.5 cursor-pointer ${
                      selectedAddrId === 'new'
                        ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <input type="radio" name="addr" checked={selectedAddrId === 'new'} onChange={() => setSelectedAddrId('new')} />
                    <span className="text-sm font-medium">{lang === 'id' ? 'Gunakan alamat baru' : 'Enter a new delivery address'}</span>
                  </label>
                </div>
              )}

              {selectedAddrId === 'new' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <input value={newAddr.recipientName} onChange={(e) => setNewAddr((p) => ({ ...p, recipientName: e.target.value }))} placeholder="Recipient Name *" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <input value={newAddr.phone} onChange={(e) => setNewAddr((p) => ({ ...p, phone: e.target.value }))} placeholder="Phone / WhatsApp (+62...) *" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <input value={newAddr.province} onChange={(e) => setNewAddr((p) => ({ ...p, province: e.target.value }))} placeholder="Province *" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <input value={newAddr.city} onChange={(e) => setNewAddr((p) => ({ ...p, city: e.target.value }))} placeholder="City / Regency *" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <input value={newAddr.district} onChange={(e) => setNewAddr((p) => ({ ...p, district: e.target.value }))} placeholder="District (Kecamatan)" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <input value={newAddr.postalCode} onChange={(e) => setNewAddr((p) => ({ ...p, postalCode: e.target.value }))} placeholder="Postal Code *" className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                  <textarea rows={2} value={newAddr.fullAddress} onChange={(e) => setNewAddr((p) => ({ ...p, fullAddress: e.target.value }))} placeholder="Street address, building, unit number *" className="sm:col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2.5 text-sm" />
                </div>
              )}
            </div>
          )}

          {/* Step 2: Shipping (J&T Express & JNE from Mojokerto) */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-[#0b1220] dark:text-white">
                    2. {t(lang, 'shippingMethod')} (J&amp;T &amp; JNE)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {lang === 'id'
                      ? `Dikirim dari ${quote?.originLabel || 'Mojosari, Kabupaten Mojokerto, Jawa Timur'} · Tujuan: ${targetCity || '-'}, ${targetProvince || '-'} · Berat: ${billableKg} kg`
                      : `Shipped from ${quote?.originLabel || 'Mojosari, Mojokerto, East Java'} · Destination: ${targetCity || '-'}, ${targetProvince || '-'} · Weight: ${billableKg} kg`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fetchRates(selectedDestId || undefined)}
                  disabled={loadingRates}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:border-[#2563eb] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRates ? 'animate-spin' : ''}`} />
                  {lang === 'id' ? 'Cek Ulang Ongkir' : 'Refresh Rates'}
                </button>
              </div>

              {/* Optional live destination lookup (active when BITESHIP_API_KEY or RAJAONGKIR_API_KEY is configured) */}
              {quote?.live && (
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] p-3.5">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {lang === 'id'
                      ? `Cari Kecamatan / Kota Tujuan (Live ${quote.provider === 'biteship' ? 'Biteship' : 'RajaOngkir'})`
                      : `Search District / City (Live ${quote.provider === 'biteship' ? 'Biteship' : 'RajaOngkir'})`}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={destSearch}
                      onChange={(e) => setDestSearch(e.target.value)}
                      placeholder={lang === 'id' ? 'Contoh: Gubeng Surabaya / Tebet Jakarta' : 'e.g. Gubeng Surabaya / Tebet Jakarta'}
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={searchDestinations}
                      className="rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      {lang === 'id' ? 'Cari' : 'Search'}
                    </button>
                  </div>
                  {destResults.length > 0 && (
                    <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e]">
                      {destResults.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => {
                            setSelectedDestId(d.id);
                            setSelectedDestLabel(d.label);
                            setDestResults([]);
                            fetchRates(d.id);
                          }}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer"
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {selectedDestLabel && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {lang === 'id' ? 'Tujuan terpilih:' : 'Selected destination:'} {selectedDestLabel}
                    </p>
                  )}
                </div>
              )}

              {/* Courier status banner & filter tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#0b1220] p-1 text-xs font-semibold">
                  {(['all', 'jnt', 'jne'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setCourierFilter(tab)}
                      className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                        courierFilter === tab
                          ? 'bg-[#2563eb] text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-[#0b1220] dark:hover:text-white'
                      }`}
                    >
                      {tab === 'all' ? (lang === 'id' ? 'Semua' : 'All') : tab === 'jnt' ? 'J&T Express' : 'JNE'}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <a
                    href="https://www.jet.co.id"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563eb]"
                  >
                    Cek Web J&amp;T <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="https://www.jne.co.id"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300 hover:border-[#2563eb]"
                  >
                    Cek Web JNE <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {quote && !quote.live && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                  {quote.notice}
                </div>
              )}

              {ratesError && (
                <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                  {ratesError}
                </div>
              )}

              <div className="space-y-2.5">
                {loadingRates ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    {lang === 'id' ? 'Menghitung tarif J&T & JNE dari Mojokerto...' : 'Calculating J&T & JNE rates from Mojokerto...'}
                  </div>
                ) : filteredRates.length > 0 ? (
                  filteredRates.map((rate) => {
                    const isSelected =
                      selectedRate?.courier === rate.courier && selectedRate?.service === rate.service;
                    return (
                      <label
                        key={`${rate.courier}-${rate.service}`}
                        className={`flex items-center justify-between gap-3 rounded-xl border p-4 cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                            : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="radio"
                            name="shipping-rate"
                            checked={isSelected}
                            onChange={() => setSelectedRate(rate)}
                          />
                          <div>
                            <div className="text-sm font-semibold text-[#0b1220] dark:text-white flex flex-wrap items-center gap-2">
                              <span>{rate.courierName} {rate.service}</span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  rate.source === 'live'
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                }`}
                              >
                                {rate.source === 'live' ? 'LIVE' : 'ESTIMASI'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {rate.description} · Est. {rate.etd} hari · {rate.billableKg} kg
                            </div>
                          </div>
                        </div>
                        <span className="text-sm font-bold tabular-nums text-[#0b1220] dark:text-white shrink-0">
                          {formatIdr(rate.costIdr)}
                        </span>
                      </label>
                    );
                  })
                ) : (
                  shippingMethods.map((sm) => {
                    const fee = sm.baseFeeIdr + Math.max(0, billableKg - 1) * sm.perKgFeeIdr;
                    return (
                      <label
                        key={sm.id}
                        className={`flex items-center justify-between gap-3 rounded-xl border p-4 cursor-pointer ${
                          shippingMethodId === sm.id
                            ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input type="radio" name="shipping" checked={shippingMethodId === sm.id} onChange={() => setShippingMethodId(sm.id)} />
                          <div>
                            <div className="text-sm font-semibold text-[#0b1220] dark:text-white">{sm.name}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {sm.provider} · Est. {sm.estimatedDays} days · {billableKg} kg billable
                            </div>
                          </div>
                        </div>
                        <span className="text-sm font-bold tabular-nums text-[#0b1220] dark:text-white">{formatIdr(fee)}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Step 3: Order Summary & Promo */}
          {step === 3 && (
            <div className="space-y-5">
              <h2 className="text-lg font-bold text-[#0b1220] dark:text-white">
                3. {t(lang, 'orderSummary')}
              </h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {cart.items.map((item) => (
                  <li key={item.id} className="py-3 flex justify-between gap-3">
                    <div>
                      <div className="font-semibold text-[#0b1220] dark:text-white">{item.title}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {item.variantLabel} · {item.quantity} × {formatIdr(item.unitPriceIdr)}
                      </div>
                    </div>
                    <span className="tabular-nums font-semibold shrink-0">{formatIdr(item.lineTotalIdr)}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">{t(lang, 'promoCode')}</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                    placeholder="COLLECTOR10 / STARTER50"
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={applyPromo}
                    className="rounded-xl bg-[#0b1220] dark:bg-white px-4 py-2 text-xs font-semibold text-white dark:text-[#0b1220] cursor-pointer"
                  >
                    {t(lang, 'applyPromo')}
                  </button>
                </div>
                {promoError && <p className="text-xs text-red-600">{promoError}</p>}
                {appliedPromo && (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    Applied {appliedPromo.code}: −{formatIdr(appliedPromo.discountIdr)}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="checkout-notes" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {lang === 'id' ? 'Catatan Pesanan (opsional)' : 'Order Notes (optional)'}
                </label>
                <textarea
                  id="checkout-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3.5 py-2 text-sm"
                />
              </div>
            </div>
          )}

          {/* Step 4: Payment Method */}
          {step === 4 && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#0b1220] dark:text-white">
                4. {t(lang, 'paymentMethod')}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('BANK_TRANSFER')}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    paymentMethod === 'BANK_TRANSFER'
                      ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Building2 className="w-5 h-5 text-[#2563eb] dark:text-[#facc15] mb-2" />
                  <div className="text-sm font-bold text-[#0b1220] dark:text-white">{t(lang, 'bankTransfer')}</div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t(lang, 'bankTransferDesc')}</p>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('QRIS')}
                  className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                    paymentMethod === 'QRIS'
                      ? 'border-[#2563eb] bg-blue-50/50 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <QrCode className="w-5 h-5 text-[#2563eb] dark:text-[#facc15] mb-2" />
                  <div className="text-sm font-bold text-[#0b1220] dark:text-white">{t(lang, 'qrisPayment')}</div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t(lang, 'qrisDesc')}</p>
                </button>
              </div>

              {paymentMethod === 'BANK_TRANSFER' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                  {banks.map((b) => (
                    <label
                      key={b.id}
                      className={`flex items-start gap-2.5 rounded-xl border p-3.5 cursor-pointer ${
                        bankAccountId === b.id
                          ? 'border-[#2563eb] bg-blue-50/30 dark:bg-blue-950/20'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input type="radio" name="bank" checked={bankAccountId === b.id} onChange={() => setBankAccountId(b.id)} className="mt-1" />
                      <div className="text-xs">
                        <div className="font-bold text-[#0b1220] dark:text-white">{b.bankName}</div>
                        <div className="font-mono text-slate-600 dark:text-slate-300">{b.accountNumber}</div>
                        <div className="text-slate-500">{b.accountHolder}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {paymentMethod === 'QRIS' && qrisMode === 'sandbox' && (
                <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-3">
                  {t(lang, 'sandboxNotice')}
                </p>
              )}
            </div>
          )}

          {/* Step 5: Confirmation */}
          {step === 5 && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#0b1220] dark:text-white">
                5. {lang === 'id' ? 'Konfirmasi Pesanan' : 'Final Confirmation'}
              </h2>
              <div className="space-y-3 text-sm rounded-xl bg-slate-50 dark:bg-[#0b1220] border border-slate-200 dark:border-slate-800 p-4">
                <div>
                  <div className="text-xs text-slate-500">Shipping To</div>
                  <div className="font-semibold text-[#0b1220] dark:text-white">
                    {savedSelectedAddr
                      ? `${savedSelectedAddr.recipientName} — ${savedSelectedAddr.fullAddress}, ${savedSelectedAddr.city}`
                      : `${newAddr.recipientName} — ${newAddr.fullAddress}, ${newAddr.city}`}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs text-slate-500">Courier</div>
                  <div className="font-semibold">
                    {selectedRate
                      ? `${selectedRate.courierName} ${selectedRate.service}${selectedRate.source === 'live' ? '' : ' (Estimasi)'}`
                      : selectedShipping?.name}{' '}
                    ({formatIdr(shippingFeeIdr)})
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-xs text-slate-500">Payment Method</div>
                  <div className="font-semibold">
                    {paymentMethod === 'QRIS'
                      ? 'QRIS Instant Payment'
                      : `Bank Transfer — ${selectedBank?.bankName ?? ''} (${selectedBank?.accountNumber ?? ''})`}
                  </div>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'id'
                  ? 'Notifikasi pesanan & pembayaran akan diteruskan ke WhatsApp Admin 081338833736.'
                  : 'Order & payment alerts are routed to Admin WhatsApp 081338833736.'}
              </p>
            </div>
          )}

          {/* Navigation Controls */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => (step === 1 ? onBack() : setStep((s) => s - 1))}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-medium cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {step === 1 ? (lang === 'id' ? 'Batal' : 'Cancel') : lang === 'id' ? 'Kembali' : 'Back'}
            </button>

            {step < 5 ? (
              <button
                type="button"
                onClick={goNext}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-6 py-2.5 text-sm font-semibold text-white cursor-pointer"
              >
                {lang === 'id' ? 'Lanjutkan' : 'Continue'}
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={placeOrder}
                className="rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Reserving stock...' : t(lang, 'placeOrder')}
              </button>
            )}
          </div>
        </div>

        {/* Persistent right summary */}
        <aside className="lg:col-span-5 lg:sticky lg:top-24 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-4">
          <h3 className="text-base font-bold text-[#0b1220] dark:text-white">{t(lang, 'orderSummary')}</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">{t(lang, 'subtotal')} ({cart.itemCount})</dt>
              <dd className="tabular-nums font-medium">{formatIdr(cart.subtotalIdr)}</dd>
            </div>
            {appliedPromo && (
              <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                <dt>{t(lang, 'discount')} ({appliedPromo.code})</dt>
                <dd className="tabular-nums">−{formatIdr(appliedPromo.discountIdr)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-slate-500">{t(lang, 'shippingFee')}</dt>
              <dd className="tabular-nums font-medium">{formatIdr(shippingFeeIdr)}</dd>
            </div>
            {paymentMethod === 'BANK_TRANSFER' && (
              <div className="flex justify-between text-xs text-slate-500">
                <dt>{t(lang, 'uniqueCode')}</dt>
                <dd>Assigned on server</dd>
              </div>
            )}
            <div className="flex justify-between pt-3 border-t border-slate-200 dark:border-slate-800 text-base font-bold text-[#0b1220] dark:text-white">
              <dt>{t(lang, 'total')}</dt>
              <dd className="tabular-nums">{formatIdr(estimatedTotal)}</dd>
            </div>
          </dl>
          <p className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#2563eb] dark:text-[#facc15]" />
            Atomic server-side stock reservation prevents overselling on single cards and sealed boxes.
          </p>
        </aside>
      </div>
    </div>
  );
};
