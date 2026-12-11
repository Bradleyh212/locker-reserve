import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';

export const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const issueToken = () => randomBytes(32).toString('base64url');

export function bearerHash(header?: string) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header ?? '');
  if (!match)
    throw new UnauthorizedException('Reservation credential required');
  return digest(match[1]);
}

export function reservationAmount(r: { startTime: Date; endTime: Date }) {
  return Math.max(
    1,
    Math.round(((r.endTime.getTime() - r.startTime.getTime()) / 3600000) * 500),
  );
}
export function creationKey(value?: string) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value ?? '',
    )
  )
    throw new BadRequestException('Idempotency-Key must be a UUID v4');
  return value!.toLowerCase();
}

export function eligible(
  r: {
    status: string;
    startTime: Date;
    endTime: Date;
    access: {
      paymentIntentId: string | null;
      paidAt: Date | null;
      revokedAt: Date | null;
      paymentState: string;
    } | null;
  },
  now: number,
) {
  return (
    r.status === 'CONFIRMED' &&
    !!r.access?.paymentIntentId &&
    !!r.access.paidAt &&
    !r.access.revokedAt &&
    r.access.paymentState === 'SUCCEEDED' &&
    r.startTime.getTime() <= now &&
    now < r.endTime.getTime()
  );
}
export function customerStatus(c: {
  id: string;
  issuedAt: Date;
  expiresAt: Date;
  deliveredAt: Date | null;
  completedAt: Date | null;
  result: string | null;
  reconciliation?: unknown;
}) {
  return {
    commandId: c.id,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    deliveredAt: c.deliveredAt,
    completedAt: c.completedAt,
    acknowledged: !!c.reconciliation,
    status:
      c.result === 'UNKNOWN' ||
      (!c.result && c.expiresAt.getTime() <= Date.now())
        ? 'OUTCOME_UNKNOWN'
        : (c.result ?? (c.deliveredAt ? 'DELIVERY_ATTEMPTED' : 'PENDING')),
  };
}

// This is the provisioned Locker.id. Operator-editable names and codes confer no access.
export const physicalPilotLockerId = '518cf2f3-c0db-46b0-8138-f579f76aac3c';

export function customerPulseAllowed(lockerId: string, pulseMs: number, now = Date.now()) {
  const env = process.env;
  if (env.CUSTOMER_UNLOCK_PULSE_MS !== String(pulseMs) || pulseMs <= 0) return false;
  if (pulseMs < 5000)
    return lockerId !== physicalPilotLockerId && env.NODE_ENV !== 'production' && !env.STAGING_CONFIG_FILE &&
      !env.CUSTOMER_PILOT_LOCKER_ID && !env.CUSTOMER_PILOT_UNTIL_MS;
  const until = Number(env.CUSTOMER_PILOT_UNTIL_MS);
  return pulseMs === 5000 && env.DEVICE_MAX_PULSE_MS === '5000' &&
    env.OTA_ENABLED === 'false' && env.OTA_WINDOW_CONTROL === 'false' &&
    env.CUSTOMER_PILOT_LOCKER_ID === physicalPilotLockerId && lockerId === physicalPilotLockerId &&
    Number.isSafeInteger(until) && now + pulseMs < until && until <= now + 600000;
}
