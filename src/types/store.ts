export interface ProductCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameId: string;
  description: string;
  sortOrder: number;
}

export interface CardSet {
  id: string;
  code: string;
  name: string;
  series: string;
  language: string;
  releaseDate: string;
}

export interface CardCondition {
  id: string;
  code: string;
  nameEn: string;
  nameId: string;
  description: string;
  sortOrder: number;
}

export interface ProductVariant {
  id: string;
  productId: string;
  conditionId: string | null;
  sku: string;
  label: string;
  priceOverrideIdr: number | null;
  effectivePriceIdr: number;
  isPhysicalCopy: boolean;
  copySerial: string;
  notes: string;
  condition: CardCondition | null;
  quantityAvailable: number;
  quantityReserved: number;
  lowStockThreshold: number;
  inventoryId: string | null;
  locationBin: string;
}

export interface PokemonCardMeta {
  id: string;
  cardName: string;
  pokemonName: string;
  cardNumber: string;
  rarity: string;
  cardType: string;
  language: string;
  edition: string;
  illustrator: string;
  hp: number | null;
  isGraded: boolean;
  gradingCompany: string;
  gradeScore: string;
  set: CardSet | null;
}

export interface StoreProduct {
  id: string;
  sku: string;
  slug: string;
  categoryId: string;
  productType: string;
  title: string;
  descriptionEn: string;
  descriptionId: string;
  marketPriceIdr: number;
  sellingPriceIdr: number;
  displayPriceIdr: number;
  weightGrams: number;
  authenticityNote: string;
  isActive: boolean;
  isFeatured: boolean;
  createdAt: string;
  category: ProductCategory | null;
  card: PokemonCardMeta | null;
  images: Array<{ id: string; url: string; altText: string; isPrimary: boolean }>;
  primaryImage: string;
  variants: ProductVariant[];
  totalAvailable: number;
}

export interface BankAccount {
  id: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  branch: string;
  instructions: string;
  isActive: boolean;
}

export interface ShippingMethod {
  id: string;
  code: string;
  provider: string;
  name: string;
  baseFeeIdr: number;
  perKgFeeIdr: number;
  estimatedDays: string;
  isActive: boolean;
}

export interface CartItem {
  id: string;
  productId: string;
  variantId: string;
  slug: string;
  title: string;
  sku: string;
  variantLabel: string;
  conditionCode: string | null;
  language: string | null;
  cardNumber: string | null;
  primaryImage: string;
  unitPriceIdr: number;
  quantity: number;
  lineTotalIdr: number;
  quantityAvailable: number;
  inStock: boolean;
}

export interface CartState {
  items: CartItem[];
  subtotalIdr: number;
  totalWeightGrams: number;
  itemCount: number;
}

export interface CustomerAddress {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  postalCode: string;
  fullAddress: string;
  isDefault: boolean;
}

export interface AuthUserProfile {
  id: string;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  emailVerified: boolean;
  roles: string[];
  createdAt: string;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  userId: string;
  status: string;
  paymentMethod: 'BANK_TRANSFER' | 'QRIS';
  subtotalIdr: number;
  discountCode: string | null;
  discountIdr: number;
  shippingFeeIdr: number;
  uniqueCodeIdr: number;
  totalIdr: number;
  shippingSnapshot: {
    recipientName: string;
    phone: string;
    province: string;
    city: string;
    district: string;
    postalCode: string;
    fullAddress: string;
    shippingMethodName: string;
    provider: string;
  };
  notes: string;
  paymentDeadlineAt: string;
  createdAt: string;
  itemCount?: number;
  customerName?: string;
  customerEmail?: string;
  payment?: PaymentRecord | null;
  shipment?: ShipmentRecord | null;
}

export interface PaymentProof {
  id: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  dataUrl: string;
  senderName: string;
  senderBank: string;
  transferNote: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  method: 'BANK_TRANSFER' | 'QRIS';
  status: string;
  amountIdr: number;
  referenceCode: string;
  bankAccount?: BankAccount | null;
  qrisProvider: string;
  qrisPayload: string;
  qrisDataUrl?: string;
  expiresAt: string;
  verifiedAt: string | null;
  rejectionReason: string;
  proofs?: PaymentProof[];
  orderNumber?: string;
  orderStatus?: string;
  customerEmail?: string;
  customerName?: string;
}

export interface ShipmentRecord {
  id: string;
  orderId: string;
  courier: string;
  trackingNumber: string;
  status: string;
  shippedAt: string | null;
  deliveredAt: string | null;
}

export interface OrderDetailPayload {
  order: OrderRecord;
  items: Array<{
    id: string;
    titleSnapshot: string;
    skuSnapshot: string;
    conditionSnapshot: string;
    cardNumberSnapshot: string;
    raritySnapshot: string;
    languageSnapshot: string;
    unitPriceIdr: number;
    quantity: number;
    lineTotalIdr: number;
  }>;
  history: Array<{
    id: string;
    previousStatus: string | null;
    newStatus: string;
    reason: string;
    actorEmail: string;
    createdAt: string;
  }>;
  payment: PaymentRecord | null;
  shipment: ShipmentRecord | null;
  whatsapp?: {
    targetNumber: string;
    displayNumber: string;
    waLink: string;
  };
}

export type AdPlacement = 'TOP_LEADERBOARD' | 'MID_BANNER' | 'BOTTOM_LEFT' | 'BOTTOM_RIGHT';

export interface AdBanner {
  id: string;
  placement: AdPlacement;
  title: string;
  subtitle: string;
  imageUrl: string;
  ctaLabel: string;
  linkUrl: string;
  sponsorLabel: string;
  isActive: boolean;
  updatedAt: string;
}

export type ActiveRoute =
  | { view: 'store' }
  | { view: 'catalog'; category?: string; search?: string }
  | { view: 'product'; slug: string }
  | { view: 'checkout' }
  | { view: 'payment'; orderId: string }
  | { view: 'account' }
  | { view: 'admin' };
