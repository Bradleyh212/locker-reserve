import type { Prisma } from '@prisma/client';

export const ownerAccountId = 'prototype-owner';
// Reuse the reverse proxy's redacted Authorization header. The second token
// is the reservation receipt on routes that require both proofs.
export function ownerAuthorization(header?: string) {
  const tokens =
    /^LockerOwner ([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{43}))?$/.exec(
      header ?? '',
    );
  return tokens
    ? {
        token: tokens[1],
        receipt: tokens[2] ? `Bearer ${tokens[2]}` : undefined,
      }
    : undefined;
}

export type OwnerAccess = {
  sessionId: string;
  policyVersion: number;
  accessExpiresAt: Date;
};

export function ownerActuationConfigured() {
  return (
    process.env.DEVICE_MAX_PULSE_MS === '5000' &&
    process.env.OTA_ENABLED === 'false'
  );
}

// When a command is involved, call after locking the device.
// All operator mutations acquire the account lock before touching sessions.
export async function lockOwnerAccess(
  tx: Prisma.TransactionClient,
  sessionId: string,
  policyVersion: number,
) {
  const [account] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "OwnerAccount"
     WHERE id = ${ownerAccountId} AND "disabledAt" IS NULL
       AND "prototypeEnabledAt" IS NOT NULL AND "policyVersion" = ${policyVersion}
     FOR SHARE
  `;
  if (!account) return;
  const [session] = await tx.$queryRaw<{ accessExpiresAt: Date }[]>`
    SELECT s."accessExpiresAt"
      FROM "OwnerSession" s
     WHERE s.id = ${sessionId} AND s."accountId" = ${ownerAccountId} AND s."revokedAt" IS NULL
     FOR SHARE
  `;
  return session && session.accessExpiresAt.getTime() > Date.now()
    ? session
    : undefined;
}
