import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, gte, ilike, inArray, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  bankAccounts,
  cardConditions,
  cardImages,
  cartItems,
  customerAddresses,
  customers,
  discounts,
  inventory,
  inventoryMovements,
  notifications,
  orderItems,
  orderStatusHistory,
  orders,
  paymentProofs,
  paymentWebhookEvents,
  payments,
  pokemonCards,
  productVariants,
  products,
  refunds,
  shipments,
  shippingMethods,
  shoppingCarts,
  stockReservations,
  users,
  wishlists,
} from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  buildSandboxQrisPayload,
  createRateLimiter,
  generateOrderNumber,
  generatePaymentReference,
  generateUniqueTransferCode,
  getQrisProviderMode,
  logAudit,
  pushNotification,
  releaseOrderReservationTx,
  validateProofImageDataUrl,
  verifyWebhookSignature,
} from './helpers.ts';
import {
  buildWaMeUrl,
  formatOrderWaMessage,
  getAdminWaNumber,
  sendWhatsAppAdminAlert,
} from './whatsapp.ts';
import { calculateJneJntRates } from './shipping.ts';
import { createXenditQrisPayment, isXenditQrisConfigured } from './xendit.ts';

export const customerRouter = Router();
export const webhookRouter = Router();

const checkoutLimiter = createRateLimiter(20, 60_000);
const uploadLimiter = createRateLimiter(15, 60_000);
const webhookLimiter = createRateLimiter(60, 60_000);

// ──────────────────────────────────────────────────────────────
// Authenticated Profile & Addresses
// ──────────────────────────────────────────────────────────────

customerRouter.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const auth = req.authUser!;
    const [userRow] = await db.select().from(users).where(eq(users.id, auth.dbUserId)).limit(1);
    const [customerRow] = await db.select().from(customers).where(eq(customers.id, auth.customerId)).limit(1);
    const [notifs, addresses] = await Promise.all([
      db.select().from(notifications).where(eq(notifications.userId, auth.dbUserId)).orderBy(desc(notifications.createdAt)).limit(25),
      db.select().from(customerAddresses).where(eq(customerAddresses.customerId, auth.customerId)).orderBy(desc(customerAddresses.isDefault), desc(customerAddresses.createdAt)),
    ]);

    res.json({
      user: {
        id: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        fullName: userRow.fullName,
        phone: userRow.phone,
        emailVerified: userRow.emailVerified,
        roles: auth.roles,
        createdAt: userRow.createdAt,
      },
      customer: customerRow,
      addresses,
      notifications: notifs,
    });
  } catch (error) {
    console.error('Failed to load profile:', error);
    res.status(500).json({ error: 'Unable to load customer profile.' });
  }
});

const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().max(30).optional().default(''),
});

customerRouter.patch('/me', requireAuth, async (req: AuthRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid name and phone number.' });
    return;
  }
  try {
    const [updated] = await db
      .update(users)
      .set({
        fullName: parsed.data.fullName,
        phone: parsed.data.phone,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.authUser!.dbUserId))
      .returning();

    res.json({ user: updated });
  } catch (error) {
    console.error('Failed to update profile:', error);
    res.status(500).json({ error: 'Unable to update profile.' });
  }
});

customerRouter.post('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, req.params['id']), eq(notifications.userId, req.authUser!.dbUserId)));
    res.json({ ok: true });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Unable to update notification.' });
  }
});

const addressSchema = z.object({
  label: z.string().trim().min(1).max(40),
  recipientName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(6).max(30),
  province: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().max(80).optional().default(''),
  postalCode: z.string().trim().min(4).max(12),
  fullAddress: z.string().trim().min(6).max(300),
  isDefault: z.boolean().optional().default(false),
});

customerRouter.post('/addresses', requireAuth, async (req: AuthRequest, res) => {
  const parsed = addressSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required address fields.' });
    return;
  }
  try {
    const customerId = req.authUser!.customerId;
    if (parsed.data.isDefault) {
      await db.update(customerAddresses).set({ isDefault: false }).where(eq(customerAddresses.customerId, customerId));
    }
    const [created] = await db
      .insert(customerAddresses)
      .values({ ...parsed.data, customerId })
      .returning();
    res.status(201).json({ address: created });
  } catch (error) {
    console.error('Failed to add address:', error);
    res.status(500).json({ error: 'Unable to save address.' });
  }
});

customerRouter.delete('/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [deleted] = await db
      .delete(customerAddresses)
      .where(and(eq(customerAddresses.id, req.params['id']), eq(customerAddresses.customerId, req.authUser!.customerId)))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'Address not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete address error:', error);
    res.status(500).json({ error: 'Unable to delete address.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Shopping Cart (server-authoritative prices & stock check)
// ──────────────────────────────────────────────────────────────

async function getOrCreateCartId(userId: string): Promise<string> {
  const [existing] = await db.select().from(shoppingCarts).where(eq(shoppingCarts.userId, userId)).limit(1);
  if (existing) return existing.id;
  const [created] = await db.insert(shoppingCarts).values({ userId }).onConflictDoNothing().returning();
  if (created) return created.id;
  const [retry] = await db.select().from(shoppingCarts).where(eq(shoppingCarts.userId, userId)).limit(1);
  return retry.id;
}

async function hydrateCart(cartId: string) {
  const rows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.addedAt));

  if (rows.length === 0) return { items: [], subtotalIdr: 0, totalWeightGrams: 0, itemCount: 0 };

  const productIds = Array.from(new Set(rows.map((r) => r.productId)));
  const variantIds = Array.from(new Set(rows.map((r) => r.variantId)));

  const [prodRows, varRows, invRows, imgRows, condRows, cardRows] = await Promise.all([
    db.select().from(products).where(inArray(products.id, productIds)),
    db.select().from(productVariants).where(inArray(productVariants.id, variantIds)),
    db.select().from(inventory).where(inArray(inventory.variantId, variantIds)),
    db.select().from(cardImages).where(inArray(cardImages.productId, productIds)),
    db.select().from(cardConditions),
    db.select().from(pokemonCards).where(inArray(pokemonCards.productId, productIds)),
  ]);

  const prodMap = new Map(prodRows.map((p) => [p.id, p]));
  const varMap = new Map(varRows.map((v) => [v.id, v]));
  const invMap = new Map(invRows.map((i) => [i.variantId, i]));
  const condMap = new Map(condRows.map((c) => [c.id, c]));
  const cardMap = new Map(cardRows.map((c) => [c.productId, c]));

  let subtotalIdr = 0;
  let totalWeightGrams = 0;
  let itemCount = 0;

  const items = rows
    .map((r) => {
      const prod = prodMap.get(r.productId);
      const variant = varMap.get(r.variantId);
      if (!prod || !variant) return null;
      const inv = invMap.get(variant.id);
      const unitPriceIdr = variant.priceOverrideIdr ?? prod.sellingPriceIdr;
      const lineTotalIdr = unitPriceIdr * r.quantity;
      const available = inv?.quantityAvailable ?? 0;
      const img =
        imgRows.find((i) => i.productId === prod.id && i.isPrimary)?.url ??
        imgRows.find((i) => i.productId === prod.id)?.url ??
        '';
      const cond = variant.conditionId ? condMap.get(variant.conditionId) ?? null : null;
      const card = cardMap.get(prod.id) ?? null;

      subtotalIdr += lineTotalIdr;
      totalWeightGrams += prod.weightGrams * r.quantity;
      itemCount += r.quantity;

      return {
        id: r.id,
        productId: prod.id,
        variantId: variant.id,
        slug: prod.slug,
        title: prod.title,
        sku: variant.sku,
        variantLabel: variant.label,
        conditionCode: cond?.code ?? null,
        language: card?.language ?? null,
        cardNumber: card?.cardNumber ?? null,
        primaryImage: img,
        unitPriceIdr,
        quantity: r.quantity,
        lineTotalIdr,
        quantityAvailable: available,
        inStock: available >= r.quantity && prod.isActive && variant.isActive,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return { items, subtotalIdr, totalWeightGrams, itemCount };
}

customerRouter.get('/cart', requireAuth, async (req: AuthRequest, res) => {
  try {
    const cartId = await getOrCreateCartId(req.authUser!.dbUserId);
    res.json(await hydrateCart(cartId));
  } catch (error) {
    console.error('Failed to load cart:', error);
    res.status(500).json({ error: 'Unable to load shopping cart.' });
  }
});

const addCartSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1).max(50).default(1),
});

customerRouter.post('/cart/items', requireAuth, async (req: AuthRequest, res) => {
  const parsed = addCartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cart item payload.' });
    return;
  }
  try {
    const { productId, variantId, quantity } = parsed.data;
    const [inv] = await db
      .select()
      .from(inventory)
      .where(and(eq(inventory.productId, productId), eq(inventory.variantId, variantId)))
      .limit(1);

    if (!inv || inv.quantityAvailable < 1) {
      res.status(400).json({ error: 'This item is currently out of stock.' });
      return;
    }

    const cartId = await getOrCreateCartId(req.authUser!.dbUserId);
    const [existing] = await db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)))
      .limit(1);

    const nextQty = (existing?.quantity ?? 0) + quantity;
    if (nextQty > inv.quantityAvailable) {
      res.status(400).json({ error: `Only ${inv.quantityAvailable} unit(s) currently available.` });
      return;
    }

    if (existing) {
      await db.update(cartItems).set({ quantity: nextQty }).where(eq(cartItems.id, existing.id));
    } else {
      await db.insert(cartItems).values({ cartId, productId, variantId, quantity });
    }
    await db.update(shoppingCarts).set({ updatedAt: new Date() }).where(eq(shoppingCarts.id, cartId));

    res.json(await hydrateCart(cartId));
  } catch (error) {
    console.error('Add cart item error:', error);
    res.status(500).json({ error: 'Unable to add item to cart.' });
  }
});

const updateCartSchema = z.object({
  quantity: z.number().int().min(1).max(50),
});

customerRouter.patch('/cart/items/:id', requireAuth, async (req: AuthRequest, res) => {
  const parsed = updateCartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quantity.' });
    return;
  }
  try {
    const cartId = await getOrCreateCartId(req.authUser!.dbUserId);
    const [item] = await db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.id, req.params['id']), eq(cartItems.cartId, cartId)))
      .limit(1);
    if (!item) {
      res.status(404).json({ error: 'Cart item not found.' });
      return;
    }
    const [inv] = await db.select().from(inventory).where(eq(inventory.variantId, item.variantId)).limit(1);
    if (!inv || parsed.data.quantity > inv.quantityAvailable) {
      res.status(400).json({ error: `Only ${inv?.quantityAvailable ?? 0} unit(s) available.` });
      return;
    }
    await db.update(cartItems).set({ quantity: parsed.data.quantity }).where(eq(cartItems.id, item.id));
    res.json(await hydrateCart(cartId));
  } catch (error) {
    console.error('Update cart item error:', error);
    res.status(500).json({ error: 'Unable to update cart item.' });
  }
});

customerRouter.delete('/cart/items/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const cartId = await getOrCreateCartId(req.authUser!.dbUserId);
    await db.delete(cartItems).where(and(eq(cartItems.id, req.params['id']), eq(cartItems.cartId, cartId)));
    res.json(await hydrateCart(cartId));
  } catch (error) {
    console.error('Remove cart item error:', error);
    res.status(500).json({ error: 'Unable to remove cart item.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Wishlist
// ──────────────────────────────────────────────────────────────

customerRouter.get('/wishlist', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({ productId: wishlists.productId, createdAt: wishlists.createdAt })
      .from(wishlists)
      .where(eq(wishlists.userId, req.authUser!.dbUserId))
      .orderBy(desc(wishlists.createdAt));

    if (rows.length === 0) {
      res.json({ items: [] });
      return;
    }
    const ids = rows.map((r) => r.productId);
    const [prodRows, imgRows] = await Promise.all([
      db.select().from(products).where(inArray(products.id, ids)),
      db.select().from(cardImages).where(inArray(cardImages.productId, ids)),
    ]);
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const items = rows
      .map((r) => {
        const p = prodMap.get(r.productId);
        if (!p) return null;
        const primaryImage =
          imgRows.find((i) => i.productId === p.id && i.isPrimary)?.url ??
          imgRows.find((i) => i.productId === p.id)?.url ??
          '';
        return {
          productId: p.id,
          slug: p.slug,
          title: p.title,
          sellingPriceIdr: p.sellingPriceIdr,
          primaryImage,
          addedAt: r.createdAt,
        };
      })
      .filter(Boolean);

    res.json({ items });
  } catch (error) {
    console.error('Wishlist fetch error:', error);
    res.status(500).json({ error: 'Unable to load wishlist.' });
  }
});

customerRouter.post('/wishlist/toggle', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ productId: z.string().uuid() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  try {
    const userId = req.authUser!.dbUserId;
    const [existing] = await db
      .select()
      .from(wishlists)
      .where(and(eq(wishlists.userId, userId), eq(wishlists.productId, parsed.data.productId)))
      .limit(1);

    if (existing) {
      await db.delete(wishlists).where(eq(wishlists.id, existing.id));
      res.json({ wishlisted: false });
    } else {
      await db.insert(wishlists).values({ userId, productId: parsed.data.productId }).onConflictDoNothing();
      res.json({ wishlisted: true });
    }
  } catch (error) {
    console.error('Wishlist toggle error:', error);
    res.status(500).json({ error: 'Unable to update wishlist.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Checkout (Atomic Transaction + Stock Reservation + Zero Trust Pricing)
// ──────────────────────────────────────────────────────────────

const checkoutSchema = z.object({
  addressId: z.string().uuid().optional(),
  shippingAddress: z
    .object({
      recipientName: z.string().trim().min(2).max(100),
      phone: z.string().trim().min(6).max(30),
      province: z.string().trim().min(2).max(80),
      city: z.string().trim().min(2).max(80),
      district: z.string().trim().max(80).optional().default(''),
      postalCode: z.string().trim().min(4).max(12),
      fullAddress: z.string().trim().min(6).max(300),
    })
    .optional(),
  shippingMethodId: z.string().uuid(),
  shippingSelection: z
    .object({
      courier: z.enum(['jne', 'jnt']),
      service: z.string().trim().min(1).max(30),
      destinationId: z.string().trim().max(40).optional(),
    })
    .optional(),
  paymentMethod: z.enum(['BANK_TRANSFER', 'QRIS']),
  bankAccountId: z.string().uuid().optional(),
  promoCode: z.string().trim().max(40).optional().default(''),
  notes: z.string().trim().max(400).optional().default(''),
});

customerRouter.post('/checkout', requireAuth, checkoutLimiter, async (req: AuthRequest, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please verify shipping address, courier, and payment method.' });
    return;
  }

  const auth = req.authUser!;
  try {
    const result = await db.transaction(async (tx) => {
      const [cart] = await tx.select().from(shoppingCarts).where(eq(shoppingCarts.userId, auth.dbUserId)).limit(1);
      if (!cart) {
        throw Object.assign(new Error('Your shopping cart is empty.'), { statusCode: 400 });
      }
      const cItems = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
      if (cItems.length === 0) {
        throw Object.assign(new Error('Your shopping cart is empty.'), { statusCode: 400 });
      }

      // Resolve shipping address snapshot
      let addrSnapshot: {
        recipientName: string;
        phone: string;
        province: string;
        city: string;
        district: string;
        postalCode: string;
        fullAddress: string;
      };
      if (parsed.data.addressId) {
        const [savedAddr] = await tx
          .select()
          .from(customerAddresses)
          .where(and(eq(customerAddresses.id, parsed.data.addressId), eq(customerAddresses.customerId, auth.customerId)))
          .limit(1);
        if (!savedAddr) {
          throw Object.assign(new Error('Selected shipping address was not found.'), { statusCode: 400 });
        }
        addrSnapshot = {
          recipientName: savedAddr.recipientName,
          phone: savedAddr.phone,
          province: savedAddr.province,
          city: savedAddr.city,
          district: savedAddr.district,
          postalCode: savedAddr.postalCode,
          fullAddress: savedAddr.fullAddress,
        };
      } else if (parsed.data.shippingAddress) {
        addrSnapshot = {
          recipientName: parsed.data.shippingAddress.recipientName,
          phone: parsed.data.shippingAddress.phone,
          province: parsed.data.shippingAddress.province,
          city: parsed.data.shippingAddress.city,
          district: parsed.data.shippingAddress.district ?? '',
          postalCode: parsed.data.shippingAddress.postalCode,
          fullAddress: parsed.data.shippingAddress.fullAddress,
        };
      } else {
        throw Object.assign(new Error('A delivery address is required to complete checkout.'), { statusCode: 400 });
      }

      // Resolve shipping method
      const [shippingMethod] = await tx
        .select()
        .from(shippingMethods)
        .where(and(eq(shippingMethods.id, parsed.data.shippingMethodId), eq(shippingMethods.isActive, true)))
        .limit(1);
      if (!shippingMethod) {
        throw Object.assign(new Error('Selected shipping method is unavailable.'), { statusCode: 400 });
      }

      // Resolve bank account if BANK_TRANSFER
      let resolvedBankId: string | null = null;
      if (parsed.data.paymentMethod === 'BANK_TRANSFER') {
        const bankQuery = parsed.data.bankAccountId
          ? await tx
              .select()
              .from(bankAccounts)
              .where(and(eq(bankAccounts.id, parsed.data.bankAccountId), eq(bankAccounts.isActive, true)))
              .limit(1)
          : await tx
              .select()
              .from(bankAccounts)
              .where(eq(bankAccounts.isActive, true))
              .orderBy(asc(bankAccounts.sortOrder))
              .limit(1);
        if (!bankQuery[0]) {
          throw Object.assign(new Error('No active bank transfer account is configured.'), { statusCode: 400 });
        }
        resolvedBankId = bankQuery[0].id;
      }

      // Validate and reserve stock atomically (prevents overselling!)
      let subtotalIdr = 0;
      let totalWeightGrams = 0;
      const conds = await tx.select().from(cardConditions);
      const condMap = new Map(conds.map((c) => [c.id, c.nameEn]));

      const preparedItems: Array<{
        productId: string;
        variantId: string;
        inventoryId: string;
        titleSnapshot: string;
        skuSnapshot: string;
        conditionSnapshot: string;
        cardNumberSnapshot: string;
        raritySnapshot: string;
        languageSnapshot: string;
        unitPriceIdr: number;
        quantity: number;
        lineTotalIdr: number;
      }> = [];

      for (const ci of cItems) {
        const [prod] = await tx.select().from(products).where(eq(products.id, ci.productId)).limit(1);
        const [variant] = await tx.select().from(productVariants).where(eq(productVariants.id, ci.variantId)).limit(1);
        if (!prod || !prod.isActive || !variant || !variant.isActive) {
          throw Object.assign(new Error('One or more items in your cart are no longer available.'), { statusCode: 409 });
        }

        // Atomic decrement where quantity_available >= ci.quantity
        const [invBefore] = await tx.select().from(inventory).where(eq(inventory.variantId, variant.id)).limit(1);
        if (!invBefore) {
          throw Object.assign(new Error(`Inventory record missing for ${prod.title}.`), { statusCode: 409 });
        }

        const updatedInvRows = await tx
          .update(inventory)
          .set({
            quantityAvailable: sql`${inventory.quantityAvailable} - ${ci.quantity}`,
            quantityReserved: sql`${inventory.quantityReserved} + ${ci.quantity}`,
            updatedAt: new Date(),
          })
          .where(and(eq(inventory.id, invBefore.id), gte(inventory.quantityAvailable, ci.quantity)))
          .returning();

        if (updatedInvRows.length === 0) {
          throw Object.assign(
            new Error(`Insufficient stock for "${prod.title}" (${variant.label}).`),
            { statusCode: 409 },
          );
        }

        const [card] = await tx.select().from(pokemonCards).where(eq(pokemonCards.productId, prod.id)).limit(1);
        const unitPriceIdr = variant.priceOverrideIdr ?? prod.sellingPriceIdr;
        const lineTotalIdr = unitPriceIdr * ci.quantity;
        subtotalIdr += lineTotalIdr;
        totalWeightGrams += prod.weightGrams * ci.quantity;

        preparedItems.push({
          productId: prod.id,
          variantId: variant.id,
          inventoryId: invBefore.id,
          titleSnapshot: prod.title,
          skuSnapshot: variant.sku,
          conditionSnapshot: variant.conditionId ? condMap.get(variant.conditionId) ?? variant.label : variant.label,
          cardNumberSnapshot: card?.cardNumber ?? '',
          raritySnapshot: card?.rarity ?? '',
          languageSnapshot: card?.language ?? '',
          unitPriceIdr,
          quantity: ci.quantity,
          lineTotalIdr,
        });
      }

      // Server-side shipping fee calculation (authoritative JNE/J&T quote from Mojokerto when selected)
      const billableKg = Math.max(1, Math.ceil(totalWeightGrams / 1000));
      let shippingFeeIdr = shippingMethod.baseFeeIdr + Math.max(0, billableKg - 1) * shippingMethod.perKgFeeIdr;
      let resolvedShippingName = shippingMethod.name;
      let resolvedProvider = shippingMethod.provider;

      if (parsed.data.shippingSelection) {
        const quote = await calculateJneJntRates({
          destinationId: parsed.data.shippingSelection.destinationId,
          destinationPostalCode: addrSnapshot.postalCode,
          destinationCity: addrSnapshot.city,
          destinationProvince: addrSnapshot.province,
          weightGrams: totalWeightGrams,
          itemValueIdr: subtotalIdr,
          couriers: [parsed.data.shippingSelection.courier],
        });
        const svc = parsed.data.shippingSelection.service.toUpperCase();
        const matched = quote.rates.find((r) => r.service.toUpperCase() === svc);
        if (!matched) {
          throw Object.assign(new Error('Selected JNE/J&T service is unavailable for this destination.'), { statusCode: 400 });
        }
        shippingFeeIdr = matched.costIdr;
        resolvedShippingName = `${matched.courierName} ${matched.service}${quote.live ? '' : ' (Estimasi)'}`;
        resolvedProvider = matched.courierName;
      }

      // Server-side promo validation
      let discountCode: string | null = null;
      let discountIdr = 0;
      if (parsed.data.promoCode.trim()) {
        const code = parsed.data.promoCode.trim().toUpperCase();
        const [promo] = await tx
          .select()
          .from(discounts)
          .where(and(ilike(discounts.code, code), eq(discounts.isActive, true)))
          .limit(1);
        if (!promo) {
          throw Object.assign(new Error('Promo code is invalid or inactive.'), { statusCode: 400 });
        }
        if (promo.expiresAt && new Date(promo.expiresAt) < new Date()) {
          throw Object.assign(new Error('Promo code has expired.'), { statusCode: 400 });
        }
        if (promo.usedCount >= promo.usageLimit) {
          throw Object.assign(new Error('Promo code usage limit reached.'), { statusCode: 400 });
        }
        if (subtotalIdr < promo.minOrderIdr) {
          throw Object.assign(new Error('Order subtotal does not meet the minimum promo requirement.'), { statusCode: 400 });
        }
        discountIdr =
          promo.discountType === 'PERCENT'
            ? Math.floor((subtotalIdr * promo.value) / 100)
            : promo.value;
        if (promo.maxDiscountIdr && discountIdr > promo.maxDiscountIdr) {
          discountIdr = promo.maxDiscountIdr;
        }
        discountIdr = Math.min(discountIdr, subtotalIdr);
        discountCode = promo.code;

        await tx
          .update(discounts)
          .set({ usedCount: sql`${discounts.usedCount} + 1` })
          .where(eq(discounts.id, promo.id));
      }

      const uniqueCodeIdr = parsed.data.paymentMethod === 'BANK_TRANSFER' ? generateUniqueTransferCode() : 0;
      const totalIdr = Math.max(0, subtotalIdr - discountIdr + shippingFeeIdr + uniqueCodeIdr);
      const orderNumber = generateOrderNumber();
      const paymentDeadlineAt = new Date(
        Date.now() + (parsed.data.paymentMethod === 'QRIS' ? 30 * 60_000 : 24 * 60 * 60_000),
      );

      const [createdOrder] = await tx
        .insert(orders)
        .values({
          orderNumber,
          userId: auth.dbUserId,
          customerId: auth.customerId,
          status: 'PENDING_PAYMENT',
          paymentMethod: parsed.data.paymentMethod,
          currency: 'IDR',
          subtotalIdr,
          discountCode,
          discountIdr,
          shippingFeeIdr,
          uniqueCodeIdr,
          totalIdr,
          shippingMethodId: shippingMethod.id,
          shippingSnapshot: {
            ...addrSnapshot,
            shippingMethodName: resolvedShippingName,
            provider: resolvedProvider,
          },
          notes: parsed.data.notes,
          paymentDeadlineAt,
        })
        .returning();

      for (const item of preparedItems) {
        await tx.insert(orderItems).values({
          orderId: createdOrder.id,
          productId: item.productId,
          variantId: item.variantId,
          titleSnapshot: item.titleSnapshot,
          skuSnapshot: item.skuSnapshot,
          conditionSnapshot: item.conditionSnapshot,
          cardNumberSnapshot: item.cardNumberSnapshot,
          raritySnapshot: item.raritySnapshot,
          languageSnapshot: item.languageSnapshot,
          unitPriceIdr: item.unitPriceIdr,
          quantity: item.quantity,
          lineTotalIdr: item.lineTotalIdr,
        });

        await tx.insert(stockReservations).values({
          orderId: createdOrder.id,
          inventoryId: item.inventoryId,
          quantity: item.quantity,
          status: 'ACTIVE',
          expiresAt: paymentDeadlineAt,
        });

        const [invNow] = await tx.select().from(inventory).where(eq(inventory.id, item.inventoryId)).limit(1);
        await tx.insert(inventoryMovements).values({
          inventoryId: item.inventoryId,
          productId: item.productId,
          movementType: 'RESERVE',
          quantityDelta: -item.quantity,
          previousAvailable: (invNow?.quantityAvailable ?? 0) + item.quantity,
          newAvailable: invNow?.quantityAvailable ?? 0,
          previousReserved: Math.max(0, (invNow?.quantityReserved ?? 0) - item.quantity),
          newReserved: invNow?.quantityReserved ?? 0,
          referenceType: 'ORDER',
          referenceId: createdOrder.orderNumber,
          reason: 'Stock reserved at checkout',
          actorUserId: auth.dbUserId,
        });
      }

      await tx.insert(orderStatusHistory).values({
        orderId: createdOrder.id,
        previousStatus: null,
        newStatus: 'PENDING_PAYMENT',
        reason: 'Order placed by customer',
        actorUserId: auth.dbUserId,
        actorEmail: auth.email,
      });

      const qrisMode = getQrisProviderMode();
      const referenceCode = generatePaymentReference();
      const qrisPayload =
        parsed.data.paymentMethod === 'QRIS'
          ? buildSandboxQrisPayload(referenceCode, totalIdr)
          : '';

      const [createdPayment] = await tx
        .insert(payments)
        .values({
          orderId: createdOrder.id,
          method: parsed.data.paymentMethod,
          status: parsed.data.paymentMethod === 'BANK_TRANSFER' ? 'WAITING_PAYMENT' : 'PENDING',
          amountIdr: totalIdr,
          referenceCode,
          bankAccountId: resolvedBankId,
          qrisProvider: parsed.data.paymentMethod === 'QRIS' ? qrisMode.provider : '',
          qrisPayload,
          qrisExternalId: parsed.data.paymentMethod === 'QRIS' ? `QR-${referenceCode}` : '',
          expiresAt: paymentDeadlineAt,
        })
        .returning();

      await tx.insert(shipments).values({
        orderId: createdOrder.id,
        shippingMethodId: shippingMethod.id,
        courier: resolvedProvider,
        status: 'PREPARING',
      });

      // Clear customer cart
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));

      return { order: createdOrder, payment: createdPayment };
    });

    // Generate live Xendit QRIS outside DB transaction so no database locks are held during external HTTP calls
    if (result.order.paymentMethod === 'QRIS' && isXenditQrisConfigured()) {
      try {
        const appUrl = (process.env['APP_URL'] ?? '').trim().replace(/\/+$/, '');
        const callbackUrl = appUrl.startsWith('https://') ? `${appUrl}/api/webhooks/xendit/qris` : undefined;
        const xenditQr = await createXenditQrisPayment({
          referenceCode: result.payment.referenceCode,
          amountIdr: result.order.totalIdr,
          expiresAt: new Date(result.order.paymentDeadlineAt),
          callbackUrl,
        });
        const [updatedPay] = await db
          .update(payments)
          .set({
            qrisProvider: 'xendit',
            qrisExternalId: xenditQr.id,
            qrisPayload: xenditQr.qrString,
            expiresAt: new Date(xenditQr.expiresAt),
            updatedAt: new Date(),
          })
          .where(eq(payments.id, result.payment.id))
          .returning();
        if (updatedPay) result.payment = updatedPay;
        await db
          .update(orders)
          .set({ paymentDeadlineAt: new Date(xenditQr.expiresAt), updatedAt: new Date() })
          .where(eq(orders.id, result.order.id));
        result.order.paymentDeadlineAt = new Date(xenditQr.expiresAt);
      } catch (xenditErr) {
        console.error('Xendit QRIS creation error, rolling back reservation:', xenditErr);
        await db.transaction(async (tx) => {
          await tx.update(orders).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(orders.id, result.order.id));
          await tx.update(payments).set({ status: 'FAILED', rejectionReason: 'Xendit QRIS gateway unavailable.', updatedAt: new Date() }).where(eq(payments.id, result.payment.id));
          const activeRes = await tx
            .select()
            .from(stockReservations)
            .where(and(eq(stockReservations.orderId, result.order.id), eq(stockReservations.status, 'ACTIVE')));
          const oItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, result.order.id));
          for (const r of activeRes) {
            const invRow = await tx.select().from(inventory).where(eq(inventory.id, r.inventoryId)).limit(1);
            const productId = invRow[0]?.productId ?? oItems[0]?.productId;
            if (productId) {
              await releaseOrderReservationTx(tx, {
                inventoryId: r.inventoryId,
                productId,
                quantity: r.quantity,
                referenceId: result.order.orderNumber,
                reason: 'Xendit QRIS creation failed — stock released',
                actorUserId: auth.dbUserId,
              });
            }
            await tx.update(stockReservations).set({ status: 'RELEASED' }).where(eq(stockReservations.id, r.id));
          }
        });
        res.status(502).json({
          error: 'Unable to create Xendit QRIS code right now. Your stock reservation was released — please retry or use Bank Transfer.',
        });
        return;
      }
    }

    await logAudit({
      actorUserId: auth.dbUserId,
      actorEmail: auth.email,
      action: 'ORDER_CREATED',
      entityType: 'order',
      entityId: result.order.id,
      details: { orderNumber: result.order.orderNumber, totalIdr: result.order.totalIdr, paymentMethod: result.order.paymentMethod },
      ipAddress: req.ip,
    });

    const waAlert = await sendWhatsAppAdminAlert({
      event: 'NEW_ORDER',
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      totalIdr: result.order.totalIdr,
      paymentMethod: result.order.paymentMethod,
      referenceCode: result.payment.referenceCode,
      customerEmail: auth.email,
      customerName: auth.fullName,
      statusLabel: 'Menunggu Pembayaran',
    });

    await pushNotification({
      userId: auth.dbUserId,
      title: `Order ${result.order.orderNumber} Created`,
      message: `Complete your ${result.order.paymentMethod === 'QRIS' ? 'QRIS' : 'bank transfer'} payment of Rp${result.order.totalIdr.toLocaleString('id-ID')} before the deadline.`,
      type: 'ORDER',
    });

    res.status(201).json({ ...result, whatsapp: waAlert });
  } catch (error: unknown) {
    const statusCode =
      error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    const message = error instanceof Error ? error.message : 'Unable to complete checkout.';
    if (statusCode >= 500) console.error('Checkout transaction error:', error);
    res.status(statusCode).json({ error: message });
  }
});

// ──────────────────────────────────────────────────────────────
// Customer Orders & Payment Page Data (strict ownership enforcement!)
// ──────────────────────────────────────────────────────────────

async function hydrateOrderDetail(orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) return null;

  const [items, history, paymentRows, shipmentRows, refundRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, order.id)).orderBy(desc(orderStatusHistory.createdAt)),
    db.select().from(payments).where(eq(payments.orderId, order.id)).orderBy(desc(payments.createdAt)),
    db.select().from(shipments).where(eq(shipments.orderId, order.id)).limit(1),
    db.select().from(refunds).where(eq(refunds.orderId, order.id)).orderBy(desc(refunds.createdAt)),
  ]);

  const payment = paymentRows[0] ?? null;
  let bankAccount = null;
  let proofs: Array<typeof paymentProofs.$inferSelect> = [];
  let qrisDataUrl = '';

  if (payment) {
    if (payment.bankAccountId) {
      const [b] = await db.select().from(bankAccounts).where(eq(bankAccounts.id, payment.bankAccountId)).limit(1);
      bankAccount = b ?? null;
    }
    proofs = await db
      .select()
      .from(paymentProofs)
      .where(eq(paymentProofs.paymentId, payment.id))
      .orderBy(desc(paymentProofs.createdAt));
    if (payment.method === 'QRIS' && payment.qrisPayload) {
      try {
        qrisDataUrl = await QRCode.toDataURL(payment.qrisPayload, {
          width: 280,
          margin: 2,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
      } catch (err) {
        console.error('QR code render error:', err);
      }
    }
  }

  const waMessage = formatOrderWaMessage({
    event: payment?.status === 'PROOF_UPLOADED' ? 'PROOF_UPLOADED' : 'NEW_ORDER',
    orderNumber: order.orderNumber,
    totalIdr: order.totalIdr,
    paymentMethod: order.paymentMethod,
    referenceCode: payment?.referenceCode,
    statusLabel: order.status,
  });

  return {
    order,
    items,
    history,
    payment: payment
      ? {
          ...payment,
          bankAccount,
          proofs,
          qrisDataUrl,
        }
      : null,
    shipment: shipmentRows[0] ?? null,
    refunds: refundRows,
    whatsapp: {
      targetNumber: getAdminWaNumber(),
      displayNumber: '081338833736',
      waLink: buildWaMeUrl(waMessage),
    },
  };
}

customerRouter.get('/orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orderRows = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, req.authUser!.dbUserId))
      .orderBy(desc(orders.createdAt));

    if (orderRows.length === 0) {
      res.json({ orders: [] });
      return;
    }

    const ids = orderRows.map((o) => o.id);
    const [items, payRows, shipRows] = await Promise.all([
      db.select().from(orderItems).where(inArray(orderItems.orderId, ids)),
      db.select().from(payments).where(inArray(payments.orderId, ids)),
      db.select().from(shipments).where(inArray(shipments.orderId, ids)),
    ]);

    const enriched = orderRows.map((o) => ({
      ...o,
      itemCount: items.filter((i) => i.orderId === o.id).reduce((s, i) => s + i.quantity, 0),
      payment: payRows.find((p) => p.orderId === o.id) ?? null,
      shipment: shipRows.find((s) => s.orderId === o.id) ?? null,
    }));

    res.json({ orders: enriched });
  } catch (error) {
    console.error('Customer orders list error:', error);
    res.status(500).json({ error: 'Unable to load orders.' });
  }
});

customerRouter.get('/orders/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const detail = await hydrateOrderDetail(req.params['id']);
    if (!detail) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const isAdminOrStaff = req.authUser!.roles.some((r) => r !== 'CUSTOMER');
    if (detail.order.userId !== req.authUser!.dbUserId && !isAdminOrStaff) {
      res.status(403).json({ error: 'Forbidden: You may only view your own orders.' });
      return;
    }
    res.json(detail);
  } catch (error) {
    console.error('Order detail error:', error);
    res.status(500).json({ error: 'Unable to load order details.' });
  }
});

const uploadProofSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  dataUrl: z.string().min(40),
  senderName: z.string().trim().min(2).max(100),
  senderBank: z.string().trim().min(2).max(60),
  transferNote: z.string().trim().max(250).optional().default(''),
});

customerRouter.post('/orders/:id/payment-proof', requireAuth, uploadLimiter, async (req: AuthRequest, res) => {
  const parsed = uploadProofSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete sender details and attach a transfer receipt.' });
    return;
  }

  const check = validateProofImageDataUrl(parsed.data.dataUrl);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    const [order] = await db.select().from(orders).where(eq(orders.id, req.params['id'])).limit(1);
    if (!order || order.userId !== req.authUser!.dbUserId) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.paymentMethod !== 'BANK_TRANSFER') {
      res.status(400).json({ error: 'Transfer proof uploads are only available for bank transfer orders.' });
      return;
    }
    if (!['PENDING_PAYMENT', 'PAYMENT_VERIFICATION'].includes(order.status)) {
      res.status(400).json({ error: 'This order is no longer accepting payment proof uploads.' });
      return;
    }

    const [payment] = await db.select().from(payments).where(eq(payments.orderId, order.id)).limit(1);
    if (!payment || ['VERIFIED', 'SUCCESS', 'EXPIRED'].includes(payment.status)) {
      res.status(400).json({ error: 'Payment cannot accept new transfer proof.' });
      return;
    }

    // Never auto-confirm payment on upload! Strictly move to PROOF_UPLOADED / PAYMENT_VERIFICATION.
    await db.transaction(async (tx) => {
      await tx.insert(paymentProofs).values({
        paymentId: payment.id,
        fileName: parsed.data.fileName.replace(/[^\w.\-]/g, '_'),
        mimeType: check.mimeType!,
        fileSizeBytes: check.sizeBytes!,
        dataUrl: parsed.data.dataUrl,
        senderName: parsed.data.senderName,
        senderBank: parsed.data.senderBank,
        transferNote: parsed.data.transferNote,
        uploadedByUserId: req.authUser!.dbUserId,
      });

      await tx
        .update(payments)
        .set({ status: 'PROOF_UPLOADED', rejectionReason: '', updatedAt: new Date() })
        .where(eq(payments.id, payment.id));

      if (order.status !== 'PAYMENT_VERIFICATION') {
        await tx
          .update(orders)
          .set({ status: 'PAYMENT_VERIFICATION', updatedAt: new Date() })
          .where(eq(orders.id, order.id));

        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          previousStatus: order.status,
          newStatus: 'PAYMENT_VERIFICATION',
          reason: 'Customer uploaded bank transfer proof for manual Finance verification',
          actorUserId: req.authUser!.dbUserId,
          actorEmail: req.authUser!.email,
        });
      }
    });

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'PAYMENT_PROOF_UPLOADED',
      entityType: 'payment',
      entityId: payment.id,
      details: { orderNumber: order.orderNumber, senderBank: parsed.data.senderBank },
      ipAddress: req.ip,
    });

    await sendWhatsAppAdminAlert({
      event: 'PROOF_UPLOADED',
      orderId: order.id,
      orderNumber: order.orderNumber,
      totalIdr: order.totalIdr,
      paymentMethod: order.paymentMethod,
      referenceCode: payment.referenceCode,
      customerEmail: req.authUser!.email,
      customerName: parsed.data.senderName,
      statusLabel: 'Bukti Transfer Diunggah — Menunggu Verifikasi',
      note: `Bank Pengirim: ${parsed.data.senderBank}${parsed.data.transferNote ? ` | ${parsed.data.transferNote}` : ''}`,
    });

    res.json(await hydrateOrderDetail(order.id));
  } catch (error) {
    console.error('Payment proof upload error:', error);
    res.status(500).json({ error: 'Unable to upload transfer proof.' });
  }
});

customerRouter.post('/orders/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ reason: z.string().trim().max(250).optional().default('Cancelled by customer') });
  const parsed = schema.safeParse(req.body);
  try {
    const [order] = await db.select().from(orders).where(eq(orders.id, req.params['id'])).limit(1);
    if (!order || order.userId !== req.authUser!.dbUserId) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (!['PENDING_PAYMENT'].includes(order.status)) {
      res.status(400).json({ error: 'Only unpaid pending orders can be cancelled directly.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.update(orders).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(orders.id, order.id));
      await tx.update(payments).set({ status: 'CANCELLED', updatedAt: new Date() }).where(eq(payments.orderId, order.id));
      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        previousStatus: order.status,
        newStatus: 'CANCELLED',
        reason: parsed.success ? parsed.data.reason : 'Cancelled by customer',
        actorUserId: req.authUser!.dbUserId,
        actorEmail: req.authUser!.email,
      });

      const activeRes = await tx
        .select()
        .from(stockReservations)
        .where(and(eq(stockReservations.orderId, order.id), eq(stockReservations.status, 'ACTIVE')));
      const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      for (const r of activeRes) {
        const invRow = await tx.select().from(inventory).where(eq(inventory.id, r.inventoryId)).limit(1);
        const productId = invRow[0]?.productId ?? items[0]?.productId;
        if (productId) {
          await releaseOrderReservationTx(tx, {
            inventoryId: r.inventoryId,
            productId,
            quantity: r.quantity,
            referenceId: order.orderNumber,
            reason: 'Order cancelled — reserved stock released',
            actorUserId: req.authUser!.dbUserId,
          });
        }
        await tx.update(stockReservations).set({ status: 'RELEASED' }).where(eq(stockReservations.id, r.id));
      }
    });

    await sendWhatsAppAdminAlert({
      event: 'ORDER_CANCELLED',
      orderId: order.id,
      orderNumber: order.orderNumber,
      totalIdr: order.totalIdr,
      paymentMethod: order.paymentMethod,
      customerEmail: req.authUser!.email,
      statusLabel: 'Dibatalkan',
      note: parsed.success ? parsed.data.reason : 'Cancelled by customer',
    });

    res.json(await hydrateOrderDetail(order.id));
  } catch (error) {
    console.error('Order cancel error:', error);
    res.status(500).json({ error: 'Unable to cancel order.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Server-to-Server QRIS Payment Webhook (signature + idempotency protected)
// ──────────────────────────────────────────────────────────────

const handleQrisWebhook = async (providerInput: string, req: AuthRequest, res: import('express').Response) => {
  const provider = providerInput.toLowerCase();
  const body = (req.body ?? {}) as Record<string, unknown>;
  const signatureValid = verifyWebhookSignature(provider, req.headers, body);
  const qrCodeObj = (body['qr_code'] && typeof body['qr_code'] === 'object'
    ? body['qr_code']
    : null) as Record<string, unknown> | null;
  const eventId = String(body['event_id'] ?? body['transaction_id'] ?? body['id'] ?? crypto.randomUUID());

  try {
    // Reject duplicates using unique constraint on payment_webhook_events.event_id
    const insertedEvents = await db
      .insert(paymentWebhookEvents)
      .values({
        provider,
        eventId,
        signatureValid,
        payload: body,
      })
      .onConflictDoNothing({ target: paymentWebhookEvents.eventId })
      .returning();

    if (insertedEvents.length === 0) {
      res.status(200).json({ ok: true, duplicate: true });
      return;
    }

    if (!signatureValid) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const eventName = String(body['event'] ?? '').toLowerCase();
    const referenceCode = String(
      qrCodeObj?.['reference_id'] ??
        qrCodeObj?.['external_id'] ??
        body['reference_id'] ??
        body['order_id'] ??
        body['external_id'] ??
        body['reference_code'] ??
        '',
    );
    const txStatus = String(body['transaction_status'] ?? body['status'] ?? '').toUpperCase();
    if (!referenceCode) {
      res.status(400).json({ error: 'Missing order or payment reference.' });
      return;
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.referenceCode, referenceCode))
      .limit(1);
    if (!payment) {
      res.status(404).json({ error: 'Payment reference not found.' });
      return;
    }

    if (['SUCCESS', 'VERIFIED'].includes(payment.status)) {
      res.status(200).json({ ok: true, alreadyProcessed: true });
      return;
    }

    // Verify amount if provided by gateway payload
    const payloadAmount = body['amount'] ?? qrCodeObj?.['amount'];
    if (payloadAmount !== undefined && Number(payloadAmount) !== payment.amountIdr) {
      await logAudit({
        actorEmail: `webhook:${provider}`,
        action: 'WEBHOOK_AMOUNT_MISMATCH',
        entityType: 'payment',
        entityId: payment.id,
        details: { expected: payment.amountIdr, received: payloadAmount, eventId },
      });
      res.status(400).json({ error: 'Payment amount mismatch.' });
      return;
    }

    const isXenditPaidEvent =
      provider === 'xendit' &&
      eventName === 'qr.payment' &&
      (!txStatus || ['SUCCEEDED', 'PAID', 'COMPLETED', 'SUCCESS'].includes(txStatus));
    const isPaid = isXenditPaidEvent || ['SETTLEMENT', 'CAPTURE', 'PAID', 'SUCCEEDED', 'SUCCESS'].includes(txStatus);
    const isFailed = ['FAILURE', 'FAILED', 'DENY', 'CANCEL', 'CANCELLED', 'EXPIRE', 'EXPIRED'].includes(txStatus);

    if (isPaid) {
      await db.transaction(async (tx) => {
        await tx
          .update(payments)
          .set({ status: 'SUCCESS', verifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(payments.id, payment.id));

        const [order] = await tx.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1);
        if (!order || order.status === 'PAID') return;

        await tx.update(orders).set({ status: 'PAID', updatedAt: new Date() }).where(eq(orders.id, order.id));
        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          previousStatus: order.status,
          newStatus: 'PAID',
          reason: `Verified QRIS webhook (${provider})`,
          actorEmail: `webhook:${provider}`,
        });

        // Consume reserved stock and record immutable SALE movement
        const activeRes = await tx
          .select()
          .from(stockReservations)
          .where(and(eq(stockReservations.orderId, order.id), eq(stockReservations.status, 'ACTIVE')));
        for (const r of activeRes) {
          const [inv] = await tx.select().from(inventory).where(eq(inventory.id, r.inventoryId)).limit(1);
          if (inv) {
            const nextReserved = Math.max(0, inv.quantityReserved - r.quantity);
            await tx.update(inventory).set({ quantityReserved: nextReserved, updatedAt: new Date() }).where(eq(inventory.id, inv.id));
            await tx.insert(inventoryMovements).values({
              inventoryId: inv.id,
              productId: inv.productId,
              movementType: 'SALE',
              quantityDelta: 0,
              previousAvailable: inv.quantityAvailable,
              newAvailable: inv.quantityAvailable,
              previousReserved: inv.quantityReserved,
              newReserved: nextReserved,
              referenceType: 'ORDER',
              referenceId: order.orderNumber,
              reason: `QRIS payment verified via ${provider} webhook`,
            });
          }
          await tx.update(stockReservations).set({ status: 'CONSUMED' }).where(eq(stockReservations.id, r.id));
        }

        await tx
          .update(customers)
          .set({
            totalSpentIdr: sql`${customers.totalSpentIdr} + ${order.totalIdr}`,
            orderCount: sql`${customers.orderCount} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, order.customerId));
      });

      const [paidOrder] = await db.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1);
      if (paidOrder) {
        await sendWhatsAppAdminAlert({
          event: 'QRIS_PAID',
          orderId: paidOrder.id,
          orderNumber: paidOrder.orderNumber,
          totalIdr: paidOrder.totalIdr,
          paymentMethod: 'QRIS',
          referenceCode: payment.referenceCode,
          statusLabel: 'Pembayaran QRIS Terverifikasi',
          note: `Provider: ${provider}`,
        });
      }
    } else if (isFailed) {
      await db.update(payments).set({ status: txStatus.includes('EXPIRE') ? 'EXPIRED' : 'FAILED', updatedAt: new Date() }).where(eq(payments.id, payment.id));
    }

    res.status(200).json({ ok: true });
  } catch (error) {
    console.error('QRIS webhook processing error:', error);
    res.status(500).json({ error: 'Webhook processing failed.' });
  }
};

webhookRouter.post('/qris/:provider', webhookLimiter, (req: AuthRequest, res) => {
  void handleQrisWebhook(String(req.params['provider']), req, res);
});

webhookRouter.post('/xendit/qris', webhookLimiter, (req: AuthRequest, res) => {
  void handleQrisWebhook('xendit', req, res);
});

export { hydrateOrderDetail };
