import { PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FirmwareService } from './firmware.service';

(process.env.RUN_DEVICE_DB_TESTS === '1' ? it : it.skip)('serializes routine OTA with reservation and unlock activity and retains the lease after timeout', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  expect([url.hostname,url.pathname]).toEqual(['127.0.0.1','/locker_ci']);
  const db = new PrismaClient();
  const firmware = new FirmwareService(db as any);
  const dir = await mkdtemp(join(tmpdir(),'pilot-ota-'));
  const config = { OTA_PILOT_ENABLED:'true',OTA_AUTO_PAUSED:'false',OTA_ENABLED:'false',CUSTOMER_UNLOCK_PULSE_MS:'0',FIRMWARE_RELEASE_DIR:dir };
  const prior = Object.fromEntries(Object.keys(config).map(key=>[key,process.env[key]]));
  Object.assign(process.env,config);
  const id = randomUUID(), at = new Date(), until = new Date(+at+60000);
  const installed = 'ota-dashboard-94-aaaaaaaaaaaa', target = 'ota-dashboard-95-bbbbbbbbbbbb';
  const bytes = Buffer.alloc(1024), digest = createHash('sha256').update(bytes).digest('hex');
  const hold = {lockerId:id,startTime:at,endTime:until,expiresAt:until,status:'CONFIRMED' as const};
  const gate = await db.otaDeploymentFence.findUniqueOrThrow({where:{id:1}});
  try {
    await db.otaDeploymentFence.update({where:{id:1},data:{blocked:false}});
    await writeFile(join(dir,'app.bin'),bytes);
    await db.locker.create({data:{id,code:id,location:'isolated fixture'}});
    await db.lockerDevice.create({data:{id,lockerId:id,tokenHash:randomUUID(),firmwareVersion:installed,
      lastSeen:at,doorObservedAt:at,outputObservedAt:at,doorState:'CLOSED',outputState:'INACTIVE',maintenanceProtocol:1,
      actuationEnabled:true,maxPulseMs:5000}});
    await db.deviceHealth.create({data:{deviceId:id,bootId:"a".repeat(32)}});
    await db.firmwareRelease.create({data:{deviceId:id,version:target,buildNumber:95,sha256:digest,
      sizeBytes:bytes.length,fileName:'app.bin',inputDigest:'c'.repeat(64)}});
    expect(await firmware.next(id,installed)).toBeNull(); // existing devices default to manual
    await db.lockerDevice.update({where:{id},data:{updatePolicy:'AUTOMATIC'}});
    process.env.OTA_AUTO_PAUSED='true';
    expect(await firmware.next(id,installed)).toBeNull();
    process.env.OTA_AUTO_PAUSED='false';
    await db.lockerDevice.update({where:{id},data:{outputState:'ACTIVE'}});
    expect(await firmware.next(id,installed)).toBeNull();
    await db.lockerDevice.update({where:{id},data:{outputState:'INACTIVE'}});
    const competing = await Promise.allSettled([firmware.next(id,installed),db.reservation.create({data:hold})]);
    const count = await db.firmwareUpdate.count({where:{deviceId:id}});
    expect(count + await db.reservation.count({where:{lockerId:id}})).toBe(1);
    expect(competing.some(result=>result.status==='fulfilled')).toBe(true);
    await db.reservation.deleteMany({where:{lockerId:id}});
    const manifest = await firmware.next(id,installed);
    expect(manifest?.version).toBe(target);
    const job = manifest!.updateId;
    const priorCeiling = process.env.DEVICE_MAX_PULSE_MS;
    process.env.OTA_ENABLED='true';
    process.env.DEVICE_MAX_PULSE_MS='0';
    try {
      expect(await firmware.next(id,installed)).toBeNull();
      await expect(firmware.progress(id,job,{stage:'INSTALLING'})).rejects.toThrow('Routine installation disabled');
    } finally {
      process.env.OTA_ENABLED='false';
      if (priorCeiling === undefined) delete process.env.DEVICE_MAX_PULSE_MS;
      else process.env.DEVICE_MAX_PULSE_MS=priorCeiling;
    }
    const stale = new Date(Date.now() - 16000);
    await db.lockerDevice.update({where:{id},data:{lastSeen:stale,doorObservedAt:stale,outputObservedAt:stale}});
    await expect(firmware.progress(id,job,{stage:'VERIFYING'})).rejects.toThrow('Activation deferred');
    const fresh = new Date();
    await db.lockerDevice.update({where:{id},data:{lastSeen:fresh,doorObservedAt:fresh,outputObservedAt:fresh}});
    expect(await firmware.progress(id,job,{stage:'VERIFYING'})).toEqual({accepted:true});
    await expect(db.reservation.create({data:hold})).rejects.toThrow();
    await expect(db.deviceCommand.create({data:{deviceId:id,lockerId:id,requestedBy:'fixture',
      reason:'interlock fixture',expiresAt:until,pulseMs:1}})).rejects.toThrow();
    await db.firmwareUpdate.update({where:{id:job},data:{expiresAt:at}});
    expect((await db.locker.findUniqueOrThrow({where:{id}})).maintenanceUpdateId).toBe(job);
    await expect(firmware.result(id,job,{result:'UPDATED',firmwareVersion:target})).rejects.toThrow();
    await db.lockerDevice.update({where:{id},data:{firmwareVersion:target}});
    await expect(firmware.result(id,job,{result:'UPDATED',firmwareVersion:target})).rejects.toThrow();
    await db.deviceHealth.update({where:{deviceId:id},data:{bootId:'b'.repeat(32)}});
    await expect(firmware.result(id,job,{result:'UPDATED',firmwareVersion:target})).rejects.toThrow();
    const confirmed = new Date();
    await db.lockerDevice.update({where:{id},data:{heartbeatObservedAt:confirmed}});
    await db.deviceEvent.create({data:{deviceId:id,type:'OTA_VALIDATED_BASELINE',severity:'INFO',
      dedupeKey:'ota-ready:'+job,details:{boot:'b'.repeat(32),version:target,at:+confirmed}}});
    expect(await firmware.result(id,job,{result:'UPDATED',firmwareVersion:target})).toEqual({accepted:true});
    expect(await firmware.result(id,job,{result:'UPDATED',firmwareVersion:target})).toEqual({accepted:true});
    expect((await db.locker.findUniqueOrThrow({where:{id}})).maintenanceUpdateId).toBeNull();
    for (const outcome of ['EXPIRED','SHA_MISMATCH','DOWNLOAD_ERROR','INTERRUPTED','ROLLED_BACK','LOST_ACK']) {
      const stamp = new Date();
      await db.lockerDevice.update({where:{id},data:{firmwareVersion:installed,lastSeen:stamp,doorObservedAt:stamp,outputObservedAt:stamp}});
      await db.deviceHealth.update({where:{deviceId:id},data:{bootId:'a'.repeat(32)}});
      const task = await firmware.requestUpdate(id,{releaseId:manifest!.releaseId,reason:'Independent recovery fixture'},'fixture');
      const attempt = task.id;
      if (outcome === 'EXPIRED') {
        await db.firmwareUpdate.update({where:{id:attempt},data:{expiresAt:new Date(0)}});
      } else {
        expect((await firmware.next(id,installed))?.updateId).toBe(attempt);
        if (outcome !== 'LOST_ACK') await firmware.result(id,attempt,{result:'FAILED',reason:outcome,firmwareVersion:installed});
      }
      process.env.OTA_PILOT_ENABLED='false';
      process.env.OTA_AUTO_PAUSED='true';
      const restarted = new FirmwareService(db as any);
      await expect(restarted.reconcile(id,attempt,'admin','Recovery fixture evidence')).rejects.toThrow();
      const observed = new Date(Math.max(Date.now(),task.issuedAt.getTime()+1));
      const boot = (['ROLLED_BACK','LOST_ACK'].includes(outcome)?'b':'a').repeat(32);
      const current = outcome === 'LOST_ACK' ? target : installed;
      await db.deviceHealth.update({where:{deviceId:id},data:{bootId:boot}});
      await db.lockerDevice.update({where:{id},data:{heartbeatObservedAt:observed,firmwareVersion:current}});
      await db.deviceEvent.create({data:{deviceId:id,type:'OTA_VALIDATED_BASELINE',severity:'INFO',dedupeKey:'ota-ready:'+attempt,
        details:{boot,version:current,at:+observed,rollbackObserved:outcome==='ROLLED_BACK'}}});
      expect(await restarted.reconcile(id,attempt,'admin','Recovery fixture evidence')).toEqual({accepted:true});
      expect(await restarted.reconcile(id,attempt,'admin','Recovery fixture evidence')).toEqual({accepted:true});
      if (outcome === 'LOST_ACK')
        expect(await restarted.result(id,attempt,{result:'UPDATED',firmwareVersion:target})).toEqual({accepted:true});
      process.env.OTA_PILOT_ENABLED='true';
      process.env.OTA_AUTO_PAUSED='false';
    }
  } finally {
    await db.locker.updateMany({where:{id},data:{maintenanceUpdateId:null}});
    await db.deviceCommand.deleteMany({where:{deviceId:id}});
    await db.reservation.deleteMany({where:{lockerId:id}});
    await db.firmwareUpdate.deleteMany({where:{deviceId:id}});
    await db.firmwareRelease.deleteMany({where:{deviceId:id}});
    await db.lockerDevice.deleteMany({where:{id}});
    await db.locker.deleteMany({where:{id}});
    await db.otaDeploymentFence.update({where:{id:1},data:{blocked:gate.blocked}});
    await db.$disconnect();
    await rm(dir,{recursive:true,force:true});
    for (const [key,value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
});
