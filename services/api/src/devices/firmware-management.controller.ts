import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceSocket } from './device-socket';
import { ONLINE_MS } from './devices.service';
import { unresolvedCommand } from './command-reconciliation';

const version = (s: string) =>
  /^ota-(dashboard-)?([1-9]\d*)-[0-9a-f]{12}$/.exec(s);
@Controller('v1/admin/devices')
@UseGuards(JwtAuthGuard)
export class FirmwareManagementController {
  constructor(
    private db: PrismaService,
    private socket: DeviceSocket,
  ) {}

  @Get(':id/firmware-management')
  async status(
    @Param('id') id: string,
    @Req() req: Request & { admin?: { role?: string; sub?: string } },
  ) {
    if (req.admin?.role !== 'admin' || !req.admin?.sub)
      throw new ForbiddenException();
    const device = await this.db.lockerDevice.findUnique({ where: { id } });
    if (!device) throw new NotFoundException();
    const [catalog, history, transition, unresolved, outputEvents] = await Promise.all([
      this.db.firmwareRelease.findMany({
        where: { deviceId: id },
        orderBy: { buildNumber: 'desc' },
        select: { id: true, version: true, buildNumber: true },
      }),
      this.db.firmwareUpdate.findMany({
        where: { deviceId: id },
        orderBy: { issuedAt: 'desc' },
        take: 20,
        select: {
          id: true,
          issuedAt: true,
          expiresAt: true,
          deliveredAt: true,
          progress: true,
          result: true,
          resultReason: true,
          completedAt: true,
          release: { select: { version: true } },
        },
      }),
      this.db.otaWindowRequest.findFirst({
        orderBy: { requestedAt: 'desc' },
        select: { operation: true, status: true, finishedAt:true },
      }),
      this.db.deviceCommand.count({
        where: { deviceId: id, ...unresolvedCommand },
      }),
      this.db.deviceEvent.findMany({
        where: { deviceId: id, type: 'OUTPUT_TRANSITION' },
        orderBy: [{timestamp:'desc'}, {id:'desc'}], take: 16, select: {id:true, details:true},
      }),
    ]);
    const family = version(device.firmwareVersion);
    const releases = catalog.filter(
      (r) =>
        family &&
        version(r.version)?.[1] === family[1] &&
        version(r.version) &&
        r.buildNumber > Number(family[2]),
    );
    const online =
      !!device.lastSeen && Date.now() - device.lastSeen.getTime() < ONLINE_MS;
    const effectiveOpen =
      process.env.OTA_ENABLED === 'true' &&
      process.env.CUSTOMER_UNLOCK_PULSE_MS === '0' &&
      process.env.DEVICE_MAX_PULSE_MS === '0';
    const control = process.env.OTA_WINDOW_CONTROL === 'true';
    const open = effectiveOpen && (!control || (transition?.operation === 'open' && transition.status === 'APPLIED'));
    const capability =
      family &&
      (family[1]
        ? device.actuationEnabled && device.maxPulseMs === 5000
        : !device.actuationEnabled && device.maxPulseMs === 0);
    const active = await this.db.firmwareUpdate.count({
      where: {
        deviceId: id,
        result: null,
        OR: [{ deliveredAt: { not: null } }, { expiresAt: { gt: new Date() } }],
      },
    });
    return {
      outputEvents: outputEvents.flatMap(event => {
        const details = event.details as {at?: number; state?: string; applied?: boolean} | null;
        return details && Number.isSafeInteger(details.at) && ['ACTIVE','INACTIVE'].includes(details.state ?? '')
          ? [{id:event.id, at:details.at!, state:details.state, applied:details.applied}] : [];
      }).sort((a,b) => b.at - a.at),
      installed: device.firmwareVersion,
      capable: !!family,
      transport: !online
        ? 'Offline'
        : this.socket.isConnected(id)
          ? 'WSS connected'
          : 'HTTPS polling fallback',
      open,
      effectiveOpen,
      control,
      latestCompatible: catalog.find(r => family && version(r.version)?.[1] === family[1] && version(r.version))?.version ?? null,
      transition,
      releases,
      history,
      eligible:
        !!capability &&
        open &&
        online &&
        device.enabled &&
        device.outputState === 'INACTIVE' &&
        !active &&
        !unresolved,
    };
  }

  @Post(':id/firmware-window')
  async request(
    @Param('id') id: string,
    @Body() body: { operation?: unknown; reason?: unknown },
    @Req() req: Request & { admin?: { sub?: string; role?: string } },
  ) {
    const actor = req.admin?.sub;
    if (
      !actor ||
      req.admin?.role !== 'admin' ||
      process.env.OTA_WINDOW_CONTROL !== 'true'
    )
      throw new ForbiddenException();
    if (
      !req.is('application/json') ||
      !process.env.CORS_ORIGIN ||
      req.headers.origin !== process.env.CORS_ORIGIN
    )
      throw new ForbiddenException(
        'Use the same-origin administration dashboard',
      );
    const revision = process.env.OTA_CONTROLLER_REVISION ?? '';
    if (!/^[a-f0-9]{40}$/.test(revision))
      throw new ConflictException('Controller revision unavailable');
    const op = body?.operation,
      reason = body?.reason;
    if (
      (op !== 'open' && op !== 'close') ||
      typeof reason !== 'string' ||
      reason.trim().length < 10 ||
      reason.length > 500
    )
      throw new BadRequestException(
        'Choose open or close and provide an audit reason (10–500 characters)',
      );
    if ((process.env.OTA_ENABLED === 'true') === (op === 'open'))
      throw new ConflictException('Window is already in the requested state');
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(180131020)`;
      const target = await tx.lockerDevice.findUnique({
        where: { id },
        select: { enabled: true, firmwareVersion: true },
      });
      if (!target?.enabled || !version(target.firmwareVersion))
        throw new ConflictException('Select an enrolled device');
      const [row] = await tx.$queryRaw<
        { safe: boolean }[]
      >`SELECT ota_window_safe() AS safe`;
      if (
        !row.safe ||
        (await tx.otaWindowRequest.count({
          where: { status: { in: ['QUEUED', 'APPLYING'] } },
        }))
      )
        throw new ConflictException(
          'Check device freshness, inactive outputs, outstanding commands, updates and window requests',
        );
      return tx.otaWindowRequest.create({
        data: {
          id: randomUUID(),
          operation: op,
          actor,
          revision,
          reason: reason.trim(),
        },
        select: { id: true, status: true },
      });
    });
  }
}
