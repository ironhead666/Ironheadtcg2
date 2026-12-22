import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  bankAccounts,
  cardConditions,
  cardImages,
  cardSets,
  discounts,
  inventory,
  inventoryMovements,
  permissions,
  pokemonCards,
  productCategories,
  productVariants,
  products,
  rolePermissions,
  roles,
  shippingMethods,
  systemSettings,
} from './schema.ts';
import { PRODUCT_IMAGES } from '../server/helpers.ts';

let seedPromise: Promise<void> | null = null;
let seeded = false;

export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  if (!seedPromise) {
    seedPromise = runSeed()
      .then(() => {
        seeded = true;
      })
      .catch((err) => {
        seedPromise = null;
        console.error('Database seed failed:', err);
        throw err;
      });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // Check fast path: if roles & categories already exist, mark done
  const existingRoles = await db.select({ name: roles.name }).from(roles).limit(1);
  const existingProducts = await db.select({ id: products.id }).from(products).limit(1);
  if (existingRoles.length > 0 && existingProducts.length > 0) {
    return;
  }

  // 1. Roles
  const roleDefs = [
    { name: 'SUPER_ADMIN', description: 'Full system access across all store, finance, and security modules.' },
    { name: 'ADMIN', description: 'Manage products, orders, customers, and daily store operations.' },
    { name: 'PRODUCT_MANAGER', description: 'Manage card catalog, categories, sets, and pricing.' },
    { name: 'WAREHOUSE_STAFF', description: 'Manage inventory movements, packing, and shipping fulfillment.' },
    { name: 'FINANCE_STAFF', description: 'Verify bank transfers, monitor QRIS payments, and handle refunds.' },
    { name: 'CUSTOMER_SERVICE', description: 'Support customer inquiries, order updates, and return requests.' },
    { name: 'CUSTOMER', description: 'Browse, purchase, wishlist, and track own orders.' },
  ];
  for (const r of roleDefs) {
    await db.insert(roles).values(r).onConflictDoNothing({ target: roles.name });
  }

  // 2. Permissions
  const permDefs = [
    { code: 'catalog.read', description: 'View products and card metadata' },
    { code: 'catalog.write', description: 'Create and edit products, sets, and pricing' },
    { code: 'inventory.read', description: 'View inventory stock and movement history' },
    { code: 'inventory.write', description: 'Adjust stock quantities and thresholds' },
    { code: 'orders.read', description: 'View customer orders' },
    { code: 'orders.manage', description: 'Update order lifecycle and shipments' },
    { code: 'payments.verify', description: 'Verify or reject bank transfer proofs' },
    { code: 'refunds.manage', description: 'Approve or process refunds' },
    { code: 'reports.read', description: 'View financial and inventory reports' },
    { code: 'users.manage', description: 'Manage staff roles and permissions' },
    { code: 'settings.manage', description: 'Manage bank accounts, shipping, and store settings' },
    { code: 'audit.read', description: 'Inspect immutable audit logs' },
  ];
  for (const p of permDefs) {
    await db.insert(permissions).values(p).onConflictDoNothing({ target: permissions.code });
  }

  const allRoles = await db.select().from(roles);
  const allPerms = await db.select().from(permissions);
  const roleIdByName = new Map(allRoles.map((r) => [r.name, r.id]));
  const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  const rolePermMap: Record<string, string[]> = {
    SUPER_ADMIN: permDefs.map((p) => p.code),
    ADMIN: ['catalog.read', 'catalog.write', 'inventory.read', 'inventory.write', 'orders.read', 'orders.manage', 'payments.verify', 'refunds.manage', 'reports.read', 'settings.manage', 'audit.read'],
    PRODUCT_MANAGER: ['catalog.read', 'catalog.write', 'inventory.read', 'reports.read'],
    WAREHOUSE_STAFF: ['catalog.read', 'inventory.read', 'inventory.write', 'orders.read', 'orders.manage'],
    FINANCE_STAFF: ['orders.read', 'payments.verify', 'refunds.manage', 'reports.read', 'audit.read'],
    CUSTOMER_SERVICE: ['catalog.read', 'orders.read', 'orders.manage'],
    CUSTOMER: ['catalog.read'],
  };

  for (const [roleName, codes] of Object.entries(rolePermMap)) {
    const rid = roleIdByName.get(roleName);
    if (!rid) continue;
    for (const code of codes) {
      const pid = permIdByCode.get(code);
      if (!pid) continue;
      await db.insert(rolePermissions).values({ roleId: rid, permissionId: pid }).onConflictDoNothing();
    }
  }

  // 3. Product Categories (11 required)
  const categoryDefs = [
    { slug: 'single-cards', nameEn: 'Single Pokémon Cards', nameId: 'Kartu Satuan Pokémon', description: 'Individual collectible cards graded by physical condition.', sortOrder: 1 },
    { slug: 'booster-packs', nameEn: 'Booster Packs', nameId: 'Booster Pack', description: 'Factory-sealed individual expansion booster packs.', sortOrder: 2 },
    { slug: 'booster-boxes', nameEn: 'Booster Boxes', nameId: 'Booster Box', description: 'Sealed display boxes containing full pack allocations.', sortOrder: 3 },
    { slug: 'elite-trainer-boxes', nameEn: 'Elite Trainer Boxes', nameId: 'Elite Trainer Box', description: 'Collector storage boxes with packs, sleeves, and accessories.', sortOrder: 4 },
    { slug: 'collection-boxes', nameEn: 'Collection Boxes', nameId: 'Collection Box', description: 'Special edition boxes featuring promo cards and assortments.', sortOrder: 5 },
    { slug: 'promo-cards', nameEn: 'Promo Cards', nameId: 'Kartu Promo', description: 'Event, campaign, and sealed product promotional singles.', sortOrder: 6 },
    { slug: 'graded-cards', nameEn: 'Graded Cards', nameId: 'Kartu Graded', description: 'Authenticated cards encapsulated in protective grading slabs.', sortOrder: 7 },
    { slug: 'accessories', nameEn: 'Accessories', nameId: 'Aksesoris', description: 'Magnetic holders, dice, binders, and storage gear.', sortOrder: 8 },
    { slug: 'sleeves', nameEn: 'Sleeves', nameId: 'Sleeve Kartu', description: 'Acid-free outer and inner protective card sleeves.', sortOrder: 9 },
    { slug: 'deck-boxes', nameEn: 'Deck Boxes', nameId: 'Deck Box', description: 'Stitched leatherette and rigid magnetic deck cases.', sortOrder: 10 },
    { slug: 'playmats', nameEn: 'Playmats', nameId: 'Playmat', description: 'Stitched neoprene tabletop playmats for tournament play.', sortOrder: 11 },
  ];
  for (const c of categoryDefs) {
    await db.insert(productCategories).values(c).onConflictDoNothing({ target: productCategories.slug });
  }

  // 4. Card Conditions (5 required)
  const conditionDefs = [
    { code: 'NM', nameEn: 'Near Mint', nameId: 'Near Mint (Hampir Baru)', description: 'Minimal or no visible edge wear, clean holo surface, sharp corners.', sortOrder: 1 },
    { code: 'LP', nameEn: 'Lightly Played', nameId: 'Lightly Played (Ringan)', description: 'Minor edge whitening or light surface micro-scratches visible on close inspection.', sortOrder: 2 },
    { code: 'MP', nameEn: 'Moderately Played', nameId: 'Moderately Played (Sedang)', description: 'Moderate edge wear, light scuffing, or faint corner softness.', sortOrder: 3 },
    { code: 'HP', nameEn: 'Heavily Played', nameId: 'Heavily Played (Berat)', description: 'Noticeable creasing, heavy edge wear, or surface scuffing.', sortOrder: 4 },
    { code: 'DMG', nameEn: 'Damaged', nameId: 'Damaged (Rusak)', description: 'Major creases, tears, bends, or heavy surface wear. Best for binders.', sortOrder: 5 },
  ];
  for (const cond of conditionDefs) {
    await db.insert(cardConditions).values(cond).onConflictDoNothing({ target: cardConditions.code });
  }

  // 5. Card Sets
  const setDefs = [
    { code: 'SV-151', name: 'Scarlet & Violet — 151', series: 'Scarlet & Violet', language: 'EN', releaseDate: '2023-09-22' },
    { code: 'SV-PRIS', name: 'Prismatic Evolutions', series: 'Scarlet & Violet', language: 'EN', releaseDate: '2025-01-17' },
    { code: 'SV-SURG', name: 'Surging Sparks', series: 'Scarlet & Violet', language: 'EN', releaseDate: '2024-11-08' },
    { code: 'SV4A-JP', name: 'Shiny Treasure ex', series: 'Scarlet & Violet JP', language: 'JP', releaseDate: '2023-12-01' },
    { code: 'SV2A-JP', name: 'Pokémon Card 151 (JP)', series: 'Scarlet & Violet JP', language: 'JP', releaseDate: '2023-06-16' },
    { code: 'SV5S-ID', name: 'Kilau Terastal (ID)', series: 'Scarlet & Violet ID', language: 'ID', releaseDate: '2025-01-24' },
  ];
  for (const s of setDefs) {
    await db.insert(cardSets).values(s).onConflictDoNothing({ target: cardSets.code });
  }

  // 6. Bank Accounts (editable in Admin Dashboard)
  const existingBanks = await db.select().from(bankAccounts).limit(1);
  if (existingBanks.length === 0) {
    await db.insert(bankAccounts).values([
      {
        bankName: 'BCA',
        accountHolder: 'IRONHEAD TCG STORE (Sample)',
        accountNumber: '8800-0011-2233',
        branch: 'Mojokerto',
        instructions: 'Include your order reference in the transfer note and transfer the exact total including the 3-digit unique code.',
        sortOrder: 1,
      },
      {
        bankName: 'Mandiri',
        accountHolder: 'IRONHEAD TCG STORE (Sample)',
        accountNumber: '124-00-0998877-6',
        branch: 'Mojokerto',
        instructions: 'Use exact IDR amount shown on your invoice. Keep the receipt screenshot for upload.',
        sortOrder: 2,
      },
      {
        bankName: 'BNI',
        accountHolder: 'IRONHEAD TCG STORE (Sample)',
        accountNumber: '0887-6655-44',
        branch: 'Mojokerto',
        instructions: 'Manual verification is performed by Finance Staff during 09:00–21:00 WIB.',
        sortOrder: 3,
      },
      {
        bankName: 'BRI',
        accountHolder: 'IRONHEAD TCG STORE (Sample)',
        accountNumber: '0206-01-009876-50-2',
        branch: 'Mojokerto',
        instructions: 'Upload a clear JPEG/PNG transfer receipt after completing transfer.',
        sortOrder: 4,
      },
    ]);
  }

  // 7. Shipping Methods (J&T Express & JNE from Mojokerto)
  const shippingDefs = [
    { code: 'JNT-EZ', provider: 'J&T Express', name: 'J&T Express EZ (Reguler)', baseFeeIdr: 18000, perKgFeeIdr: 18000, estimatedDays: '2-3' },
    { code: 'JNT-SUPER', provider: 'J&T Express', name: 'J&T Express SUPER (Prioritas)', baseFeeIdr: 32000, perKgFeeIdr: 32000, estimatedDays: '1-2' },
    { code: 'JNE-OKE', provider: 'JNE', name: 'JNE OKE (Ekonomis)', baseFeeIdr: 16000, perKgFeeIdr: 16000, estimatedDays: '3-5' },
    { code: 'JNE-REG', provider: 'JNE', name: 'JNE REG (Reguler)', baseFeeIdr: 19000, perKgFeeIdr: 19000, estimatedDays: '2-3' },
    { code: 'JNE-YES', provider: 'JNE', name: 'JNE YES (Yakin Esok Sampai)', baseFeeIdr: 33000, perKgFeeIdr: 33000, estimatedDays: '1-2' },
  ];
  for (const sm of shippingDefs) {
    await db.insert(shippingMethods).values(sm).onConflictDoNothing({ target: shippingMethods.code });
  }

  // 8. Discounts
  await db
    .insert(discounts)
    .values([
      {
        code: 'COLLECTOR10',
        name: 'Collector Welcome 10%',
        discountType: 'PERCENT',
        value: 10,
        minOrderIdr: 250000,
        maxDiscountIdr: 150000,
        usageLimit: 500,
        isActive: true,
      },
      {
        code: 'STARTER50',
        name: 'Starter Pack Rp50.000 Off',
        discountType: 'FIXED',
        value: 50000,
        minOrderIdr: 500000,
        maxDiscountIdr: 50000,
        usageLimit: 200,
        isActive: true,
      },
    ])
    .onConflictDoNothing({ target: discounts.code });

  // 9. System Settings
  await db
    .insert(systemSettings)
    .values([
      {
        key: 'store_profile',
        value: {
          name: 'IRONHEAD TCG STORE',
          tagline: 'Curated Singles, Sealed Expansions & Collector Supplies — Mojosari, Mojokerto',
          currency: 'IDR',
          timezone: 'Asia/Jakarta',
          supportEmail: 'support@ironheadtcgstore.local',
          whatsapp: '+62 813-3883-3736',
          city: 'Mojosari, Kabupaten Mojokerto, Jawa Timur',
          paymentDeadlineHours: 24,
        },
      },
      {
        key: 'qris_config',
        value: {
          provider: process.env['QRIS_PROVIDER'] || 'xendit',
          merchantName: 'IRONHEAD TCG STORE',
          sandboxNotice: 'Configure XENDIT_SECRET_KEY and XENDIT_WEBHOOK_TOKEN in server Secrets to enable live Xendit QRIS.',
        },
      },
      {
        key: 'warehouse_config',
        value: {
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
        },
      },
    ])
    .onConflictDoNothing({ target: systemSettings.key });

  // 10. Starter Catalog Products
  const allCats = await db.select().from(productCategories);
  const allConds = await db.select().from(cardConditions);
  const allSets = await db.select().from(cardSets);
  const catId = (slug: string) => allCats.find((c) => c.slug === slug)!.id;
  const condId = (code: string) => allConds.find((c) => c.code === code)!.id;
  const setId = (code: string) => allSets.find((s) => s.code === code)?.id ?? null;

  interface SeedProduct {
    sku: string;
    slug: string;
    categorySlug: string;
    productType: string;
    title: string;
    descriptionEn: string;
    descriptionId: string;
    marketPriceIdr: number;
    sellingPriceIdr: number;
    weightGrams: number;
    isFeatured: boolean;
    imageUrl: string;
    card?: {
      setCode: string;
      cardName: string;
      pokemonName: string;
      cardNumber: string;
      rarity: string;
      cardType: string;
      language: string;
      edition: string;
      illustrator: string;
      hp: number | null;
      isGraded?: boolean;
      gradingCompany?: string;
      gradeScore?: string;
    };
    variants: Array<{
      sku: string;
      label: string;
      conditionCode: string | null;
      priceOverrideIdr?: number;
      isPhysicalCopy?: boolean;
      copySerial?: string;
      notes?: string;
      qty: number;
      bin: string;
      lowThreshold?: number;
    }>;
  }

  const starterProducts: SeedProduct[] = [
    {
      sku: 'SGL-SV151-199',
      slug: 'charizard-ex-199-165-sir-en',
      categorySlug: 'single-cards',
      productType: 'SINGLE_CARD',
      title: 'Charizard ex 199/165 — Special Illustration Rare (EN)',
      descriptionEn: 'Sample catalog listing for collector reference. Replace with verified physical photography and serial details in Admin Catalog before live fulfillment.',
      descriptionId: 'Listing katalog awal sebagai referensi kolektor. Ganti dengan foto fisik asli dan nomor seri terverifikasi melalui Admin Katalog sebelum penjualan aktif.',
      marketPriceIdr: 3450000,
      sellingPriceIdr: 3250000,
      weightGrams: 50,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV-151',
        cardName: 'Charizard ex',
        pokemonName: 'Charizard',
        cardNumber: '199/165',
        rarity: 'Special Illustration Rare',
        cardType: 'Fire',
        language: 'EN',
        edition: 'Regular Print',
        illustrator: 'miki kudo',
        hp: 330,
      },
      variants: [
        { sku: 'SGL-SV151-199-NM-01', label: 'Near Mint — Copy #A1', conditionCode: 'NM', isPhysicalCopy: true, copySerial: 'COPY-199-A1', notes: 'Clean centering, sharp corners.', qty: 2, bin: 'VAULT-A1', lowThreshold: 1 },
        { sku: 'SGL-SV151-199-LP-02', label: 'Lightly Played — Copy #B2', conditionCode: 'LP', priceOverrideIdr: 2790000, isPhysicalCopy: true, copySerial: 'COPY-199-B2', notes: 'Minor whitening on top back edge.', qty: 1, bin: 'VAULT-A2', lowThreshold: 1 },
      ],
    },
    {
      sku: 'GRD-SV2A-151-PIK',
      slug: 'pikachu-illustration-rare-graded-jp',
      categorySlug: 'graded-cards',
      productType: 'GRADED',
      title: 'Pikachu 173/165 — Illustration Rare (JP, Graded Slab)',
      descriptionEn: 'Sample graded slab listing stored in UV-resistant acrylic casing. Actual certificate verification numbers are entered by staff prior to shipping.',
      descriptionId: 'Contoh listing kartu graded dalam casing akrilik pelindung UV. Nomor sertifikat verifikasi diisi staf sebelum pengiriman.',
      marketPriceIdr: 1850000,
      sellingPriceIdr: 1750000,
      weightGrams: 120,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV2A-JP',
        cardName: 'Pikachu',
        pokemonName: 'Pikachu',
        cardNumber: '173/165',
        rarity: 'Illustration Rare',
        cardType: 'Lightning',
        language: 'JP',
        edition: 'Japanese Print',
        illustrator: 'Hiroyuki Yamamoto',
        hp: 60,
        isGraded: true,
        gradingCompany: 'Sample Slab',
        gradeScore: '10',
      },
      variants: [
        { sku: 'GRD-SV2A-173-10', label: 'Near Mint — Slab #01', conditionCode: 'NM', isPhysicalCopy: true, copySerial: 'SLAB-SAMPLE-01', qty: 2, bin: 'SLAB-B1', lowThreshold: 1 },
      ],
    },
    {
      sku: 'SGL-SV4A-349-JP',
      slug: 'mew-ex-sar-shiny-treasure-jp',
      categorySlug: 'single-cards',
      productType: 'SINGLE_CARD',
      title: 'Mew ex 347/190 — Special Illustration Rare (JP)',
      descriptionEn: 'Sample Japanese high-rarity single stored double-sleeved in a magnetic one-touch holder.',
      descriptionId: 'Contoh kartu satuan Jepang langka disimpan dengan double sleeve di dalam holder magnetik.',
      marketPriceIdr: 2200000,
      sellingPriceIdr: 2050000,
      weightGrams: 50,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV4A-JP',
        cardName: 'Mew ex',
        pokemonName: 'Mew',
        cardNumber: '347/190',
        rarity: 'Special Illustration Rare',
        cardType: 'Psychic',
        language: 'JP',
        edition: 'Shiny Treasure ex',
        illustrator: 'USGMEN',
        hp: 180,
      },
      variants: [
        { sku: 'SGL-SV4A-347-NM', label: 'Near Mint', conditionCode: 'NM', isPhysicalCopy: true, copySerial: 'COPY-347-01', qty: 3, bin: 'VAULT-A3', lowThreshold: 1 },
        { sku: 'SGL-SV4A-347-MP', label: 'Moderately Played', conditionCode: 'MP', priceOverrideIdr: 1450000, isPhysicalCopy: true, copySerial: 'COPY-347-02', qty: 1, bin: 'VAULT-A3', lowThreshold: 1 },
      ],
    },
    {
      sku: 'BOX-SV-SURG-EN',
      slug: 'surging-sparks-booster-box-en',
      categorySlug: 'booster-boxes',
      productType: 'BOOSTER_BOX',
      title: 'Surging Sparks Booster Display Box (36 Packs, EN)',
      descriptionEn: 'Sealed display box containing 36 English booster packs. Shipped bubble-wrapped inside a corrugated box.',
      descriptionId: 'Box booster tersegel berisi 36 pack edisi Bahasa Inggris. Dikemas dengan bubble wrap dan kardus pelindung ganda.',
      marketPriceIdr: 2950000,
      sellingPriceIdr: 2790000,
      weightGrams: 850,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.boosterBox,
      variants: [
        { sku: 'BOX-SV-SURG-EN-SEALED', label: 'Factory Sealed', conditionCode: 'NM', qty: 12, bin: 'SEAL-C1', lowThreshold: 3 },
      ],
    },
    {
      sku: 'BOX-SV5S-ID',
      slug: 'kilau-terastal-booster-box-id',
      categorySlug: 'booster-boxes',
      productType: 'BOOSTER_BOX',
      title: 'Kilau Terastal Booster Box (Indonesian Edition)',
      descriptionEn: 'Indonesian expansion booster display box for local collectors and competitive players.',
      descriptionId: 'Booster box ekspansi Bahasa Indonesia untuk kolektor dan pemain kompetitif lokal.',
      marketPriceIdr: 720000,
      sellingPriceIdr: 685000,
      weightGrams: 420,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.boosterBox,
      variants: [
        { sku: 'BOX-SV5S-ID-SEALED', label: 'Factory Sealed', conditionCode: 'NM', qty: 18, bin: 'SEAL-C2', lowThreshold: 4 },
      ],
    },
    {
      sku: 'PCK-SV-PRIS-EN',
      slug: 'prismatic-evolutions-booster-pack-en',
      categorySlug: 'booster-packs',
      productType: 'BOOSTER_PACK',
      title: 'Prismatic Evolutions Booster Pack (EN)',
      descriptionEn: 'Unweighed single booster pack pulled directly from sealed display stock.',
      descriptionId: 'Booster pack satuan belum ditimbang langsung dari stok tersegel.',
      marketPriceIdr: 145000,
      sellingPriceIdr: 135000,
      weightGrams: 30,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.boosterBox,
      variants: [
        { sku: 'PCK-SV-PRIS-EN-01', label: 'Sealed Single Pack', conditionCode: 'NM', qty: 45, bin: 'PACK-D1', lowThreshold: 10 },
      ],
    },
    {
      sku: 'ETB-SV-PRIS-EN',
      slug: 'prismatic-evolutions-elite-trainer-box-en',
      categorySlug: 'elite-trainer-boxes',
      productType: 'ETB',
      title: 'Prismatic Evolutions Elite Trainer Box (EN)',
      descriptionEn: 'Rigid collector box equipped with booster packs, damage-counter dice, sleeves, and divider tabs.',
      descriptionId: 'Box kolektor kokoh lengkap dengan booster pack, dadu penanda kerusakan, sleeve, dan pembatas kartu.',
      marketPriceIdr: 1650000,
      sellingPriceIdr: 1490000,
      weightGrams: 950,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.etb,
      variants: [
        { sku: 'ETB-SV-PRIS-EN-01', label: 'Factory Sealed ETB', conditionCode: 'NM', qty: 8, bin: 'SEAL-E1', lowThreshold: 3 },
      ],
    },
    {
      sku: 'COL-SV-151-UPC',
      slug: 'collector-premium-vault-collection-box',
      categorySlug: 'collection-boxes',
      productType: 'COLLECTION_BOX',
      title: '151 Ultra Collector Edition Box (EN)',
      descriptionEn: 'Deluxe presentation box including promotional foils, stitched playmat, deck box, and sealed packs.',
      descriptionId: 'Box edisi kolektor deluxe berisi kartu promo, playmat, deck box, dan pack tersegel.',
      marketPriceIdr: 2850000,
      sellingPriceIdr: 2650000,
      weightGrams: 1600,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.etb,
      variants: [
        { sku: 'COL-SV-151-UPC-01', label: 'Sealed Box', conditionCode: 'NM', qty: 2, bin: 'SEAL-E2', lowThreshold: 3 },
      ],
    },
    {
      sku: 'SGL-SV-PRIS-UMB',
      slug: 'umbreon-ex-hyper-rare-en',
      categorySlug: 'single-cards',
      productType: 'SINGLE_CARD',
      title: 'Umbreon ex 161/131 — Hyper Rare (EN)',
      descriptionEn: 'Sample ultra-desirable single card listing. Shipped in a rigid top loader with cardboard armor.',
      descriptionId: 'Contoh listing kartu tunggal langka. Dikirim menggunakan top loader kaku dan pelindung kardus.',
      marketPriceIdr: 1400000,
      sellingPriceIdr: 1320000,
      weightGrams: 50,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV-PRIS',
        cardName: 'Umbreon ex',
        pokemonName: 'Umbreon',
        cardNumber: '161/131',
        rarity: 'Hyper Rare',
        cardType: 'Darkness',
        language: 'EN',
        edition: 'Prismatic Evolutions',
        illustrator: 'aky CG Works',
        hp: 280,
      },
      variants: [
        { sku: 'SGL-SV-PRIS-UMB-NM', label: 'Near Mint', conditionCode: 'NM', isPhysicalCopy: true, copySerial: 'COPY-161-01', qty: 2, bin: 'VAULT-B2', lowThreshold: 1 },
      ],
    },
    {
      sku: 'PRM-SVP-085-EN',
      slug: 'pikachu-campaign-promo-card-en',
      categorySlug: 'promo-cards',
      productType: 'PROMO',
      title: 'Pikachu SVP-085 — Campaign Promo Card (EN)',
      descriptionEn: 'Sample promotional card still sealed in its original cello wrapper.',
      descriptionId: 'Contoh kartu promo edisi kampanye dalam plastik segel bawaan.',
      marketPriceIdr: 1650000,
      sellingPriceIdr: 1550000,
      weightGrams: 40,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV-151',
        cardName: 'Pikachu Promo',
        pokemonName: 'Pikachu',
        cardNumber: 'SVP-085',
        rarity: 'Promo',
        cardType: 'Lightning',
        language: 'EN',
        edition: 'Black Star Promo',
        illustrator: 'Naoyo Kimura',
        hp: 60,
      },
      variants: [
        { sku: 'PRM-SVP-085-NM', label: 'Near Mint (Cello Sealed)', conditionCode: 'NM', qty: 4, bin: 'PROMO-A1', lowThreshold: 2 },
      ],
    },
    {
      sku: 'SGL-SV5S-GAR-ID',
      slug: 'gardevoir-ex-double-rare-id',
      categorySlug: 'single-cards',
      productType: 'SINGLE_CARD',
      title: 'Gardevoir ex 086/198 — Double Rare (ID)',
      descriptionEn: 'Tournament staple Indonesian single card. Checked for crisp edges and play-ready condition.',
      descriptionId: 'Kartu andalan turnamen edisi Bahasa Indonesia. Kondisi siap main dan sudut rapi.',
      marketPriceIdr: 145000,
      sellingPriceIdr: 125000,
      weightGrams: 25,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.slab,
      card: {
        setCode: 'SV5S-ID',
        cardName: 'Gardevoir ex',
        pokemonName: 'Gardevoir',
        cardNumber: '086/198',
        rarity: 'Double Rare',
        cardType: 'Psychic',
        language: 'ID',
        edition: 'Indonesian Print',
        illustrator: 'N-DESIGN Inc.',
        hp: 310,
      },
      variants: [
        { sku: 'SGL-SV5S-GAR-NM', label: 'Near Mint', conditionCode: 'NM', qty: 9, bin: 'BINDER-C1', lowThreshold: 3 },
        { sku: 'SGL-SV5S-GAR-LP', label: 'Lightly Played', conditionCode: 'LP', priceOverrideIdr: 95000, qty: 4, bin: 'BINDER-C1', lowThreshold: 2 },
      ],
    },
    {
      sku: 'ACC-SLV-MATTE-100',
      slug: 'archival-matte-card-sleeves-100ct',
      categorySlug: 'sleeves',
      productType: 'SLEEVES',
      title: 'Archival Matte Protective Card Sleeves (100 Count)',
      descriptionEn: 'PVC-free, acid-free standard size matte sleeves engineered for double-sleeving competitive decks.',
      descriptionId: 'Sleeve matte bebas PVC dan bebas asam ukuran standar untuk proteksi kartu turnamen.',
      marketPriceIdr: 125000,
      sellingPriceIdr: 110000,
      weightGrams: 110,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.sleevesDeck,
      variants: [
        { sku: 'ACC-SLV-CRIMSON', label: 'Crimson Red (100ct)', conditionCode: null, qty: 28, bin: 'ACC-F1', lowThreshold: 5 },
        { sku: 'ACC-SLV-COBALT', label: 'Cobalt Blue (100ct)', conditionCode: null, qty: 22, bin: 'ACC-F1', lowThreshold: 5 },
        { sku: 'ACC-SLV-AMBER', label: 'Sunlit Yellow (100ct)', conditionCode: null, qty: 19, bin: 'ACC-F1', lowThreshold: 5 },
      ],
    },
    {
      sku: 'ACC-DECK-MAG-100',
      slug: 'leatherette-magnetic-deck-box-100',
      categorySlug: 'deck-boxes',
      productType: 'DECK_BOX',
      title: 'Stitched Leatherette Magnetic Deck Box (100+ Double-Sleeved)',
      descriptionEn: 'Soft microfiber-lined magnetic closure deck case built to hold 100 double-sleeved cards securely.',
      descriptionId: 'Deck box kulit sintetis dengan lapisan microfiber lembut dan tutup magnetik untuk 100 kartu double-sleeve.',
      marketPriceIdr: 295000,
      sellingPriceIdr: 265000,
      weightGrams: 240,
      isFeatured: false,
      imageUrl: PRODUCT_IMAGES.sleevesDeck,
      variants: [
        { sku: 'ACC-DECK-OBSIDIAN', label: 'Matte Obsidian', conditionCode: null, qty: 14, bin: 'ACC-F2', lowThreshold: 3 },
      ],
    },
    {
      sku: 'ACC-MAT-NEO-01',
      slug: 'stitched-neoprene-collector-playmat',
      categorySlug: 'playmats',
      productType: 'PLAYMAT',
      title: 'Stitched Neoprene Collector Playmat — Slate & Amber',
      descriptionEn: 'Anti-slip 60 × 35 cm playmat with stitched edges and minimalist geometric zone lines.',
      descriptionId: 'Playmat neoprene anti-selip ukuran 60 × 35 cm dengan tepi jahit rapi dan garis zona minimalis.',
      marketPriceIdr: 360000,
      sellingPriceIdr: 325000,
      weightGrams: 380,
      isFeatured: true,
      imageUrl: PRODUCT_IMAGES.playmat,
      variants: [
        { sku: 'ACC-MAT-NEO-SLATE', label: 'Slate Navy & Amber', conditionCode: null, qty: 11, bin: 'ACC-G1', lowThreshold: 3 },
      ],
    },
  ];

  for (const sp of starterProducts) {
    const existing = await db.select({ id: products.id }).from(products).where(eq(products.sku, sp.sku)).limit(1);
    if (existing.length > 0) continue;

    const [createdProduct] = await db
      .insert(products)
      .values({
        sku: sp.sku,
        slug: sp.slug,
        categoryId: catId(sp.categorySlug),
        productType: sp.productType,
        title: sp.title,
        descriptionEn: sp.descriptionEn,
        descriptionId: sp.descriptionId,
        marketPriceIdr: sp.marketPriceIdr,
        sellingPriceIdr: sp.sellingPriceIdr,
        weightGrams: sp.weightGrams,
        authenticityNote: 'Starter catalog record. Verify physical condition, actual photographs, and distributor sourcing before live sale.',
        isActive: true,
        isFeatured: sp.isFeatured,
      })
      .returning();

    if (sp.card) {
      await db.insert(pokemonCards).values({
        productId: createdProduct.id,
        setId: setId(sp.card.setCode),
        cardName: sp.card.cardName,
        pokemonName: sp.card.pokemonName,
        cardNumber: sp.card.cardNumber,
        rarity: sp.card.rarity,
        cardType: sp.card.cardType,
        language: sp.card.language,
        edition: sp.card.edition,
        illustrator: sp.card.illustrator,
        hp: sp.card.hp,
        isGraded: Boolean(sp.card.isGraded),
        gradingCompany: sp.card.gradingCompany ?? '',
        gradeScore: sp.card.gradeScore ?? '',
      });
    }

    await db.insert(cardImages).values({
      productId: createdProduct.id,
      url: sp.imageUrl,
      altText: sp.title,
      isPrimary: true,
      sortOrder: 0,
    });

    for (const v of sp.variants) {
      const [createdVariant] = await db
        .insert(productVariants)
        .values({
          productId: createdProduct.id,
          conditionId: v.conditionCode ? condId(v.conditionCode) : null,
          sku: v.sku,
          label: v.label,
          priceOverrideIdr: v.priceOverrideIdr ?? null,
          isPhysicalCopy: Boolean(v.isPhysicalCopy),
          copySerial: v.copySerial ?? '',
          notes: v.notes ?? '',
          isActive: true,
        })
        .returning();

      const [createdInv] = await db
        .insert(inventory)
        .values({
          productId: createdProduct.id,
          variantId: createdVariant.id,
          quantityAvailable: v.qty,
          quantityReserved: 0,
          lowStockThreshold: v.lowThreshold ?? 3,
          locationBin: v.bin,
        })
        .returning();

      await db.insert(inventoryMovements).values({
        inventoryId: createdInv.id,
        productId: createdProduct.id,
        movementType: 'INITIAL',
        quantityDelta: v.qty,
        previousAvailable: 0,
        newAvailable: v.qty,
        previousReserved: 0,
        newReserved: 0,
        referenceType: 'SEED',
        referenceId: sp.sku,
        reason: 'Initial catalog stock allocation',
      });
    }
  }
}
