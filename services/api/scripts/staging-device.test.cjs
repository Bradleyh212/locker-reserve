const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { credentialOperation, stagingOnly } = require('./staging-device.cjs');

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'staging-device-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let device = { id: 'staging-simulated', enabled: true, tokenHash: 'old', lockerId: 'fixture', maxPulseMs: 0 };
  const events = []; let locked = false;
  const tx = {
    $queryRaw: async () => { locked = true; },
    lockerDevice: {
      findUnique: async () => { assert.ok(locked); return device; },
      update: async ({ data }) => { assert.ok(locked); device = { ...device, ...data }; },
      create: async ({ data }) => { device = { ...data }; },
    },
    deviceEvent: { create: async ({ data }) => { events.push(data); } },
  };
  return { db: { $transaction: async fn => fn(tx) }, tx, events, get device() { return device; },
    args: { deviceId: device.id, lockerId: 'fixture', tokenFile: path.join(folder, 'token'),
      actor: 'test-operator', reason: 'Simulated credential lifecycle validation' } };
}
test('guard refuses Mac URLs, nonzero ceilings and missing runtime loader', () => {
  const env = { STAGING_CONFIG_FILE: '/run/secrets/api_config',
    DATABASE_URL: 'postgresql://fixture:fixture@db/locker_staging',
    DEVICE_MAX_PULSE_MS: '0', CUSTOMER_UNLOCK_PULSE_MS: '0' };
  stagingOnly(env);
  for (const data of [{ DATABASE_URL: 'postgresql://fixture@localhost/locker_staging' },
    { DEVICE_MAX_PULSE_MS: '1' }, { CUSTOMER_UNLOCK_PULSE_MS: '1' }, { STAGING_CONFIG_FILE: '' }]) {
    assert.throws(() => stagingOnly({ ...env, ...data }));
  }
});
test('create uses separate durable token and records accountable operator', async t => {
  const f = fixture(t);
  await credentialOperation(f.db, { ...f.args, operation: 'create' });
  const token = fs.readFileSync(f.args.tokenFile, 'utf8').trim();
  assert.equal(f.device.tokenHash, createHash('sha256').update(token).digest('hex'));
  assert.equal(f.events[0].type, 'CREDENTIAL_CREATE');
  assert.equal(f.events[0].details.operatorId, 'test-operator');
  assert.ok(!JSON.stringify(f.events).includes(token));
});
test('revocation locks against enqueue and keeps history/mapping', async t => {
  const f = fixture(t);
  await credentialOperation(f.db, { ...f.args, operation: 'revoke' });
  assert.equal(f.device.enabled, false);
  assert.equal(f.device.tokenHash, 'old');
  assert.equal(f.device.lockerId, 'fixture');
  assert.equal(f.events[0].type, 'CREDENTIAL_REVOKE');
  assert.equal(fs.existsSync(f.args.tokenFile), false);
});
test('rotation does not re-enable revoked device; never overwrites token file', async t => {
  const f = fixture(t);
  await credentialOperation(f.db, { ...f.args, operation: 'revoke' });
  await credentialOperation(f.db, { ...f.args, operation: 'rotate' });
  const token = fs.readFileSync(f.args.tokenFile, 'utf8');
  assert.equal(f.device.enabled, false);
  assert.notEqual(f.device.tokenHash, 'old');
  assert.equal(fs.statSync(f.args.tokenFile).mode & 0o777, 0o600);
  await assert.rejects(credentialOperation(f.db, { ...f.args, operation: 'rotate' }), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(f.args.tokenFile, 'utf8'), token);
});
test('ambiguous transaction failure retains the new credential', async t => {
  const f = fixture(t);
  f.db.$transaction = async () => { throw new Error('unknown commit'); };
  await assert.rejects(credentialOperation(f.db, { ...f.args, operation: 'rotate' }));
  assert.match(fs.readFileSync(f.args.tokenFile, 'utf8').trim(), /^[a-f0-9]{64}$/);
});
test('mandatory operator and reason validated before file or database writes', async t => {
  const f = fixture(t);
  await assert.rejects(credentialOperation(f.db, { ...f.args, operation: 'rotate', reason: '' }));
  assert.equal(fs.existsSync(f.args.tokenFile), false);
  assert.equal(f.events.length, 0);
});

test('staging customer pulses require an exact five-second opt-in with OTA off', t => {
  const { configuration } = require('./runtime-config.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'staging-pulse-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const config = path.join(folder, 'api.json');
  fs.writeFileSync(config, JSON.stringify({
    DATABASE_URL: 'postgresql://fixture:fixture@db/locker_staging',
    ADMIN_EMAIL: 'fixture@example.invalid',
    ADMIN_PASSWORD_HASH: '$2b$fixture',
    JWT_SECRET: 'x'.repeat(32),
    STRIPE_SECRET_KEY: 'sk_test_fixture',
    STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  }));
  const env = { STAGING_CONFIG_FILE: config, OTA_ENABLED: 'false', DEVICE_MAX_PULSE_MS: '5000' };
  assert.equal(configuration(env).CUSTOMER_UNLOCK_PULSE_MS, '0');
  assert.equal(configuration(env).DEVICE_MAX_PULSE_MS, '5000');
  assert.throws(() => configuration({ ...env, CUSTOMER_UNLOCK_PULSE_MS: '5000' }));
  const enabled = { ...env, CUSTOMER_UNLOCK_PULSE_MS: '5000', OTA_WINDOW_CONTROL: 'false',
    CUSTOMER_PILOT_LOCKER_ID: '518cf2f3-c0db-46b0-8138-f579f76aac3c', CUSTOMER_PILOT_UNTIL_MS: String(Date.now() + 300000) };
  assert.equal(configuration(enabled).CUSTOMER_UNLOCK_PULSE_MS, '5000');
  assert.equal(configuration({ ...enabled, CUSTOMER_PILOT_UNTIL_MS: String(Date.now() - 1) }).CUSTOMER_UNLOCK_PULSE_MS, '0');
  for (const override of [
    { CUSTOMER_PILOT_LOCKER_ID: 'L-001' }, { CUSTOMER_PILOT_UNTIL_MS: '0' }, { OTA_WINDOW_CONTROL: 'true' },
    { OTA_ENABLED: 'true' }, { OTA_ENABLED: undefined }, { DEVICE_MAX_PULSE_MS: '0' },
    { CUSTOMER_UNLOCK_PULSE_MS: '5001' }, { CUSTOMER_UNLOCK_PULSE_MS: '200' },
  ]) assert.throws(() => configuration({ ...enabled, ...override }), /pulse policy/);
});
