// Opt-in synthetic benchmark. All network clients use the fixture server below.
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request, get } from 'node:https';
import { WebSocket } from 'ws';
import type { Request, Response, NextFunction } from 'express';
import { AuthModule } from '../auth/auth.module';
import { PrismaService } from '../prisma/prisma.service';
import { DevicesModule } from './devices.module';
import { DeviceSocket } from './device-socket';
import { CommitFeed } from './commit-feed';

(process.env.RUN_REALTIME_BENCH === '1' ? it : it.skip)(
  'measures the two live transports on loopback',
  async () => {
    const dbUrl = new URL(process.env.DATABASE_URL!);
    if (
      dbUrl.pathname !== '/locker_ci' ||
      !['localhost', '127.0.0.1'].includes(dbUrl.hostname) ||
      process.env.NODE_ENV !== 'test'
    )
      throw Error('Requires the local disposable locker_ci test database');
    const flags = {
      DEVICE_WSS_ENABLED: 'true',
      ADMIN_SSE_ENABLED: 'true',
      DEVICE_MAX_PULSE_MS: '1',
      CUSTOMER_UNLOCK_PULSE_MS: '0',
      OTA_ENABLED: 'false',
    };
    const prior = Object.fromEntries(
      Object.keys(flags).map((k) => [k, process.env[k]]),
    );
    Object.assign(process.env, flags);
    const dir = mkdtempSync(join(tmpdir(), 'lr-benchmark-'));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        join(dir, 'key'),
        '-out',
        join(dir, 'cert'),
      ],
      { stdio: 'ignore' },
    );
    const ca = readFileSync(join(dir, 'cert'));
    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot(), AuthModule, DevicesModule],
    }).compile();
    const app = module.createNestApplication({
      httpsOptions: { key: readFileSync(join(dir, 'key')), cert: ca },
    });
    let releaseGet: NextFunction | undefined;
    let held!: () => void;
    const arrived = new Promise<void>((resolve) => {
      held = resolve;
    });
    app.use((req: Request, _res: Response, next: NextFunction) => {
      if (
        req.path === '/v1/device/commands/next' &&
        req.headers['x-fixture-hold'] === 'yes'
      ) {
        releaseGet = next;
        held();
      } else if (req.path === '/v1/device/heartbeat' && req.headers['x-fixture-delay'] === 'yes') {
        setTimeout(next, 2500);
      } else next();
    });
    app.get(DeviceSocket).attach(app.getHttpServer());
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    const db = app.get(PrismaService);
    const token = randomUUID(),
      id = 'bench-' + randomUUID(),
      boot = 'a'.repeat(32);
    const cookie =
      'locker_reserve_admin=' +
      (await app
        .get(JwtService)
        .signAsync(
          { sub: 'bench', role: 'admin' },
          { secret: process.env.JWT_SECRET, expiresIn: '1m' },
        ));
    const bearer = { Authorization: 'Bearer ' + token };
    function http(
      path: string,
      headers: Record<string, string>,
      body?: object,
    ) {
      return new Promise<any>((resolve, reject) => {
        const req = request(
          origin + path,
          {
            ca,
            headers: { ...headers, 'Content-Type': 'application/json' },
            method: body ? 'POST' : 'GET',
          },
          (res) => {
            let data = '';
            res.on('data', (chunk) => {
              data += chunk;
            });
            res.on('end', () =>
              res.statusCode! >= 400
                ? reject(Error('HTTP ' + res.statusCode))
                : resolve(data ? JSON.parse(data) : null),
            );
          },
        );
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
      });
    }
    const connect = () =>
      new WebSocket(origin.replace('https:', 'wss:') + '/v1/device/live', {
        ca,
        headers: bearer,
      });
    let socket: WebSocket | undefined;
    let stream: ReturnType<typeof get> | undefined;
    const times: Record<string, number> = {};
    try {
      await db.locker.create({
        data: { id, code: id, location: 'disposable synthetic fixture' },
      });
      await db.lockerDevice.create({
        data: {
          id,
          lockerId: id,
          tokenHash: createHash('sha256').update(token).digest('hex'),
        },
      });
      await http('/v1/device/heartbeat', bearer, {
        doorState: 'CLOSED',
        outputState: 'INACTIVE',
        actuationEnabled: true,
        maxPulseMs: 1,
        firmwareVersion: 'simulation',
        observedAtMs: Date.now() - 50,
        diagnostics: {
          bootId: boot,
          uptimeMs: 1000,
          resetReason: 'SW',
          wifiDisconnects: 0,
          communicationFailures: 0,
        },
      });
      for (let i = 0; i < 100 && !app.get(CommitFeed).ready; i++)
        await new Promise((r) => setTimeout(r, 20));
      expect(app.get(CommitFeed).ready).toBe(true);
      const connectedAt = performance.now();
      socket = connect();
      expect(String((await once(socket, 'message'))[0])).toBe('wake');
      times.connectToSyncMs = performance.now() - connectedAt;
      await expect(http('/v1/admin/events', {})).rejects.toThrow('401');
      // Resolve each signal on the first complete SSE frame, regardless of TCP chunk boundaries.
      let signal: ((label: string) => void) | undefined;
      const snapshot = new Promise<void>((resolve) => {
        signal = (label) => {
          if (label === 'snapshot') resolve();
        };
      });
      stream = get(
        origin + '/v1/admin/events',
        { ca, headers: { cookie } },
        (res) => {
          let buffer = '';
          res.on('data', (chunk) => {
            buffer += chunk;
            let end;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
              const frame = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const label = frame.match(/^data: (\w+)$/m)?.[1];
              if (label) signal?.(label);
            }
          });
        },
      );
      await snapshot;
      const notify = once(socket, 'message').then(([frame]) => ({
        frame: String(frame),
        at: performance.now(),
        wall: Date.now(),
      }));
      const start = performance.now();
      const queued = http(
        '/v1/admin/devices/' + id + '/unlock-requests',
        { cookie },
        { reason: 'isolated fixture only', pulseMs: 1 },
      );
      const wake = await notify;
      expect(wake.frame).toBe('wake');
      times.enqueueRequestToWakeMs = wake.at - start;
      const { commandId } = await queued;
      // xmin still identifies the insert transaction before first delivery.
      const [clock] = await db.$queryRaw<
        { enabled: string }[]
      >`SELECT current_setting('track_commit_timestamp') AS enabled`;
      if (clock.enabled === 'on') {
        const [row] = await db.$queryRaw<
          { at: Date }[]
        >`SELECT pg_xact_commit_timestamp(xmin) AS at FROM "DeviceCommand" WHERE id=${commandId}`;
        times.commitToWakeMs = wake.wall - row.at.getTime();
      }
      const getAt = performance.now();
      const command = await http('/v1/device/commands/next', bearer);
      expect(command.commandId).toBe(commandId);
      times.authenticatedGetMs = performance.now() - getAt;
      times.wakeToRetrievalMs = performance.now() - wake.at;
      const delivered = (await http('/v1/admin/devices', { cookie })).find(
        (d: { id: string }) => d.id === id,
      );
      expect(delivered.commands[0].status).toBe('DELIVERED');
      expect(delivered.doorState).toBe('CLOSED');

      await http('/v1/device/commands/' + commandId + '/result', bearer, {
        result: 'REJECTED',
        reason: 'SIMULATED_NO_HARDWARE',
      });
      // Keep an HTTPS command fetch outstanding until the independent WSS
      // observation has been committed and the dashboard snapshot has arrived.
      let getFinished = false;
      const blocked = http('/v1/device/commands/next', {
        ...bearer,
        'x-fixture-hold': 'yes',
      }).then((value) => {
        getFinished = true;
        return value;
      });
      await arrived;
      const sse = new Promise<void>((resolve) => {
        signal = (label) => {
          if (label === 'devices') resolve();
        };
      });
      const edge = performance.now();
      const ack = once(socket, 'message');
      socket.send(JSON.stringify({ boot, state: 'OPEN', at: Date.now() }));
      expect(String((await ack)[0])).toBe('observed');
      times.debouncedReportToCommitAckMs = performance.now() - edge;
      await sse;
      const list = await http('/v1/admin/devices', { cookie });
      expect(list.find((d: any) => d.id === id).doorState).toBe('OPEN');
      times.reportToDashboardSnapshotMs = performance.now() - edge;
      expect(getFinished).toBe(false);
      releaseGet!();
      releaseGet = undefined;
      expect(await blocked).toBeNull();
      const closed = once(socket, 'close');
      socket.terminate();
      await closed;
      const reconnect = performance.now();
      socket = connect();
      await once(socket, 'message');
      times.reconnectToSyncMs = performance.now() - reconnect;
      // Keep changing the reed for longer than the 15s safety window while
      // every heartbeat POST incurs the observed physical HTTP delay.
      const latency: number[] = [];
      const heartbeatLatency: number[] = [];
      let edges = 0;
      for (let cycle = 0; cycle < 7; ++cycle) {
        const started = performance.now();
        const delayed = http('/v1/device/heartbeat', { ...bearer, 'x-fixture-delay': 'yes' }, {
          doorState: 'CLOSED', observedAtMs: Date.now(), outputState: 'INACTIVE',
          firmwareVersion: 'simulation', actuationEnabled: false, maxPulseMs: 0,
          diagnostics: { bootId: boot, uptimeMs: 2000 + cycle * 3000, resetReason: 'SW',
            communicationFailures: 0, wifiDisconnects: 0 },
        });
        do {
          await new Promise(r => setTimeout(r, 90));
          const changed = performance.now();
          const state = ++edges % 2 ? 'OPEN' : 'CLOSED';
          const at = Date.now();
          const invalidated = new Promise<void>(resolve => { signal = label => { if (label === 'devices') resolve(); }; });
          const ack = once(socket, 'message');
          socket.send(JSON.stringify({ boot, at, state }));
          expect(String((await ack)[0])).toBe('observed');
          await invalidated;
          const snapshot = (await http('/v1/admin/devices', { cookie })).find((d: any) => d.id === id);
          expect(snapshot).toMatchObject({ online: true, doorFresh: true, doorState: state,
            doorObservedAt: new Date(at).toISOString() });
          latency.push(performance.now() - changed);
        } while (performance.now() - started < 2350);
        expect(await delayed).toMatchObject({ accepted: true, doorAccepted: false });
        heartbeatLatency.push(performance.now() - started);
      }
      latency.sort((a,b) => a-b);
      times.observations = edges;
      times.edgeToSnapshotP50Ms = latency[Math.ceil(edges * .5) - 1];
      times.edgeToSnapshotP95Ms = latency[Math.ceil(edges * .95) - 1];
      times.maxInjectedHeartbeatMs = Math.max(...heartbeatLatency);
      console.log('Loopback fixture milliseconds', JSON.stringify(times));
    } finally {
      releaseGet?.();
      stream?.destroy();
      socket?.terminate();
      await db.deviceCommand.deleteMany({ where: { deviceId: id } });
      await db.lockerDevice.deleteMany({ where: { id } });
      await db.locker.deleteMany({ where: { id } });
      await app.close();
      rmSync(dir, { recursive: true });
      for (const [k, v] of Object.entries(prior)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  },
  60000,
);
