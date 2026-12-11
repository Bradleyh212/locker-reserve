import { digest } from '../customer/access-policy';
import type { PrismaService } from '../prisma/prisma.service';
import { ownerAccountId } from './owner-policy';
import { OwnerService } from './owner.service';

const credential = 'a'.repeat(43);

describe('mobile owner sessions', () => {
  const db = {
    ownerAccount: { findUnique: jest.fn() },
    ownerSession: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  const service = new OwnerService(db as unknown as PrismaService);
  const now = Date.parse('2032-01-01T00:00:00Z');
  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now });
    db.$transaction.mockImplementation((fn) => fn(db));
  });
  afterEach(() => jest.useRealTimers());

  it('issues independent hashed credentials only for a provisioned identity', async () => {
    await expect(service.login(credential)).rejects.toMatchObject({
      status: 401,
    });
    db.ownerAccount.findUnique.mockResolvedValue({
      id: ownerAccountId,
      credentialHash: digest(credential),
    });
    const tokens = await service.login(credential);
    expect(tokens.accessToken).not.toBe(tokens.refreshToken);
    expect(db.ownerSession.create).toHaveBeenCalledWith({
      data: {
        accountId: ownerAccountId,
        accessHash: digest(tokens.accessToken),
        refreshHash: digest(tokens.refreshToken),
        accessExpiresAt: new Date(now + 900000),
        refreshExpiresAt: new Date(now + 30 * 86400000),
      },
    });
  });

  it('rotates atomically with a fixed deadline and rejects a concurrent or expired refresh', async () => {
    const refreshHash = digest(credential);
    const deadline = new Date(now + 1000);
    db.ownerSession.findUnique.mockResolvedValue({
      id: 'session',
      refreshExpiresAt: deadline,
    });
    db.ownerSession.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    expect((await service.renew(credential)).sessionMs).toBe(1000);
    expect(db.ownerSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'session',
          refreshHash,
          revokedAt: null,
        }),
        data: expect.objectContaining({
          accessExpiresAt: deadline,
          refreshExpiresAt: deadline,
        }),
      }),
    );
    await expect(service.renew(credential)).rejects.toMatchObject({
      status: 401,
    });
    jest.setSystemTime(deadline);
    await expect(service.renew(credential)).rejects.toMatchObject({
      status: 401,
    });
    expect(db.ownerSession.updateMany).toHaveBeenCalledTimes(2);
  });

  it('separates an authenticated session from a disabled or revoked prototype grant', async () => {
    const account = {
      disabledAt: null,
      prototypeEnabledAt: null as Date | null,
      policyVersion: 2,
    };
    const session = {
      id: 'session',
      accessExpiresAt: new Date(now + 1),
      revokedAt: null as Date | null,
      account,
    };
    db.ownerSession.findUnique.mockResolvedValue(session);
    await expect(service.prototype(credential)).resolves.toBeUndefined();
    account.prototypeEnabledAt = new Date(now);
    await expect(service.prototype(credential)).resolves.toMatchObject({
      sessionId: 'session',
      policyVersion: 2,
    });
    jest.setSystemTime(now + 1);
    await expect(service.prototype(credential)).rejects.toMatchObject({
      status: 401,
    });
    jest.setSystemTime(now);
    session.revokedAt = new Date(now);
    await expect(service.prototype(credential)).rejects.toMatchObject({
      status: 401,
    });
  });
});
