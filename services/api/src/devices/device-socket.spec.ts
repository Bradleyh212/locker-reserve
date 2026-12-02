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
  const observeDoor = jest.fn().mockResolvedValue(true);
  const gateway = new DeviceSocket({ authenticate: async (h: string) => {
    if (!['Bearer a', 'Bearer b'].includes(h)) throw Error();
    return { id: h.slice(-1), tokenHash: 'fixture' };
  }, observeDoor } as any, feed);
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
    const replaced = once(a, 'close');
    const again = open('a');
    await Promise.all([replaced, once(again, 'message')]);
    // Hold the concurrent command response until the reed observation is acknowledged.
    const received = once(server, 'request');
    const pending = get(url.replace('wss:', 'https:').replace('/live', '/commands/next'),
      { ca, headers: { Authorization: 'Bearer a' }, agent: false });
    const completed = once(pending, 'response');
    const [, response] = await received;
    try {
      const sample = { boot: 'fixture-boot', at: Date.now(), state: 'OPEN' };
      const ack = once(again, 'message');
      again.send(JSON.stringify(sample));
      expect(String((await ack)[0])).toBe('observed');
      expect(observeDoor).toHaveBeenCalledWith('a', 'fixture', sample);
      expect(response.writableEnded).toBe(false);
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
