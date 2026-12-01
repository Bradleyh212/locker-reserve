import { Client } from 'pg';
import { randomUUID } from 'node:crypto';

(process.env.RUN_DEVICE_DB_TESTS === '1' ? it : it.skip)('wakes only for committed command inserts', async () => {
  const target = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.pathname !== '/locker_ci')
    throw Error('Requires the loopback CI database');
  const config = { connectionString: process.env.DATABASE_URL };
  const observer = new Client(config), writer = new Client(config);
  const id = 'notify-' + randomUUID();
  await Promise.all([observer.connect(), writer.connect()]);
  try {
    await observer.query('LISTEN locker_wake; LISTEN test_barrier');
    await writer.query('INSERT INTO "Locker" (id,code,location,"updatedAt") VALUES ($1,$1,\'fixture\',now())', [id]);
    await writer.query('INSERT INTO "LockerDevice" (id,"lockerId","tokenHash") VALUES ($1,$1,$1)', [id]);
    const wakes: string[] = [];
    observer.on('notification', m => { if (m.channel === 'locker_wake' && m.payload === id) wakes.push(id); });
    async function barrier() {
      const reached = new Promise<void>(resolve => {
        const receive = (m: {channel: string, payload?: string}) => {
          if (m.channel === 'test_barrier' && m.payload === id) {
            observer.off('notification', receive); resolve();
          }
        };
        observer.on('notification', receive);
      });
      await observer.query("SELECT pg_notify('test_barrier',$1)", [id]);
      await reached;
    }
    for (const end of ['ROLLBACK', 'COMMIT']) {
      await writer.query('BEGIN');
      await writer.query(`INSERT INTO "DeviceCommand" (id,"lockerId","deviceId","requestedBy",reason,"pulseMs","expiresAt")
        VALUES ($1,$1,$1,'fixture','no hardware',1,now())`, [id]);
      await barrier();
      expect(wakes).toHaveLength(0);
      await writer.query(end);
      await barrier();
      expect(wakes).toHaveLength(end === 'COMMIT' ? 1 : 0);
    }
  } finally {
    await writer.query('ROLLBACK');
    for (const table of ['DeviceCommand','LockerDevice','Locker']) await writer.query('DELETE FROM "'+table+'" WHERE id=$1',[id]);
    await Promise.all([writer.end(),observer.end()]);
  }
});
