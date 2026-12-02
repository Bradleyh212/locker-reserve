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
