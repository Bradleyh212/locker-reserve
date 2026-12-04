// Only invoked by the local controller using the digest-pinned release migrator.

const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const parse = version => /^ota-(dashboard-)?([1-9]\d*)-([a-f0-9]{12})$/.exec(version || '');
function candidate(directory, family, sha) {
  const match = /^([a-f0-9]{64})  ([\w-]+)\.bin\n$/.exec(readFileSync(join(directory, 'SHA256SUMS'), 'utf8'));
  const version = match && parse(match[2]);
  if (!version || Boolean(version[1]) !== (family === 'dashboard') || version[3] !== sha.slice(0, 12))
    throw Error('Unexpected firmware provenance or family');
  const file = join(directory, match[2] + '.bin');
  const bytes = readFileSync(file);
  if (bytes.length <= 288 || bytes.length > 1310720 || bytes[0] !== 233 || bytes.readUInt16LE(12) !== 0 ||
      bytes.readUInt32LE(32) !== 0xabcd5432 || bytes.includes(Buffer.from('LR_USB_PRIVATE')) ||
      !bytes.includes(Buffer.from('LR_OTA_APP:' + match[2] + ':' + version[2] + ':\0')) ||
      createHash('sha256').update(bytes).digest('hex') !== match[1]) throw Error('Invalid public application');
  return { file, hash: match[1], build: Number(version[2]) };
}
async function publish(db, sha, directory = '/app/public-firmware') {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid release SHA');
  const inputDigest = readFileSync(join(directory, 'input-digest'), 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(inputDigest)) throw Error('Invalid firmware input digest');
  const images = Object.fromEntries(['standard','dashboard'].map(family =>
    [family, candidate(join(directory, family), family, sha)]));
  if (images.standard.build !== images.dashboard.build) throw Error('Mixed firmware builds');
  for (const device of await db.lockerDevice.findMany({where:{enabled:true},select:{id:true,firmwareVersion:true}})) {
    const installed = parse(device.firmwareVersion);
    if (!installed) continue;
    const image = images[installed[1] ? 'dashboard' : 'standard'];
    if (image.build <= Number(installed[2])) continue;
    const latest = await db.firmwareRelease.findFirst({where:{deviceId:device.id},orderBy:{buildNumber:'desc'}});
    if (latest && latest.buildNumber > image.build) continue;
    if (latest?.inputDigest === inputDigest &&
        Boolean(parse(latest.version)?.[1]) === Boolean(installed[1])) continue;
    execFileSync(process.execPath, [join(__dirname,'publish-firmware.cjs'),device.id,image.file,image.hash,inputDigest], {stdio:'inherit'});
  }
}
if (require.main === module) {
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient();
  publish(db, process.argv[2]).catch(() => { console.error('Firmware catalog publication failed'); process.exitCode=1; })
    .finally(() => db.$disconnect());
}
module.exports = { candidate, publish };
