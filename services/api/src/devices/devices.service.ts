import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { customerPulseAllowed, physicalPilotLockerId } from '../customer/access-policy';
import { lockOwnerAccess, ownerActuationConfigured, type OwnerAccess } from '../owner/owner-policy';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import {
  reconciliationInput,
  unresolvedCommand,
} from './command-reconciliation';
import { DeviceReliabilityService } from './device-reliability.service';
import { freshnessMs, isFresh, isDoorObservation, observationClock, MAX_OBSERVATION_FUTURE_MS, parseDiagnostics } from './device-health';
import { PrismaService } from '../prisma/prisma.service';

export const HARD_MAX_PULSE_MS = 5000;
export const ONLINE_MS = 15000;
export const COMMAND_TTL_MS = 10000;
export const COOLDOWN_MS = 30000;
type CustomerPulse = {
  lockerId: string;
  endTime: Date;
  reservationId: string;
  owner?: OwnerAccess;
};
export type OutputObservationStatus = 'applied' | 'historical' | 'duplicate' | 'rejected';
const outcomes = ['OUTPUT_PULSE_COMPLETED', 'REJECTED', 'FAILED', 'UNKNOWN'];

function cooldownEnd(
  command: { issuedAt: Date; completedAt?: Date | null },
  administrator: boolean,
  fiveSecondCustomerPulse: boolean,
) {
  const configured = process.env.ADMIN_UNLOCK_COOLDOWN_MS;
  if (administrator && configured !== undefined) {
    const duration = configured === '5000' ? 5000 : COOLDOWN_MS;
    return (command.completedAt ?? command.issuedAt).getTime() + duration;
  }
  const customerCooldown = process.env.CUSTOMER_UNLOCK_COOLDOWN_MS ?? '5000';
  if (fiveSecondCustomerPulse && customerCooldown === '5000' && command.completedAt)
    return command.completedAt.getTime() + 5000;
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.DEVICE_BENCH_SHORT_COOLDOWN === '1' &&
    command.completedAt
  ) {
    return command.completedAt.getTime() + 5000;
  }
  return command.issuedAt.getTime() + COOLDOWN_MS;
}

@Injectable()
export class DevicesService {
  constructor(
    private readonly db: PrismaService,
    private readonly reliability: DeviceReliabilityService,
  ) {}

  async authenticate(header?: string) {
    if (!header?.startsWith('Bearer ') || header.length > 512) {
      await this.reliability.authenticationFailure();
      throw new UnauthorizedException();
    }
    const tokenHash = createHash('sha256')
      .update(header.slice(7))
      .digest('hex');
    const device = await this.db.lockerDevice.findUnique({
      where: { tokenHash },
    });
    if (!device?.enabled) {
      await this.reliability.authenticationFailure();
      throw new UnauthorizedException();
    }
    return device;
  }

  async list() {
    const devices = await this.db.lockerDevice.findMany({
      select: {
        id: true,
        lockerId: true,
        enabled: true,
        lastSeen: true,
        doorObservedAt: true,
        doorState: true,
        outputState: true,
        outputObservedAt: true,
        firmwareVersion: true,
        actuationEnabled: true,
        maxPulseMs: true,
        locker: { select: { code: true, displayName: true, isActive: true } },
        commands: {
          orderBy: { issuedAt: 'desc' },
          take: 5,
          include: { reconciliation: true },
        },
        _count: { select: { commands: { where: unresolvedCommand } } },
        commandReconciliations: {
          orderBy: { acknowledgedAt: 'desc' },
          take: 1,
        },
      },
    });
    const now = Date.now();
    const serverLimit = Number(process.env.DEVICE_MAX_PULSE_MS ?? 0);
    const configured =
      Number.isInteger(serverLimit) &&
      serverLimit > 0 &&
      serverLimit <= HARD_MAX_PULSE_MS;
    return devices.map((d) => {
      const online = isFresh(d.lastSeen, now);
      const doorStamp = d.doorObservedAt ?? d.lastSeen; // Unstamped legacy heartbeats report both together.
      const doorFresh = isFresh(doorStamp, now);
      const latest = d.commands[0];
      const review = d.commandReconciliations[0];
      const waitingForHeartbeat =
        !!review && (!d.lastSeen || d.lastSeen <= review.acknowledgedAt);
      const cooldownUntil = latest ? cooldownEnd(latest, true, false) : 0;
      const blockedReason = !d.enabled
        ? 'Device disabled'
        : !d.locker.isActive
          ? 'Locker inactive'
          : !online
            ? 'Device offline; waiting for heartbeat'
            : !doorFresh || d.doorState !== 'CLOSED'
              ? 'Door must have a recent CLOSED observation'
              : !configured
                ? 'Physical activation disabled on server'
                : !d.actuationEnabled || d.maxPulseMs <= 0
                  ? 'Physical activation disabled on device'
                  : (!isFresh(d.outputObservedAt ?? d.lastSeen, now) || d.outputState !== 'INACTIVE')
                    ? 'Output is not inactive'
                    : d._count.commands > 0
                      ? 'Previous command pending or unresolved; inspect before retrying'
                      : waitingForHeartbeat
                        ? 'Waiting for an accepted heartbeat after operator acknowledgement'
                        : cooldownUntil > now
                          ? 'Waiting for cooldown'
                          : null;
      const { _count, ...device } = d;
      return {
        ...device,
        unresolvedCommandCount: _count.commands,
        online,
        doorFresh,
        outputFresh: isFresh(d.outputObservedAt ?? d.lastSeen, now),
        snapshotAtMs: now,
        freshnessMs: freshnessMs(),
        unlock: {
          allowed: blockedReason === null,
          blockedReason,
          maxPulseMs: configured ? Math.min(serverLimit, d.maxPulseMs) : 0,
          cooldownUntil: cooldownUntil > now ? new Date(cooldownUntil) : null,
        },
        commands: d.commands.map((c) => ({
          ...c,
          status:
            c.result ??
            (c.expiresAt.getTime() <= now ? 'EXPIRED_UNKNOWN' : c.deliveredAt ? 'DELIVERED' : 'PENDING'),
        })),
      };
    });
  }

  // A reed report cannot refresh presence, change capability or acknowledge a command.
  async observeDoor(id: string, tokenHash: string, data: unknown, receivedAt = Date.now()) {
    if (!isDoorObservation(data)) throw new BadRequestException();
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      const clock = observationClock(data.at, receivedAt, Date.now());
      if (!clock) return false;
      const { sourceAt, observedAt } = clock;
      const updated = await tx.lockerDevice.updateMany({
        where: { id, enabled: true, tokenHash, health: { bootId: data.boot, offline: false },
          OR: [
            { doorSourceAt: { lt: sourceAt } },
            { doorSourceAt: null, OR: [{ doorObservedAt: null }, { doorObservedAt: { lt: sourceAt } }] },
          ] },
        data: { doorSourceAt: sourceAt, doorObservedAt: observedAt, doorState: data.state },
      });
      return updated.count === 1;
    });
  }

  async observeOutput(
    id: string, tokenHash: string, sample: { boot: string; at: number; output: string; seq: number },
    receivedAt = Date.now(),
  ): Promise<OutputObservationStatus> {
    if (typeof sample.boot !== 'string' || !/^[a-f0-9]{32}$/.test(sample.boot) ||
        !Number.isSafeInteger(sample.at) || sample.at <= 0 || !Number.isSafeInteger(sample.seq) ||
        sample.seq < 1 || sample.seq > 0xffffffff ||
        !['ACTIVE', 'INACTIVE'].includes(sample.output)) throw new BadRequestException();
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      const device = await tx.lockerDevice.findFirst({
        where: { id, enabled: true, tokenHash, health: { bootId: sample.boot } },
        include: { health: { select: { offline: true } } },
      });
      if (!device || sample.at > receivedAt + MAX_OBSERVATION_FUTURE_MS) return 'rejected';

      const clock = observationClock(sample.at, receivedAt, Date.now());
      const watermark = device.outputSourceAt ?? device.outputObservedAt ?? device.lastSeen;
      const apply = !!clock && !device.health?.offline && (!watermark || clock.sourceAt > watermark ||
        (clock.sourceAt.getTime() === watermark.getTime() && sample.output === 'INACTIVE' &&
          device.outputState !== 'INACTIVE'));
      const created = await tx.deviceEvent.createMany({ skipDuplicates: true, data: [{
        deviceId: id, severity: 'INFO', type: 'OUTPUT_TRANSITION', dedupeKey: `${id}:output:${sample.boot}:${sample.seq}`,
        details: { state: sample.output, at: sample.at, sequence: sample.seq, applied: apply },
      }] });
      if (!created.count) return 'duplicate';
      if (!apply) return 'historical';
      await tx.lockerDevice.update({ where: { id }, data: {
        outputSourceAt: clock.sourceAt, outputObservedAt: clock.observedAt, outputState: sample.output,
      } });
      return 'applied';
    });
  }

  async heartbeat(id: string, b: any, receivedAt = Date.now()) {
    if (
      !b ||
      !['OPEN', 'CLOSED', 'UNKNOWN'].includes(b.doorState) ||
      !['ACTIVE', 'INACTIVE'].includes(b.outputState) ||
      typeof b.firmwareVersion !== 'string' ||
      b.firmwareVersion.length > 80 ||
      typeof b.actuationEnabled !== 'boolean' ||
      !Number.isInteger(b.maxPulseMs) ||
      b.maxPulseMs < 0 ||
      b.maxPulseMs > HARD_MAX_PULSE_MS
    ) {
      throw new BadRequestException('Invalid heartbeat');
    }
    const diagnostics = parseDiagnostics(b.diagnostics);
    return this.db.$transaction(async (tx) => {
      // Validate both observation clocks under the shared device lock before
      // recording health events or invalidating commands for a new boot.
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      const device = await tx.lockerDevice.findUnique({ where: { id } });
      if (!device?.enabled) throw new UnauthorizedException();
      const now = Date.now();
      const clock = (at: unknown, label: string) => {
        if (at === undefined) return null;
        const sample = typeof at === 'number' ? observationClock(at, receivedAt, now) : null;
        if (!sample) throw new BadRequestException(`${label} observation timestamp outside freshness window`);
        return sample;
      };
      if (b.heartbeatAtMs !== undefined && (b.observedAtMs === undefined || b.outputObservedAtMs === undefined))
        throw new BadRequestException('Separate heartbeat clock requires both observation timestamps');
      const door = clock(b.observedAtMs, 'Door');
      const output = clock(b.outputObservedAtMs ?? b.observedAtMs, 'Output');
      const health = b.heartbeatAtMs === undefined ? door : clock(b.heartbeatAtMs, 'Heartbeat');
      const priorHeartbeat = device.heartbeatObservedAt ?? device.lastSeen;
      if ((!health && (device.doorObservedAt || device.heartbeatObservedAt)) ||
          (health && priorHeartbeat && health.sourceAt <= priorHeartbeat))
        return { accepted: false, ignored: true };
      const doorWatermark = device.doorSourceAt ?? device.doorObservedAt;
      const preserveDoor = !!(doorWatermark && (!door || door.sourceAt <= doorWatermark));
      const outputWatermark = device.outputSourceAt ?? device.outputObservedAt;
      const applyOutput = !outputWatermark || !!(output && output.sourceAt > outputWatermark);
      if (!(await this.reliability.heartbeat(tx, device, diagnostics, preserveDoor)))
        return { accepted: false, ignored: true };
      await tx.lockerDevice.update({
        where: { id },
        data: {
          heartbeatObservedAt: health?.sourceAt ?? null,
          ...(preserveDoor ? {} : { doorState: b.doorState, doorSourceAt: door?.sourceAt ?? null,
            doorObservedAt: door?.observedAt ?? null }),
          lastSeen: health?.observedAt ?? new Date(receivedAt),
          ...(applyOutput ? { outputState: b.outputState, outputSourceAt: output?.sourceAt ?? null,
            outputObservedAt: output?.observedAt ?? null } : {}),
          firmwareVersion: b.firmwareVersion,
          actuationEnabled: b.actuationEnabled,
          maxPulseMs: b.maxPulseMs,
        },
      });
      if (health && diagnostics?.bootId && typeof b.otaValidatingUpdate === 'string' &&
          /^[a-f0-9-]{36}$/.test(b.otaValidatingUpdate)) {
        await tx.firmwareUpdate.updateMany({where:{id:b.otaValidatingUpdate,deviceId:id,
          deliveredAt:{not:null},result:null,release:{version:b.firmwareVersion}},data:{progress:'VALIDATING'}});
      }
      return preserveDoor ? { accepted: true, doorAccepted: false } : { accepted: true };
    });
  }

  async enqueue(id: string, b: any, actor: string) {
    return this.db.$transaction(async (tx) => {
      const c = await this.createPulse(tx, id, b, actor);
      return { commandId: c.id, status: 'QUEUED', expiresAt: c.expiresAt };
    });
  }
  private async customerMaintenanceClear(tx: Prisma.TransactionClient) {
    const [state] = await tx.$queryRaw<{ clear: boolean }[]>`
      SELECT NOT EXISTS (SELECT FROM "OtaWindowRequest" WHERE status IN ('QUEUED','APPLYING'))
         AND NOT EXISTS (SELECT FROM "FirmwareUpdate" WHERE result='UNKNOWN' OR
           (result IS NULL AND ("deliveredAt" IS NOT NULL OR "expiresAt">clock_timestamp()))) AS clear`;
    return state?.clear === true;
  }

  async checkPulse(
    tx: Prisma.TransactionClient,
    id: string,
    b: { pulseMs: number; reason: string },
    scope?: CustomerPulse,
  ) {
    // Disabled by default. Operator must validate hardware and configure the same ceiling on ESP32.
    const limit = Number(process.env.DEVICE_MAX_PULSE_MS ?? 0);
    if (!Number.isInteger(limit) || limit <= 0 || limit > HARD_MAX_PULSE_MS)
      throw new ForbiddenException('Physical activation is not configured');
    if (
      !b ||
      !Number.isInteger(b.pulseMs) ||
      b.pulseMs <= 0 ||
      b.pulseMs > limit ||
      typeof b.reason !== 'string' ||
      b.reason.trim().length < 3 ||
      b.reason.length > 200
    ) {
      throw new BadRequestException(
        'Provide a bounded pulseMs and audit reason',
      );
    }
    // Serialize competing requests for this physical device, including across API processes.
    await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
    const d = await tx.lockerDevice.findUnique({
      where: { id },
      include: {
        locker: true,
        commandReconciliations: {
          orderBy: { acknowledgedAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!d) throw new NotFoundException();
    const owner = scope?.owner;
    const ownerPulse = owner && d.lockerId === physicalPilotLockerId &&
      b.pulseMs === HARD_MAX_PULSE_MS && ownerActuationConfigured()
      ? await lockOwnerAccess(tx, owner.sessionId, owner.policyVersion) : undefined;
    if (
      !d.enabled ||
      (scope && (d.lockerId !== scope.lockerId ||
        (owner ? !ownerPulse : !customerPulseAllowed(d.lockerId, b.pulseMs)))) ||
      !d.locker.isActive ||
      !d.actuationEnabled ||
      b.pulseMs > d.maxPulseMs
    )
      throw new ForbiddenException('Device is not armed or locker is inactive');
    if (scope && b.pulseMs === HARD_MAX_PULSE_MS && !(await this.customerMaintenanceClear(tx)))
      throw new ConflictException('OTA maintenance requires customer access to remain disabled');
    if (
      (scope && b.pulseMs === HARD_MAX_PULSE_MS && (!isFresh(d.doorObservedAt) || !isFresh(d.outputObservedAt))) ||
      !d.lastSeen ||
      !isFresh(d.lastSeen) ||
      !isFresh(d.doorObservedAt ?? d.lastSeen) ||
      (!isFresh(d.outputObservedAt ?? d.lastSeen) || d.outputState !== 'INACTIVE') ||
      d.doorState !== 'CLOSED'
    )
      throw new ConflictException(
        'Device is offline, active, or door is not CLOSED',
      );
    const recent = await tx.deviceCommand.findFirst({
      where: { deviceId: id },
      orderBy: { issuedAt: 'desc' },
    });
    const unresolved = await tx.deviceCommand.count({
      where: {
        AND: [
          scope
            ? { OR: [{ deviceId: id }, { lockerId: scope.lockerId }] }
            : { deviceId: id },
          unresolvedCommand,
        ],
      },
    });
    const review = scope
      ? await tx.deviceCommandReconciliation.findFirst({
          where: { command: { lockerId: scope.lockerId } },
          orderBy: { acknowledgedAt: 'desc' },
        })
      : d.commandReconciliations[0];
    if (review && (!d.lastSeen || d.lastSeen <= review.acknowledgedAt))
      throw new ConflictException(
        'Waiting for an accepted heartbeat after operator acknowledgement',
      );
    if (unresolved) {
      throw new ConflictException(
        'Cooldown or unresolved command; inspect the device before another request',
      );
    }

    const issuedAt = new Date();
    const retryAt = recent ? cooldownEnd(recent, !scope, !!scope && b.pulseMs === HARD_MAX_PULSE_MS) : 0;
    if (issuedAt.getTime() < retryAt)
      throw new ConflictException({
        code: 'COOLDOWN',
        message: 'Waiting for cooldown',
        retryAt: new Date(retryAt),
      });
    const deadline = Math.min(
      issuedAt.getTime() + COMMAND_TTL_MS,
      scope ? scope.endTime.getTime() - b.pulseMs : Infinity,
      ownerPulse ? ownerPulse.accessExpiresAt.getTime() - b.pulseMs :
        scope && b.pulseMs === HARD_MAX_PULSE_MS ? Number(process.env.CUSTOMER_PILOT_UNTIL_MS) - b.pulseMs : Infinity,
    );
    if (deadline <= issuedAt.getTime())
      throw new ConflictException('Insufficient time remaining for this pulse');
    return { lockerId: d.lockerId, issuedAt, deadline };
  }
  async createPulse(
    tx: Prisma.TransactionClient,
    id: string,
    b: { pulseMs: number; reason: string },
    actor: string,
    scope?: CustomerPulse & { requestKey: string },
  ) {
    const { lockerId, issuedAt, deadline } = await this.checkPulse(tx, id, b, scope);
    if (scope && !scope.owner && !customerPulseAllowed(lockerId, b.pulseMs))
      throw new ForbiddenException('Customer access is unavailable');
    return tx.deviceCommand.create({
      data: {
        deviceId: id,
        lockerId,
        requestedBy: actor,
        reason: b.reason.trim(),
        pulseMs: b.pulseMs,
        issuedAt,
        expiresAt: new Date(deadline),
        ...(scope && {
          reservationId: scope.reservationId,
          requestKey: scope.requestKey,
          ...(scope.owner && { ownerSessionId: scope.owner.sessionId, ownerPolicyVersion: scope.owner.policyVersion }),
        }),
      },
    });
  }

  async next(id: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      const d = await tx.lockerDevice.findUnique({
        where: { id },
        include: {
          locker: true,
          commandReconciliations: {
            orderBy: { acknowledgedAt: 'desc' },
            take: 1,
          },
        },
      });
      if (
        !d?.enabled ||
        !d.locker.isActive ||
        !d.actuationEnabled ||
        !d.lastSeen ||
        !isFresh(d.lastSeen) ||
        !isFresh(d.doorObservedAt ?? d.lastSeen) ||
        d.doorState !== 'CLOSED' ||
        (!isFresh(d.outputObservedAt ?? d.lastSeen) || d.outputState !== 'INACTIVE')
      )
        return null;
      const c = await tx.deviceCommand.findFirst({
        where: {
          deviceId: id,
          result: null,
          reconciliation: { is: null },
          expiresAt: { gt: new Date() },
          lockerId: d.lockerId,
        },
        orderBy: { issuedAt: 'asc' },
      });
      if (!c) return null;
      const review = d.commandReconciliations[0];
      if (
        (review && (!d.lastSeen || d.lastSeen <= review.acknowledgedAt)) ||
        (await tx.deviceCommand.count({
          where: { deviceId: id, id: { not: c.id }, ...unresolvedCommand },
        }))
      )
        return null;
      if (
        c.reservationId &&
        (await tx.deviceCommand.count({
          where: {
            id: { not: c.id },
            lockerId: c.lockerId,
            ...unresolvedCommand,
          },
        }))
      )
        return null;
      const limit = Number(process.env.DEVICE_MAX_PULSE_MS ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit <= 0 ||
        limit > HARD_MAX_PULSE_MS ||
        !Number.isInteger(c.pulseMs) ||
        c.pulseMs <= 0 ||
        c.pulseMs > limit ||
        c.pulseMs > d.maxPulseMs
      )
        return null;
      if (c.reservationId) {
        // One final MVCC snapshot; never acquire reservation locks after the device lock.
        const now = Date.now();
        const owner = c.ownerSessionId
          ? c.ownerPolicyVersion !== null && c.lockerId === physicalPilotLockerId &&
            c.pulseMs === HARD_MAX_PULSE_MS && ownerActuationConfigured() &&
            await lockOwnerAccess(tx, c.ownerSessionId, c.ownerPolicyVersion)
          : undefined;
        if (c.ownerSessionId
          ? !owner || owner.accessExpiresAt.getTime() <= now + c.pulseMs
          : !customerPulseAllowed(c.lockerId, c.pulseMs, now)) return null;
        if (c.pulseMs === HARD_MAX_PULSE_MS && !(await this.customerMaintenanceClear(tx))) return null;
        const authorized = await tx.deviceCommand.count({
          where: {
            id: c.id,
            reservationId: c.reservationId,
            deviceId: id,
            lockerId: c.lockerId,
            pulseMs: c.pulseMs,
            result: null,
            reconciliation: { is: null },
            expiresAt: { gt: new Date(now) },
            device: {
              is: {
                enabled: true,
                actuationEnabled: true,
                lockerId: c.lockerId,
                maxPulseMs: { gte: c.pulseMs },
                doorState: 'CLOSED',
                OR: [{ doorObservedAt: null }, { doorObservedAt: { gt: new Date(now - freshnessMs()), lte: new Date(now) } }],
                ...(c.pulseMs === HARD_MAX_PULSE_MS && {
                  doorObservedAt: { gt: new Date(now - freshnessMs()), lte: new Date(now) },
                  outputObservedAt: { gt: new Date(now - freshnessMs()), lte: new Date(now) },
                }),
                outputState: 'INACTIVE',
                lastSeen: {
                  gt: new Date(now - freshnessMs()),
                  lte: new Date(now),
                },
                locker: { is: { isActive: true } },
              },
            },
            reservation: {
              is: {
                lockerId: c.lockerId,
                status: 'CONFIRMED',
                startTime: { lte: new Date(now) },
                endTime: { gt: new Date(now + c.pulseMs) },
                access: {
                  is: {
                    paymentIntentId: { not: null },
                    paidAt: { not: null },
                    revokedAt: null,
                    paymentState: 'SUCCEEDED',
                  },
                },
              },
            },
          },
        });
        const finalNow = Date.now();
        if (!authorized || finalNow >= c.expiresAt.getTime() || (owner
          ? owner.accessExpiresAt.getTime() <= finalNow + c.pulseMs
          : !customerPulseAllowed(c.lockerId, c.pulseMs, finalNow))) return null;
      }
      if (!c.deliveredAt) {
        await tx.deviceCommand.update({
          where: { id: c.id },
          data: { deliveredAt: new Date() },
        });
        await this.reliability.event(
          tx,
          id,
          'COMMAND_DELIVERY_ATTEMPTED',
          `delivery:${c.id}`,
          { commandId: c.id },
        );
      }
      return {
        protocolVersion: 1,
        commandId: c.id,
        deviceId: id,
        lockerId: c.lockerId,
        type: 'UNLOCK_PULSE',
        issuedAt: c.issuedAt,
        expiresAt: c.expiresAt,
        pulseMs: c.pulseMs,
      };
    });
  }

  async reconcile(
    id: string,
    commandId: string,
    body: unknown,
    actor?: { sub?: string; role?: string },
  ) {
    const input = reconciliationInput(body, actor);
    return this.db.$transaction(async (tx) => {
      // Same lock order as enqueue, delivery, heartbeat, results and the expiry sweep.
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "DeviceCommand" WHERE "id" = ${commandId} FOR UPDATE`;
      const command = await tx.deviceCommand.findUnique({
        where: { id: commandId },
        include: { reconciliation: true },
      });
      if (!command || command.deviceId !== id) throw new NotFoundException();
      if (command.reconciliation) {
        const prior = command.reconciliation;
        if (
          prior.operatorId !== input.operatorId ||
          prior.reason !== input.reason ||
          prior.evidence !== input.evidence
        )
          throw new ConflictException(
            'An immutable acknowledgement already exists',
          );
        return {
          acknowledgement: prior,
          commandOutcome: command.result,
          unlockRequested: false,
        };
      }
      if (
        command.expiresAt.getTime() > Date.now() ||
        (command.result !== null && command.result !== 'UNKNOWN')
      )
        throw new ConflictException(
          'Only expired commands with an unknown outcome may be acknowledged',
        );
      if (
        await tx.deviceCommand.findFirst({
          where: {
            deviceId: id,
            id: { not: commandId },
            result: null,
            expiresAt: { gt: new Date() },
          },
        })
      )
        throw new ConflictException(
          'A live command exists; wait for its outcome or expiry before review',
        );
      const acknowledgement = await tx.deviceCommandReconciliation.create({
        data: {
          commandId,
          deviceId: id,
          ...input,
          originalResult: command.result,
          originalResultReason: command.resultReason,
          originalCompletedAt: command.completedAt,
        },
      });
      await this.reliability.event(
        tx,
        id,
        'COMMAND_UNCERTAINTY_ACKNOWLEDGED',
        `acknowledged:${commandId}`,
        {
          commandId,
          severity: 'WARNING',
          details: {
            operatorId: input.operatorId,
            acknowledgedAt: acknowledgement.acknowledgedAt.toISOString(),
            source: 'OPERATOR_REVIEW',
          },
        },
      );
      return {
        acknowledgement,
        commandOutcome: command.result,
        unlockRequested: false,
      };
    });
  }

  async result(id: string, commandId: string, b: any) {
    if (
      !b ||
      !outcomes.includes(b.result) ||
      typeof b.reason !== 'string' ||
      b.reason.length > 100
    )
      throw new BadRequestException('Invalid result');
    return this.db.$transaction(async (tx) => {
      // Match heartbeat/delivery lock order. Event foreign keys also lock the device.
      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "DeviceCommand" WHERE "id" = ${commandId} FOR UPDATE`;
      const c = await tx.deviceCommand.findUnique({
        where: { id: commandId },
        include: { reconciliation: true },
      });
      if (!c || c.deviceId !== id) throw new NotFoundException();
      if (c.result) {
        if (c.result !== b.result || c.resultReason !== b.reason)
          throw new ConflictException('Conflicting result');
        return { accepted: true };
      }
      await tx.deviceCommand.update({
        where: { id: commandId },
        data: {
          result: b.result,
          resultReason: b.reason,
          completedAt: new Date(),
        },
      });
      await this.reliability.event(
        tx,
        id,
        c.reconciliation
          ? 'COMMAND_LATE_RESULT_AFTER_RECONCILIATION'
          : b.result === 'UNKNOWN'
            ? 'COMMAND_OUTCOME_UNKNOWN'
            : 'COMMAND_RESULT_RECEIVED',
        `result:${commandId}`,
        {
          commandId,
          severity:
            b.result === 'UNKNOWN' || b.result === 'FAILED'
              ? 'WARNING'
              : 'INFO',
          details: {
            result: b.result,
            ...(c.reconciliation && {
              acknowledgedAt: c.reconciliation.acknowledgedAt.toISOString(),
            }),
          },
        },
      );
      return { accepted: true };
    });
  }
}
