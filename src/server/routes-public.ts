import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  bankAccounts,
  cardConditions,
  cardImages,
  cardSets,
  discounts,
  inventory,
  pokemonCards,
  productCategories,
  productVariants,
  products,
  shippingMethods,
  systemSettings,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import { createRateLimiter, getQrisProviderMode } from './helpers.ts';
import { getAdminWaNumber } from './whatsapp.ts';
import {
  calculateJneJntRates,
  getActiveShippingProvider,
  isLiveShippingConfigured,
  OFFICIAL_COURIER_URLS,
  searchShippingDestinations,
  STORE_ORIGIN_LABEL,
} from './shipping.ts';

const shippingLimiter = createRateLimiter(30, 60_000);

export const publicRouter = Router();

publicRouter.use(async (_req, _res, next) => {
  try {
    await ensureSeeded();
    next();
  } catch (error) {
    console.error('Seed check error:', error);
    next();
  }
});

publicRouter.get('/health', async (_req, res) => {
  const qris = getQrisProviderMode();
  res.json({
    ok: true,
    currency: 'IDR',
    timezone: 'Asia/Jakarta',
    qrisMode: qris.provider,
    qrisConfigured: qris.configured,
  });
});

publicRouter.get('/meta', async (_req, res) => {
  try {
    const [categories, sets, conditions, banks, shipping, storeSetting, adSetting] = await Promise.all([
      db.select().from(productCategories).where(eq(productCategories.isActive, true)).orderBy(asc(productCategories.sortOrder)),
      db.select().from(cardSets).where(eq(cardSets.isActive, true)).orderBy(desc(cardSets.releaseDate)),
      db.select().from(cardConditions).orderBy(asc(cardConditions.sortOrder)),
      db.select().from(bankAccounts).where(eq(bankAccounts.isActive, true)).orderBy(asc(bankAccounts.sortOrder)),
      db.select().from(shippingMethods).where(eq(shippingMethods.isActive, true)).orderBy(asc(shippingMethods.baseFeeIdr)),
      db.select().from(systemSettings).where(eq(systemSettings.key, 'store_profile')).limit(1),
      db.select().from(systemSettings).where(eq(systemSettings.key, 'ad_banners')).limit(1),
    ]);

    const rawAds = Array.isArray(adSetting[0]?.value) ? adSetting[0].value : [];
    const adBanners = rawAds.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object' && (item as Record<string, unknown>)['isActive'] === true),
    );

    const qris = getQrisProviderMode();
    res.json({
      categories,
      sets,
      conditions,
      banks,
      shippingMethods: shipping,
      storeProfile: storeSetting[0]?.value ?? { name: 'IRONHEAD TCG STORE', city: 'Mojokerto, Jawa Timur', currency: 'IDR', timezone: 'Asia/Jakarta' },
      adBanners,
      qrisMode: qris.provider,
      qrisConfigured: qris.configured,
      whatsappAdminNumber: getAdminWaNumber(),
      whatsappDisplayNumber: '081338833736',
      whatsappGatewayConfigured: Boolean(process.env['WHATSAPP_GATEWAY_URL'] && process.env['WHATSAPP_GATEWAY_TOKEN']),
      shippingOriginLabel: STORE_ORIGIN_LABEL,
      shippingProvider: getActiveShippingProvider(),
      liveShippingConfigured: isLiveShippingConfigured(),
      officialCourierUrls: OFFICIAL_COURIER_URLS,
    });
  } catch (error) {
    console.error('Failed to load metadata:', error);
    res.status(500).json({ error: 'Unable to load store metadata.' });
  }
});

async function hydrateProducts(productRows: Array<typeof products.$inferSelect>) {
  if (productRows.length === 0) return [];
  const ids = productRows.map((p) => p.id);

  const [cards, images, variants, invs, cats, conds, sets] = await Promise.all([
    db.select().from(pokemonCards).where(inArray(pokemonCards.productId, ids)),
    db.select().from(cardImages).where(inArray(cardImages.productId, ids)).orderBy(asc(cardImages.sortOrder)),
    db.select().from(productVariants).where(inArray(productVariants.productId, ids)),
    db.select().from(inventory).where(inArray(inventory.productId, ids)),
    db.select().from(productCategories),
    db.select().from(cardConditions),
    db.select().from(cardSets),
  ]);

  const cardByProduct = new Map(cards.map((c) => [c.productId, c]));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const condById = new Map(conds.map((c) => [c.id, c]));
  const setById = new Map(sets.map((s) => [s.id, s]));
  const invByVariant = new Map(invs.map((i) => [i.variantId, i]));

  return productRows.map((p) => {
    const card = cardByProduct.get(p.id) ?? null;
    const set = card?.setId ? setById.get(card.setId) ?? null : null;
    const prodImages = images.filter((i) => i.productId === p.id);
    const prodVariants = variants
      .filter((v) => v.productId === p.id && v.isActive)
      .map((v) => {
        const inv = invByVariant.get(v.id);
        const cond = v.conditionId ? condById.get(v.conditionId) ?? null : null;
        return {
          ...v,
          effectivePriceIdr: v.priceOverrideIdr ?? p.sellingPriceIdr,
          condition: cond,
          quantityAvailable: inv?.quantityAvailable ?? 0,
          quantityReserved: inv?.quantityReserved ?? 0,
          lowStockThreshold: inv?.lowStockThreshold ?? 3,
          inventoryId: inv?.id ?? null,
          locationBin: inv?.locationBin ?? '',
        };
      });

    const totalAvailable = prodVariants.reduce((sum, v) => sum + v.quantityAvailable, 0);
    const minPrice =
      prodVariants.length > 0
        ? Math.min(...prodVariants.map((v) => v.effectivePriceIdr))
        : p.sellingPriceIdr;

    return {
      ...p,
      category: catById.get(p.categoryId) ?? null,
      card: card ? { ...card, set } : null,
      images: prodImages,
      primaryImage: prodImages.find((i) => i.isPrimary)?.url ?? prodImages[0]?.url ?? '',
      variants: prodVariants,
      totalAvailable,
      displayPriceIdr: minPrice,
    };
  });
}

publicRouter.get('/products', async (req, res) => {
  try {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const category = typeof req.query['category'] === 'string' ? req.query['category'].trim() : '';
    const setCode = typeof req.query['set'] === 'string' ? req.query['set'].trim() : '';
    const rarity = typeof req.query['rarity'] === 'string' ? req.query['rarity'].trim() : '';
    const language = typeof req.query['language'] === 'string' ? req.query['language'].trim() : '';
    const condition = typeof req.query['condition'] === 'string' ? req.query['condition'].trim() : '';
    const inStockOnly = req.query['inStock'] === 'true';
    const featuredOnly = req.query['featured'] === 'true';
    const minPrice = Number(req.query['minPrice'] ?? 0) || 0;
    const maxPrice = Number(req.query['maxPrice'] ?? 0) || 0;
    const sort = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'featured';

    const baseRows = await db
      .select()
      .from(products)
      .where(
        and(
          eq(products.isActive, true),
          featuredOnly ? eq(products.isFeatured, true) : undefined,
        ),
      )
      .orderBy(desc(products.isFeatured), desc(products.createdAt));

    let hydrated = await hydrateProducts(baseRows);

    if (q) {
      const needle = q.toLowerCase();
      hydrated = hydrated.filter((p) => {
        const hay = [
          p.title,
          p.sku,
          p.card?.cardName ?? '',
          p.card?.pokemonName ?? '',
          p.card?.cardNumber ?? '',
          p.card?.set?.name ?? '',
          p.category?.nameEn ?? '',
          p.category?.nameId ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    if (category && category !== 'all') {
      hydrated = hydrated.filter((p) => p.category?.slug === category);
    }
    if (setCode && setCode !== 'all') {
      hydrated = hydrated.filter((p) => p.card?.set?.code === setCode);
    }
    if (rarity && rarity !== 'all') {
      hydrated = hydrated.filter((p) => p.card?.rarity === rarity);
    }
    if (language && language !== 'all') {
      hydrated = hydrated.filter((p) => p.card?.language === language);
    }
    if (condition && condition !== 'all') {
      hydrated = hydrated.filter((p) =>
        p.variants.some((v) => v.condition?.code === condition && v.quantityAvailable > 0),
      );
    }
    if (inStockOnly) {
      hydrated = hydrated.filter((p) => p.totalAvailable > 0);
    }
    if (minPrice > 0) {
      hydrated = hydrated.filter((p) => p.displayPriceIdr >= minPrice);
    }
    if (maxPrice > 0) {
      hydrated = hydrated.filter((p) => p.displayPriceIdr <= maxPrice);
    }

    if (sort === 'price_asc') {
      hydrated.sort((a, b) => a.displayPriceIdr - b.displayPriceIdr);
    } else if (sort === 'price_desc') {
      hydrated.sort((a, b) => b.displayPriceIdr - a.displayPriceIdr);
    } else if (sort === 'newest') {
      hydrated.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } else {
      hydrated.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
    }

    res.json({ products: hydrated, total: hydrated.length });
  } catch (error) {
    console.error('Failed to fetch products:', error);
    res.status(500).json({ error: 'Unable to load product catalog.' });
  }
});

publicRouter.get('/products/:slugOrId', async (req, res) => {
  try {
    const key = req.params['slugOrId'];
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
    const rows = await db
      .select()
      .from(products)
      .where(
        and(
          eq(products.isActive, true),
          isUuid ? or(eq(products.id, key), eq(products.slug, key)) : eq(products.slug, key),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const [product] = await hydrateProducts(rows);

    const relatedRows = await db
      .select()
      .from(products)
      .where(and(eq(products.isActive, true), eq(products.categoryId, product.categoryId)))
      .limit(5);
    const related = await hydrateProducts(relatedRows.filter((r) => r.id !== product.id).slice(0, 4));

    res.json({ product, related });
  } catch (error) {
    console.error('Failed to load product detail:', error);
    res.status(500).json({ error: 'Unable to load product detail.' });
  }
});

const validatePromoSchema = z.object({
  code: z.string().trim().min(1).max(40),
  subtotalIdr: z.number().int().min(0),
});

publicRouter.post('/promos/validate', async (req, res) => {
  const parsed = validatePromoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid promo validation request.' });
    return;
  }
  try {
    const code = parsed.data.code.toUpperCase();
    const [promo] = await db
      .select()
      .from(discounts)
      .where(and(ilike(discounts.code, code), eq(discounts.isActive, true)))
      .limit(1);

    if (!promo) {
      res.status(404).json({ error: 'Promo code not found or inactive.' });
      return;
    }
    if (promo.expiresAt && new Date(promo.expiresAt) < new Date()) {
      res.status(400).json({ error: 'Promo code has expired.' });
      return;
    }
    if (promo.usedCount >= promo.usageLimit) {
      res.status(400).json({ error: 'Promo code usage limit reached.' });
      return;
    }
    if (parsed.data.subtotalIdr < promo.minOrderIdr) {
      res.status(400).json({
        error: `Minimum order of Rp${promo.minOrderIdr.toLocaleString('id-ID')} required for this promo.`,
      });
      return;
    }

    let discountIdr =
      promo.discountType === 'PERCENT'
        ? Math.floor((parsed.data.subtotalIdr * promo.value) / 100)
        : promo.value;
    if (promo.maxDiscountIdr && discountIdr > promo.maxDiscountIdr) {
      discountIdr = promo.maxDiscountIdr;
    }
    discountIdr = Math.min(discountIdr, parsed.data.subtotalIdr);

    res.json({
      valid: true,
      code: promo.code,
      name: promo.name,
      discountIdr,
    });
  } catch (error) {
    console.error('Promo validation error:', error);
    res.status(500).json({ error: 'Unable to validate promo code.' });
  }
});

const shippingRatesSchema = z.object({
  destinationId: z.string().trim().max(80).optional(),
  destinationPostalCode: z.string().trim().max(10).optional(),
  destinationCity: z.string().trim().max(100).optional(),
  destinationProvince: z.string().trim().max(100).optional(),
  weightGrams: z.number().int().min(100).max(50000).optional().default(200),
  itemValueIdr: z.number().int().min(1000).max(1000000000).optional(),
  couriers: z.array(z.enum(['jne', 'jnt'])).min(1).max(2).optional(),
});

publicRouter.get('/shipping/destinations', shippingLimiter, async (req, res) => {
  const search = typeof req.query['search'] === 'string' ? req.query['search'].trim() : '';
  if (search.length > 80) {
    res.status(400).json({ error: 'Search query is too long.' });
    return;
  }
  try {
    const result = await searchShippingDestinations(search);
    res.json(result);
  } catch (error) {
    console.error('Shipping destination search error:', error);
    res.status(502).json({ error: 'Unable to reach shipping destination service.' });
  }
});

publicRouter.post('/shipping/rates', shippingLimiter, async (req, res) => {
  const parsed = shippingRatesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shipping calculation input.' });
    return;
  }
  try {
    const quote = await calculateJneJntRates(parsed.data);
    res.json(quote);
  } catch (error) {
    console.error('Shipping rate calculation error:', error);
    res.status(502).json({ error: 'Unable to calculate JNE / J&T shipping rates.' });
  }
});

// Unused import suppression check handled cleanly via sql export
void sql;
