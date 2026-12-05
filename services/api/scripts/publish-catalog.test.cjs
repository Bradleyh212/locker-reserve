const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {createHash} = require('node:crypto');
const {candidate} = require('./publish-catalog.cjs');
test('publication binds the image to the protected revision, digest, descriptor and family', t=>{
  const dir=fs.mkdtempSync(join(tmpdir(),'catalog-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const sha='a'.repeat(40), name='ota-dashboard-76-'+sha.slice(0,12);
  const b=Buffer.alloc(512); b[0]=233;b.writeUInt32LE(0xabcd5432,32);
  b.write('LR_OTA_APP:'+name+':76:\0',300);
  function save(){fs.writeFileSync(join(dir,name+'.bin'),b);fs.writeFileSync(join(dir,'SHA256SUMS'),createHash('sha256').update(b).digest('hex')+'  '+name+'.bin\n');}
  save();assert.equal(candidate(dir,'dashboard',sha).build,76);
  assert.throws(()=>candidate(dir,'standard',sha));assert.throws(()=>candidate(dir,'dashboard','b'.repeat(40)));
  b[0]=0;save();assert.throws(()=>candidate(dir,'dashboard',sha));
  b[0]=233;b.write('LR_USB_PRIVATE',410);save();assert.throws(()=>candidate(dir,'dashboard',sha));
});

test('repeat publication registers one compatible release per enrolled fixture and never approves an update',
  {skip:process.env.RUN_DEVICE_DB_TESTS!=='1'}, async t=>{
    const url=new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/locker_ci');
    const {PrismaClient}=require('@prisma/client');
    const {publish}=require('./publish-catalog.cjs');
    const db=new PrismaClient(), sha='a'.repeat(40), dir=fs.mkdtempSync(join(tmpdir(),'catalog-db-'));
    const devices=[],lockers=[];
    const token=require('node:crypto').randomUUID();
    const old=process.env.FIRMWARE_RELEASE_DIR;
    process.env.FIRMWARE_RELEASE_DIR=join(dir,'store');
    t.after(async()=>{
      try {
        await db.firmwareRelease.deleteMany({where:{deviceId:{in:devices}}});
        await db.lockerDevice.deleteMany({where:{id:{in:devices}}});
        await db.locker.deleteMany({where:{id:{in:lockers}}});
      } finally {await db.$disconnect();fs.rmSync(dir,{recursive:true,force:true});
        if(old===undefined)delete process.env.FIRMWARE_RELEASE_DIR;else process.env.FIRMWARE_RELEASE_DIR=old;}
    });
    // Reject a shared database before the bulk publisher enumerates any targets.
    assert.equal(await db.lockerDevice.count(),0);
    for(const family of ['standard','dashboard','legacy']){
      const id=token+'-'+family, prefix=family==='dashboard'?'ota-dashboard':'ota';
      const locker=await db.locker.create({data:{code:id,location:'publication fixture'}});lockers.push(locker.id);
      await db.lockerDevice.create({data:{id,lockerId:locker.id,tokenHash:createHash('sha256').update(id).digest('hex'),
        firmwareVersion:family==='legacy'?'usb-test':prefix+'-1-'+sha.slice(0,12)}});devices.push(id);
      if(family==='legacy')continue;
      const version=prefix+'-2-'+sha.slice(0,12), blob=Buffer.alloc(512),folder=join(dir,family);
      fs.mkdirSync(folder);blob[0]=233;blob.writeUInt32LE(0xabcd5432,32);
      blob.write('LR_OTA_APP:'+version+':2:\0',300);fs.writeFileSync(join(folder,version+'.bin'),blob);
      fs.writeFileSync(join(folder,'SHA256SUMS'),createHash('sha256').update(blob).digest('hex')+'  '+version+'.bin\n');
    }
    fs.writeFileSync(join(dir,'input-digest'),'b'.repeat(64)+'\n');
    await publish(db,sha,dir);await publish(db,sha,dir);
    const records=await db.firmwareRelease.findMany({where:{deviceId:{in:devices}}});
    assert.equal(records.length,2);
    for(const r of records)assert.equal(r.version.startsWith('ota-dashboard-'),r.deviceId.endsWith('-dashboard'));
    assert.equal(await db.firmwareUpdate.count({where:{deviceId:{in:devices}}}),0);
});
