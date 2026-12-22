import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { customers, roles, userRoles, users } from '../db/schema.ts';

export type RoleName =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'PRODUCT_MANAGER'
  | 'WAREHOUSE_STAFF'
  | 'FINANCE_STAFF'
  | 'CUSTOMER_SERVICE'
  | 'CUSTOMER';

export interface AuthUserContext {
  dbUserId: string;
  customerId: string;
  uid: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  roles: RoleName[];
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  authUser?: AuthUserContext;
}

const DEFAULT_ADMIN_EMAILS = ['bapaknyaanin@gmail.com'];

function getBootstrapAdminEmails(): Set<string> {
  const envRaw = process.env['ADMIN_EMAILS'] ?? '';
  const fromEnv = envRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ADMIN_EMAILS, ...fromEnv]);
}

export async function syncUserFromToken(decoded: DecodedIdToken): Promise<AuthUserContext> {
  const email = (decoded.email ?? `${decoded.uid}@users.local`).toLowerCase();
  const displayName = decoded.name?.trim() || email.split('@')[0] || 'Collector';
  const emailVerified = Boolean(decoded.email_verified);

  const [upsertedUser] = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email,
      fullName: displayName,
      emailVerified,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        emailVerified,
        updatedAt: new Date(),
      },
    })
    .returning();

  const [customerRow] = await db
    .insert(customers)
    .values({
      userId: upsertedUser.id,
    })
    .onConflictDoNothing({ target: customers.userId })
    .returning();

  const resolvedCustomer =
    customerRow ??
    (
      await db
        .select()
        .from(customers)
        .where(eq(customers.userId, upsertedUser.id))
        .limit(1)
    )[0];

  // Ensure baseline roles exist
  let assigned = await db
    .select({ roleName: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, upsertedUser.id));

  const roleNames = new Set<string>(assigned.map((r) => r.roleName));
  const shouldBeSuperAdmin = getBootstrapAdminEmails().has(email);

  if (roleNames.size === 0 || (shouldBeSuperAdmin && !roleNames.has('SUPER_ADMIN'))) {
    const allRoles = await db.select().from(roles);
    const byName = new Map(allRoles.map((r) => [r.name, r.id]));

    if (!roleNames.has('CUSTOMER') && byName.has('CUSTOMER')) {
      await db
        .insert(userRoles)
        .values({ userId: upsertedUser.id, roleId: byName.get('CUSTOMER')! })
        .onConflictDoNothing();
      roleNames.add('CUSTOMER');
    }
    if (shouldBeSuperAdmin && !roleNames.has('SUPER_ADMIN') && byName.has('SUPER_ADMIN')) {
      await db
        .insert(userRoles)
        .values({ userId: upsertedUser.id, roleId: byName.get('SUPER_ADMIN')! })
        .onConflictDoNothing();
      roleNames.add('SUPER_ADMIN');
    }
  }

  return {
    dbUserId: upsertedUser.id,
    customerId: resolvedCustomer.id,
    uid: decoded.uid,
    email: upsertedUser.email,
    fullName: upsertedUser.fullName,
    emailVerified: upsertedUser.emailVerified,
    roles: Array.from(roleNames) as RoleName[],
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.authUser = await syncUserFromToken(decoded);
    next();
  } catch (error) {
    console.error('Authentication check failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.authUser = await syncUserFromToken(decoded);
  } catch {
    // Proceed unauthenticated for optional public routes
  }
  next();
};

export function requireRoles(...allowed: RoleName[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (
      req.authUser.roles.includes('SUPER_ADMIN') ||
      req.authUser.roles.some((r) => allowed.includes(r))
    ) {
      next();
      return;
    }
    res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
  };
}

export function isStaff(authUser?: AuthUserContext): boolean {
  if (!authUser) return false;
  return authUser.roles.some((r) => r !== 'CUSTOMER');
}
