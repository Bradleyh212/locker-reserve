import { DevicesService } from './devices.service';
import { createHash } from 'crypto';

describe('device command boundaries', () => {
  let db: any, service: DevicesService;
  beforeEach(() => {
    db = {
      lockerDevice: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      deviceCommand: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $queryRaw: jest.fn(),
    };
    db.$transaction = async (fn: any) => fn(db);
    service = new DevicesService(db, {
      authenticationFailure: jest.fn(),
      event: jest.fn(),
      heartbeat: jest.fn().mockResolvedValue(true),
    } as any);
    process.env.DEVICE_MAX_PULSE_MS = '200';
  });
  afterEach(() => delete process.env.DEVICE_MAX_PULSE_MS);
  function ready() {
    db.lockerDevice.findUnique.mockResolvedValue({
      id: 'd',
      lockerId: 'l',
      enabled: true,
      actuationEnabled: true,
      maxPulseMs: 200,
      lastSeen: new Date(),
      outputState: 'INACTIVE',
      doorState: 'CLOSED',
      locker: { isActive: true },
      _count: { commands: 0 },
      commandReconciliations: [],
    });
  }
  it('requires the scoped, unexpired pilot at both enqueue and delivery', async () => {
    const lockerId = '518cf2f3-c0db-46b0-8138-f579f76aac3c';
    const now = Date.now();
    const config = {
      CUSTOMER_UNLOCK_PULSE_MS: '5000', DEVICE_MAX_PULSE_MS: '5000',
      OTA_ENABLED: 'false', OTA_WINDOW_CONTROL: 'false',
      CUSTOMER_PILOT_LOCKER_ID: lockerId, CUSTOMER_PILOT_UNTIL_MS: String(now + 60000),
    };
    const prior = Object.fromEntries(Object.keys(config).map(key => [key, process.env[key]]));
    Object.assign(process.env, config);
    try {
      ready();
      const device = await db.lockerDevice.findUnique();
      Object.assign(device, { lockerId, maxPulseMs: 5000, doorObservedAt: new Date(now), outputObservedAt: new Date(now) });
      db.deviceCommandReconciliation = { findFirst: jest.fn().mockResolvedValue(null) };
      db.$queryRaw.mockResolvedValue([{ clear: true }]);
      const scope = { lockerId, reservationId: 'owner', endTime: new Date(now + 60000) };
      const pulse = { pulseMs: 5000, reason: 'Synthetic supervised test' };
      await expect(service.checkPulse(db, 'd', pulse, scope)).resolves.toMatchObject({ lockerId });
      db.deviceCommand.findFirst.mockResolvedValue({ id: 'command', lockerId, deviceId: 'd',
        reservationId: 'owner', pulseMs: 5000, issuedAt: new Date(now), expiresAt: new Date(now + 10000) });
      db.deviceCommand.count.mockImplementation(async ({ where }: any) => where.reservationId ? 1 : 0);
      await expect(service.next('d')).resolves.toMatchObject({ pulseMs: 5000 });
      for (const overrides of [{ CUSTOMER_UNLOCK_PULSE_MS: '0' }, { CUSTOMER_PILOT_LOCKER_ID: 'L-001' },
        { CUSTOMER_PILOT_UNTIL_MS: String(now) }, { OTA_ENABLED: 'true' }, { OTA_WINDOW_CONTROL: 'true' }]) {
        Object.assign(process.env, config, overrides);
        await expect(service.checkPulse(db, 'd', pulse, scope)).rejects.toThrow();
        await expect(service.next('d')).resolves.toBeNull();
      }
      Object.assign(process.env, config);
      db.$queryRaw.mockResolvedValue([{ clear: false }]);
      await expect(service.checkPulse(db, 'd', pulse, scope)).rejects.toThrow(/OTA/);
      await expect(service.next('d')).resolves.toBeNull();
    } finally {
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  it('defaults to an exact five-second customer cooldown from completion and preserves the explicit fallback', async () => {
    jest.useFakeTimers();
    const start = Date.now();
    const lockerId = '518cf2f3-c0db-46b0-8138-f579f76aac3c';
    const env = jest.replaceProperty(process, 'env', {
      ...process.env, NODE_ENV: 'production', CUSTOMER_UNLOCK_PULSE_MS: '5000',
      DEVICE_MAX_PULSE_MS: '5000', OTA_ENABLED: 'false', OTA_WINDOW_CONTROL: 'false',
      CUSTOMER_PILOT_LOCKER_ID: lockerId, CUSTOMER_PILOT_UNTIL_MS: String(start + 60000),
      ADMIN_UNLOCK_COOLDOWN_MS: '5000', CUSTOMER_UNLOCK_COOLDOWN_MS: '30000',
    });
    try {
      db.deviceCommandReconciliation = { findFirst: jest.fn().mockResolvedValue(null) };
      db.$queryRaw.mockResolvedValue([{ clear: true }]);
      const scope = { lockerId, reservationId: 'fixture', endTime: new Date(start + 60000) };
      const check = async () => {
        ready();
        Object.assign(await db.lockerDevice.findUnique(), {
          lockerId, maxPulseMs: 5000, doorObservedAt: new Date(), outputObservedAt: new Date(),
        });
        return service.checkPulse(db, 'd', { pulseMs: 5000, reason: 'Fixture' }, scope);
      };
      db.deviceCommand.findFirst.mockResolvedValue({
        issuedAt: new Date(start - 6000), completedAt: new Date(start), result: 'OUTPUT_PULSE_COMPLETED',
      });
      jest.setSystemTime(start + 4999);
      await expect(check()).rejects.toMatchObject({ response: { retryAt: new Date(start + 24000) } });
      delete process.env.CUSTOMER_UNLOCK_COOLDOWN_MS;
      await expect(check()).rejects.toMatchObject({ response: { retryAt: new Date(start + 5000) } });
      jest.setSystemTime(start + 5000);
      await expect(check()).resolves.toMatchObject({ lockerId });
      db.deviceCommand.count.mockResolvedValue(1);
      await expect(check()).rejects.toThrow(/unresolved/);
    } finally {
      env.restore();
      jest.useRealTimers();
    }
  });

  it('reports server limits and unresolved commands to the dashboard', async () => {
    ready();
    const device = await db.lockerDevice.findUnique();
    device.commands = [];
    device.maxPulseMs = 500;
    db.lockerDevice.findMany.mockResolvedValue([device]);
    expect((await service.list())[0].unlock).toMatchObject({
      allowed: true,
      maxPulseMs: 200,
    });
    delete process.env.DEVICE_MAX_PULSE_MS;
    expect((await service.list())[0].unlock.allowed).toBe(false);
    process.env.DEVICE_MAX_PULSE_MS = '200';
    device.commands = [
      { issuedAt: new Date(0), expiresAt: new Date(1), result: null },
    ];
    device._count.commands = 1;
    const result = (await service.list())[0];
    expect(result.unlock.allowed).toBe(false);
    expect(result.commands[0].status).toBe('EXPIRED_UNKNOWN');
    device._count.commands = 0;
    device.commands = [
      {
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 10000),
        result: 'OUTPUT_PULSE_COMPLETED',
      },
    ];
    expect((await service.list())[0].unlock.blockedReason).toBe(
      'Waiting for cooldown',
    );
  });
  it.each(['OPEN', 'UNKNOWN'])(
    'blocks %s at enqueue, delivery and dashboard',
    async (doorState) => {
      ready();
      const d = await db.lockerDevice.findUnique();
      d.doorState = doorState;
      d.commands = [];
      db.lockerDevice.findMany.mockResolvedValue([d]);
      expect((await service.list())[0].unlock.allowed).toBe(false);
      await expect(
        service.enqueue('d', { pulseMs: 100, reason: 'test' }, 'admin'),
      ).rejects.toThrow();
      expect(await service.next('d')).toBeNull();
      expect(db.deviceCommand.create).not.toHaveBeenCalled();
    },
  );
  it('does not deliver queued commands after heartbeat becomes stale', async () => {
    ready();
    const d = await db.lockerDevice.findUnique();
    d.lastSeen = new Date(Date.now() - 15001);
    expect(await service.next('d')).toBeNull();
    expect(db.deviceCommand.findFirst).not.toHaveBeenCalled();
  });
  it('accepts 5000 but refuses 5001 and an oversized server configuration', async () => {
    ready();
    const d = await db.lockerDevice.findUnique();
    d.maxPulseMs = 5000;
    process.env.DEVICE_MAX_PULSE_MS = '5000';
    db.deviceCommand.create.mockImplementation(async ({ data }: any) => ({
      id: 'c',
      ...data,
    }));
    await expect(
      service.enqueue('d', { pulseMs: 5000, reason: 'boundary test' }, 'admin'),
    ).resolves.toMatchObject({ status: 'QUEUED' });
    await expect(
      service.enqueue('d', { pulseMs: 5001, reason: 'boundary test' }, 'admin'),
    ).rejects.toThrow();
    await expect(
      service.heartbeat('d', {
        doorState: 'CLOSED',
        outputState: 'INACTIVE',
        firmwareVersion: 'test',
        actuationEnabled: true,
        maxPulseMs: 5001,
      }),
    ).rejects.toThrow();
    process.env.DEVICE_MAX_PULSE_MS = '5001';
    await expect(
      service.enqueue('d', { pulseMs: 5000, reason: 'boundary test' }, 'admin'),
    ).rejects.toThrow();
  });
  it('revalidates stored pulse bounds at delivery, independently of enqueue', async () => {
    ready();
    const d = await db.lockerDevice.findUnique();
    d.maxPulseMs = 5000;
    process.env.DEVICE_MAX_PULSE_MS = '5000';
    const command = { id: 'c', lockerId: 'l', pulseMs: 5000 };
    db.deviceCommand.findFirst.mockResolvedValue(command);
    expect(await service.next('d')).toMatchObject({ pulseMs: 5000 });
    for (const pulseMs of [5001, 0, -1, 1.5]) {
      command.pulseMs = pulseMs;
      expect(await service.next('d')).toBeNull();
    }
    command.pulseMs = 5000;
    d.maxPulseMs = 200;
    expect(await service.next('d')).toBeNull();
    d.maxPulseMs = 5000;
    process.env.DEVICE_MAX_PULSE_MS = '200';
    expect(await service.next('d')).toBeNull();
  });
  it('rejects missing and revoked device credentials', async () => {
    await expect(service.authenticate()).rejects.toThrow();
    db.lockerDevice.findUnique.mockResolvedValue({ enabled: false });
    await expect(service.authenticate('Bearer secret')).rejects.toThrow();
    expect(db.lockerDevice.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: createHash('sha256').update('secret').digest('hex') },
    });
  });
  it('rejects invalid heartbeat instead of inventing door state', async () => {
    await expect(
      service.heartbeat('d', { doorState: 'LOCKED' }),
    ).rejects.toThrow();
    expect(db.lockerDevice.update).not.toHaveBeenCalled();
  });
  it('requires explicit operator pulse configuration', async () => {
    delete process.env.DEVICE_MAX_PULSE_MS;
    await expect(
      service.enqueue('d', { pulseMs: 100, reason: 'bench' }, 'admin'),
    ).rejects.toThrow();
  });
  it('rejects excessive pulse and offline device', async () => {
    await expect(
      service.enqueue('d', { pulseMs: 201, reason: 'bench' }, 'admin'),
    ).rejects.toThrow();
    ready();
    const d = await db.lockerDevice.findUnique();
    d.lastSeen = new Date(0);
    await expect(
      service.enqueue('d', { pulseMs: 100, reason: 'bench' }, 'admin'),
    ).rejects.toThrow();
  });
  it.each([false, true])('enforces the exact legacy cooldown deadline (short bench mode=%s)', async (short) => {
    jest.useFakeTimers();
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      DEVICE_BENCH_SHORT_COOLDOWN: short ? '1' : '0',
    });
    delete process.env.ADMIN_UNLOCK_COOLDOWN_MS;
    try {
      const command = {
        issuedAt: new Date(Date.now() - 5000),
        completedAt: new Date(),
        result: 'OUTPUT_PULSE_COMPLETED',
      };
      const deadline = short
        ? command.completedAt.getTime() + 5000
        : command.issuedAt.getTime() + 30000;
      jest.setSystemTime(deadline - 1);
      ready();
      const device = await db.lockerDevice.findUnique();
      db.lockerDevice.findMany.mockResolvedValue([{ ...device, commands: [command] }]);
      db.deviceCommand.findFirst.mockResolvedValue(command);
      db.deviceCommand.create.mockResolvedValue({ id: 'c' });
      const enqueue = () => service.enqueue('d', { pulseMs: 100, reason: 'bench' }, 'admin');
      expect((await service.list())[0].unlock.allowed).toBe(false);
      await expect(enqueue()).rejects.toMatchObject({
        response: { code: 'COOLDOWN', retryAt: new Date(deadline) },
      });
      expect(db.deviceCommand.create).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect((await service.list())[0].unlock.allowed).toBe(true);
      await expect(enqueue()).resolves.toMatchObject({ status: 'QUEUED' });
      expect(db.deviceCommand.create).toHaveBeenCalledTimes(1);
    } finally {
      env.restore();
      jest.useRealTimers();
    }
  });
  it.each([true, false])(
    'enforces the staging deadline on the server (completion recorded: %s)',
    async (completed) => {
      jest.useFakeTimers();
      const previous = process.env.ADMIN_UNLOCK_COOLDOWN_MS;
      process.env.ADMIN_UNLOCK_COOLDOWN_MS = '5000';
      try {
        ready();
        const start = Date.now();
        const command = {
          issuedAt: new Date(completed ? start - 10000 : start),
          completedAt: completed ? new Date(start) : null,
          result: 'OUTPUT_PULSE_COMPLETED',
        };
        const device = await db.lockerDevice.findUnique();
        db.lockerDevice.findMany.mockResolvedValue([
          { ...device, commands: [command] },
        ]);
        db.deviceCommand.findFirst.mockResolvedValue(command);
        db.deviceCommand.create.mockResolvedValue({ id: 'c' });
        const enqueue = () =>
          service.enqueue('d', { pulseMs: 100, reason: 'test' }, 'admin');
        jest.advanceTimersByTime(4999);
        const deadline = new Date(start + 5000);
        expect((await service.list())[0].unlock).toMatchObject({
          allowed: false,
          cooldownUntil: deadline,
        });
        await expect(enqueue()).rejects.toMatchObject({
          response: { code: 'COOLDOWN', retryAt: deadline },
        });
        expect(db.deviceCommand.create).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect((await service.list())[0].unlock).toMatchObject({
          allowed: true,
          cooldownUntil: null,
        });
        await expect(enqueue()).resolves.toMatchObject({ status: 'QUEUED' });
        expect(db.deviceCommand.create).toHaveBeenCalledTimes(1);
      } finally {
        if (previous === undefined) delete process.env.ADMIN_UNLOCK_COOLDOWN_MS;
        else process.env.ADMIN_UNLOCK_COOLDOWN_MS = previous;
        jest.useRealTimers();
      }
    },
  );
  it('blocks unresolved commands even after their expiry', async () => {
    ready();
    db.deviceCommand.count.mockResolvedValue(1);
    db.deviceCommand.findFirst.mockResolvedValue({
      issuedAt: new Date(0),
      result: null,
    });
    await expect(
      service.enqueue('d', { pulseMs: 100, reason: 'bench' }, 'admin'),
    ).rejects.toThrow();
    expect(db.deviceCommand.create).not.toHaveBeenCalled();
  });
  it('records actor, reason and bounded expiry under a device row lock', async () => {
    ready();
    db.deviceCommand.create.mockImplementation(async ({ data }: any) => ({
      id: 'c',
      ...data,
    }));
    const b = await service.enqueue(
      'd',
      { pulseMs: 100, reason: 'bench test' },
      'admin@example.com',
    );
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(db.deviceCommand.create.mock.calls[0][0].data).toMatchObject({
      requestedBy: 'admin@example.com',
      reason: 'bench test',
      pulseMs: 100,
      deviceId: 'd',
    });
    expect(b.status).toBe('QUEUED');
    expect(b.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10000);
  });
  it('does not deliver after deactivation', async () => {
    ready();
    const d = await db.lockerDevice.findUnique();
    d.locker.isActive = false;
    expect(await service.next('d')).toBeNull();
    expect(db.deviceCommand.findFirst).not.toHaveBeenCalled();
  });
  it('accepts identical duplicate results but rejects conflicts and other devices', async () => {
    db.deviceCommand.findUnique.mockResolvedValue({
      deviceId: 'd',
      result: 'OUTPUT_PULSE_COMPLETED',
      resultReason: 'DONE',
    });
    await expect(
      service.result('d', 'c', {
        result: 'OUTPUT_PULSE_COMPLETED',
        reason: 'DONE',
      }),
    ).resolves.toEqual({ accepted: true });
    await expect(
      service.result('d', 'c', { result: 'FAILED', reason: 'DONE' }),
    ).rejects.toThrow();
    await expect(
      service.result('other', 'c', {
        result: 'OUTPUT_PULSE_COMPLETED',
        reason: 'DONE',
      }),
    ).rejects.toThrow();
  });
  it('rechecks observation freshness after waiting for the device lock', async () => {
    jest.useFakeTimers();
    try {
      ready();
      const observedAtMs = Date.now() - 14000;
      db.$queryRaw.mockImplementation(async () => {
        jest.advanceTimersByTime(1001);
      });
      await expect(
        service.heartbeat('d', {
          observedAtMs,
          doorState: 'CLOSED',
          outputState: 'INACTIVE',
          firmwareVersion: 'test',
          actuationEnabled: true,
          maxPulseMs: 200,
        }),
      ).rejects.toThrow('Door observation timestamp outside freshness window');
      expect(db.lockerDevice.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
