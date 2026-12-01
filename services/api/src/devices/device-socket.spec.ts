import { createServer } from 'node:http';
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
  const server = createServer();
  gateway.attach(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1/device/live';
  const open = (id: string) => new WebSocket(url, { headers: { Authorization: 'Bearer ' + id } });
  try {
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
    const ack = once(again, 'message');
    again.send(JSON.stringify({ state: 'OPEN' }));
    expect(String((await ack)[0])).toBe('observed');
    expect(observeDoor).toHaveBeenCalledWith('a', 'fixture', { state: 'OPEN' });
    expect(other).not.toHaveBeenCalled();
  } finally {
    gateway.onModuleDestroy();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (old === undefined) delete process.env.DEVICE_WSS_ENABLED;
    else process.env.DEVICE_WSS_ENABLED = old;
  }
});
