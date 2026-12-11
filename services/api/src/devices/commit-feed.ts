import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { Client } from 'pg';

@Injectable()
export class CommitFeed extends EventEmitter implements OnModuleInit, OnModuleDestroy {
  ready = false;
  private stopped = false;
  private client?: Client;
  private retry?: NodeJS.Timeout;
  onModuleInit() {
    if (process.env.DEVICE_WSS_ENABLED === 'true' || process.env.ADMIN_SSE_ENABLED === 'true') void this.listen();
  }
  private async listen() {
    const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 4000 });
    this.client = client;
    const lost = () => {
      if (this.client !== client) return;
      this.client = undefined;
      this.ready = false;
      this.emit('unavailable');
      void client.end().catch(() => {});
      if (!this.stopped) this.retry = setTimeout(() => void this.listen(), 2000);
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', msg => {
      if (this.client === client) this.emit(msg.channel, msg.payload);
    });
    try {
      await client.connect();
      await client.query('LISTEN locker_wake; LISTEN locker_wake_trace; LISTEN locker_admin; LISTEN locker_firmware');
      this.ready = this.client === client;
    } catch { lost(); }
  }
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.retry);
    const client = this.client;
    this.client = undefined;
    await client?.end().catch(() => {});
  }
}
