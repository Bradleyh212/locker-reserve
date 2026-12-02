import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { IncomingMessage, Server } from 'node:http';
import { TLSSocket } from 'node:tls';
import { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { DevicesService } from './devices.service';
import { CommitFeed } from './commit-feed';

@Injectable()
export class DeviceSocket implements OnModuleDestroy {
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 512, perMessageDeflate: false });
  private readonly sessions = new Map<string, WebSocket>();
  private readonly attached = new Set<Server>();
  private pending = 0;
  constructor(private readonly devices: DevicesService, private readonly feed: CommitFeed) {}
  isConnected(id: string) {
    return this.sessions.get(id)?.readyState === WebSocket.OPEN;
  }
  private wake = (id: string) => {
    const socket = this.sessions.get(id);
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024) socket.send('wake');
  };
  attach(server: Server) {
    if (process.env.DEVICE_WSS_ENABLED !== 'true' || this.attached.has(server)) return;
    if (!this.attached.size) this.feed.on('locker_wake', this.wake);
    this.attached.add(server);
    server.on('upgrade', this.upgrade);
  }
  private upgrade = async (req: IncomingMessage, stream: Duplex, head: Buffer) => {
    stream.on('error', () => stream.destroy());
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    const secure = req.socket instanceof TLSSocket && req.socket.encrypted ||
      !!peer && peer === process.env.TRUSTED_PROXY_IP && req.headers['x-forwarded-proto'] === 'https';
    if (!secure || req.url !== '/v1/device/live' || req.headers.origin || this.pending >= 32 || this.sessions.size >= 1024) {
      stream.destroy();
      return;
    }
    this.pending++;
    const timeout = setTimeout(() => stream.destroy(), 4000);
    try {
      const device = await this.devices.authenticate(req.headers.authorization);
      if (!stream.destroyed) this.server.handleUpgrade(req, stream, head, socket => {
        this.sessions.get(device.id)?.terminate();
        this.sessions.set(device.id, socket);
        let alive = true;
        let busy = false;
        let frames = 0;
        socket.on('error', () => socket.terminate());
        socket.on('pong', () => { alive = true; });
        const ping = setInterval(() => {
          if (!alive) return socket.terminate();
          alive = false;
          frames = 0;
          socket.ping();
        }, 10000);
        // Require fresh bearer authentication periodically, also after rotation.
        const expiry = setTimeout(() => socket.close(1000), 300000);
        socket.on('close', () => {
          clearInterval(ping);
          clearTimeout(expiry);
          if (this.sessions.get(device.id) === socket) this.sessions.delete(device.id);
        });
        socket.on('message', async (raw, binary) => {
          if (binary || ++frames > 220) return socket.close(1008);
          if (busy) return; // Periodic HTTPS always reconciles current state.
          busy = true;
          try {
            const data = JSON.parse(raw.toString());
            if (!await this.devices.observeDoor(device.id, device.tokenHash, data)) return;
            if (socket.readyState === WebSocket.OPEN) socket.send('observed');
          } catch { socket.close(1008); }
          finally { busy = false; }
        });
        this.wake(device.id); // Resynchronize via authenticated GET even if a hint was lost.
      });
    } catch { stream.destroy(); }
    finally { clearTimeout(timeout); this.pending--; }
  };
  onModuleDestroy() {
    for (const server of this.attached) server.off('upgrade', this.upgrade);
    this.feed.off('locker_wake', this.wake);
    for (const socket of this.sessions.values()) socket.terminate();
    this.server.close();
  }
}
