import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  Boxes,
  CreditCard,
  Download,
  FileText,
  ImagePlus,
  Landmark,
  LayoutDashboard,
  Megaphone,
  PackageCheck,
  Plus,
  Shield,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdBanner,
  AdPlacement,
  AuthUserProfile,
  BankAccount,
  CardSet,
  OrderRecord,
  PaymentRecord,
  ProductCategory,
  StoreProduct,
} from '../types/store.ts';
import {
  ALL_ORDER_STATUSES,
  formatIdr,
  formatJakartaDateTime,
  LANGUAGE_OPTIONS,
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  PRODUCT_TYPES,
  RARITY_OPTIONS,
  type AppLanguage,
} from '../lib/format.ts';
import { authFetch } from '../lib/firebase.ts';

interface Props {
  user: AuthUserProfile | null;
  lang: AppLanguage;
  categories: ProductCategory[];
  sets: CardSet[];
  products: StoreProduct[];
  onRefreshCatalog: () => void;
  onSignIn: () => void;
}

type AdminSection = 'overview' | 'payments' | 'orders' | 'inventory' | 'catalog' | 'ads' | 'config' | 'users' | 'reports';

const AD_PLACEMENT_OPTIONS: Array<{ value: AdPlacement; label: string; size: string }> = [
  { value: 'TOP_LEADERBOARD', label: 'Top Leaderboard Banner', size: '1200 × 200 px' },
  { value: 'MID_BANNER', label: 'Mid-Page Horizontal Banner', size: '1200 × 240 px' },
  { value: 'BOTTOM_LEFT', label: 'Bottom Partner Slot (Left)', size: '600 × 260 px' },
  { value: 'BOTTOM_RIGHT', label: 'Bottom Sponsor Slot (Right)', size: '600 × 260 px' },
];

export const AdminDashboard: React.FC<Props> = ({
  user,
  lang,
  categories,
  sets,
  products,
  onRefreshCatalog,
  onSignIn,
}) => {
  const [section, setSection] = useState<AdminSection>('overview');
  const [feedback, setFeedback] = useState('');
  const [dash, setDash] = useState<{
    kpis: {
      totalRevenueIdr: number;
      totalOrders: number;
      pendingPayments: number;
      proofQueueCount: number;
      paidOrders: number;
      unpaidOrders: number;
      totalCustomers: number;
      lowStockCount: number;
    };
    bestSelling: Array<{ title: string; units: number; revenueIdr: number; rarity: string }>;
    lowStockProducts: Array<{ inventoryId: string; title: string; quantityAvailable: number; lowStockThreshold: number; locationBin: string }>;
    monthlySales: Array<{ month: string; revenueIdr: number; orders: number }>;
    paymentDistribution: Array<{ method: string; label: string; count: number; revenueIdr: number }>;
    orderStatusOverview?: Array<{ status: string; count: number }>;
    recentOrders?: OrderRecord[];
  } | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [inventoryData, setInventoryData] = useState<{
    items: Array<{
      id: string;
      productTitle: string;
      sku: string;
      variantLabel: string;
      quantityAvailable: number;
      quantityReserved: number;
      lowStockThreshold: number;
      locationBin: string;
      isLowStock: boolean;
    }>;
    movements: Array<{
      id: string;
      productTitle: string;
      movementType: string;
      quantityDelta: number;
      previousAvailable: number;
      newAvailable: number;
      reason: string;
      referenceId: string;
      createdAt: string;
    }>;
  }>({ items: [], movements: [] });
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [usersList, setUsersList] = useState<Array<{ id: string; email: string; fullName: string; roles: string[] }>>([]);
  const [rolesList, setRolesList] = useState<Array<{ id: string; name: string }>>([]);
  const [reportType, setReportType] = useState<'orders' | 'payments' | 'inventory' | 'rarity'>('orders');
  const [reportRows, setReportRows] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; actorEmail: string; action: string; entityType: string; createdAt: string }>>([]);

  // Inline forms state
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [orderEdit, setOrderEdit] = useState<{ id: string; newStatus: string; reason: string; trackingNumber: string } | null>(null);
  const [invAdjust, setInvAdjust] = useState<{ id: string; title: string; delta: number; movementType: 'RESTOCK' | 'ADJUSTMENT' | 'RETURN'; reason: string } | null>(null);
  const [newBank, setNewBank] = useState({ bankName: '', accountHolder: '', accountNumber: '', branch: 'Mojokerto', instructions: '' });
  const [newPromo, setNewPromo] = useState({ code: '', name: '', discountType: 'PERCENT' as 'PERCENT' | 'FIXED', value: 10, minOrderIdr: 200000 });
  const [warehouse, setWarehouse] = useState({
    label: 'Mojosari, Kabupaten Mojokerto, Jawa Timur',
    streetAddress: '',
    district: 'Mojosari',
    city: 'Kabupaten Mojokerto',
    province: 'Jawa Timur',
    postalCode: '',
    originAreaId: '',
    contactName: 'IRONHEAD TCG STORE',
    contactPhone: '081338833736',
    couriers: 'jne,jnt',
  });
  const [integrationStatus, setIntegrationStatus] = useState<{
    qrisProvider: string;
    xenditConfigured: boolean;
    xenditWebhookConfigured: boolean;
    biteshipConfigured: boolean;
    shippingProvider: string;
  } | null>(null);
  const [areaQuery, setAreaQuery] = useState('Mojosari');
  const [areaResults, setAreaResults] = useState<Array<{ id: string; label: string; zipCode: string }>>([]);
  const [newProd, setNewProd] = useState({
    title: '',
    sku: '',
    categoryId: categories[0]?.id ?? '',
    productType: 'SINGLE_CARD',
    sellingPriceIdr: 150000,
    marketPriceIdr: 175000,
    weightGrams: 50,
    initialStock: 1,
    conditionCode: 'NM',
    imageUrl: '',
    cardName: '',
    pokemonName: '',
    cardNumber: '',
    rarity: 'Rare',
    language: 'EN',
    setId: sets[0]?.id ?? '',
  });
  const [selectedProdForImages, setSelectedProdForImages] = useState<StoreProduct | null>(null);
  const [prodImages, setProdImages] = useState<Array<{ id: string; url: string; altText: string; isPrimary: boolean; sortOrder: number }>>([]);
  const [newImgUrl, setNewImgUrl] = useState('');
  const [newImgAlt, setNewImgAlt] = useState('');
  const [newImgPrimary, setNewImgPrimary] = useState(true);
  const [imgBusy, setImgBusy] = useState(false);

  const [ads, setAds] = useState<AdBanner[]>([]);
  const [newAd, setNewAd] = useState({
    placement: 'TOP_LEADERBOARD' as AdPlacement,
    title: '',
    subtitle: '',
    imageUrl: '',
    ctaLabel: 'Learn More',
    linkUrl: '',
    sponsorLabel: 'Sponsored',
    isActive: true,
  });

  const isStaff = Boolean(user?.roles.some((r) => r !== 'CUSTOMER'));

  const loadSection = useCallback(async (sec: AdminSection) => {
    if (!isStaff) return;
    try {
      if (sec === 'overview') {
        const res = await authFetch('/api/admin/dashboard');
        if (res.ok) setDash(await res.json());
      } else if (sec === 'payments') {
        const res = await authFetch('/api/admin/payments');
        if (res.ok) setPayments((await res.json()).payments ?? []);
      } else if (sec === 'orders') {
        const res = await authFetch('/api/admin/orders');
        if (res.ok) setOrders((await res.json()).orders ?? []);
      } else if (sec === 'inventory') {
        const res = await authFetch('/api/admin/inventory');
        if (res.ok) setInventoryData(await res.json());
      } else if (sec === 'ads') {
        const res = await authFetch('/api/admin/ads');
        if (res.ok) setAds((await res.json()).ads ?? []);
      } else if (sec === 'config') {
        const res = await authFetch('/api/admin/config');
        if (res.ok) {
          const cfg = await res.json();
          setBanks(cfg.bankAccounts ?? []);
          if (cfg.warehouseConfig) setWarehouse(cfg.warehouseConfig);
          if (cfg.integrationStatus) setIntegrationStatus(cfg.integrationStatus);
        }
      } else if (sec === 'users') {
        const res = await authFetch('/api/admin/users');
        if (res.ok) {
          const data = await res.json();
          setUsersList(data.users ?? []);
          setRolesList(data.roles ?? []);
        }
      } else if (sec === 'reports') {
        const [repRes, logRes] = await Promise.all([
          authFetch(`/api/admin/reports?type=${reportType}`),
          authFetch('/api/admin/audit-logs'),
        ]);
        if (repRes.ok) setReportRows((await repRes.json()).rows ?? []);
        if (logRes.ok) setAuditLogs((await logRes.json()).logs ?? []);
      }
    } catch (err) {
      console.error('Admin load error:', err);
    }
  }, [isStaff, reportType]);

  useEffect(() => {
    loadSection(section);
  }, [section, loadSection]);

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-6 py-24 text-center space-y-4">
        <Shield className="w-10 h-10 mx-auto text-slate-400" />
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Admin Console</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Sign in with an authorized staff account to manage store operations.</p>
        <button type="button" onClick={onSignIn} className="rounded-lg bg-red-600 px-6 py-2.5 text-sm font-semibold text-white cursor-pointer">
          Sign In with Google
        </button>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="max-w-lg mx-auto px-6 py-24 text-center space-y-3">
        <Shield className="w-10 h-10 mx-auto text-amber-500" />
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Staff Access Required</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Your account ({user.email}) currently holds role: {user.roles.join(', ')}. Contact a SUPER_ADMIN to grant staff access.
        </p>
      </div>
    );
  }

  const verifyPayment = async (paymentId: string, decision: 'APPROVE' | 'REJECT') => {
    const reason = decision === 'REJECT' ? 'Proof could not be matched to bank statement.' : 'Matched against bank statement.';
    const res = await authFetch(`/api/admin/payments/${encodeURIComponent(paymentId)}/verify`, {
      method: 'POST',
      body: JSON.stringify({ decision, reason }),
    });
    const data = await res.json();
    setFeedback(res.ok ? `Payment ${decision === 'APPROVE' ? 'verified' : 'rejected'}.` : data.error || 'Action failed.');
    loadSection('payments');
  };

  const submitOrderStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderEdit) return;
    const res = await authFetch(`/api/admin/orders/${encodeURIComponent(orderEdit.id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({
        newStatus: orderEdit.newStatus,
        reason: orderEdit.reason,
        trackingNumber: orderEdit.trackingNumber || undefined,
      }),
    });
    const data = await res.json();
    setFeedback(res.ok ? 'Order status updated.' : data.error || 'Update failed.');
    setOrderEdit(null);
    loadSection('orders');
  };

  const submitInventoryAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invAdjust) return;
    const res = await authFetch(`/api/admin/inventory/${encodeURIComponent(invAdjust.id)}/adjust`, {
      method: 'POST',
      body: JSON.stringify({
        delta: Number(invAdjust.delta),
        movementType: invAdjust.movementType,
        reason: invAdjust.reason,
      }),
    });
    const data = await res.json();
    setFeedback(res.ok ? 'Inventory adjusted and logged.' : data.error || 'Adjustment failed.');
    setInvAdjust(null);
    loadSection('inventory');
    onRefreshCatalog();
  };

  const readImageFile = (file: File, onLoaded: (dataUrl: string) => void) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFeedback('Only JPEG, PNG, or WebP images are supported.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback('Image file must be 2 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') onLoaded(reader.result);
    };
    reader.onerror = () => setFeedback('Could not read the selected image file.');
    reader.readAsDataURL(file);
  };

  const openImageManager = async (product: StoreProduct) => {
    setSelectedProdForImages(product);
    setNewImgUrl('');
    setNewImgAlt(product.title);
    setNewImgPrimary(false);
    setProdImages(product.images.map((img, i) => ({ ...img, sortOrder: i })));
    try {
      const res = await authFetch(`/api/admin/products/${encodeURIComponent(product.id)}/images`);
      if (res.ok) {
        const data = await res.json();
        setProdImages(data.images ?? []);
      }
    } catch {
      setFeedback('Unable to load latest product images.');
    }
  };

  const addProductImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProdForImages || !newImgUrl.trim()) return;
    setImgBusy(true);
    try {
      const res = await authFetch(`/api/admin/products/${encodeURIComponent(selectedProdForImages.id)}/images`, {
        method: 'POST',
        body: JSON.stringify({
          imageUrl: newImgUrl.trim(),
          altText: newImgAlt.trim() || selectedProdForImages.title,
          isPrimary: newImgPrimary,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Failed to add image.');
        return;
      }
      setProdImages(data.images ?? []);
      setNewImgUrl('');
      setFeedback('Catalog image added.');
      onRefreshCatalog();
    } finally {
      setImgBusy(false);
    }
  };

  const setPrimaryImage = async (imageId: string) => {
    if (!selectedProdForImages) return;
    setImgBusy(true);
    try {
      const res = await authFetch(
        `/api/admin/products/${encodeURIComponent(selectedProdForImages.id)}/images/${encodeURIComponent(imageId)}/primary`,
        { method: 'PATCH' },
      );
      const data = await res.json();
      if (res.ok) {
        setProdImages(data.images ?? []);
        setFeedback('Primary catalog image updated.');
        onRefreshCatalog();
      } else {
        setFeedback(data.error || 'Unable to set primary image.');
      }
    } finally {
      setImgBusy(false);
    }
  };

  const deleteProductImage = async (imageId: string) => {
    if (!selectedProdForImages) return;
    setImgBusy(true);
    try {
      const res = await authFetch(
        `/api/admin/products/${encodeURIComponent(selectedProdForImages.id)}/images/${encodeURIComponent(imageId)}`,
        { method: 'DELETE' },
      );
      const data = await res.json();
      if (res.ok) {
        setProdImages(data.images ?? []);
        setFeedback('Product image removed.');
        onRefreshCatalog();
      } else {
        setFeedback(data.error || 'Unable to remove image.');
      }
    } finally {
      setImgBusy(false);
    }
  };

  const submitAdBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/ads', {
      method: 'POST',
      body: JSON.stringify(newAd),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback(data.error || 'Failed to save advertising banner.');
      return;
    }
    setAds(data.ads ?? []);
    setNewAd({
      placement: newAd.placement,
      title: '',
      subtitle: '',
      imageUrl: '',
      ctaLabel: 'Learn More',
      linkUrl: '',
      sponsorLabel: 'Sponsored',
      isActive: true,
    });
    setFeedback('Advertising banner published to storefront.');
    onRefreshCatalog();
  };

  const toggleAdActive = async (ad: AdBanner) => {
    const res = await authFetch(`/api/admin/ads/${encodeURIComponent(ad.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !ad.isActive }),
    });
    const data = await res.json();
    if (res.ok) {
      setAds(data.ads ?? []);
      setFeedback(ad.isActive ? 'Ad banner paused.' : 'Ad banner activated.');
      onRefreshCatalog();
    }
  };

  const removeAdBanner = async (id: string) => {
    const res = await authFetch(`/api/admin/ads/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok) {
      setAds(data.ads ?? []);
      setFeedback('Ad banner removed.');
      onRefreshCatalog();
    }
  };

  const submitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const isCard = ['SINGLE_CARD', 'PROMO', 'GRADED'].includes(newProd.productType);
    const res = await authFetch('/api/admin/products', {
      method: 'POST',
      body: JSON.stringify({
        title: newProd.title,
        sku: newProd.sku,
        categoryId: newProd.categoryId || categories[0]?.id,
        productType: newProd.productType,
        sellingPriceIdr: Number(newProd.sellingPriceIdr),
        marketPriceIdr: Number(newProd.marketPriceIdr),
        weightGrams: Number(newProd.weightGrams),
        initialStock: Number(newProd.initialStock),
        conditionCode: newProd.conditionCode,
        imageUrl: newProd.imageUrl.trim() || undefined,
        card: isCard
          ? {
              cardName: newProd.cardName || newProd.title,
              pokemonName: newProd.pokemonName || newProd.cardName || newProd.title,
              cardNumber: newProd.cardNumber || '001/100',
              rarity: newProd.rarity,
              language: newProd.language,
              setId: newProd.setId || null,
            }
          : undefined,
      }),
    });
    const data = await res.json();
    setFeedback(res.ok ? 'Product created in catalog.' : data.error || 'Failed to create product.');
    if (res.ok) {
      setNewProd((p) => ({ ...p, title: '', sku: '', imageUrl: '', cardName: '', pokemonName: '', cardNumber: '' }));
      onRefreshCatalog();
    }
  };

  const submitBank = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/bank-accounts', { method: 'POST', body: JSON.stringify(newBank) });
    if (res.ok) {
      setNewBank({ bankName: '', accountHolder: '', accountNumber: '', branch: 'Mojokerto', instructions: '' });
      setFeedback('Bank account added.');
      loadSection('config');
    }
  };

  const submitPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/discounts', {
      method: 'POST',
      body: JSON.stringify({ ...newPromo, value: Number(newPromo.value), minOrderIdr: Number(newPromo.minOrderIdr) }),
    });
    setFeedback(res.ok ? 'Promo code created.' : 'Failed to create promo code.');
    if (res.ok) setNewPromo({ code: '', name: '', discountType: 'PERCENT', value: 10, minOrderIdr: 200000 });
  };

  const submitWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/warehouse-config', {
      method: 'PATCH',
      body: JSON.stringify(warehouse),
    });
    const data = await res.json();
    setFeedback(res.ok ? 'Warehouse & Biteship origin saved.' : data.error || 'Failed to save warehouse config.');
    if (res.ok && data.warehouseConfig) setWarehouse(data.warehouseConfig);
  };

  const lookupWarehouseArea = async () => {
    if (areaQuery.trim().length < 3) return;
    try {
      const res = await fetch(`/api/shipping/destinations?search=${encodeURIComponent(areaQuery.trim())}`);
      if (res.ok) {
        const data = await res.json();
        setAreaResults(data.destinations ?? []);
        if (!data.live) {
          setFeedback(data.message || 'Configure BITESHIP_API_KEY in Secrets to search live Biteship areas.');
        }
      }
    } catch {
      setFeedback('Unable to reach area lookup endpoint.');
    }
  };

  const toggleUserRole = async (userId: string, roleName: string, currentlyHas: boolean) => {
    const res = await authFetch(`/api/admin/users/${encodeURIComponent(userId)}/roles`, {
      method: 'POST',
      body: JSON.stringify({ roleName, action: currentlyHas ? 'REMOVE' : 'ADD' }),
    });
    const data = await res.json();
    setFeedback(res.ok ? 'Role permissions updated.' : data.error || 'Failed to update role.');
    loadSection('users');
  };

  const downloadExcel = async () => {
    try {
      const res = await authFetch(`/api/admin/reports?type=${reportType}&format=xlsx`);
      if (!res.ok) {
        setFeedback('Unable to export report.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ironhead-tcg-${reportType}-report.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setFeedback('Export failed.');
    }
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'payments', label: 'Payments', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'orders', label: 'Orders', icon: <PackageCheck className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory', icon: <Boxes className="w-4 h-4" /> },
    { id: 'catalog', label: 'Catalog', icon: <Tag className="w-4 h-4" /> },
    { id: 'ads', label: 'Advertising', icon: <Megaphone className="w-4 h-4" /> },
    { id: 'config', label: 'Banks & Promos', icon: <Landmark className="w-4 h-4" /> },
    { id: 'users', label: 'Users & RBAC', icon: <Shield className="w-4 h-4" /> },
    { id: 'reports', label: 'Reports & Audit', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Sidebar */}
      <aside className="lg:col-span-3 xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-3 space-y-1">
        <div className="px-3 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400">Admin Console</div>
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setSection(item.id);
              setFeedback('');
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
              section === item.id
                ? 'bg-[#2563eb] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
            }`}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </aside>

      {/* Main Content */}
      <div className="lg:col-span-9 xl:col-span-10 space-y-6 min-w-0">
        {feedback && (
          <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 py-2.5 text-sm text-slate-800 dark:text-slate-100">
            {feedback}
          </div>
        )}

        {section === 'overview' && dash && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Revenue', val: formatIdr(dash.kpis.totalRevenueIdr) },
                { label: 'Total Orders', val: `${dash.kpis.totalOrders}` },
                { label: 'Proof Queue', val: `${dash.kpis.proofQueueCount}` },
                { label: 'Low Stock SKUs', val: `${dash.kpis.lowStockCount}` },
                { label: 'Paid Orders', val: `${dash.kpis.paidOrders}` },
                { label: 'Unpaid Orders', val: `${dash.kpis.unpaidOrders}` },
                { label: 'Customers', val: `${dash.kpis.totalCustomers}` },
                { label: 'Pending Payments', val: `${dash.kpis.pendingPayments}` },
              ].map((k) => (
                <div key={k.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{k.label}</div>
                  <div className="mt-1.5 text-xl font-bold tabular-nums text-[#0b1220] dark:text-white">{k.val}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6">
                <h2 className="text-sm font-semibold text-[#0b1220] dark:text-white mb-4">Monthly Paid Sales (IDR)</h2>
                <div className="h-64">
                  {dash.monthlySales.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-slate-500">
                      Paid orders will populate monthly revenue charts here.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dash.monthlySales}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(val: unknown) => formatIdr(Number(val))} />
                        <Bar dataKey="revenueIdr" fill="#2563eb" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              <div className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-4">
                <h2 className="text-sm font-semibold text-[#0b1220] dark:text-white">Payment Methods</h2>
                {dash.paymentDistribution.map((pd) => (
                  <div key={pd.method} className="flex justify-between items-center py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 text-sm">
                    <div>
                      <div className="font-medium text-[#0b1220] dark:text-white">{pd.label}</div>
                      <div className="text-xs text-slate-500">{pd.count} orders</div>
                    </div>
                    <div className="font-semibold tabular-nums text-[#0b1220] dark:text-white">
                      {formatIdr(pd.revenueIdr)}
                    </div>
                  </div>
                ))}

                <h3 className="text-xs font-semibold text-slate-500 pt-2">Order Status Overview</h3>
                <ul className="space-y-1.5 text-xs">
                  {!dash.orderStatusOverview || dash.orderStatusOverview.length === 0 ? (
                    <li className="text-slate-500">No orders placed yet.</li>
                  ) : (
                    dash.orderStatusOverview.slice(0, 6).map((os) => (
                      <li key={os.status} className="flex justify-between gap-2">
                        <span className="truncate text-slate-700 dark:text-slate-300">
                          {ORDER_STATUS_LABELS[os.status]?.[lang] ?? os.status}
                        </span>
                        <span className="font-mono font-semibold text-[#2563eb] dark:text-[#facc15] shrink-0">
                          {os.count}
                        </span>
                      </li>
                    ))
                  )}
                </ul>

                <h3 className="text-xs font-semibold text-slate-500 pt-2">Low Stock Alerts</h3>
                <ul className="space-y-2 text-xs">
                  {dash.lowStockProducts.length === 0 ? (
                    <li className="text-slate-500">All SKUs above threshold.</li>
                  ) : (
                    dash.lowStockProducts.slice(0, 5).map((ls) => (
                      <li key={ls.inventoryId} className="flex justify-between gap-2">
                        <span className="truncate text-slate-700 dark:text-slate-300">{ls.title}</span>
                        <span className="font-mono text-red-600 shrink-0">{ls.quantityAvailable} left</span>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6">
                <h2 className="text-sm font-semibold text-[#0b1220] dark:text-white mb-4">Best-Selling Cards</h2>
                {dash.bestSelling.length === 0 ? (
                  <p className="text-xs text-slate-500">Verified paid sales will rank top cards here.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {dash.bestSelling.map((bs) => (
                      <li key={bs.title} className="py-2.5 flex justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0b1220] dark:text-white truncate">{bs.title}</div>
                          <div className="text-slate-500">{bs.rarity} · {bs.units} sold</div>
                        </div>
                        <span className="font-semibold tabular-nums shrink-0">{formatIdr(bs.revenueIdr)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 overflow-x-auto">
                <h2 className="text-sm font-semibold text-[#0b1220] dark:text-white mb-4">Recent Transactions</h2>
                {!dash.recentOrders || dash.recentOrders.length === 0 ? (
                  <p className="text-xs text-slate-500">No recent orders recorded yet.</p>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Order</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {dash.recentOrders.slice(0, 6).map((ro) => (
                        <tr key={ro.id}>
                          <td className="py-2.5 pr-3 font-mono">{ro.orderNumber}</td>
                          <td className="py-2.5 pr-3">{ORDER_STATUS_LABELS[ro.status]?.[lang] ?? ro.status}</td>
                          <td className="py-2.5 text-right font-semibold tabular-nums">{formatIdr(ro.totalIdr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {section === 'payments' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Payment Verification Queue</h2>
              <p className="text-xs text-slate-500">Bank transfer proofs require manual Finance verification. Duplicate approval is blocked.</p>
            </div>
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4">Order / Ref</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Proof & Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.length === 0 ? (
                  <tr><td colSpan={6} className="p-8 text-center text-xs text-slate-500">No payment transactions yet.</td></tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-mono text-xs">{p.orderNumber}<br /><span className="text-slate-500">{p.referenceCode}</span></td>
                      <td className="py-3 px-4 text-xs">{p.customerName}<br /><span className="text-slate-500">{p.customerEmail}</span></td>
                      <td className="py-3 px-4 text-xs">{p.method === 'QRIS' ? `QRIS (${p.qrisProvider})` : p.bankAccount?.bankName || 'Bank'}</td>
                      <td className="py-3 px-4 text-xs font-medium">{PAYMENT_STATUS_LABELS[p.status]?.[lang] ?? p.status}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold">{formatIdr(p.amountIdr)}</td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        {p.proofs && p.proofs[0] && (
                          <button type="button" onClick={() => setProofPreview(p.proofs![0].dataUrl)} className="text-xs underline text-slate-700 dark:text-slate-300 cursor-pointer">
                            View Proof
                          </button>
                        )}
                        {p.method === 'BANK_TRANSFER' && !['VERIFIED', 'SUCCESS'].includes(p.status) && (
                          <>
                            <button type="button" onClick={() => verifyPayment(p.id, 'APPROVE')} className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 cursor-pointer">
                              Verify
                            </button>
                            <button type="button" onClick={() => verifyPayment(p.id, 'REJECT')} className="text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer">
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {section === 'orders' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Order Fulfillment & Tracking</h2>
              </div>
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Order</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Tracking</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {orders.length === 0 ? (
                    <tr><td colSpan={6} className="p-8 text-center text-xs text-slate-500">No orders yet.</td></tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o.id}>
                        <td className="py-3 px-4 font-mono text-xs">{o.orderNumber}</td>
                        <td className="py-3 px-4 text-xs">{o.customerName}<br /><span className="text-slate-500">{o.customerEmail}</span></td>
                        <td className="py-3 px-4 text-xs font-medium">{ORDER_STATUS_LABELS[o.status]?.[lang] ?? o.status}</td>
                        <td className="py-3 px-4 text-xs font-mono">{o.shipment?.trackingNumber || '—'}</td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold">{formatIdr(o.totalIdr)}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setOrderEdit({
                                id: o.id,
                                newStatus: o.status,
                                reason: 'Updated by staff',
                                trackingNumber: o.shipment?.trackingNumber ?? '',
                              })
                            }
                            className="text-xs font-semibold text-red-600 dark:text-red-400 cursor-pointer"
                          >
                            Update
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'inventory' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Stock Levels</h2>
              </div>
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4">SKU / Product</th>
                    <th className="py-3 px-4">Bin</th>
                    <th className="py-3 px-4 text-right">Available</th>
                    <th className="py-3 px-4 text-right">Reserved</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {inventoryData.items.map((i) => (
                    <tr key={i.id}>
                      <td className="py-3 px-4">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{i.productTitle}</div>
                        <div className="text-xs font-mono text-slate-500">{i.sku} · {i.variantLabel}</div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono">{i.locationBin}</td>
                      <td className={`py-3 px-4 text-right tabular-nums font-semibold ${i.isLowStock ? 'text-red-600' : ''}`}>
                        {i.quantityAvailable}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-500">{i.quantityReserved}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setInvAdjust({ id: i.id, title: i.sku, delta: 1, movementType: 'RESTOCK', reason: '' })}
                          className="text-xs font-semibold text-slate-900 dark:text-slate-100 underline cursor-pointer"
                        >
                          Adjust
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Immutable Stock Movement Ledger</h2>
              </div>
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Time (WIB)</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Product</th>
                    <th className="py-2.5 px-4 text-right">Delta</th>
                    <th className="py-2.5 px-4">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {inventoryData.movements.slice(0, 20).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-500">{formatJakartaDateTime(m.createdAt, lang)}</td>
                      <td className="py-2.5 px-4 font-mono">{m.movementType}</td>
                      <td className="py-2.5 px-4 truncate max-w-[220px]">{m.productTitle}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-semibold">{m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'catalog' && (
          <div className="space-y-6">
            <form onSubmit={submitProduct} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-4">
              <h2 className="text-base font-semibold flex items-center gap-2 text-[#0b1220] dark:text-white">
                <Plus className="w-4 h-4" /> Add Catalog Product
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input required placeholder="Product Title" value={newProd.title} onChange={(e) => setNewProd((p) => ({ ...p, title: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
                <input required placeholder="Unique SKU" value={newProd.sku} onChange={(e) => setNewProd((p) => ({ ...p, sku: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
                <select value={newProd.categoryId || categories[0]?.id} onChange={(e) => setNewProd((p) => ({ ...p, categoryId: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm">
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}
                </select>
                <select value={newProd.productType} onChange={(e) => setNewProd((p) => ({ ...p, productType: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm">
                  {PRODUCT_TYPES.map((pt) => <option key={pt} value={pt}>{pt}</option>)}
                </select>
                <input required type="number" min={1000} placeholder="Selling Price IDR" value={newProd.sellingPriceIdr} onChange={(e) => setNewProd((p) => ({ ...p, sellingPriceIdr: Number(e.target.value) }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm tabular-nums" />
                <input required type="number" min={0} placeholder="Initial Stock" value={newProd.initialStock} onChange={(e) => setNewProd((p) => ({ ...p, initialStock: Number(e.target.value) }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm tabular-nums" />
                <input placeholder="Pokémon Name" value={newProd.pokemonName} onChange={(e) => setNewProd((p) => ({ ...p, pokemonName: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
                <input placeholder="Card Number (e.g. 199/165)" value={newProd.cardNumber} onChange={(e) => setNewProd((p) => ({ ...p, cardNumber: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
                <select value={newProd.rarity} onChange={(e) => setNewProd((p) => ({ ...p, rarity: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm">
                  {RARITY_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <select value={newProd.language} onChange={(e) => setNewProd((p) => ({ ...p, language: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm">
                  {LANGUAGE_OPTIONS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
                <select value={newProd.conditionCode} onChange={(e) => setNewProd((p) => ({ ...p, conditionCode: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm">
                  {['NM', 'LP', 'MP', 'HP', 'DMG'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <input
                  placeholder="Image URL (https://...) or upload below"
                  value={newProd.imageUrl.startsWith('data:') ? '[Uploaded Image Ready]' : newProd.imageUrl}
                  onChange={(e) => setNewProd((p) => ({ ...p, imageUrl: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <ImagePlus className="w-4 h-4" />
                    Upload Photo (JPG/PNG/WebP ≤ 2MB)
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) readImageFile(file, (url) => setNewProd((p) => ({ ...p, imageUrl: url })));
                      }}
                    />
                  </label>
                  {newProd.imageUrl && (
                    <div className="flex items-center gap-2">
                      <img src={newProd.imageUrl} alt="Preview" className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
                      <button
                        type="button"
                        onClick={() => setNewProd((p) => ({ ...p, imageUrl: '' }))}
                        className="text-xs text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                <button type="submit" className="rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold px-5 py-2 cursor-pointer">
                  Create Product
                </button>
              </div>
            </form>

            {/* Catalog Products & Image Management */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0b1220] dark:text-white">Catalog Products &amp; Images</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Click <strong>Manage Images</strong> on any product to add photos, change the primary cover, or remove old images.
                  </p>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {products.length} items
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 dark:bg-[#0b1220] text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">SKU</th>
                      <th className="px-4 py-2.5">Price</th>
                      <th className="px-4 py-2.5">Images</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {products.map((prod) => (
                      <tr key={prod.id}>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            <img
                              src={prod.primaryImage || '/src/assets/images/product_single_card_slab_1797944196025.jpg'}
                              alt={prod.title}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-[#0b1220] dark:text-white truncate max-w-xs">{prod.title}</div>
                              <div className="text-[11px] text-slate-500">{prod.card?.set?.name || prod.category?.nameEn || prod.productType}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">{prod.sku}</td>
                        <td className="px-4 py-2.5 tabular-nums text-xs font-semibold">{formatIdr(prod.displayPriceIdr)}</td>
                        <td className="px-4 py-2.5 text-xs text-slate-500">{prod.images.length} photo{prod.images.length === 1 ? '' : 's'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openImageManager(prod)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#2563eb] dark:hover:border-[#facc15] px-3 py-1.5 text-xs font-semibold text-[#0b1220] dark:text-white cursor-pointer"
                          >
                            <ImagePlus className="w-3.5 h-3.5" /> Manage Images
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Image Manager Modal */}
            {selectedProdForImages && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
                <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] p-6 space-y-5 shadow-2xl">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-base font-bold text-[#0b1220] dark:text-white">
                        Manage Images — {selectedProdForImages.title}
                      </h3>
                      <p className="text-xs text-slate-500 font-mono">{selectedProdForImages.sku}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedProdForImages(null)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      aria-label="Close image manager"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {prodImages.map((img) => (
                      <div
                        key={img.id}
                        className={`rounded-xl border overflow-hidden ${
                          img.isPrimary
                            ? 'border-[#2563eb] dark:border-[#facc15]'
                            : 'border-slate-200 dark:border-slate-700'
                        } bg-slate-50 dark:bg-[#0b1220]`}
                      >
                        <div className="aspect-square bg-slate-100 dark:bg-slate-900 relative">
                          <img src={img.url} alt={img.altText || selectedProdForImages.title} className="w-full h-full object-cover" />
                          {img.isPrimary && (
                            <span className="absolute top-2 left-2 rounded-md bg-[#2563eb] px-2 py-0.5 text-[10px] font-bold text-white">
                              Primary
                            </span>
                          )}
                        </div>
                        <div className="p-2 flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            disabled={img.isPrimary || imgBusy}
                            onClick={() => setPrimaryImage(img.id)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                          >
                            <Star className="w-3 h-3" /> {img.isPrimary ? 'Main' : 'Set Primary'}
                          </button>
                          <button
                            type="button"
                            disabled={imgBusy}
                            onClick={() => deleteProductImage(img.id)}
                            className="rounded-md p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                            aria-label="Remove image"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={addProductImage} className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                    <h4 className="text-sm font-semibold text-[#0b1220] dark:text-white">Add New Image</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        placeholder="Paste HTTPS Image URL (https://...)"
                        value={newImgUrl.startsWith('data:') ? '[Uploaded Image Ready]' : newImgUrl}
                        onChange={(e) => setNewImgUrl(e.target.value)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                      />
                      <input
                        placeholder="Alt Text (optional)"
                        value={newImgAlt}
                        onChange={(e) => setNewImgAlt(e.target.value)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                          <ImagePlus className="w-3.5 h-3.5" /> Upload JPG/PNG/WebP
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) readImageFile(file, (url) => setNewImgUrl(url));
                            }}
                          />
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newImgPrimary}
                            onChange={(e) => setNewImgPrimary(e.target.checked)}
                          />
                          Set as primary cover
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={!newImgUrl.trim() || imgBusy}
                        className="rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                      >
                        Add Image
                      </button>
                    </div>
                    {newImgUrl && (
                      <div className="pt-1 flex items-center gap-3">
                        <img src={newImgUrl} alt="New preview" className="w-16 h-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
                        <span className="text-xs text-slate-500">Preview ready to upload.</span>
                      </div>
                    )}
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'ads' && (
          <div className="space-y-6">
            <form onSubmit={submitAdBanner} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2 text-[#0b1220] dark:text-white">
                  <Megaphone className="w-4 h-4 text-[#2563eb] dark:text-[#facc15]" /> Storefront Advertising Spaces
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Publish sponsor banners or in-house promotions into the 4 storefront ad slots. Empty slots automatically show an &ldquo;Advertise Here&rdquo; inquiry card linked to WA 081338833736.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <select
                  value={newAd.placement}
                  onChange={(e) => setNewAd((p) => ({ ...p, placement: e.target.value as AdPlacement }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                >
                  {AD_PLACEMENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} ({opt.size})
                    </option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Headline (e.g. Weekend Live Break Event)"
                  value={newAd.title}
                  onChange={(e) => setNewAd((p) => ({ ...p, title: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
                <input
                  placeholder="Sponsor Label (default: Sponsored)"
                  value={newAd.sponsorLabel}
                  onChange={(e) => setNewAd((p) => ({ ...p, sponsorLabel: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
                <input
                  placeholder="Short description / promo copy"
                  value={newAd.subtitle}
                  onChange={(e) => setNewAd((p) => ({ ...p, subtitle: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
                <input
                  placeholder="CTA Label (e.g. Shop Promo)"
                  value={newAd.ctaLabel}
                  onChange={(e) => setNewAd((p) => ({ ...p, ctaLabel: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
                <input
                  placeholder="Link URL (https://... or /catalog/booster-boxes)"
                  value={newAd.linkUrl}
                  onChange={(e) => setNewAd((p) => ({ ...p, linkUrl: e.target.value }))}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    placeholder="Banner Image URL (https://...) or upload"
                    value={newAd.imageUrl.startsWith('data:') ? '[Uploaded Banner Ready]' : newAd.imageUrl}
                    onChange={(e) => setNewAd((p) => ({ ...p, imageUrl: e.target.value }))}
                    className="w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-xs"
                  />
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <ImagePlus className="w-3.5 h-3.5" /> Upload Banner
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) readImageFile(file, (url) => setNewAd((p) => ({ ...p, imageUrl: url })));
                      }}
                    />
                  </label>
                  {newAd.imageUrl && (
                    <img src={newAd.imageUrl} alt="Banner preview" className="h-9 w-20 rounded-md object-cover border border-slate-200 dark:border-slate-700" />
                  )}
                </div>
                <button type="submit" className="rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-5 py-2 text-sm font-semibold text-white cursor-pointer">
                  Publish Banner
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-[#0b1220] dark:text-white">
                Active &amp; Paused Banners ({ads.length})
              </div>
              {ads.length === 0 ? (
                <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
                  No custom banners yet. The storefront currently displays clean &ldquo;Advertise Here&rdquo; placeholder spaces.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ads.map((ad) => (
                    <div key={ad.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        {ad.imageUrl ? (
                          <img src={ad.imageUrl} alt={ad.title} className="w-20 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0" />
                        ) : (
                          <div className="w-20 h-12 rounded-lg bg-[#0b1220] flex items-center justify-center shrink-0">
                            <Megaphone className="w-4 h-4 text-[#facc15]" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#0b1220] dark:text-white truncate">{ad.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {AD_PLACEMENT_OPTIONS.find((o) => o.value === ad.placement)?.label ?? ad.placement} · {ad.sponsorLabel || 'Sponsored'}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleAdActive(ad)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            ad.isActive
                              ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {ad.isActive ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeAdBanner(ad.id)}
                          className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          aria-label="Delete ad banner"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'config' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-base font-semibold">Bank Accounts (Transfer)</h2>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {banks.map((b) => (
                  <li key={b.id} className="py-2.5 flex justify-between gap-2">
                    <div>
                      <div className="font-semibold">{b.bankName} — {b.accountNumber}</div>
                      <div className="text-xs text-slate-500">{b.accountHolder}</div>
                    </div>
                    <span className="text-xs text-slate-500">{b.isActive ? 'Active' : 'Hidden'}</span>
                  </li>
                ))}
              </ul>
              <form onSubmit={submitBank} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <input required placeholder="Bank Name (e.g. BCA)" value={newBank.bankName} onChange={(e) => setNewBank((p) => ({ ...p, bankName: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                <input required placeholder="Account Holder" value={newBank.accountHolder} onChange={(e) => setNewBank((p) => ({ ...p, accountHolder: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                <input required placeholder="Account Number" value={newBank.accountNumber} onChange={(e) => setNewBank((p) => ({ ...p, accountNumber: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
                <button type="submit" className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 cursor-pointer">
                  Add Bank Account
                </button>
              </form>
            </div>

            <form onSubmit={submitWarehouse} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-3 h-fit">
              <h2 className="text-base font-semibold text-[#0b1220] dark:text-white">Warehouse &amp; Biteship Origin</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Primary origin: Mojosari, Kabupaten Mojokerto, Jawa Timur. Enter your verified street address, 5-digit postal code, and Biteship Origin Area ID below.
              </p>
              <input placeholder="Street Address (leave blank until verified)" value={warehouse.streetAddress} onChange={(e) => setWarehouse((p) => ({ ...p, streetAddress: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
              <div className="grid grid-cols-2 gap-2.5">
                <input required placeholder="District" value={warehouse.district} onChange={(e) => setWarehouse((p) => ({ ...p, district: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
                <input required placeholder="City / Regency" value={warehouse.city} onChange={(e) => setWarehouse((p) => ({ ...p, city: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
                <input required placeholder="Province" value={warehouse.province} onChange={(e) => setWarehouse((p) => ({ ...p, province: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm" />
                <input placeholder="Postal Code (5 digits)" value={warehouse.postalCode} onChange={(e) => setWarehouse((p) => ({ ...p, postalCode: e.target.value.replace(/\D/g, '').slice(0, 5) }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
              </div>
              <input placeholder="Biteship Origin Area ID (e.g. IDNP...)" value={warehouse.originAreaId} onChange={(e) => setWarehouse((p) => ({ ...p, originAreaId: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
              <div className="flex gap-2">
                <input value={areaQuery} onChange={(e) => setAreaQuery(e.target.value)} placeholder="Search Biteship area (e.g. Mojosari)" className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-1.5 text-xs" />
                <button type="button" onClick={lookupWarehouseArea} className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer">
                  Find Area ID
                </button>
              </div>
              {areaResults.length > 0 && (
                <div className="max-h-32 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
                  {areaResults.map((ar) => (
                    <button
                      key={ar.id}
                      type="button"
                      onClick={() => {
                        setWarehouse((p) => ({ ...p, originAreaId: ar.id, postalCode: ar.zipCode || p.postalCode }));
                        setAreaResults([]);
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer"
                    >
                      <div className="font-medium">{ar.label}</div>
                      <div className="font-mono text-[10px] text-slate-500">{ar.id}</div>
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <input placeholder="Contact Phone" value={warehouse.contactPhone} onChange={(e) => setWarehouse((p) => ({ ...p, contactPhone: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
                <input placeholder="Couriers (jne,jnt)" value={warehouse.couriers} onChange={(e) => setWarehouse((p) => ({ ...p, couriers: e.target.value }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0b1220] px-3 py-2 text-sm font-mono" />
              </div>
              <button type="submit" className="rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-4 py-2 text-xs font-semibold text-white cursor-pointer">
                Save Warehouse Origin
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-3 h-fit">
              <h2 className="text-base font-semibold text-[#0b1220] dark:text-white">Payment, Shipping &amp; WA Status</h2>
              {integrationStatus && (
                <ul className="space-y-1.5 text-xs">
                  <li className="flex justify-between">
                    <span className="text-slate-500">Xendit QRIS (QRIS_PROVIDER={integrationStatus.qrisProvider})</span>
                    <span className={integrationStatus.xenditConfigured ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                      {integrationStatus.xenditConfigured ? 'Active' : 'Sandbox / Key Missing'}
                    </span>
                  </li>
                  <li className="flex justify-between">
                    <span className="text-slate-500">Xendit Webhook Token</span>
                    <span className={integrationStatus.xenditWebhookConfigured ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                      {integrationStatus.xenditWebhookConfigured ? 'Configured' : 'Not Set'}
                    </span>
                  </li>
                  <li className="flex justify-between">
                    <span className="text-slate-500">Biteship Live Shipping API</span>
                    <span className={integrationStatus.biteshipConfigured ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                      {integrationStatus.biteshipConfigured ? 'Configured' : 'Estimate Mode'}
                    </span>
                  </li>
                </ul>
              )}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs space-y-1 text-slate-600 dark:text-slate-400">
                <p>WhatsApp Target: <strong className="font-mono text-[#0b1220] dark:text-white">081338833736</strong></p>
                <p>Webhook URL: <code className="font-mono">/api/webhooks/xendit/qris</code></p>
                <p>Configure secrets (<code className="font-mono">XENDIT_SECRET_KEY</code>, <code className="font-mono">XENDIT_WEBHOOK_TOKEN</code>, <code className="font-mono">BITESHIP_API_KEY</code>) exclusively in server Secrets.</p>
              </div>
            </div>

            <form onSubmit={submitPromo} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 space-y-3 h-fit">
              <h2 className="text-base font-semibold">Create Discount Code</h2>
              <input required placeholder="CODE (e.g. PROMO15)" value={newPromo.code} onChange={(e) => setNewPromo((p) => ({ ...p, code: e.target.value.toUpperCase() }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
              <input required placeholder="Campaign Name" value={newPromo.name} onChange={(e) => setNewPromo((p) => ({ ...p, name: e.target.value }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              <div className="grid grid-cols-2 gap-2.5">
                <select value={newPromo.discountType} onChange={(e) => setNewPromo((p) => ({ ...p, discountType: e.target.value as 'PERCENT' | 'FIXED' }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm">
                  <option value="PERCENT">Percent (%)</option>
                  <option value="FIXED">Fixed (IDR)</option>
                </select>
                <input required type="number" min={1} value={newPromo.value} onChange={(e) => setNewPromo((p) => ({ ...p, value: Number(e.target.value) }))} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm tabular-nums" />
              </div>
              <input type="number" min={0} placeholder="Min Order IDR" value={newPromo.minOrderIdr} onChange={(e) => setNewPromo((p) => ({ ...p, minOrderIdr: Number(e.target.value) }))} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm tabular-nums" />
              <button type="submit" className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 cursor-pointer">
                Save Promo Code
              </button>
            </form>
          </div>
        )}

        {section === 'users' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-semibold">Users & RBAC Roles</h2>
            </div>
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                <tr>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Roles (Click to Toggle)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{u.fullName}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {rolesList.map((r) => {
                          const has = u.roles.includes(r.name);
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => toggleUserRole(u.id, r.name, has)}
                              className={`px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                has
                                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                                  : 'bg-transparent text-slate-500 border-slate-300 dark:border-slate-700'
                              }`}
                            >
                              {r.name}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'reports' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <select
                    value={reportType}
                    onChange={(e) => setReportType(e.target.value as typeof reportType)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="orders">Orders & Sales Report</option>
                    <option value="payments">Payments & Verification Report</option>
                    <option value="inventory">Inventory Stock Report</option>
                    <option value="rarity">Card Rarity Sales Report</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={downloadExcel}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-3.5 py-2 text-xs font-semibold text-white dark:text-slate-900 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" /> Print / PDF
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                    <tr>
                      {reportRows[0] && Object.keys(reportRows[0]).map((col) => (
                        <th key={col} className="py-2 px-3 whitespace-nowrap">{col.replaceAll('_', ' ')}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {reportRows.length === 0 ? (
                      <tr><td className="py-6 text-center text-slate-500">No rows for this report yet.</td></tr>
                    ) : (
                      reportRows.slice(0, 30).map((row, idx) => (
                        <tr key={idx}>
                          {Object.values(row).map((val, cIdx) => (
                            <td key={cIdx} className="py-2 px-3 tabular-nums whitespace-nowrap">{String(val ?? '')}</td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-sm font-semibold mb-3">Recent Security Audit Trail</h3>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {auditLogs.slice(0, 15).map((l) => (
                  <li key={l.id} className="py-2 flex flex-wrap justify-between gap-2">
                    <span className="font-mono text-slate-900 dark:text-slate-100">{l.action}</span>
                    <span className="text-slate-500">{l.actorEmail} · {formatJakartaDateTime(l.createdAt, lang)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Receipt Preview Modal */}
      {proofPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" onClick={() => setProofPreview(null)}>
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 rounded-xl p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <img src={proofPreview} alt="Customer transfer receipt" className="w-full max-h-[70vh] object-contain rounded-lg" />
            <button type="button" onClick={() => setProofPreview(null)} className="w-full rounded-lg bg-slate-900 text-white py-2 text-xs font-medium cursor-pointer">
              Close Preview
            </button>
          </div>
        </div>
      )}

      {/* Order Status Modal */}
      {orderEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={submitOrderStatus} className="max-w-md w-full bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <h3 className="text-base font-semibold">Update Order Status</h3>
            <select value={orderEdit.newStatus} onChange={(e) => setOrderEdit((p) => p && { ...p, newStatus: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm">
              {ALL_ORDER_STATUSES.map((s) => <option key={s} value={s}>{ORDER_STATUS_LABELS[s]?.[lang] ?? s}</option>)}
            </select>
            <input placeholder="Tracking Number (optional)" value={orderEdit.trackingNumber} onChange={(e) => setOrderEdit((p) => p && { ...p, trackingNumber: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono" />
            <input required placeholder="Mandatory audit reason" value={orderEdit.reason} onChange={(e) => setOrderEdit((p) => p && { ...p, reason: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            <div className="flex gap-2 justify-end pt-2">
              <button type="button" onClick={() => setOrderEdit(null)} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">Cancel</button>
              <button type="submit" className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer">Save Status</button>
            </div>
          </form>
        </div>
      )}

      {/* Inventory Adjust Modal */}
      {invAdjust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={submitInventoryAdjust} className="max-w-md w-full bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <h3 className="text-base font-semibold">Adjust Stock — {invAdjust.title}</h3>
            <select value={invAdjust.movementType} onChange={(e) => setInvAdjust((p) => p && { ...p, movementType: e.target.value as 'RESTOCK' | 'ADJUSTMENT' | 'RETURN' })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm">
              <option value="RESTOCK">RESTOCK (+)</option>
              <option value="ADJUSTMENT">ADJUSTMENT (+ / -)</option>
              <option value="RETURN">RETURN (+)</option>
            </select>
            <input required type="number" value={invAdjust.delta} onChange={(e) => setInvAdjust((p) => p && { ...p, delta: Number(e.target.value) })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm tabular-nums" />
            <input required placeholder="Reason for adjustment" value={invAdjust.reason} onChange={(e) => setInvAdjust((p) => p && { ...p, reason: e.target.value })} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            <div className="flex gap-2 justify-end pt-2">
              <button type="button" onClick={() => setInvAdjust(null)} className="px-4 py-2 text-xs text-slate-600 cursor-pointer">Cancel</button>
              <button type="submit" className="rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 cursor-pointer">Apply</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
