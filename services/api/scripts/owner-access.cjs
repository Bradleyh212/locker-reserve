// Run inside the reviewed API image through runtime-config.cjs. The database
// records the authorization state and only a hash of the enrollment credential.
const { PrismaClient } = require('@prisma/client');
const { readFileSync } = require('node:fs');

const id = 'prototype-owner';
const lockerId = '518cf2f3-c0db-46b0-8138-f579f76aac3c';
const actions = ['enroll', 'enable', 'disable', 'revoke-all', 'disable-account', 'rotate', 'status'];
const action = process.argv[2];
const db = new PrismaClient();

async function main() {
  if (!actions.includes(action) || process.argv.length !== 3)
    throw Error('Choose an owner operation');
  let credentialHash;
  if (['enroll', 'rotate'].includes(action)) {
    credentialHash = readFileSync(0, 'utf8').trim();
    if (!/^[a-f0-9]{64}$/.test(credentialHash)) throw Error('Use a SHA-256 digest on stdin');
  }
  const result = await db.$transaction(async tx => {
    const now = new Date();
    if (action === 'enroll') {
      await tx.ownerAccount.create({ data: { id, credentialHash } });
      return { enrolled: true, enabled: false };
    }
    await tx.$queryRaw`SELECT id FROM "OwnerAccount" WHERE id = ${id} FOR UPDATE`;
    const account = await tx.ownerAccount.findUnique({ where: { id },
      select: { disabledAt: true, prototypeEnabledAt: true, policyVersion: true } });
    if (action === 'status') return account ?? { enrolled: false };
    if (!account) throw Error('Owner enrollment is required');
    if (action === 'enable') {
      if (account.disabledAt || process.env.OTA_ENABLED !== 'false' || process.env.DEVICE_MAX_PULSE_MS !== '5000')
        throw Error('Owner, OTA or effective API ceiling prevents enabling');
      const device = await tx.lockerDevice.findUnique({ where: { lockerId },
        select: { enabled: true, maxPulseMs: true, actuationEnabled: true, locker: { select: { isActive: true } } } });
      if (!device?.enabled || !device.actuationEnabled || !device.locker.isActive || device.maxPulseMs !== 5000)
        throw Error('Enrolled device must be configured and armed');
      const [maintenance] = await tx.$queryRaw`
        SELECT EXISTS (SELECT FROM "OtaWindowRequest" WHERE status IN ('QUEUED','APPLYING'))
            OR EXISTS (SELECT FROM "FirmwareUpdate" WHERE result='UNKNOWN' OR
                 (result IS NULL AND ("deliveredAt" IS NOT NULL OR "expiresAt">clock_timestamp()))) AS active
      `;
      if (maintenance.active) throw Error('OTA maintenance is pending');
      if (!account.prototypeEnabledAt)
        await tx.ownerAccount.update({ where: { id }, data: { prototypeEnabledAt: now, policyVersion: { increment: 1 } } });
      return { enabled: true };
    }

    await tx.ownerAccount.update({
      where: { id },
      data: {
        policyVersion: { increment: 1 },
        ...(action !== 'revoke-all' && { prototypeEnabledAt: null }),
        ...(action === 'disable-account' && { disabledAt: now }),
        ...(action === 'rotate' && { disabledAt: null, credentialHash }),
      },
    });
    if (action !== 'disable')
      await tx.ownerSession.updateMany({ where: { accountId: id, revokedAt: null }, data: { revokedAt: now } });
    return { completed: action };
  });
  console.log(JSON.stringify(result));
}
main().catch(() => {
  console.error('Owner operation failed. Verify the action, enrollment and maintenance state.');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
