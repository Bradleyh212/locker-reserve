import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { customerInventoryScope, inventoryWhere, prototypeBookingCredentials, prototypeInventoryInvite } from './inventory-visibility';
import { PublicLockersController } from './public-lockers.controller';
import { mapLocation } from './map-location';
import { LockersService } from './lockers.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisCacheService } from '../cache/redis-cache.service';

describe('locker map locations', () => {
  it('requires a complete finite pair and explicit publication choice', () => {
    expect(mapLocation({ latitude: 0, longitude: 180, mapPublished: true })).toEqual({ latitude: 0, longitude: 180, mapPublished: true });
    expect(mapLocation({ latitude: null, longitude: null, mapPublished: false })).toEqual({ latitude: null, longitude: null, mapPublished: false });
    for (const v of [null, {}, { latitude: 91, longitude: 0, mapPublished: false },
      { latitude: NaN, longitude: 0, mapPublished: true }, { latitude: 0, longitude: null, mapPublished: false },
      { latitude: null, longitude: null, mapPublished: true }, { latitude: '45', longitude: 0, mapPublished: true },
      { latitude: 0, longitude: 0, mapPublished: true, id: 'other' }]) {
      expect(() => mapLocation(v)).toThrow();
    }
  });
  it('discovers only active, explicitly published coordinates with a narrow projection', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new LockersService({ locker: { findMany } } as unknown as PrismaService, {} as RedisCacheService);
    await expect(service.discover()).resolves.toEqual([]);
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true, AND: inventoryWhere('public'), latitude: { not: null }, longitude: { not: null } },
      select: { id: true, code: true, displayName: true, location: true, latitude: true, longitude: true }, orderBy: { code: 'asc' },
    });
  });
  it('checks inventory visibility on a legacy cache hit and projects no coordinates', async () => {
    const cache = { get: jest.fn().mockResolvedValue(['busy']) };
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new LockersService({ locker: { findMany } } as unknown as PrismaService, cache as unknown as RedisCacheService);
    await expect(service.checkAvailability({ startTime: '2030-01-01T10:00:00Z', endTime: '2030-01-01T11:00:00Z' })).resolves.toEqual([]);
    expect(cache.get).toHaveBeenCalledWith(expect.stringContaining('availability:v3'));
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { isActive: true, AND: inventoryWhere('public'), id: { notIn: ['busy'] } },
    }));
    expect(findMany.mock.calls[0][0].select).not.toHaveProperty('latitude');
  });
});

it('reads authoritative availability for both free and taken lockers without Redis', async () => {
  const base = { location: 'fixture', isActive: true, createdAt: new Date(), updatedAt: new Date() };
  const free = { ...base, id: 'free', code: 'free', displayName: null };
  const taken = { ...base, id: 'taken', code: 'immutable', displayName: 'L-001' };
  const findMany = jest.fn().mockResolvedValue([
    { ...free, reservations: [] },
    { ...taken, reservations: [{ id: 'private-hold-id' }] },
  ]);
  const transaction = jest.fn((queries: Promise<unknown>[]) => Promise.all(queries));
  const service = new LockersService(
    { locker: { findMany }, $transaction: transaction } as unknown as PrismaService,
    {} as RedisCacheService,
  );
  const startTime = '2030-01-01T10:00:00Z', endTime = '2030-01-01T11:00:00Z';
  await expect(service.checkAvailability({ startTime, endTime }, 'public', true))
    .resolves.toEqual([{ ...free, available: true }, { ...taken, available: false }]);
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    select: expect.objectContaining({
      reservations: expect.objectContaining({
        where: expect.objectContaining({
          startTime: { lt: new Date(endTime) },
          endTime: { gt: new Date(startTime) },
          OR: [{ status: 'CONFIRMED' }, { status: 'HOLD', expiresAt: { gt: expect.any(Date) } }],
        }),
      }),
    }),
  }));
  expect(transaction).toHaveBeenCalledWith(expect.any(Array), { isolationLevel: 'RepeatableRead' });
});

it('negotiates version 2 even for empty inventory and preserves the legacy array', async () => {
  const checkAvailability = jest.fn().mockResolvedValue([]);
  const controller = new PublicLockersController({ checkAvailability } as unknown as LockersService,
    { prototype: jest.fn() } as never, { limitAccess: jest.fn() } as never);
  const query = { startTime: '2030-01-01T10:00:00Z', endTime: '2030-01-01T11:00:00Z' };
  const req = { secure: true } as Request;
  await expect(controller.checkAvailability(query, req, 'application/vnd.lockerreserve.availability.v2+json'))
    .resolves.toEqual({ version: 2, lockers: [] });
  expect(checkAvailability).toHaveBeenLastCalledWith(query, 'public', true);
  await expect(controller.checkAvailability({ ...query, ...{ includeUnavailable: 'true' } }, req)).resolves.toEqual([]);
  expect(checkAvailability).toHaveBeenLastCalledWith({ ...query, includeUnavailable: 'true' }, 'public', false);
});

it('requires a TLS request and an unexpired scoped staging invite', () => {
  const invite = 'A'.repeat(43);
  const env = process.env;
  process.env = { ...env, STAGING_CONFIG_FILE: 'fixture',
    STAGING_PROTOTYPE_INVITE_SHA256: createHash('sha256').update(invite).digest('hex'),
    STAGING_PROTOTYPE_INVITE_UNTIL: new Date(Date.now() + 60_000).toISOString() };
  try {
    expect(customerInventoryScope(false, invite)).toBe('public');
    expect(customerInventoryScope(true, 'B'.repeat(43))).toBe('public');
    expect(customerInventoryScope(true, invite)).toBe('prototype');
    process.env.STAGING_PROTOTYPE_INVITE_UNTIL = new Date(Date.now()).toISOString();
    expect(customerInventoryScope(true, invite)).toBe('public');
    delete process.env.STAGING_CONFIG_FILE;
    expect(customerInventoryScope(true, invite)).toBe('public');
  } finally { process.env = env; }
});

it('keeps the prototype invite distinct from the reservation owner proof', () => {
  const invite = 'B'.repeat(43), proof = 'A'.repeat(43);
  const bearer = `Bearer ${proof}`;
  expect(prototypeInventoryInvite(bearer)).toBeUndefined();
  expect(prototypeInventoryInvite(`LockerPrototype ${invite}`)).toBe(invite);
  expect(prototypeBookingCredentials(bearer)).toEqual({ owner: bearer });
  expect(prototypeBookingCredentials(`LockerPrototype ${proof}.${invite}`)).toEqual({ owner: bearer, invite });
});
