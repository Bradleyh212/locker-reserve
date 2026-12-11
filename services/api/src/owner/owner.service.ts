import { Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { digest, issueToken } from '../customer/access-policy';
import { PrismaService } from '../prisma/prisma.service';
import { ownerAccountId, type OwnerAccess } from './owner-policy';

const ACCESS_MS = 15 * 60_000;
const invalid = () => new UnauthorizedException('Owner sign-in required');
const emptyHash = Buffer.alloc(32);

function secret(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value))
    throw invalid();
  return digest(value);
}

function issue(now: number, refreshToken = issueToken()) {
  const accessToken = issueToken();
  const accessExpiresAt = new Date(now + ACCESS_MS);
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
      refreshExpiresAt: null,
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

  async renew(token: unknown, replacement: unknown) {
    const refreshHash = secret(token);
    const nextHash = secret(replacement);
    if (refreshHash === nextHash) throw invalid();
    return this.db.$transaction(async (tx) => {
      // The phone saves the successor before sending. If the response was lost,
      // presenting that already-current successor can recover a fresh access token.
      const previous = await tx.ownerSession.findUnique({
        where: { refreshHash },
      });
      const session =
        previous ??
        (await tx.ownerSession.findUnique({
          where: { refreshHash: nextHash },
        }));
      const now = Date.now();
      if (
        !session ||
        session.revokedAt ||
        (session.refreshExpiresAt && session.refreshExpiresAt.getTime() <= now)
      )
        throw invalid();
      const tokens = issue(now, replacement as string);
      const changed = await tx.ownerSession.updateMany({
        where: {
          id: session.id,
          refreshHash: session.refreshHash,
          revokedAt: null,
          OR: [
            { refreshExpiresAt: null },
            { refreshExpiresAt: { gt: new Date(now) } },
          ],
          account: { is: { disabledAt: null } },
        },
        data: tokens.data,
      });
      if (changed.count !== 1) throw invalid();
      return tokens.response;
    });
  }

  async logout(token: unknown, pending?: unknown) {
    const hashes = [secret(token)];
    if (pending !== undefined) hashes.push(secret(pending));
    await this.db.ownerSession.updateMany({
      where: { refreshHash: { in: hashes }, revokedAt: null },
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
