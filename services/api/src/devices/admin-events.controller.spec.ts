import { EventEmitter } from 'node:events';
import { AdminEventsController } from './admin-events.controller';
import { CommitFeed } from './commit-feed';

it('checks the administrator, resets each subscription, and drops disconnected listeners', () => {
  const old = process.env.ADMIN_SSE_ENABLED;
  process.env.ADMIN_SSE_ENABLED = 'true';
  const feed = new CommitFeed();
  feed.ready = true;
  const controller = new AdminEventsController(feed);
  const res = Object.assign(new EventEmitter(), {
    write: jest.fn().mockReturnValue(true), set: jest.fn(),
    end: jest.fn(() => res.emit('close')),
  });
  const admin = { role: 'admin', sub: 'operator', exp: Date.now()/1000 + 60 };
  try {
    expect(() => controller.stream({}, res as any)).toThrow();
    expect(() => controller.stream({admin:{...admin,role:'customer'}}, res as any)).toThrow();
    controller.stream({admin}, res as any);
    expect(res.write).toHaveBeenLastCalledWith(expect.stringContaining('data: snapshot'));
    feed.emit('locker_admin', 'devices');
    expect(res.write).toHaveBeenLastCalledWith('data: devices\n\n');
    feed.emit('unavailable');
    expect(res.end).toHaveBeenCalledTimes(1);
    feed.emit('locker_admin','inventory');
    expect(res.write).toHaveBeenCalledTimes(2);
    controller.stream({admin}, res as any);
    expect(res.write).toHaveBeenLastCalledWith(expect.stringContaining('data: snapshot'));
  } finally {
    controller.onModuleDestroy();
    if (old === undefined) delete process.env.ADMIN_SSE_ENABLED;
    else process.env.ADMIN_SSE_ENABLED = old;
  }
});
