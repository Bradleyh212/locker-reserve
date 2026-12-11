import { Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { digest, issueToken } from '../customer/access-policy';
import { PrismaService } from '../prisma/prisma.service';
import { ownerAccountId, type OwnerAccess } from './owner-policy';

const ACCESS_MS = 15 * 60_000;
const SESSION_MS = 30 * 24 * 60 * 60_000;
const invalid = () => new UnauthorizedException('Owner sign-in required');
const emptyHash = Buffer.alloc(32);

function secret(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value))
    throw invalid();
  return digest(value);
}

function issue(now: number, sessionDeadline = now + SESSION_MS) {
  const accessToken = issueToken();
  const refreshToken = issueToken();
  const accessExpiresAt = new Date(Math.min(now + ACCESS_MS, sessionDeadline));
  const refreshExpiresAt = new Date(sessionDeadline);
  return {
    response: {
      accessToken,
      refreshToken,
      sessionMs: accessExpiresAt.getTime() - now,
    },
    data: {
      accessHash: digest(accessToken),
      refreshHash: digest(refreshToken),
      accessExpiresAt,
      refreshExpiresAt,
    },
  };
}

@Injectable()
export class OwnerService {
  constructor(private readonly db: PrismaService) {}

  async login(credential: unknown) {
    const hash = secret(credential);
    return this.db.$transaction(async (tx) => {
      // Serialize enrollment, credential replacement and login.
      await tx.$queryRaw`SELECT id FROM "OwnerAccount" WHERE id = ${ownerAccountId} FOR SHARE`;
      const account = await tx.ownerAccount.findUnique({
        where: { id: ownerAccountId },
      });
      const valid = timingSafeEqual(
        Buffer.from(hash, 'hex'),
        account ? Buffer.from(account.credentialHash, 'hex') : emptyHash,
      );
      if (!account || account.disabledAt || !valid) throw invalid();
      const tokens = issue(Date.now());
      await tx.ownerSession.create({
        data: { accountId: account.id, ...tokens.data },
      });
      return tokens.response;
    });
  }

  async renew(token: unknown) {
    const refreshHash = secret(token);
    return this.db.$transaction(async (tx) => {
      // Compare the old credential again in the update. Only one rotation wins.
      const now = Date.now();
      const session = await tx.ownerSession.findUnique({
        where: { refreshHash },
      });
      if (
        !session ||
        session.revokedAt ||
        session.refreshExpiresAt.getTime() <= now
      )
        throw invalid();
      const tokens = issue(now, session.refreshExpiresAt.getTime());
      const changed = await tx.ownerSession.updateMany({
        where: {
          id: session.id,
          refreshHash,
          revokedAt: null,
          refreshExpiresAt: { gt: new Date(now) },
          account: { is: { disabledAt: null } },
        },
        data: tokens.data,
      });
      if (changed.count !== 1) throw invalid();
      return tokens.response;
    });
  }

  async logout(token: unknown) {
    const refreshHash = secret(token);
    await this.db.ownerSession.updateMany({
      where: { refreshHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async prototype(token?: string): Promise<OwnerAccess | undefined> {
    if (token === undefined) return;
    const accessHash = secret(token);
    const session = await this.db.ownerSession.findUnique({
      where: { accessHash },
      include: { account: true },
    });
    if (
      !session ||
      session.revokedAt ||
      session.account.disabledAt ||
      session.accessExpiresAt.getTime() <= Date.now()
    )
      throw invalid();
    if (!session.account.prototypeEnabledAt) return;
    return {
      sessionId: session.id,
      policyVersion: session.account.policyVersion,
      accessExpiresAt: session.accessExpiresAt,
    };
  }
}
