// Optional staging-only file secrets. Never print the configuration or child env.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const allowed = ['DATABASE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD_HASH', 'JWT_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'];
const inviteFields = ['STAGING_PROTOTYPE_INVITE_SHA256', 'STAGING_PROTOTYPE_INVITE_UNTIL'];
function configuration(env) {
  const next = { ...env };
  if (!env.STAGING_CONFIG_FILE) return next;
  const data = JSON.parse(fs.readFileSync(env.STAGING_CONFIG_FILE, 'utf8'));
  if (!data || Array.isArray(data) || Object.keys(data).some(k => ![...allowed, ...inviteFields].includes(k)) || allowed.some(k => typeof data[k] !== 'string' || !data[k]))
    throw new Error('Invalid staging configuration fields');
  if (!data.STRIPE_SECRET_KEY.startsWith('sk_test_') || !data.STRIPE_WEBHOOK_SECRET.startsWith('whsec_') || data.JWT_SECRET.length < 32 || !/^\$2[aby]\$/.test(data.ADMIN_PASSWORD_HASH))
    throw new Error('Staging requires test Stripe keys and strong authentication configuration');
  const [inviteHash, inviteUntil] = inviteFields.map(field => data[field]);
  if ((inviteHash !== undefined || inviteUntil !== undefined) &&
      (typeof inviteHash !== 'string' || !/^[a-f0-9]{64}$/.test(inviteHash) ||
       typeof inviteUntil !== 'string' || !Number.isFinite(Date.parse(inviteUntil))))
    throw new Error('Invalid staging prototype invite configuration');
  for (const field of inviteFields) delete next[field];
  const db = new URL(data.DATABASE_URL);
  if (db.hostname !== 'db' || db.pathname !== '/locker_staging' || db.protocol !== 'postgresql:') throw new Error('Staging database must be the isolated Compose database');
  // The migrator has no pulse setting. OTA maintenance also keeps the API disarmed.
  const ceiling = env.DEVICE_MAX_PULSE_MS ?? '0';
  const customerPulse = env.CUSTOMER_UNLOCK_PULSE_MS ?? '0';
  const pilotId = env.CUSTOMER_PILOT_LOCKER_ID;
  const deadline = Number(env.CUSTOMER_PILOT_UNTIL_MS);
  const now = Date.now();
  const pilot = pilotId === '518cf2f3-c0db-46b0-8138-f579f76aac3c' &&
    Number.isSafeInteger(deadline) && deadline > 0 && deadline <= now + 600000 &&
    env.OTA_WINDOW_CONTROL === 'false';
  if (customerPulse === '0' && (pilotId || env.CUSTOMER_PILOT_UNTIL_MS))
    throw new Error('Unexpected customer pilot configuration');
  if (!['0', '5000'].includes(ceiling) || !['0', '5000'].includes(customerPulse) ||
      (customerPulse === '5000' && (!pilot || env.OTA_ENABLED !== 'false' || ceiling !== '5000')))
    throw new Error('Invalid staging pulse policy');
  if (env.ADMIN_UNLOCK_COOLDOWN_MS !== undefined && !['5000', '30000'].includes(env.ADMIN_UNLOCK_COOLDOWN_MS))
    throw new Error('Invalid staging administrator cooldown');
  if (env.CUSTOMER_UNLOCK_COOLDOWN_MS !== undefined && !['5000', '30000'].includes(env.CUSTOMER_UNLOCK_COOLDOWN_MS))
    throw new Error('Invalid staging customer cooldown');
  next.CUSTOMER_UNLOCK_COOLDOWN_MS = env.CUSTOMER_UNLOCK_COOLDOWN_MS ?? '5000';
  const adminCeiling = env.OTA_ENABLED === 'false' ? ceiling : '0';
  // A restarted API after the supervised deadline must still serve read-only customer traffic.
  const effectiveCustomerPulse = customerPulse === '5000' && deadline <= now ? '0' : customerPulse;
  return { ...next, ...data, NODE_ENV: 'production', DEVICE_MAX_PULSE_MS: adminCeiling, CUSTOMER_UNLOCK_PULSE_MS: effectiveCustomerPulse, DEVICE_TLS_KEY: '', DEVICE_TLS_CERT: '' };
}
module.exports = { configuration };
if (require.main === module) {
  try {
    const env = configuration(process.env);
    const args = process.argv.slice(2);
    if (!args.length) throw new Error('Missing runtime command');
    const child = spawn(args[0], args.slice(1), { env, stdio: 'inherit' });
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
    child.on('error', () => { console.error('Runtime process could not start'); process.exitCode = 1; });
    child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
  } catch { console.error('Runtime configuration rejected; check private staging files'); process.exitCode = 1; }
}
