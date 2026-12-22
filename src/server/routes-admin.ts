import { Router } from 'express';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  bankAccounts,
  cardConditions,
  cardImages,
  cardSets,
  customers,
  discounts,
  inventory,
  inventoryMovements,
  orderItems,
  orderStatusHistory,
  orders,
  paymentProofs,
  payments,
  pokemonCards,
  productCategories,
  productVariants,
  products,
  roles,
  shipments,
  shippingMethods,
  stockReservations,
  systemSettings,
  userRoles,
  users,
} from '../db/schema.ts';
import crypto from 'node:crypto';
import { requireAuth, requireRoles, type AuthRequest, type RoleName } from '../middleware/auth.ts';
import {
  logAudit,
  pushNotification,
  releaseOrderReservationTx,
  sanitizeCsvCell,
  validateProofImageDataUrl,
} from './helpers.ts';
import { sendWhatsAppAdminAlert } from './whatsapp.ts';
import { hydrateOrderDetail } from './routes-customer.ts';
import { getActiveShippingProvider, getWarehouseConfig } from './shipping.ts';
import { isXenditQrisConfigured } from './xendit.ts';

export const adminRouter = Router();

adminRouter.use(requireAuth);

// ──────────────────────────────────────────────────────────────
// Dashboard Analytics
// ──────────────────────────────────────────────────────────────

adminRouter.get(
  '/dashboard',
  requireRoles('ADMIN', 'PRODUCT_MANAGER', 'WAREHOUSE_STAFF', 'FINANCE_STAFF', 'CUSTOMER_SERVICE'),
  async (_req, res) => {
    try {
      const [allOrders, allPayments, allCustomers, allItems, allInvs, allProds, allCards] = await Promise.all([
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(payments),
        db.select().from(customers),
        db.select().from(orderItems),
        db.select().from(inventory),
        db.select().from(products),
        db.select().from(pokemonCards),
      ]);

      const paidStatuses = new Set(['PAID', 'PROCESSING', 'PACKING', 'READY_TO_SHIP', 'SHIPPED', 'DELIVERED', 'COMPLETED']);
      const unpaidStatuses = new Set(['PENDING_PAYMENT', 'PAYMENT_VERIFICATION']);

      const totalRevenueIdr = allOrders
        .filter((o) => paidStatuses.has(o.status))
        .reduce((sum, o) => sum + o.totalIdr, 0);

      const pendingPayments = allPayments.filter((p) =>
        ['PROOF_UPLOADED', 'UNDER_VERIFICATION', 'WAITING_PAYMENT', 'PENDING'].includes(p.status),
      ).length;

      const proofQueueCount = allPayments.filter((p) =>
        ['PROOF_UPLOADED', 'UNDER_VERIFICATION'].includes(p.status),
      ).length;

      const paidOrders = allOrders.filter((o) => paidStatuses.has(o.status)).length;
      const unpaidOrders = allOrders.filter((o) => unpaidStatuses.has(o.status)).length;

      const prodMap = new Map(allProds.map((p) => [p.id, p]));
      const cardMap = new Map(allCards.map((c) => [c.productId, c]));

      const lowStockProducts = allInvs
        .filter((i) => i.quantityAvailable <= i.lowStockThreshold)
        .map((i) => ({
          inventoryId: i.id,
          productId: i.productId,
          title: prodMap.get(i.productId)?.title ?? 'Unknown product',
          quantityAvailable: i.quantityAvailable,
          lowStockThreshold: i.lowStockThreshold,
          locationBin: i.locationBin,
        }))
        .slice(0, 12);

      // Best-selling cards aggregation
      const paidOrderIds = new Set(allOrders.filter((o) => paidStatuses.has(o.status)).map((o) => o.id));
      const salesByProduct = new Map<string, { title: string; units: number; revenueIdr: number; rarity: string }>();
      for (const item of allItems) {
        if (!paidOrderIds.has(item.orderId)) continue;
        const curr = salesByProduct.get(item.productId) ?? {
          title: item.titleSnapshot,
          units: 0,
          revenueIdr: 0,
          rarity: item.raritySnapshot || cardMap.get(item.productId)?.rarity || 'Sealed / Gear',
        };
        curr.units += item.quantity;
        curr.revenueIdr += item.lineTotalIdr;
        salesByProduct.set(item.productId, curr);
      }
      const bestSelling = Array.from(salesByProduct.values())
        .sort((a, b) => b.revenueIdr - a.revenueIdr)
        .slice(0, 6);

      // Monthly sales buckets (Asia/Jakarta YYYY-MM)
      const monthlyMap = new Map<string, { month: string; revenueIdr: number; orders: number }>();
      for (const o of allOrders) {
        if (!paidStatuses.has(o.status)) continue;
        const monthKey = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Jakarta',
          year: 'numeric',
          month: '2-digit',
        })
          .format(new Date(o.createdAt))
          .slice(0, 7);
        const curr = monthlyMap.get(monthKey) ?? { month: monthKey, revenueIdr: 0, orders: 0 };
        curr.revenueIdr += o.totalIdr;
        curr.orders += 1;
        monthlyMap.set(monthKey, curr);
      }
      const monthlySales = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

      const paymentDistribution = [
        {
          method: 'BANK_TRANSFER',
          label: 'Bank Transfer',
          count: allOrders.filter((o) => o.paymentMethod === 'BANK_TRANSFER').length,
          revenueIdr: allOrders
            .filter((o) => o.paymentMethod === 'BANK_TRANSFER' && paidStatuses.has(o.status))
            .reduce((s, o) => s + o.totalIdr, 0),
        },
        {
          method: 'QRIS',
          label: 'QRIS',
          count: allOrders.filter((o) => o.paymentMethod === 'QRIS').length,
          revenueIdr: allOrders
            .filter((o) => o.paymentMethod === 'QRIS' && paidStatuses.has(o.status))
            .reduce((s, o) => s + o.totalIdr, 0),
        },
      ];

      const statusCounts = new Map<string, number>();
      for (const o of allOrders) {
        statusCounts.set(o.status, (statusCounts.get(o.status) ?? 0) + 1);
      }
      const orderStatusOverview = Array.from(statusCounts.entries())
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count);

      res.json({
        kpis: {
          totalRevenueIdr,
          totalOrders: allOrders.length,
          pendingPayments,
          proofQueueCount,
          paidOrders,
          unpaidOrders,
          totalCustomers: allCustomers.length,
          lowStockCount: lowStockProducts.length,
        },
        bestSelling,
        lowStockProducts,
        monthlySales,
        paymentDistribution,
        orderStatusOverview,
        recentOrders: allOrders.slice(0, 8),
      });
    } catch (error) {
      console.error('Admin dashboard error:', error);
      res.status(500).json({ error: 'Unable to load dashboard analytics.' });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// Payment Verification Queue (Finance Staff / Admin)
// ──────────────────────────────────────────────────────────────

adminRouter.get('/payments', requireRoles('ADMIN', 'FINANCE_STAFF'), async (_req, res) => {
  try {
    const [payRows, orderRows, bankRows, proofRows, userRows] = await Promise.all([
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(orders),
      db.select().from(bankAccounts),
      db.select().from(paymentProofs).orderBy(desc(paymentProofs.createdAt)),
      db.select({ id: users.id, email: users.email, fullName: users.fullName }).from(users),
    ]);
    const orderMap = new Map(orderRows.map((o) => [o.id, o]));
    const bankMap = new Map(bankRows.map((b) => [b.id, b]));
    const userMap = new Map(userRows.map((u) => [u.id, u]));

    const enriched = payRows.map((p) => {
      const order = orderMap.get(p.orderId);
      return {
        ...p,
        orderNumber: order?.orderNumber ?? '',
        orderStatus: order?.status ?? '',
        customerEmail: order ? userMap.get(order.userId)?.email ?? '' : '',
        customerName: order ? userMap.get(order.userId)?.fullName ?? '' : '',
        bankAccount: p.bankAccountId ? bankMap.get(p.bankAccountId) ?? null : null,
        proofs: proofRows.filter((pr) => pr.paymentId === p.id),
      };
    });

    res.json({ payments: enriched });
  } catch (error) {
    console.error('Admin payments error:', error);
    res.status(500).json({ error: 'Unable to load payments.' });
  }
});

const verifyPaymentSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(300).optional().default(''),
});

adminRouter.post('/payments/:id/verify', requireRoles('ADMIN', 'FINANCE_STAFF'), async (req: AuthRequest, res) => {
  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification decision.' });
    return;
  }

  try {
    const actor = req.authUser!;
    const out = await db.transaction(async (tx) => {
      const [payment] = await tx.select().from(payments).where(eq(payments.id, req.params['id'])).limit(1);
      if (!payment) {
        throw Object.assign(new Error('Payment record not found.'), { statusCode: 404 });
      }
      // Prevent duplicate confirmation!
      if (['VERIFIED', 'SUCCESS'].includes(payment.status)) {
        throw Object.assign(new Error('This payment has already been verified.'), { statusCode: 409 });
      }

      const [order] = await tx.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1);
      if (!order) {
        throw Object.assign(new Error('Associated order not found.'), { statusCode: 404 });
      }

      if (parsed.data.decision === 'APPROVE') {
        await tx
          .update(payments)
          .set({
            status: 'VERIFIED',
            verifiedByUserId: actor.dbUserId,
            verifiedAt: new Date(),
            rejectionReason: '',
            updatedAt: new Date(),
          })
          .where(eq(payments.id, payment.id));

        await tx.update(orders).set({ status: 'PAID', updatedAt: new Date() }).where(eq(orders.id, order.id));
        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          previousStatus: order.status,
          newStatus: 'PAID',
          reason: parsed.data.reason || 'Bank transfer proof verified by Finance Staff',
          actorUserId: actor.dbUserId,
          actorEmail: actor.email,
        });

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
              reason: 'Bank transfer verified — reservation finalized as sale',
              actorUserId: actor.dbUserId,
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

        return { order, decision: 'APPROVE' };
      } else {
        await tx
          .update(payments)
          .set({
            status: 'REJECTED',
            verifiedByUserId: actor.dbUserId,
            verifiedAt: new Date(),
            rejectionReason: parsed.data.reason || 'Transfer proof could not be matched to bank statement.',
            updatedAt: new Date(),
          })
          .where(eq(payments.id, payment.id));

        await tx.update(orders).set({ status: 'PENDING_PAYMENT', updatedAt: new Date() }).where(eq(orders.id, order.id));
        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          previousStatus: order.status,
          newStatus: 'PENDING_PAYMENT',
          reason: parsed.data.reason || 'Payment proof rejected — awaiting re-upload',
          actorUserId: actor.dbUserId,
          actorEmail: actor.email,
        });

        return { order, decision: 'REJECT' };
      }
    });

    await logAudit({
      actorUserId: actor.dbUserId,
      actorEmail: actor.email,
      action: out.decision === 'APPROVE' ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
      entityType: 'order',
      entityId: out.order.id,
      details: { orderNumber: out.order.orderNumber, reason: parsed.data.reason },
      ipAddress: req.ip,
    });

    await pushNotification({
      userId: out.order.userId,
      title: out.decision === 'APPROVE' ? `Payment Verified — ${out.order.orderNumber}` : `Payment Proof Rejected — ${out.order.orderNumber}`,
      message:
        out.decision === 'APPROVE'
          ? 'Your bank transfer has been confirmed. Warehouse staff will begin packing your items.'
          : parsed.data.reason || 'Please upload a clearer transfer receipt matching the exact total.',
      type: 'PAYMENT',
    });

    await sendWhatsAppAdminAlert({
      event: out.decision === 'APPROVE' ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
      orderId: out.order.id,
      orderNumber: out.order.orderNumber,
      totalIdr: out.order.totalIdr,
      paymentMethod: out.order.paymentMethod,
      statusLabel: out.decision === 'APPROVE' ? 'PAID (Terverifikasi)' : 'Bukti Ditolak',
      note: parsed.data.reason || undefined,
    });

    res.json({ ok: true });
  } catch (error: unknown) {
    const statusCode =
      error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    const message = error instanceof Error ? error.message : 'Unable to verify payment.';
    res.status(statusCode).json({ error: message });
  }
});

// ──────────────────────────────────────────────────────────────
// Order Management & Shipping Fulfillment
// ──────────────────────────────────────────────────────────────

adminRouter.get(
  '/orders',
  requireRoles('ADMIN', 'WAREHOUSE_STAFF', 'FINANCE_STAFF', 'CUSTOMER_SERVICE'),
  async (_req, res) => {
    try {
      const [orderRows, itemRows, payRows, shipRows, userRows] = await Promise.all([
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(orderItems),
        db.select().from(payments),
        db.select().from(shipments),
        db.select({ id: users.id, email: users.email, fullName: users.fullName }).from(users),
      ]);
      const userMap = new Map(userRows.map((u) => [u.id, u]));

      const enriched = orderRows.map((o) => ({
        ...o,
        customerName: userMap.get(o.userId)?.fullName ?? 'Collector',
        customerEmail: userMap.get(o.userId)?.email ?? '',
        itemCount: itemRows.filter((i) => i.orderId === o.id).reduce((s, i) => s + i.quantity, 0),
        payment: payRows.find((p) => p.orderId === o.id) ?? null,
        shipment: shipRows.find((s) => s.orderId === o.id) ?? null,
      }));
      res.json({ orders: enriched });
    } catch (error) {
      console.error('Admin orders error:', error);
      res.status(500).json({ error: 'Unable to load orders.' });
    }
  },
);

const updateOrderStatusSchema = z.object({
  newStatus: z.enum([
    'PENDING_PAYMENT',
    'PAYMENT_VERIFICATION',
    'PAID',
    'PROCESSING',
    'PACKING',
    'READY_TO_SHIP',
    'SHIPPED',
    'DELIVERED',
    'COMPLETED',
    'CANCELLED',
    'EXPIRED',
    'RETURN_REQUESTED',
    'REFUNDED',
  ]),
  reason: z.string().trim().min(2).max(300),
  trackingNumber: z.string().trim().max(80).optional(),
  courier: z.string().trim().max(60).optional(),
});

adminRouter.patch(
  '/orders/:id/status',
  requireRoles('ADMIN', 'WAREHOUSE_STAFF', 'FINANCE_STAFF', 'CUSTOMER_SERVICE'),
  async (req: AuthRequest, res) => {
    const parsed = updateOrderStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid status and reason for the change.' });
      return;
    }

    try {
      const actor = req.authUser!;
      await db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, req.params['id'])).limit(1);
        if (!order) {
          throw Object.assign(new Error('Order not found.'), { statusCode: 404 });
        }

        const prev = order.status;
        await tx
          .update(orders)
          .set({ status: parsed.data.newStatus, updatedAt: new Date() })
          .where(eq(orders.id, order.id));

        await tx.insert(orderStatusHistory).values({
          orderId: order.id,
          previousStatus: prev,
          newStatus: parsed.data.newStatus,
          reason: parsed.data.reason,
          actorUserId: actor.dbUserId,
          actorEmail: actor.email,
        });

        if (parsed.data.trackingNumber || parsed.data.courier || ['SHIPPED', 'DELIVERED', 'READY_TO_SHIP'].includes(parsed.data.newStatus)) {
          const shipStatus =
            parsed.data.newStatus === 'DELIVERED' || parsed.data.newStatus === 'COMPLETED'
              ? 'DELIVERED'
              : parsed.data.newStatus === 'SHIPPED'
                ? 'IN_TRANSIT'
                : parsed.data.newStatus === 'READY_TO_SHIP'
                  ? 'LABEL_CREATED'
                  : 'PREPARING';
          await tx
            .update(shipments)
            .set({
              trackingNumber: parsed.data.trackingNumber ?? undefined,
              courier: parsed.data.courier ?? undefined,
              status: shipStatus,
              shippedAt: parsed.data.newStatus === 'SHIPPED' ? new Date() : undefined,
              deliveredAt: parsed.data.newStatus === 'DELIVERED' ? new Date() : undefined,
              updatedAt: new Date(),
            })
            .where(eq(shipments.orderId, order.id));
        }

        if (['CANCELLED', 'EXPIRED'].includes(parsed.data.newStatus)) {
          const activeRes = await tx
            .select()
            .from(stockReservations)
            .where(and(eq(stockReservations.orderId, order.id), eq(stockReservations.status, 'ACTIVE')));
          for (const r of activeRes) {
            const [invRow] = await tx.select().from(inventory).where(eq(inventory.id, r.inventoryId)).limit(1);
            if (invRow) {
              await releaseOrderReservationTx(tx, {
                inventoryId: r.inventoryId,
                productId: invRow.productId,
                quantity: r.quantity,
                referenceId: order.orderNumber,
                reason: `Order ${parsed.data.newStatus}: ${parsed.data.reason}`,
                actorUserId: actor.dbUserId,
              });
            }
            await tx.update(stockReservations).set({ status: 'RELEASED' }).where(eq(stockReservations.id, r.id));
          }
        }
      });

      await logAudit({
        actorUserId: actor.dbUserId,
        actorEmail: actor.email,
        action: 'ORDER_STATUS_UPDATED',
        entityType: 'order',
        entityId: req.params['id'],
        details: parsed.data,
        ipAddress: req.ip,
      });

      const hydrated = await hydrateOrderDetail(req.params['id']);
      if (hydrated) {
        await sendWhatsAppAdminAlert({
          event: 'ORDER_STATUS',
          orderId: hydrated.order.id,
          orderNumber: hydrated.order.orderNumber,
          totalIdr: hydrated.order.totalIdr,
          paymentMethod: hydrated.order.paymentMethod,
          statusLabel: parsed.data.newStatus,
          note: `${parsed.data.reason}${parsed.data.trackingNumber ? ` | Resi: ${parsed.data.trackingNumber}` : ''}`,
        });
      }

      res.json(hydrated);
    } catch (error: unknown) {
      const statusCode =
        error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
          ? error.statusCode
          : 500;
      const message = error instanceof Error ? error.message : 'Unable to update order status.';
      res.status(statusCode).json({ error: message });
    }
  },
);

// ──────────────────────────────────────────────────────────────
// Inventory & Immutable Movement Ledger
// ──────────────────────────────────────────────────────────────

adminRouter.get('/inventory', requireRoles('ADMIN', 'PRODUCT_MANAGER', 'WAREHOUSE_STAFF'), async (_req, res) => {
  try {
    const [invRows, varRows, prodRows, condRows, movRows] = await Promise.all([
      db.select().from(inventory).orderBy(asc(inventory.quantityAvailable)),
      db.select().from(productVariants),
      db.select().from(products),
      db.select().from(cardConditions),
      db.select().from(inventoryMovements).orderBy(desc(inventoryMovements.createdAt)).limit(100),
    ]);

    const varMap = new Map(varRows.map((v) => [v.id, v]));
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const condMap = new Map(condRows.map((c) => [c.id, c.code]));

    const items = invRows.map((i) => {
      const v = varMap.get(i.variantId);
      const p = prodMap.get(i.productId);
      return {
        ...i,
        productTitle: p?.title ?? '',
        productType: p?.productType ?? '',
        sku: v?.sku ?? '',
        variantLabel: v?.label ?? '',
        conditionCode: v?.conditionId ? condMap.get(v.conditionId) ?? '' : '',
        copySerial: v?.copySerial ?? '',
        isLowStock: i.quantityAvailable <= i.lowStockThreshold,
      };
    });

    const movements = movRows.map((m) => ({
      ...m,
      productTitle: prodMap.get(m.productId)?.title ?? '',
    }));

    res.json({ items, movements });
  } catch (error) {
    console.error('Inventory list error:', error);
    res.status(500).json({ error: 'Unable to load inventory.' });
  }
});

const adjustInventorySchema = z.object({
  delta: z.number().int().min(-1000).max(1000).refine((n) => n !== 0, 'Delta must be non-zero'),
  movementType: z.enum(['RESTOCK', 'ADJUSTMENT', 'RETURN']),
  reason: z.string().trim().min(3).max(250),
  lowStockThreshold: z.number().int().min(0).max(500).optional(),
  locationBin: z.string().trim().max(40).optional(),
});

adminRouter.post('/inventory/:id/adjust', requireRoles('ADMIN', 'WAREHOUSE_STAFF'), async (req: AuthRequest, res) => {
  const parsed = adjustInventorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stock adjustment request.' });
    return;
  }

  try {
    const actor = req.authUser!;
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(inventory).where(eq(inventory.id, req.params['id'])).limit(1);
      if (!current) {
        throw Object.assign(new Error('Inventory record not found.'), { statusCode: 404 });
      }
      const nextAvailable = current.quantityAvailable + parsed.data.delta;
      if (nextAvailable < 0) {
        throw Object.assign(new Error('Stock cannot become negative.'), { statusCode: 400 });
      }

      await tx
        .update(inventory)
        .set({
          quantityAvailable: nextAvailable,
          lowStockThreshold: parsed.data.lowStockThreshold ?? current.lowStockThreshold,
          locationBin: parsed.data.locationBin ?? current.locationBin,
          updatedAt: new Date(),
        })
        .where(eq(inventory.id, current.id));

      await tx.insert(inventoryMovements).values({
        inventoryId: current.id,
        productId: current.productId,
        movementType: parsed.data.movementType,
        quantityDelta: parsed.data.delta,
        previousAvailable: current.quantityAvailable,
        newAvailable: nextAvailable,
        previousReserved: current.quantityReserved,
        newReserved: current.quantityReserved,
        referenceType: 'MANUAL',
        referenceId: '',
        reason: parsed.data.reason,
        actorUserId: actor.dbUserId,
      });
    });

    await logAudit({
      actorUserId: actor.dbUserId,
      actorEmail: actor.email,
      action: 'INVENTORY_ADJUSTED',
      entityType: 'inventory',
      entityId: req.params['id'],
      details: parsed.data,
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  } catch (error: unknown) {
    const statusCode =
      error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    const message = error instanceof Error ? error.message : 'Unable to adjust inventory.';
    res.status(statusCode).json({ error: message });
  }
});

// ──────────────────────────────────────────────────────────────
// Product & Catalog CRUD
// ──────────────────────────────────────────────────────────────

function resolveSafeImageUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Image URL or uploaded file is required.' };
  }
  if (trimmed.startsWith('data:')) {
    const check = validateProofImageDataUrl(trimmed);
    if (!check.ok) return { ok: false, error: check.error || 'Invalid image file.' };
    return { ok: true, url: trimmed };
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    if (trimmed.length > 500) return { ok: false, error: 'Image path is too long.' };
    return { ok: true, url: trimmed };
  }
  if (trimmed.startsWith('https://')) {
    if (trimmed.length > 1000) return { ok: false, error: 'Image URL is too long.' };
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only HTTPS image URLs are allowed.' };
      }
      return { ok: true, url: trimmed };
    } catch {
      return { ok: false, error: 'Please enter a valid HTTPS image URL.' };
    }
  }
  return { ok: false, error: 'Use an HTTPS image URL, local asset path, or upload a JPEG/PNG/WebP file.' };
}

function isSafeLinkUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const createProductSchema = z.object({
  title: z.string().trim().min(3).max(160),
  sku: z.string().trim().min(2).max(60),
  categoryId: z.string().uuid(),
  productType: z.string().trim().min(2).max(40),
  marketPriceIdr: z.number().int().min(0).default(0),
  sellingPriceIdr: z.number().int().min(1000),
  weightGrams: z.number().int().min(1).max(50000).default(100),
  initialStock: z.number().int().min(0).max(10000).default(1),
  descriptionEn: z.string().trim().max(1000).optional().default(''),
  descriptionId: z.string().trim().max(1000).optional().default(''),
  imageUrl: z.string().trim().max(3_200_000).optional().default('/src/assets/images/product_single_card_slab_1797944196025.jpg'),
  isFeatured: z.boolean().optional().default(false),
  conditionCode: z.string().trim().optional(),
  card: z
    .object({
      cardName: z.string().trim().min(1).max(100),
      pokemonName: z.string().trim().min(1).max(100),
      cardNumber: z.string().trim().min(1).max(40),
      rarity: z.string().trim().min(1).max(60),
      language: z.string().trim().min(2).max(10).default('EN'),
      cardType: z.string().trim().max(40).default('Colorless'),
      edition: z.string().trim().max(60).default('Regular'),
      illustrator: z.string().trim().max(80).default(''),
      hp: z.number().int().min(10).max(500).nullable().optional(),
      setId: z.string().uuid().nullable().optional(),
    })
    .optional(),
});

adminRouter.post('/products', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const parsed = createProductSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill in all required product fields.' });
    return;
  }
  try {
    const actor = req.authUser!;
    const slug = `${parsed.data.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Date.now().toString(36)}`;
    const conds = await db.select().from(cardConditions);
    const chosenCond = parsed.data.conditionCode ? conds.find((c) => c.code === parsed.data.conditionCode)?.id ?? null : null;

    const created = await db.transaction(async (tx) => {
      const [p] = await tx
        .insert(products)
        .values({
          sku: parsed.data.sku.toUpperCase(),
          slug,
          categoryId: parsed.data.categoryId,
          productType: parsed.data.productType,
          title: parsed.data.title,
          descriptionEn: parsed.data.descriptionEn,
          descriptionId: parsed.data.descriptionId || parsed.data.descriptionEn,
          marketPriceIdr: parsed.data.marketPriceIdr,
          sellingPriceIdr: parsed.data.sellingPriceIdr,
          weightGrams: parsed.data.weightGrams,
          isFeatured: parsed.data.isFeatured,
          authenticityNote: 'Verified by store catalog manager.',
          isActive: true,
        })
        .returning();

      if (parsed.data.card) {
        await tx.insert(pokemonCards).values({
          productId: p.id,
          setId: parsed.data.card.setId ?? null,
          cardName: parsed.data.card.cardName,
          pokemonName: parsed.data.card.pokemonName,
          cardNumber: parsed.data.card.cardNumber,
          rarity: parsed.data.card.rarity,
          language: parsed.data.card.language,
          cardType: parsed.data.card.cardType,
          edition: parsed.data.card.edition,
          illustrator: parsed.data.card.illustrator,
          hp: parsed.data.card.hp ?? null,
        });
      }

      const imgCheck = parsed.data.imageUrl.trim()
        ? resolveSafeImageUrl(parsed.data.imageUrl)
        : { ok: true as const, url: '/src/assets/images/product_single_card_slab_1797944196025.jpg' };
      if (!imgCheck.ok) {
        throw new Error(`IMAGE_INVALID:${imgCheck.error}`);
      }

      await tx.insert(cardImages).values({
        productId: p.id,
        url: imgCheck.url,
        altText: p.title,
        isPrimary: true,
        sortOrder: 0,
      });

      const [variant] = await tx
        .insert(productVariants)
        .values({
          productId: p.id,
          conditionId: chosenCond,
          sku: `${p.sku}-V1`,
          label: parsed.data.conditionCode ? `${parsed.data.conditionCode} Condition` : 'Standard',
          isActive: true,
        })
        .returning();

      const [inv] = await tx
        .insert(inventory)
        .values({
          productId: p.id,
          variantId: variant.id,
          quantityAvailable: parsed.data.initialStock,
          quantityReserved: 0,
          lowStockThreshold: 2,
          locationBin: 'NEW-01',
        })
        .returning();

      await tx.insert(inventoryMovements).values({
        inventoryId: inv.id,
        productId: p.id,
        movementType: 'INITIAL',
        quantityDelta: parsed.data.initialStock,
        previousAvailable: 0,
        newAvailable: parsed.data.initialStock,
        previousReserved: 0,
        newReserved: 0,
        referenceType: 'CATALOG',
        referenceId: p.sku,
        reason: 'Created via Admin Catalog',
        actorUserId: actor.dbUserId,
      });

      return p;
    });

    await logAudit({
      actorUserId: actor.dbUserId,
      actorEmail: actor.email,
      action: 'PRODUCT_CREATED',
      entityType: 'product',
      entityId: created.id,
      details: { sku: created.sku, title: created.title },
      ipAddress: req.ip,
    });

    res.status(201).json({ product: created });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('IMAGE_INVALID:')) {
      res.status(400).json({ error: error.message.replace('IMAGE_INVALID:', '') });
      return;
    }
    console.error('Create product error:', error);
    res.status(500).json({ error: 'Unable to create product. Ensure SKU is unique.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Catalog Image Manager
// ──────────────────────────────────────────────────────────────

const addProductImageSchema = z.object({
  imageUrl: z.string().trim().min(1).max(3_200_000),
  altText: z.string().trim().max(160).optional().default(''),
  isPrimary: z.boolean().optional().default(false),
});

adminRouter.get('/products/:id/images', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req, res) => {
  const productId = req.params['id'];
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  try {
    const imgs = await db
      .select()
      .from(cardImages)
      .where(eq(cardImages.productId, productId))
      .orderBy(desc(cardImages.isPrimary), asc(cardImages.sortOrder));
    res.json({ images: imgs });
  } catch (error) {
    console.error('List product images error:', error);
    res.status(500).json({ error: 'Unable to load product images.' });
  }
});

adminRouter.post('/products/:id/images', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const productId = req.params['id'];
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const parsed = addProductImageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid image URL or file upload.' });
    return;
  }
  const imgCheck = resolveSafeImageUrl(parsed.data.imageUrl);
  if (!imgCheck.ok) {
    res.status(400).json({ error: imgCheck.error });
    return;
  }
  try {
    const [prod] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const updatedList = await db.transaction(async (tx) => {
      const existing = await tx.select().from(cardImages).where(eq(cardImages.productId, productId));
      const shouldBePrimary = parsed.data.isPrimary || existing.length === 0;
      if (shouldBePrimary) {
        await tx.update(cardImages).set({ isPrimary: false }).where(eq(cardImages.productId, productId));
      }
      const nextSort = existing.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
      await tx.insert(cardImages).values({
        productId,
        url: imgCheck.url,
        altText: parsed.data.altText || prod.title,
        isPrimary: shouldBePrimary,
        sortOrder: nextSort,
      });
      return tx
        .select()
        .from(cardImages)
        .where(eq(cardImages.productId, productId))
        .orderBy(desc(cardImages.isPrimary), asc(cardImages.sortOrder));
    });

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'PRODUCT_IMAGE_ADDED',
      entityType: 'product',
      entityId: productId,
      details: { sku: prod.sku, isPrimary: parsed.data.isPrimary },
      ipAddress: req.ip,
    });

    res.status(201).json({ images: updatedList });
  } catch (error) {
    console.error('Add product image error:', error);
    res.status(500).json({ error: 'Unable to add product image.' });
  }
});

adminRouter.patch('/products/:id/images/:imageId/primary', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const productId = req.params['id'];
  const imageId = req.params['imageId'];
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(productId) || !uuidRe.test(imageId)) {
    res.status(400).json({ error: 'Invalid product or image ID.' });
    return;
  }
  try {
    const updatedList = await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(cardImages)
        .where(and(eq(cardImages.id, imageId), eq(cardImages.productId, productId)))
        .limit(1);
      if (!target) return null;

      await tx.update(cardImages).set({ isPrimary: false }).where(eq(cardImages.productId, productId));
      await tx.update(cardImages).set({ isPrimary: true }).where(eq(cardImages.id, imageId));

      return tx
        .select()
        .from(cardImages)
        .where(eq(cardImages.productId, productId))
        .orderBy(desc(cardImages.isPrimary), asc(cardImages.sortOrder));
    });

    if (!updatedList) {
      res.status(404).json({ error: 'Product image not found.' });
      return;
    }

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'PRODUCT_IMAGE_PRIMARY_SET',
      entityType: 'product',
      entityId: productId,
      details: { imageId },
      ipAddress: req.ip,
    });

    res.json({ images: updatedList });
  } catch (error) {
    console.error('Set primary image error:', error);
    res.status(500).json({ error: 'Unable to set primary image.' });
  }
});

adminRouter.delete('/products/:id/images/:imageId', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const productId = req.params['id'];
  const imageId = req.params['imageId'];
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(productId) || !uuidRe.test(imageId)) {
    res.status(400).json({ error: 'Invalid product or image ID.' });
    return;
  }
  try {
    const updatedList = await db.transaction(async (tx) => {
      const [target] = await tx
        .select()
        .from(cardImages)
        .where(and(eq(cardImages.id, imageId), eq(cardImages.productId, productId)))
        .limit(1);
      if (!target) return null;

      await tx.delete(cardImages).where(eq(cardImages.id, imageId));
      const remaining = await tx
        .select()
        .from(cardImages)
        .where(eq(cardImages.productId, productId))
        .orderBy(desc(cardImages.isPrimary), asc(cardImages.sortOrder));

      if (target.isPrimary && remaining.length > 0 && !remaining.some((i) => i.isPrimary)) {
        await tx.update(cardImages).set({ isPrimary: true }).where(eq(cardImages.id, remaining[0].id));
        remaining[0] = { ...remaining[0], isPrimary: true };
      }
      return remaining;
    });

    if (!updatedList) {
      res.status(404).json({ error: 'Product image not found.' });
      return;
    }

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'PRODUCT_IMAGE_DELETED',
      entityType: 'product',
      entityId: productId,
      details: { imageId },
      ipAddress: req.ip,
    });

    res.json({ images: updatedList });
  } catch (error) {
    console.error('Delete product image error:', error);
    res.status(500).json({ error: 'Unable to delete product image.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Advertising Banner Spaces (stored in system_settings.ad_banners)
// ──────────────────────────────────────────────────────────────

type StoredAdBanner = {
  id: string;
  placement: 'TOP_LEADERBOARD' | 'MID_BANNER' | 'BOTTOM_LEFT' | 'BOTTOM_RIGHT';
  title: string;
  subtitle: string;
  imageUrl: string;
  ctaLabel: string;
  linkUrl: string;
  sponsorLabel: string;
  isActive: boolean;
  updatedAt: string;
};

const adBannerSchema = z.object({
  placement: z.enum(['TOP_LEADERBOARD', 'MID_BANNER', 'BOTTOM_LEFT', 'BOTTOM_RIGHT']),
  title: z.string().trim().min(2).max(120),
  subtitle: z.string().trim().max(220).optional().default(''),
  imageUrl: z.string().trim().max(3_200_000).optional().default(''),
  ctaLabel: z.string().trim().max(40).optional().default('Learn More'),
  linkUrl: z.string().trim().max(500).optional().default(''),
  sponsorLabel: z.string().trim().max(40).optional().default('Sponsored'),
  isActive: z.boolean().optional().default(true),
});

const patchAdBannerSchema = z.object({
  placement: z.enum(['TOP_LEADERBOARD', 'MID_BANNER', 'BOTTOM_LEFT', 'BOTTOM_RIGHT']).optional(),
  title: z.string().trim().min(2).max(120).optional(),
  subtitle: z.string().trim().max(220).optional(),
  imageUrl: z.string().trim().max(3_200_000).optional(),
  ctaLabel: z.string().trim().max(40).optional(),
  linkUrl: z.string().trim().max(500).optional(),
  sponsorLabel: z.string().trim().max(40).optional(),
  isActive: z.boolean().optional(),
});

async function loadAdBanners(): Promise<StoredAdBanner[]> {
  const rows = await db.select().from(systemSettings).where(eq(systemSettings.key, 'ad_banners')).limit(1);
  return Array.isArray(rows[0]?.value) ? (rows[0].value as StoredAdBanner[]) : [];
}

async function saveAdBanners(ads: StoredAdBanner[]): Promise<void> {
  await db
    .insert(systemSettings)
    .values({ key: 'ad_banners', value: ads, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: ads, updatedAt: new Date() },
    });
}

adminRouter.get('/ads', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (_req, res) => {
  try {
    const ads = await loadAdBanners();
    res.json({ ads });
  } catch (error) {
    console.error('List ads error:', error);
    res.status(500).json({ error: 'Unable to load advertising banners.' });
  }
});

adminRouter.post('/ads', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const parsed = adBannerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete the required ad banner fields.' });
    return;
  }
  let safeImageUrl = '';
  if (parsed.data.imageUrl.trim()) {
    const check = resolveSafeImageUrl(parsed.data.imageUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    safeImageUrl = check.url;
  }
  if (!isSafeLinkUrl(parsed.data.linkUrl)) {
    res.status(400).json({ error: 'Destination link must be an HTTPS URL or relative path starting with /.' });
    return;
  }
  try {
    const ads = await loadAdBanners();
    const newAd: StoredAdBanner = {
      id: crypto.randomUUID(),
      placement: parsed.data.placement,
      title: parsed.data.title,
      subtitle: parsed.data.subtitle,
      imageUrl: safeImageUrl,
      ctaLabel: parsed.data.ctaLabel || 'Learn More',
      linkUrl: parsed.data.linkUrl.trim(),
      sponsorLabel: parsed.data.sponsorLabel || 'Sponsored',
      isActive: parsed.data.isActive,
      updatedAt: new Date().toISOString(),
    };
    const nextAds = [newAd, ...ads];
    await saveAdBanners(nextAds);

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'AD_BANNER_CREATED',
      entityType: 'ad_banner',
      entityId: newAd.id,
      details: { placement: newAd.placement, title: newAd.title },
      ipAddress: req.ip,
    });

    res.status(201).json({ ad: newAd, ads: nextAds });
  } catch (error) {
    console.error('Create ad banner error:', error);
    res.status(500).json({ error: 'Unable to save advertising banner.' });
  }
});

adminRouter.patch('/ads/:id', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const id = req.params['id'];
  const parsed = patchAdBannerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid ad banner update payload.' });
    return;
  }
  let nextImageUrl: string | undefined;
  if (parsed.data.imageUrl !== undefined) {
    if (parsed.data.imageUrl.trim() === '') {
      nextImageUrl = '';
    } else {
      const check = resolveSafeImageUrl(parsed.data.imageUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      nextImageUrl = check.url;
    }
  }
  if (parsed.data.linkUrl !== undefined && !isSafeLinkUrl(parsed.data.linkUrl)) {
    res.status(400).json({ error: 'Destination link must be an HTTPS URL or relative path starting with /.' });
    return;
  }
  try {
    const ads = await loadAdBanners();
    const idx = ads.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Ad banner not found.' });
      return;
    }
    const existing = ads[idx];
    const updated: StoredAdBanner = {
      ...existing,
      placement: parsed.data.placement ?? existing.placement,
      title: parsed.data.title ?? existing.title,
      subtitle: parsed.data.subtitle ?? existing.subtitle,
      imageUrl: nextImageUrl !== undefined ? nextImageUrl : existing.imageUrl,
      ctaLabel: parsed.data.ctaLabel ?? existing.ctaLabel,
      linkUrl: parsed.data.linkUrl !== undefined ? parsed.data.linkUrl.trim() : existing.linkUrl,
      sponsorLabel: parsed.data.sponsorLabel ?? existing.sponsorLabel,
      isActive: parsed.data.isActive ?? existing.isActive,
      updatedAt: new Date().toISOString(),
    };
    const nextAds = [...ads];
    nextAds[idx] = updated;
    await saveAdBanners(nextAds);

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'AD_BANNER_UPDATED',
      entityType: 'ad_banner',
      entityId: id,
      details: { placement: updated.placement, isActive: updated.isActive },
      ipAddress: req.ip,
    });

    res.json({ ad: updated, ads: nextAds });
  } catch (error) {
    console.error('Update ad banner error:', error);
    res.status(500).json({ error: 'Unable to update advertising banner.' });
  }
});

adminRouter.delete('/ads/:id', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const id = req.params['id'];
  try {
    const ads = await loadAdBanners();
    const nextAds = ads.filter((a) => a.id !== id);
    if (nextAds.length === ads.length) {
      res.status(404).json({ error: 'Ad banner not found.' });
      return;
    }
    await saveAdBanners(nextAds);

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'AD_BANNER_DELETED',
      entityType: 'ad_banner',
      entityId: id,
      details: {},
      ipAddress: req.ip,
    });

    res.json({ ads: nextAds });
  } catch (error) {
    console.error('Delete ad banner error:', error);
    res.status(500).json({ error: 'Unable to delete advertising banner.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Bank Accounts, Shipping Methods & Discounts Config
// ──────────────────────────────────────────────────────────────

adminRouter.get('/config', requireRoles('ADMIN', 'FINANCE_STAFF', 'WAREHOUSE_STAFF'), async (_req, res) => {
  try {
    const [banks, shipping, promos, settings, warehouseConfig] = await Promise.all([
      db.select().from(bankAccounts).orderBy(asc(bankAccounts.sortOrder)),
      db.select().from(shippingMethods).orderBy(asc(shippingMethods.baseFeeIdr)),
      db.select().from(discounts).orderBy(desc(discounts.createdAt)),
      db.select().from(systemSettings),
      getWarehouseConfig(),
    ]);
    res.json({
      bankAccounts: banks,
      shippingMethods: shipping,
      discounts: promos,
      settings,
      warehouseConfig,
      integrationStatus: {
        qrisProvider: (process.env['QRIS_PROVIDER'] ?? 'sandbox').toLowerCase(),
        xenditConfigured: isXenditQrisConfigured(),
        xenditWebhookConfigured: Boolean(
          (process.env['XENDIT_WEBHOOK_TOKEN'] || process.env['XENDIT_CALLBACK_TOKEN'] || '').trim(),
        ),
        biteshipConfigured: Boolean((process.env['BITESHIP_API_KEY'] ?? '').trim()),
        shippingProvider: getActiveShippingProvider(),
      },
    });
  } catch (error) {
    console.error('Admin config error:', error);
    res.status(500).json({ error: 'Unable to load store configuration.' });
  }
});

const warehouseConfigSchema = z.object({
  label: z.string().trim().min(3).max(160),
  streetAddress: z.string().trim().max(300).optional().default(''),
  district: z.string().trim().min(2).max(80).default('Mojosari'),
  city: z.string().trim().min(2).max(80).default('Kabupaten Mojokerto'),
  province: z.string().trim().min(2).max(80).default('Jawa Timur'),
  postalCode: z.string().trim().regex(/^$|^\d{5}$/, 'Postal code must be 5 digits or empty').optional().default(''),
  originAreaId: z.string().trim().max(80).optional().default(''),
  contactName: z.string().trim().min(2).max(120).default('IRONHEAD TCG STORE'),
  contactPhone: z.string().trim().min(6).max(30).default('081338833736'),
  couriers: z.string().trim().min(2).max(80).default('jne,jnt'),
});

adminRouter.patch('/warehouse-config', requireRoles('ADMIN', 'WAREHOUSE_STAFF'), async (req: AuthRequest, res) => {
  const parsed = warehouseConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid warehouse configuration. Postal code must be 5 digits if provided.' });
    return;
  }
  try {
    await db
      .insert(systemSettings)
      .values({
        key: 'warehouse_config',
        value: parsed.data,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { value: parsed.data, updatedAt: new Date() },
      });

    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'WAREHOUSE_CONFIG_UPDATED',
      entityType: 'system_setting',
      entityId: 'warehouse_config',
      details: {
        district: parsed.data.district,
        city: parsed.data.city,
        hasOriginAreaId: Boolean(parsed.data.originAreaId),
        hasPostalCode: Boolean(parsed.data.postalCode),
      },
      ipAddress: req.ip,
    });

    res.json({ ok: true, warehouseConfig: parsed.data });
  } catch (error) {
    console.error('Update warehouse config error:', error);
    res.status(500).json({ error: 'Unable to save warehouse configuration.' });
  }
});

const bankSchema = z.object({
  bankName: z.string().trim().min(2).max(50),
  accountHolder: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().min(4).max(60),
  branch: z.string().trim().max(80).optional().default('Mojokerto'),
  instructions: z.string().trim().max(300).optional().default(''),
  isActive: z.boolean().optional().default(true),
});

adminRouter.post('/bank-accounts', requireRoles('ADMIN', 'FINANCE_STAFF'), async (req: AuthRequest, res) => {
  const parsed = bankSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid bank account details.' });
    return;
  }
  try {
    const [created] = await db.insert(bankAccounts).values(parsed.data).returning();
    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: 'BANK_ACCOUNT_CREATED',
      entityType: 'bank_account',
      entityId: created.id,
      details: { bankName: created.bankName },
      ipAddress: req.ip,
    });
    res.status(201).json({ bankAccount: created });
  } catch (error) {
    console.error('Create bank error:', error);
    res.status(500).json({ error: 'Unable to create bank account.' });
  }
});

adminRouter.patch('/bank-accounts/:id/toggle', requireRoles('ADMIN', 'FINANCE_STAFF'), async (req, res) => {
  try {
    const [existing] = await db.select().from(bankAccounts).where(eq(bankAccounts.id, req.params['id'])).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Bank account not found.' });
      return;
    }
    const [updated] = await db
      .update(bankAccounts)
      .set({ isActive: !existing.isActive })
      .where(eq(bankAccounts.id, existing.id))
      .returning();
    res.json({ bankAccount: updated });
  } catch (error) {
    console.error('Toggle bank error:', error);
    res.status(500).json({ error: 'Unable to update bank account.' });
  }
});

const discountSchema = z.object({
  code: z.string().trim().min(3).max(30),
  name: z.string().trim().min(2).max(100),
  discountType: z.enum(['PERCENT', 'FIXED']),
  value: z.number().int().min(1),
  minOrderIdr: z.number().int().min(0).default(0),
  maxDiscountIdr: z.number().int().min(0).nullable().optional(),
  usageLimit: z.number().int().min(1).default(100),
});

adminRouter.post('/discounts', requireRoles('ADMIN', 'PRODUCT_MANAGER'), async (req: AuthRequest, res) => {
  const parsed = discountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid discount code parameters.' });
    return;
  }
  try {
    const [created] = await db
      .insert(discounts)
      .values({ ...parsed.data, code: parsed.data.code.toUpperCase() })
      .returning();
    res.status(201).json({ discount: created });
  } catch (error) {
    console.error('Create discount error:', error);
    res.status(500).json({ error: 'Unable to create discount code.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Customers, Users, RBAC & Audit Logs
// ──────────────────────────────────────────────────────────────

adminRouter.get('/customers', requireRoles('ADMIN', 'CUSTOMER_SERVICE'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        customerId: customers.id,
        tier: customers.tier,
        totalSpentIdr: customers.totalSpentIdr,
        orderCount: customers.orderCount,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        createdAt: users.createdAt,
      })
      .from(customers)
      .innerJoin(users, eq(customers.userId, users.id))
      .orderBy(desc(customers.totalSpentIdr));
    res.json({ customers: rows });
  } catch (error) {
    console.error('Admin customers error:', error);
    res.status(500).json({ error: 'Unable to load customers.' });
  }
});

adminRouter.get('/users', requireRoles('SUPER_ADMIN', 'ADMIN'), async (_req, res) => {
  try {
    const [allUsers, allRoles, allLinks] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(roles).orderBy(asc(roles.name)),
      db.select().from(userRoles),
    ]);
    const roleMap = new Map(allRoles.map((r) => [r.id, r.name]));
    const enriched = allUsers.map((u) => ({
      ...u,
      roles: allLinks.filter((l) => l.userId === u.id).map((l) => roleMap.get(l.roleId)).filter(Boolean),
    }));
    res.json({ users: enriched, roles: allRoles });
  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({ error: 'Unable to load users.' });
  }
});

adminRouter.post('/users/:id/roles', requireRoles('SUPER_ADMIN'), async (req: AuthRequest, res) => {
  const schema = z.object({
    roleName: z.enum([
      'SUPER_ADMIN',
      'ADMIN',
      'PRODUCT_MANAGER',
      'WAREHOUSE_STAFF',
      'FINANCE_STAFF',
      'CUSTOMER_SERVICE',
      'CUSTOMER',
    ]),
    action: z.enum(['ADD', 'REMOVE']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid role update request.' });
    return;
  }
  try {
    const [role] = await db.select().from(roles).where(eq(roles.name, parsed.data.roleName as RoleName)).limit(1);
    if (!role) {
      res.status(404).json({ error: 'Role not found.' });
      return;
    }
    if (parsed.data.action === 'ADD') {
      await db.insert(userRoles).values({ userId: req.params['id'], roleId: role.id }).onConflictDoNothing();
    } else {
      await db.delete(userRoles).where(and(eq(userRoles.userId, req.params['id']), eq(userRoles.roleId, role.id)));
    }
    await logAudit({
      actorUserId: req.authUser!.dbUserId,
      actorEmail: req.authUser!.email,
      action: `ROLE_${parsed.data.action}`,
      entityType: 'user',
      entityId: req.params['id'],
      details: { roleName: parsed.data.roleName },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Role update error:', error);
    res.status(500).json({ error: 'Unable to update user role.' });
  }
});

adminRouter.get('/audit-logs', requireRoles('ADMIN', 'FINANCE_STAFF'), async (_req, res) => {
  try {
    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(150);
    res.json({ logs });
  } catch (error) {
    console.error('Audit logs error:', error);
    res.status(500).json({ error: 'Unable to load audit logs.' });
  }
});

// ──────────────────────────────────────────────────────────────
// Financial & Operational Reports + Excel (.xlsx) Export
// ──────────────────────────────────────────────────────────────

adminRouter.get('/reports', requireRoles('ADMIN', 'FINANCE_STAFF', 'PRODUCT_MANAGER'), async (req, res) => {
  try {
    const reportType = String(req.query['type'] ?? 'orders');
    const [orderRows, itemRows, payRows, invRows, prodRows, cardRows] = await Promise.all([
      db.select().from(orders).orderBy(desc(orders.createdAt)),
      db.select().from(orderItems),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(inventory),
      db.select().from(products),
      db.select().from(pokemonCards),
    ]);

    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const cardMap = new Map(cardRows.map((c) => [c.productId, c]));

    let rows: Array<Record<string, unknown>> = [];
    if (reportType === 'payments') {
      rows = payRows.map((p) => ({
        Reference: p.referenceCode,
        Method: p.method,
        Status: p.status,
        Amount_IDR: p.amountIdr,
        Provider: p.qrisProvider || 'Bank Transfer',
        Verified_At: p.verifiedAt ? new Date(p.verifiedAt).toISOString() : '',
      }));
    } else if (reportType === 'inventory') {
      rows = invRows.map((i) => ({
        Product: prodMap.get(i.productId)?.title ?? '',
        Bin: i.locationBin,
        Available: i.quantityAvailable,
        Reserved: i.quantityReserved,
        Threshold: i.lowStockThreshold,
        Low_Stock: i.quantityAvailable <= i.lowStockThreshold ? 'YES' : 'NO',
      }));
    } else if (reportType === 'rarity') {
      const rarityTotals = new Map<string, { Rarity: string; Units: number; Revenue_IDR: number }>();
      for (const item of itemRows) {
        const rarity = item.raritySnapshot || cardMap.get(item.productId)?.rarity || 'Sealed / Accessories';
        const cur = rarityTotals.get(rarity) ?? { Rarity: rarity, Units: 0, Revenue_IDR: 0 };
        cur.Units += item.quantity;
        cur.Revenue_IDR += item.lineTotalIdr;
        rarityTotals.set(rarity, cur);
      }
      rows = Array.from(rarityTotals.values()).sort((a, b) => b.Revenue_IDR - a.Revenue_IDR);
    } else {
      rows = orderRows.map((o) => ({
        Order_Number: o.orderNumber,
        Status: o.status,
        Payment_Method: o.paymentMethod,
        Subtotal_IDR: o.subtotalIdr,
        Discount_IDR: o.discountIdr,
        Shipping_IDR: o.shippingFeeIdr,
        Unique_Code_IDR: o.uniqueCodeIdr,
        Total_IDR: o.totalIdr,
        Created_At: new Date(o.createdAt).toISOString(),
      }));
    }

    if (req.query['format'] === 'xlsx') {
      const safeRows = rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) {
          out[k] = typeof v === 'string' ? sanitizeCsvCell(v) : v;
        }
        return out;
      });
      const ws = XLSX.utils.json_to_sheet(safeRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, reportType.toUpperCase());
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="ironhead-tcg-${reportType}-report.xlsx"`);
      res.send(buf);
      return;
    }

    res.json({ type: reportType, rows, count: rows.length });
  } catch (error) {
    console.error('Report generation error:', error);
    res.status(500).json({ error: 'Unable to generate report.' });
  }
});

// Keep unused imports referenced cleanly
void inArray;
