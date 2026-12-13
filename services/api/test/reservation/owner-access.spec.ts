import { randomBytes, randomUUID } from 'node:crypto';
import {
  digest,
  physicalPilotLockerId,
} from '../../src/customer/access-policy';
import { ownerAccountId } from '../../src/owner/owner-policy';
import { OwnerService } from '../../src/owner/owner.service';
import { Harness } from './harness';

const h = new Harness();
const authRoute = '/v1/owner/session';
const proof = () => randomBytes(32).toString('base64url');
const credential = proof();

beforeAll(() => h.start(), 30000);
beforeEach(async () => {
  await h.reset(physicalPilotLockerId);
  await h.db.otaWindowRequest.deleteMany();
  await h.db.ownerSession.deleteMany();
  await h.db.ownerAccount.deleteMany();
  await h.db.ownerAccount.create({
    data: { id: ownerAccountId, credentialHash: digest(credential) },
  });
  const keys = await h.redis.keys('customer-access:*');
  if (keys.length) await h.redis.del(keys);
  h.setTrustedProxy('127.0.0.1');
});
afterAll(() => h.close(), 30000);

const login = (secret = credential) =>
  h
    .http()
    .post(authRoute + '/login')
    .send({ credential: secret });
const renew = (refreshToken: string, nextRefreshToken = proof()) =>
  h
    .http()
    .post(authRoute + '/renew')
    .send({ refreshToken, nextRefreshToken });
const discovery = (accessToken?: string) =>
  h
    .http()
    .get('/public/lockers/discovery')
    .set('X-Forwarded-Proto', 'https')
    .set(accessToken ? { Authorization: 'LockerOwner ' + accessToken } : {});
const enable = () =>
  h.db.ownerAccount.update({
    where: { id: ownerAccountId },
    data: {
      prototypeEnabledAt: new Date(h.now),
      policyVersion: { increment: 1 },
    },
  });

async function publishFirstOwnerObservation() {
  // reset() already published a legacy heartbeat at h.now.
  h.advance(1);
  await h.heartbeat('CLOSED', 'INACTIVE', h.now).expect({ accepted: true });
}

async function hold(session?: string, token = proof()) {
  return {
    response: await h
      .http()
      .post('/public/reservations/hold')
      .set('X-Forwarded-Proto', 'https')
      .set(
        'Authorization',
        session ? `LockerOwner ${session}.${token}` : 'Bearer ' + token,
      )
      .set('Idempotency-Key', randomUUID())
      .send({
        lockerId: physicalPilotLockerId,
        startTime: new Date(h.now).toISOString(),
        endTime: new Date(h.now + 3600000).toISOString(),
      }),
    token,
  };
}

it('limits login and requires the separately enabled policy for private inventory', async () => {
  const session = (await login().expect(200)).body;
  expect((await discovery(session.accessToken).expect(200)).body).toEqual([]);
  await enable();
  expect((await discovery().expect(200)).body).toEqual([]);
  expect((await discovery(session.accessToken).expect(200)).body[0].id).toBe(
    physicalPilotLockerId,
  );
  expect((await hold()).response.status).toBe(404);
  expect((await hold(session.accessToken)).response.status).toBe(201);
  await h
    .http()
    .get('/v1/admin/devices')
    .set('Authorization', 'LockerOwner ' + session.accessToken)
    .expect(401);
  for (let attempt = 0; attempt < 7; attempt++)
    await login(proof()).expect(401);
  await login().expect(429);
});

it('expires access, recovers durable rotation, and revokes the enrolled device immediately', async () => {
  const first = (await login().expect(200)).body;
  await enable();
  h.advance(15 * 60_000 - 1);
  const map = await discovery(first.accessToken)
    .set('Accept', 'application/vnd.lockerreserve.discovery.v2+json')
    .expect(200);
  expect(map.body).toMatchObject({
    version: 2, prototypeVisibilityMs: 1, lockers: [{ id: physicalPilotLockerId }],
  });
  h.advance(1);
  await discovery(first.accessToken).expect(401);
  const attempts = await Promise.all([
    renew(first.refreshToken),
    renew(first.refreshToken),
  ]);
  expect(attempts.map((result) => result.status).sort()).toEqual([200, 401]);
  const rotated = attempts.find((result) => result.status === 200)!.body;
  expect(rotated.refreshToken).not.toBe(first.refreshToken);
  await discovery(rotated.accessToken).expect(200);
  await renew(first.refreshToken).expect(401);
  h.advance(365 * 24 * 60 * 60_000);
  const recovered = (
    await renew(first.refreshToken, rotated.refreshToken).expect(200)
  ).body;
  await discovery(rotated.accessToken).expect(401);
  await discovery(recovered.accessToken).expect(200);
  await h
    .http()
    .post(authRoute + '/logout')
    .send({
      refreshToken: first.refreshToken,
      nextRefreshToken: rotated.refreshToken,
    })
    .expect(204);
  await discovery(recovered.accessToken).expect(401);
  await renew(rotated.refreshToken).expect(401);
});

it('retains policy and receipt across service instances, while enforcing both owner proofs', async () => {
  const session = (await login().expect(200)).body;
  await enable();
  const { response, token } = await hold(session.accessToken);
  expect(response.status).toBe(201);
  const id = response.body.id;
  const newInstance = new OwnerService(h.db);
  expect(await newInstance.prototype(session.accessToken)).toMatchObject({
    policyVersion: 1,
  });
  await h
    .http()
    .get('/public/reservations/' + id)
    .set('Authorization', 'Bearer ' + proof())
    .expect(404);
  await h
    .http()
    .get('/public/reservations/' + id)
    .set('Authorization', 'Bearer ' + token)
    .expect(200);
  await h
    .http()
    .get('/v1/customer/reservations/' + id + '/access')
    .set('Authorization', `LockerOwner ${session.accessToken}.${proof()}`)
    .expect(404);
});

it.each(['policy', 'session', 'ota', 'otaQueued', 'healthy'] as const)(
  'enforces owner delivery checks for %s state',
  async (reason) => {
    const previous = process.env;
    process.env = {
      ...previous,
      CUSTOMER_UNLOCK_PULSE_MS: '0',
      DEVICE_MAX_PULSE_MS: '5000',
      OTA_ENABLED: 'false',
      OTA_WINDOW_CONTROL: 'true',
    };
    try {
      const first = (await login().expect(200)).body;
      await enable();
      const { response, token } = await hold(first.accessToken);
      const id = response.body.id;
      h.proofs.set(id, token);
      const key = randomUUID();
      const unlock = () =>
        h
          .http()
          .post(`/v1/customer/reservations/${id}/unlock-requests`)
          .set('Authorization', `LockerOwner ${first.accessToken}.${token}`)
          .set('Idempotency-Key', key);
      await unlock().expect(403);
      await h.pay(id).expect(201);
      await h.webhook(h.event(id)).expect(201);
      await publishFirstOwnerObservation();
      const command = (await unlock().expect(202)).body;
      expect((await unlock().expect(202)).body.commandId).toBe(
        command.commandId,
      );
      if (reason === 'policy') {
        await h.db.ownerAccount.update({
          where: { id: ownerAccountId },
          data: { prototypeEnabledAt: null, policyVersion: { increment: 1 } },
        });
        await enable(); // Old queued commands must stay blocked after re-enabling.
      } else if (reason === 'session') {
        await h.db.ownerSession.updateMany({
          data: { revokedAt: new Date(h.now) },
        });
      } else if (reason === 'ota') {
        process.env.OTA_ENABLED = 'true';
      } else if (reason === 'otaQueued') {
        await h.db.otaWindowRequest.create({
          data: {
            id: randomUUID(),
            operation: 'open',
            revision: 'a'.repeat(40),
            actor: 'fixture',
            reason: 'Simulated maintenance',
            status: 'QUEUED',
          },
        });
      }
      if (reason === 'healthy') {
        const delivery = await h.next().expect(200);
        expect(delivery.body).toMatchObject({
          commandId: command.commandId,
          pulseMs: 5000,
        });
      } else {
        await h.next().expect(204);
      }
      const recovered = await h
        .http()
        .get(`/v1/customer/reservations/${id}/unlock-requests`)
        .set('Authorization', 'Bearer ' + token)
        .set('Idempotency-Key', key)
        .expect(200);
      expect(recovered.body.commandId).toBe(command.commandId);
      expect(await h.db.deviceCommand.count()).toBe(1);
    } finally {
      process.env = previous;
    }
  },
);

it('enforces the owner retry boundary exactly five seconds after the recorded completion', async () => {
  const previous = process.env;
  process.env = {
    ...previous,
    CUSTOMER_UNLOCK_PULSE_MS: '0',
    DEVICE_MAX_PULSE_MS: '5000',
    OTA_ENABLED: 'false',
    OTA_WINDOW_CONTROL: 'true',
  };
  delete process.env.CUSTOMER_UNLOCK_COOLDOWN_MS;
  try {
    const session = (await login().expect(200)).body;
    await enable();
    const { response, token } = await hold(session.accessToken);
    expect(response.status).toBe(201);
    const id = response.body.id;
    h.proofs.set(id, token);
    await h.pay(id).expect(201);
    await h.webhook(h.event(id)).expect(201);
    const auth = `LockerOwner ${session.accessToken}.${token}`;
    const base = `/v1/customer/reservations/${id}`;
    const read = () =>
      h
        .http()
        .get(base + '/access')
        .set('Authorization', auth);
    const unlock = (key = randomUUID()) =>
      h
        .http()
        .post(base + '/unlock-requests')
        .set('Authorization', auth)
        .set('Idempotency-Key', key);
    await publishFirstOwnerObservation();
    const firstKey = randomUUID();
    const first = (await unlock(firstKey).expect(202)).body;
    await h.next().expect(200);
    // Deliver late enough to distinguish issue time from the result timestamp.
    h.advance(7500);
    await h.heartbeat('CLOSED', 'INACTIVE', h.now).expect({ accepted: true });
    await h.result(first.commandId).expect(200);
    const retryAt = new Date(h.now + 5000).toISOString();

    h.advance(4999);
    expect((await read().expect(200)).body).toMatchObject({
      available: false,
      code: 'COOLDOWN',
      retryAt,
    });
    expect((await unlock().expect(409)).body).toMatchObject({
      code: 'COOLDOWN',
      retryAt,
    });
    expect((await unlock(firstKey).expect(202)).body.commandId).toBe(
      first.commandId,
    );

    h.advance(1);
    expect((await read().expect(200)).body).toMatchObject({
      available: true,
      code: 'READY',
    });
    await h.heartbeat('OPEN', 'INACTIVE', h.now).expect({ accepted: true });
    await unlock().expect(409);
    h.advance(1);
    await h.heartbeat('CLOSED', 'INACTIVE', h.now).expect({ accepted: true });
    const second = (await unlock().expect(202)).body;
    expect(second.commandId).not.toBe(first.commandId);
    expect(await h.db.deviceCommand.count()).toBe(2);
  } finally {
    process.env = previous;
  }
});
