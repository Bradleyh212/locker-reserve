import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { IncomingMessage, Server } from 'node:http';
import { TLSSocket } from 'node:tls';
import { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { DevicesService } from './devices.service';
import { CommitFeed } from './commit-feed';

import { DoorObservation, isDoorObservation, inObservationWindow } from './device-health';

@Injectable()
export class DeviceSocket implements OnModuleDestroy {
  private readonly logger = new Logger(DeviceSocket.name);
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 512, perMessageDeflate: false });
  private readonly sessions = new Map<string, WebSocket>();
  private readonly attached = new Set<Server>();
  private pending = 0;
  constructor(private readonly devices: DevicesService, private readonly feed: CommitFeed) {}
  isConnected(id: string) {
    return this.sessions.get(id)?.readyState === WebSocket.OPEN;
  }
  private firmwareHint = (id: string) => this.hint(id, 'ota_available');
  private wake = (id: string) => this.hint(id, 'wake');
  private wakeTrace = (payload: string) => {
    // PostgreSQL notifies both channels in order, after command commit.
    let trace: { deviceId?: unknown; commandId?: unknown };
    try { trace = JSON.parse(payload); } catch { return; }
    if (!trace || typeof trace.deviceId !== 'string' || typeof trace.commandId !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(trace.commandId)) return;
    const { deviceId, commandId } = trace;
    const socket = this.sessions.get(deviceId);
    this.logger.log({ event: 'device_command_wake', commandId,
      observedAt: new Date().toISOString(),
      socketReady: socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024 });
  };
  private hint(id: string, frame: 'wake' | 'ota_available') {
    const socket = this.sessions.get(id);
    if (socket?.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024) socket.send(frame);
  };
  attach(server: Server) {
    if (process.env.DEVICE_WSS_ENABLED !== 'true' || this.attached.has(server)) return;
    if (!this.attached.size) this.feed.on('locker_wake', this.wake).on('locker_wake_trace', this.wakeTrace).on('locker_firmware', this.firmwareHint);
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
        type ReceivedDoor = { sample: DoorObservation; receivedAt: number };
        let writing: ReceivedDoor | undefined;
        let latest: ReceivedDoor | undefined;
        const outputV2 = req.headers['x-locker-observation'] === '2';
        const outputCounts = { received: 0, applied: 0, historical: 0, duplicate: 0, rejected: 0 };
        const counts = { received: 0, accepted: 0, rejected: 0, coalesced: 0 };
        const current = () => this.sessions.get(device.id) === socket && socket.readyState === WebSocket.OPEN;
        const reply = (status: 'accepted' | 'rejected' | 'coalesced') => {
          counts[status]++;
          if (current() && socket.bufferedAmount < 1024) socket.send(status === 'accepted' ? 'observed' : status);
        };
        const drain = async (first: ReceivedDoor) => {
          writing = first;
          try {
            while (writing && current()) {
              const accepted = await this.devices.observeDoor(device.id, device.tokenHash, writing.sample, writing.receivedAt);
              reply(accepted ? 'accepted' : 'rejected');
              writing = latest;
              latest = undefined;
            }
          } catch {
            socket.close(1011);
          } finally {
            writing = latest = undefined;
          }
        };
        let frames = 0;
        let outputPending = 0;
        let outputWrites = Promise.resolve();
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
          latest = undefined;
          this.logger.log({ deviceId: device.id, event: 'wss-observation-session', door: counts, output: outputCounts });
          clearInterval(ping);
          clearTimeout(expiry);
          if (this.sessions.get(device.id) === socket) this.sessions.delete(device.id);
        });
        socket.on('message', (raw, binary) => {
          if (binary || ++frames > 220) return socket.close(1008);
          const receivedAt = Date.now();
          let sample: unknown;
          try { sample = JSON.parse(raw.toString()); } catch { return socket.close(1008); }
          if (sample && typeof sample === 'object' && 'output' in sample) {
            outputCounts.received++;
            if (++outputPending > 16) return socket.close(1013);
            const edge = sample as Parameters<DevicesService['observeOutput']>[2];
            outputWrites = outputWrites.then(async () => {
              if (!current()) return;
              const status = await this.devices.observeOutput(device.id, device.tokenHash, edge, receivedAt);
              outputCounts[status]++;
              if (current()) socket.send(outputV2 ? `out:${status[0]}:${edge.seq}` : `out:${edge.seq}`);
            }).catch(() => { socket.close(1008); }).finally(() => { outputPending--; });
            return;
          }
          counts.received++;
          if (!isDoorObservation(sample)) return socket.close(1008);
          if (!inObservationWindow(sample.at, receivedAt)) return reply('rejected');
          if (!writing) { void drain({ sample, receivedAt }); return; }
          // A physical socket belongs to one boot. Only a strictly newer sample
          // may displace the pending observation. Recheck under the DB lock on drain.
          if (sample.boot !== writing.sample.boot || sample.at <= (latest ?? writing).sample.at) return reply('rejected');
          if (latest) reply('coalesced');
          latest = { sample, receivedAt };
        });
        if (req.headers['x-locker-output'] === '1') socket.send(outputV2 ? 'output_v2' : 'output_v1');
        this.wake(device.id); // Resynchronize via authenticated GET even if a hint was lost.
      });
    } catch { stream.destroy(); }
    finally { clearTimeout(timeout); this.pending--; }
  };
  onModuleDestroy() {
    for (const server of this.attached) server.off('upgrade', this.upgrade);
    this.feed.off('locker_wake', this.wake).off('locker_wake_trace', this.wakeTrace).off('locker_firmware', this.firmwareHint);
    for (const socket of this.sessions.values()) socket.terminate();
    this.server.close();
  }
}
