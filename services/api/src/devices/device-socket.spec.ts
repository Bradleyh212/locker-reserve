import { createServer, get } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { CommitFeed } from './commit-feed';
import { DeviceSocket } from './device-socket';

it('isolates authenticated sockets, replaces a duplicate and resyncs on reconnect', async () => {
  const old = process.env.DEVICE_WSS_ENABLED;
  process.env.DEVICE_WSS_ENABLED = 'true';
  const feed = new CommitFeed();
  const observeOutput = jest.fn().mockResolvedValue('applied');
  const observeDoor = jest.fn().mockResolvedValue(true);
  const gateway = new DeviceSocket({ authenticate: async (h: string) => {
    if (!['Bearer a', 'Bearer b'].includes(h)) throw Error();
    return { id: h.slice(-1), tokenHash: 'fixture' };
  }, observeDoor, observeOutput } as any, feed);
  const dir = mkdtempSync(join(tmpdir(), 'locker-wss-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-keyout', join(dir,'key'), '-out', join(dir,'cert')], { stdio: 'ignore' });
  const ca = readFileSync(join(dir,'cert'));
  const server = createServer({ cert: ca, key: readFileSync(join(dir,'key')) });
  gateway.attach(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'wss://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1/device/live';
  const open = (id: string) => new WebSocket(url, { ca, headers: { Authorization: 'Bearer ' + id } });
  try {
    await once(new WebSocket(url), 'error'); // Untrusted certificate
    await once(open('invalid'), 'error');
    const a = open('a'), b = open('b');
    await Promise.all([once(a, 'message'), once(b, 'message')]);
    const other = jest.fn();
    b.on('message', other);
    const next = once(a, 'message');
    feed.emit('locker_wake', 'a');
    expect(String((await next)[0])).toBe('wake');
    const firmware = once(a, 'message');
    feed.emit('locker_firmware', 'a');
    expect(String((await firmware)[0])).toBe('ota_available');
    const edge = {boot:'a'.repeat(32), at:Date.now(), seq:17, output:'INACTIVE'};
    const stored = once(a, 'message');
    a.send(JSON.stringify(edge));
    expect(String((await stored)[0])).toBe('out:17');
    expect(observeOutput).toHaveBeenCalledWith('a', 'fixture', edge, expect.any(Number));
    const v2 = new WebSocket(url, { ca, headers: {
      Authorization: 'Bearer a', 'X-Locker-Output': '1', 'X-Locker-Observation': '2',
    } });
    const receivedFrames: string[] = [];
    await new Promise<void>(resolve => v2.on('message', raw => {
      receivedFrames.push(String(raw));
      if (receivedFrames.length === 2) resolve();
    }));
    expect(receivedFrames).toEqual(['output_v2', 'wake']);
    for (const [status, code] of [['applied','a'], ['historical','h'], ['duplicate','d'], ['rejected','r']]) {
      observeOutput.mockResolvedValueOnce(status);
      const reply = once(v2, 'message');
      v2.send(JSON.stringify(edge));
      expect(String((await reply)[0])).toBe(`out:${code}:17`);
    }
    const replaced = once(v2, 'close');
    const again = open('a');
    await Promise.all([replaced, once(again, 'message')]);
    // Hold the concurrent command response until the reed observation is acknowledged.
    const received = once(server, 'request');
    const pending = get(url.replace('wss:', 'https:').replace('/live', '/commands/next'),
      { ca, headers: { Authorization: 'Bearer a' }, agent: false });
    const completed = once(pending, 'response');
    const [, response] = await received;
    try {
      const sample = { boot: 'a'.repeat(32), at: Date.now(), state: 'OPEN' };
      const ack = once(again, 'message');
      again.send(JSON.stringify(sample));
      expect(String((await ack)[0])).toBe('observed');
      expect(observeDoor).toHaveBeenCalledWith('a', 'fixture', sample, expect.any(Number));
      expect(response.writableEnded).toBe(false);

      // Force backpressure deterministically; a late intermediate frame must
      // neither overwrite the latest pending sample nor cause another DB write.
      let release!: (value: boolean) => void;
      observeDoor.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
      const frames: string[] = [];
      again.on('message', raw => frames.push(String(raw)));
      const reply = once(again, 'message');
      const send = (offset: number) => again.send(JSON.stringify({ ...sample, at: sample.at + offset }));
      [1, 2, 4, 3].forEach(send);
      expect(String((await reply)[0])).toBe('coalesced');
      release(true);
      for (let i = 0; i < 100 && frames.length < 4; ++i) await new Promise(r => setTimeout(r, 5));
      expect(frames.sort()).toEqual(['coalesced', 'observed', 'observed', 'rejected']);
      expect(observeDoor.mock.calls.map(call => call[2].at)).toEqual([sample.at, sample.at + 1, sample.at + 4]);
    } finally {
      response.writeHead(204).end();
      const [reply] = await completed;
      reply.resume();
    }
    expect(other).not.toHaveBeenCalled();
  } finally {
    rmSync(dir,{ recursive: true });
    gateway.onModuleDestroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (old === undefined) delete process.env.DEVICE_WSS_ENABLED;
    else process.env.DEVICE_WSS_ENABLED = old;
  }
});
