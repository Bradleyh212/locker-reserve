import { Controller, ForbiddenException, Get, HttpException, NotFoundException, OnModuleDestroy, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CommitFeed } from './commit-feed';

@Controller('v1/admin/events')
@UseGuards(JwtAuthGuard)
export class AdminEventsController implements OnModuleDestroy {
  private readonly clients = new Map<Response, string>();
  constructor(private readonly feed: CommitFeed) {
    feed.on('locker_admin', this.notify);
    feed.on('unavailable', this.disconnect);
  }
  private notify = (kind: string) => {
    if (kind !== 'devices' && kind !== 'inventory') return;
    for (const res of this.clients.keys()) {
      if (!res.write('data: ' + kind + '\n\n')) res.end();
    }
  };
  private disconnect = () => {
    for (const res of this.clients.keys()) res.end();
  };
  @Get()
  stream(@Req() req: { admin?: { role?: string; sub?: string; exp?: number } }, @Res() res: Response) {
    const user = req.admin;
    if (user?.role !== 'admin' || !user.sub?.trim() || !Number.isFinite(user.exp) ||
        user.exp! * 1000 <= Date.now()) throw new ForbiddenException();
    if (process.env.ADMIN_SSE_ENABLED !== 'true') throw new NotFoundException();
    if (!this.feed.ready) throw new ServiceUnavailableException();
    if (this.clients.size >= 128 || [...this.clients.values()].filter(x => x === user.sub).length >= 8)
      throw new HttpException('Stream limit reached', 429);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    this.clients.set(res, user.sub);
    res.write('retry: 3000\ndata: snapshot\n\n');
    const keepalive = setInterval(() => { if (!res.write(': heartbeat\n\n')) res.end(); }, 15000);
    const expiry = setTimeout(() => res.end(), Math.min(300000, user.exp! * 1000 - Date.now()));
    res.once('close', () => {
      clearInterval(keepalive);
      clearTimeout(expiry);
      this.clients.delete(res);
    });
  }
  onModuleDestroy() {
    this.feed.off('locker_admin', this.notify);
    this.feed.off('unavailable', this.disconnect);
    this.disconnect();
  }
}
