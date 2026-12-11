const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { configuration } = require('../../services/api/scripts/runtime-config.cjs');
const sample = { DATABASE_URL: 'postgresql://locker:fixture@db:5432/locker_staging?schema=public', ADMIN_EMAIL: 'fixture@example.test', ADMIN_PASSWORD_HASH: '$2b$12$fixture', JWT_SECRET: 'x'.repeat(40), STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' };
function using(data, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staging-config-test-'));
  const file = path.join(dir, 'api.json');
  try { fs.writeFileSync(file, JSON.stringify(data), {mode:0o600}); fn(file); }
  finally { fs.rmSync(dir, {recursive:true}); }
}
test('existing development env is unchanged without file configuration', () => assert.deepEqual(configuration({NODE_ENV:'development'}), {NODE_ENV:'development'}));
test('only the normal API receives the administrator ceiling', () => using(sample, file => {
  const env = {STAGING_CONFIG_FILE:file, DEVICE_MAX_PULSE_MS:'5000', CUSTOMER_UNLOCK_PULSE_MS:'0', OTA_ENABLED:'false', DEVICE_TLS_KEY:'private.key'};
  const result = configuration(env);
  assert.equal(result.DEVICE_MAX_PULSE_MS, '5000');
  assert.equal(result.CUSTOMER_UNLOCK_PULSE_MS, '0');
  assert.equal(result.DEVICE_TLS_KEY, '');
  for (const ms of ['5000', '30000'])
    assert.equal(configuration({...env, ADMIN_UNLOCK_COOLDOWN_MS:ms}).ADMIN_UNLOCK_COOLDOWN_MS, ms);
  assert.throws(() => configuration({...env, ADMIN_UNLOCK_COOLDOWN_MS:'0'}));
  for (const ota of [undefined, 'true', 'invalid'])
    assert.equal(configuration({...env, OTA_ENABLED:ota}).DEVICE_MAX_PULSE_MS, '0');
  assert.equal(configuration({STAGING_CONFIG_FILE:file}).DEVICE_MAX_PULSE_MS, '0');
  for (const overrides of [{DEVICE_MAX_PULSE_MS:'5001'}, {CUSTOMER_UNLOCK_PULSE_MS:'200'}])
    assert.throws(() => configuration({...env, ...overrides}));
}));
for (const [field,value] of [['STRIPE_SECRET_KEY','sk_live_fixture'],['JWT_SECRET','short'],['DATABASE_URL','postgresql://locker:fixture@localhost:5433/locker'],['UNEXPECTED_SECRET','forbidden'],['STRIPE_WEBHOOK_SECRET','']])
  test(`rejects invalid ${field} without revealing values`, () => using({...sample,[field]:value}, file => assert.throws(()=>configuration({STAGING_CONFIG_FILE:file}))));
test('missing private file fails closed', () => assert.throws(()=>configuration({STAGING_CONFIG_FILE:'/nonexistent/staging-test.json'})));

test('prototype invite is optional, loaded only from the private staging file and cannot arm customer unlock', () => {
  const field = 'STAGING_PROTOTYPE_INVITE_SHA256';
  const expires = 'STAGING_PROTOTYPE_INVITE_UNTIL';
  using(sample, file => assert.equal(configuration({ STAGING_CONFIG_FILE: file, [field]: 'a'.repeat(64) })[field], undefined));
  const scoped = { ...sample, [field]: 'a'.repeat(64), [expires]: '2030-01-01T00:00:00Z' };
  using(scoped, file => {
    const env = configuration({ STAGING_CONFIG_FILE: file });
    assert.equal(env[field], scoped[field]);
    assert.equal(env[expires], scoped[expires]);
    assert.equal(env.CUSTOMER_UNLOCK_PULSE_MS, '0');
  });
  using({ ...scoped, [expires]: '' }, file => assert.throws(() => configuration({ STAGING_CONFIG_FILE: file })));
  using({ ...sample, [field]: scoped[field] }, file => assert.throws(() => configuration({ STAGING_CONFIG_FILE: file })));
});

test('five-second customer cooldown defaults without arming the standard API', () => using(sample, file => {
  const settings = { STAGING_CONFIG_FILE: file, DEVICE_MAX_PULSE_MS: '5000',
    CUSTOMER_UNLOCK_PULSE_MS: '0', OTA_ENABLED: 'false', OTA_WINDOW_CONTROL: 'false' };
  assert.equal(configuration(settings).CUSTOMER_UNLOCK_COOLDOWN_MS, '5000');
  for (const ms of ['5000', '30000']) {
    const result = configuration({ ...settings, CUSTOMER_UNLOCK_COOLDOWN_MS: ms });
    assert.equal(result.CUSTOMER_UNLOCK_COOLDOWN_MS, ms);
    assert.equal(result.CUSTOMER_UNLOCK_PULSE_MS, '0');
  }
  assert.throws(() => configuration({ ...settings, CUSTOMER_UNLOCK_COOLDOWN_MS: '0' }));
}));
