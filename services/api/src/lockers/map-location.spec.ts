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
      where: { isActive: true, mapPublished: true, latitude: { not: null }, longitude: { not: null } },
      select: { id: true, code: true, displayName: true, location: true, latitude: true, longitude: true }, orderBy: { code: 'asc' },
    });
  });
  it('never returns unpublished coordinates from the old availability cache', async () => {
    const row = { id: 'id', code: 'code', location: 'location', isActive: true, createdAt: new Date(), updatedAt: new Date() };
    const cache = { get: jest.fn().mockResolvedValue([{ ...row, latitude: 1, longitude: 2, mapPublished: false }]) };
    const service = new LockersService({} as PrismaService, cache as unknown as RedisCacheService);
    await expect(service.checkAvailability({ startTime: '2030-01-01T10:00:00Z', endTime: '2030-01-01T11:00:00Z' })).resolves.toEqual([row]);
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
  await expect(service.checkAvailability({ startTime, endTime, includeUnavailable: 'true' }))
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
  const controller = new PublicLockersController({ checkAvailability } as unknown as LockersService);
  const query = { startTime: '2030-01-01T10:00:00Z', endTime: '2030-01-01T11:00:00Z' };
  await expect(controller.checkAvailability(query, 'application/vnd.lockerreserve.availability.v2+json'))
    .resolves.toEqual({ version: 2, lockers: [] });
  expect(checkAvailability).toHaveBeenLastCalledWith({ ...query, includeUnavailable: 'true' });
  await expect(controller.checkAvailability(query)).resolves.toEqual([]);
  expect(checkAvailability).toHaveBeenLastCalledWith(query);
});
