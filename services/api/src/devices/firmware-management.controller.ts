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
import { isFresh } from './device-health';
import { ONLINE_MS } from './devices.service';
import { inMaintenancePeriod } from './ota-schedule';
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
    const device = await this.db.lockerDevice.findUnique({ where: { id },include:{locker:true} });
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
          release: { select: { version: true } },
        },
      }),
      this.db.otaWindowRequest.findFirst({
        orderBy: { requestedAt: 'desc' },
        select: { operation: true, status: true },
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
    const open =
      process.env.OTA_ENABLED === 'true' &&
      process.env.CUSTOMER_UNLOCK_PULSE_MS === '0' &&
      process.env.DEVICE_MAX_PULSE_MS === '0';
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
    const pilot = process.env.OTA_PILOT_ENABLED === 'true' && process.env.OTA_ENABLED !== 'true' &&
      process.env.CUSTOMER_UNLOCK_PULSE_MS === '0' && device.maintenanceProtocol === 1;
    const now = new Date();
    const ttl = Number(process.env.OTA_UPDATE_TTL_MS ?? 600000);
    const intervalEnd = new Date(+now + ttl + 300000);
    const [reservation, fence] = pilot ? await Promise.all([
      this.db.reservation.findFirst({where:{lockerId:device.lockerId,startTime:{lt:intervalEnd},endTime:{gt:now},
        OR:[{status:'CONFIRMED'},{status:'HOLD',expiresAt:{gt:now}}]},select:{id:true}}),
      this.db.otaDeploymentFence.findUnique({where:{id:1}})
    ]) : [null,null];
    const policyDeferral = device.updatePolicy === 'MANUAL' ? null :
      process.env.OTA_AUTO_PAUSED !== 'false' ? 'Automatic installation is paused' :
      device.updatePolicy === 'SCHEDULED' && !inMaintenancePeriod(now,device.maintenanceStartUtc,
        device.maintenanceMinutes,Math.ceil(ttl/60000)+5) ? 'Outside the configured UTC maintenance period' : null;
    const unavailable = !device.enabled || !online ? 'Device offline or disabled' :
      !capability ? 'Firmware capability mismatch' :
      !open && !pilot ? 'Supervised maintenance window closed' :
      device.locker?.maintenanceUpdateId ? 'Locker maintenance in progress or awaiting recovery' :
      pilot && !isFresh(device.lastSeen) ? 'Fresh device presence required' :
      pilot && !releases.length ? 'No newer compatible firmware available' :
      pilot && (!fence || fence.blocked) ? 'Deployment fence is closed' :
      reservation ? 'Reservation overlaps the maintenance interval' :
      active ? 'Installation already in progress' : unresolved ? 'Unresolved unlock command' :
      device.outputState !== 'INACTIVE' || (pilot && !isFresh(device.outputObservedAt)) ? 'Fresh inactive output required' :
      pilot && (device.doorState !== 'CLOSED' || !isFresh(device.doorObservedAt)) ? 'Fresh closed door required' : null;
    return {
      observedAtMs: now.getTime(),
      outputEvents: outputEvents.flatMap(event => {
        const details = event.details as {at?: number; state?: string} | null;
        return details && Number.isSafeInteger(details.at) && ['ACTIVE','INACTIVE'].includes(details.state ?? '')
          ? [{id:event.id, at:details.at!, state:details.state}] : [];
      }).sort((a,b) => b.at - a.at),
      policy: device.updatePolicy,
      startUtc: device.maintenanceStartUtc,
      minutes: device.maintenanceMinutes,
      pilot,
      maintenanceUpdateId: device.locker?.maintenanceUpdateId,
      deferredReason: unavailable ?? (pilot ? policyDeferral : null),
      automaticPaused: process.env.OTA_AUTO_PAUSED !== 'false',
      installed: device.firmwareVersion,
      capable: !!family,
      transport: !online
        ? 'Offline'
        : this.socket.isConnected(id)
          ? 'WSS connected'
          : 'HTTPS polling fallback',
      open,
      control: process.env.OTA_WINDOW_CONTROL === 'true',
      transition,
      releases,
      history,
      eligible: unavailable === null,
    };
  }

  @Post(':id/firmware-policy')
  async changePolicy(@Param('id') id: string, @Body() body: Record<string, unknown>,
    @Req() req: Request & {admin?:{sub?:string;role?:string}}) {
    if (!req.admin?.sub || req.admin.role !== 'admin' || !process.env.CORS_ORIGIN ||
        req.headers.origin !== process.env.CORS_ORIGIN || !req.is('application/json')) throw new ForbiddenException();
    const policy = body?.policy, start = body?.startUtc, minutes = body?.minutes;
    if (!['MANUAL','SCHEDULED','AUTOMATIC'].includes(String(policy)) ||
      typeof body?.reason !== 'string' || body.reason.trim().length < 10 || body.reason.length > 500 ||
      (policy === 'SCHEDULED' && (!Number.isInteger(start) || Number(start)<0 || Number(start)>1439 ||
        !Number.isInteger(minutes) || Number(minutes)<15 || Number(minutes)>1440)))
      throw new BadRequestException('Provide a valid policy, UTC schedule and audit reason');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "LockerDevice" WHERE id=${id} FOR UPDATE`;
      const device = await tx.lockerDevice.findUnique({where:{id},include:{locker:true}});
      if (!device) throw new NotFoundException();
      if (device.locker.maintenanceUpdateId || (policy !== 'MANUAL' &&
        (!device.enabled || device.maintenanceProtocol !== 1 || process.env.OTA_PILOT_ENABLED !== 'true')))
        throw new ConflictException('An idle, enrolled pilot device is required');
      await tx.lockerDevice.update({where:{id},data:{updatePolicy:String(policy),
        maintenanceStartUtc:policy === 'SCHEDULED'?Number(start):null,maintenanceMinutes:policy === 'SCHEDULED'?Number(minutes):null}});
      await tx.deviceEvent.create({data:{deviceId:id,type:'OTA_POLICY_CHANGED',severity:'INFO',
        dedupeKey:randomUUID(),details:{policy:String(policy),actor:req.admin!.sub!,reason:String(body.reason),
        ...(policy === 'SCHEDULED'?{startUtc:Number(start),minutes:Number(minutes)}:{})}}});
      return {accepted:true};
    });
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
