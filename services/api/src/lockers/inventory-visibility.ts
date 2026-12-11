import { createHash, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { physicalPilotLockerId } from '../customer/access-policy';

export type InventoryScope = 'public' | 'prototype' | 'admin';

export function prototypeInventoryInvite(authorization?: string) {
  return /^LockerPrototype ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '')?.[1];
}

export function prototypeBookingCredentials(authorization?: string) {
  const scoped = /^LockerPrototype ([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '');
  return scoped ? { owner: `Bearer ${scoped[1]}`, invite: scoped[2] } : { owner: authorization };
}

export function prototypeInviteRemaining() {
  return Math.max(0, Date.parse(process.env.STAGING_PROTOTYPE_INVITE_UNTIL ?? '') - Date.now());
}

export function customerInventoryScope(secure: boolean, invite?: string): InventoryScope {
  const { STAGING_CONFIG_FILE, STAGING_PROTOTYPE_INVITE_SHA256: hash } = process.env;
  if (!secure || !STAGING_CONFIG_FILE || !hash || !/^[a-f0-9]{64}$/.test(hash) ||
      !(prototypeInviteRemaining() > 0) ||
      !invite || !/^[A-Za-z0-9_-]{43}$/.test(invite)) return 'public';

  return timingSafeEqual(createHash('sha256').update(invite).digest(), Buffer.from(hash, 'hex'))
    ? 'prototype' : 'public';
}

const verificationCodes = ['TEST', 'VERIFY', 'VERIFICATION', 'STAGING', 'SIM', 'PAYMENT-VERIFICATION',
  'PAYMENT_VERIFICATION', 'PAYMENT VERIFICATION'];

const published: Prisma.LockerWhereInput = {
  mapPublished: true,
  NOT: [{ id: physicalPilotLockerId }, {
    OR: verificationCodes.flatMap(code => [
      { code: { equals: code, mode: 'insensitive' } },
      ...['-', '_', ' '].map(separator => ({ code: { startsWith: code + separator, mode: 'insensitive' as const } })),
    ]),
  }],
};

export function inventoryWhere(scope: InventoryScope): Prisma.LockerWhereInput {
  if (scope === 'admin') return {};
  if (scope === 'prototype') return { OR: [published, { id: physicalPilotLockerId }] };
  return published;
}
