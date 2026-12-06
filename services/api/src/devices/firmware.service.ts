import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { constants } from 'fs';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { open } from 'fs/promises';
import { basename, dirname, resolve } from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { unresolvedCommand } from './command-reconciliation';
import { ONLINE_MS } from './devices.service';

const results = ['UPDATED', 'REJECTED', 'FAILED', 'UNKNOWN'];
const DEFAULT_MAX_IMAGE_BYTES = 1310720;
const DEFAULT_UPDATE_TTL_MS = 600000;
const DEFAULT_DELIVERED_GRACE_MS = 300000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function dashboardFamily(version: string | null) {
  return version?.startsWith('ota-dashboard-') === true;
}

function dashboardWindowDisarmed() {
  return (
    process.env.DEVICE_MAX_PULSE_MS === '0' &&
    process.env.CUSTOMER_UNLOCK_PULSE_MS === '0'
  );
}

function mayDeliver(installed: string | null, target: string) {
  const dashboard = dashboardFamily(target);
  return (
    dashboardFamily(installed) === dashboard &&
    (!dashboard || dashboardWindowDisarmed())
  );
}

@Injectable()
export class FirmwareService {
  constructor(private readonly db: PrismaService) {}

  isEnabled() {
    return process.env.OTA_ENABLED === 'true';
  }

  private requireEnabled() {
    if (!this.isEnabled())
      throw new ForbiddenException('Firmware OTA is disabled');
    this.releaseDirectory();
  }

  private configuredNumber(name: string, fallback: number) {
    const value = process.env[name];
    if (value === undefined || value === '') return fallback;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0)
      throw new InternalServerErrorException(`${name} is invalid`);
    return parsed;
  }

  private releaseDirectory() {
    const configured = process.env.FIRMWARE_RELEASE_DIR;
    if (!configured)
      throw new InternalServerErrorException(
        'Firmware release directory is not configured',
      );
    return resolve(configured);
  }

  private safeReleasePath(fileName: string) {
    if (
      !fileName ||
      fileName === '.' ||
      fileName === '..' ||
      fileName.includes('/') ||
      fileName.includes('\\') ||
      basename(fileName) !== fileName
    )
      throw new NotFoundException('Firmware release file is unavailable');
    const directory = this.releaseDirectory();
    const filePath = resolve(directory, fileName);
    if (dirname(filePath) !== directory)
      throw new NotFoundException('Firmware release file is unavailable');
    return filePath;
  }

  private async releaseFile(release: {
    fileName: string;
    sizeBytes: number;
    sha256: string;
  }) {
    const filePath = this.safeReleasePath(release.fileName);
    try {
      const file = await open(
        filePath,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const details = await file.stat();
        if (
          !details.isFile() ||
          details.size > DEFAULT_MAX_IMAGE_BYTES ||
          details.size !== release.sizeBytes
        )
          throw new ConflictException('Firmware release size does not match');
        const bytes = await file.readFile();
        if (
          bytes.length !== release.sizeBytes ||
          createHash('sha256').update(bytes).digest('hex') !== release.sha256
        )
          throw new ConflictException('Firmware release digest does not match');
        return bytes;
      } finally {
        await file.close();
      }
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException
      )
        throw error;
      if (
        ['ENOENT', 'ELOOP'].includes(
          (error as NodeJS.ErrnoException).code ?? '',
        )
      )
        throw new NotFoundException('Firmware release file is unavailable');
      throw error;
    }
  }

  async listReleases(deviceId: string) {
    this.requireEnabled();
    if (!deviceId) throw new BadRequestException('deviceId is required');
    return this.db.firmwareRelease.findMany({
      where: { deviceId },
      orderBy: [{ createdAt: 'desc' }, { buildNumber: 'desc' }],
      select: {
        id: true,
        deviceId: true,
        version: true,
        buildNumber: true,
        sha256: true,
        sizeBytes: true,
        notes: true,
        createdAt: true,
      },
    });
  }

  async next(deviceId: string, installed: string | null) {
    this.requireEnabled();
    const now = new Date();
    const graceStart = new Date(
      now.getTime() -
        this.configuredNumber(
          'OTA_DELIVERED_GRACE_MS',
          DEFAULT_DELIVERED_GRACE_MS,
        ),
    );
    const updates = await this.db.firmwareUpdate.findMany({
      where: {
        deviceId,
        result: null,
        OR: [
          { deliveredAt: null, expiresAt: { gt: now } },
          { deliveredAt: { not: null, gt: graceStart } },
        ],
      },
      include: { release: true },
      orderBy: { issuedAt: 'desc' },
    });

    for (const update of updates) {
      if (!mayDeliver(installed, update.release.version)) continue;
      try {
        await this.releaseFile(update.release);
      } catch {
        continue;
      }
      if (!update.deliveredAt) {
        const claimed = await this.db.firmwareUpdate.updateMany({
          where: { id: update.id, deliveredAt: null, result: null },
          data: { deliveredAt: now },
        });
        if (claimed.count !== 1) continue;
      }
      return {
        lifecycle: true,
        protocolVersion: 1,
        updateId: update.id,
        releaseId: update.releaseId,
        version: update.release.version,
        buildNumber: update.release.buildNumber,
        sizeBytes: update.release.sizeBytes,
        sha256: update.release.sha256,
        issuedAt: update.issuedAt,
        expiresAt: update.expiresAt,
      };
    }
    return null;
  }

  async download(deviceId: string, updateId: string, installed: string | null) {
    this.requireEnabled();
    const update = await this.db.firmwareUpdate.findUnique({
      where: { id: updateId },
      include: { release: true },
    });
    if (!update || update.deviceId !== deviceId || update.result)
      throw new NotFoundException();
    const now = Date.now();
    const graceMs = this.configuredNumber(
      'OTA_DELIVERED_GRACE_MS',
      DEFAULT_DELIVERED_GRACE_MS,
    );
    const allowed = update.deliveredAt
      ? update.deliveredAt.getTime() + graceMs > now
      : update.expiresAt.getTime() > now;
    if (!allowed || !mayDeliver(installed, update.release.version))
      throw new NotFoundException();
    const bytes = await this.releaseFile(update.release);
    await this.db.firmwareUpdate.updateMany({where:{id:updateId,deviceId,result:null,progress:null},
      data:{progress:'DOWNLOADING'}});
    return { sizeBytes: bytes.length, stream: Readable.from([bytes]) };
  }

  async progress(deviceId: string, updateId: string, body: unknown) {
    this.requireEnabled();
    const stages = ['DOWNLOADING','VERIFYING','INSTALLING','REBOOTING'];
    if (!isRecord(body) || typeof body.stage !== 'string' || !stages.slice(1).includes(body.stage))
      throw new BadRequestException('Invalid OTA progress');
    const now = Date.now();
    const graceMs = this.configuredNumber(
      'OTA_DELIVERED_GRACE_MS',
      DEFAULT_DELIVERED_GRACE_MS,
    );
    const changed = await this.db.firmwareUpdate.updateMany({
      where: {
        id: updateId,
        deviceId,
        OR:[{progress:null},{progress:{in:stages.slice(0,stages.indexOf(body.stage)+1)}}],
        expiresAt: { gt: new Date(now) },
        deliveredAt: { gt: new Date(now - graceMs) },
        result: null,
      },
      data: { progress: body.stage },
    });
    if (!changed.count) throw new NotFoundException();
    return { accepted: true };
  }

  async result(deviceId: string, updateId: string, body: unknown) {
    this.requireEnabled();
    const input = isRecord(body) ? body : null;
    const result = input?.result;
    const reasonValue = input?.reason;
    const firmwareVersionValue = input?.firmwareVersion;
    if (
      !input ||
      typeof result !== 'string' ||
      !results.includes(result) ||
      (reasonValue !== undefined &&
        (typeof reasonValue !== 'string' ||
          !/^[A-Z0-9_]{1,64}$/.test(reasonValue))) ||
      (firmwareVersionValue !== undefined &&
        (typeof firmwareVersionValue !== 'string' ||
          firmwareVersionValue.length > 80))
    )
      throw new BadRequestException('Invalid firmware update result');
    const reason = typeof reasonValue === 'string' ? reasonValue : null;
    const firmwareVersion =
      typeof firmwareVersionValue === 'string' ? firmwareVersionValue : null;

    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "FirmwareUpdate" WHERE "id" = ${updateId} FOR UPDATE`;
      const update = await tx.firmwareUpdate.findUnique({
        where: { id: updateId },
        include: { release: { select: { version: true } } },
      });
      if (!update || update.deviceId !== deviceId)
        throw new NotFoundException();
      if (update.result) {
        if (
          update.result !== result ||
          update.resultReason !== reason ||
          update.reportedFirmwareVersion !== firmwareVersion
        )
          throw new ConflictException('Conflicting firmware result');
        return { accepted: true };
      }
      if (
        result === 'UPDATED' &&
        (!update.deliveredAt || firmwareVersion !== update.release.version)
      )
        throw new ConflictException(
          'Updated result must confirm the delivered release version',
        );
      await tx.firmwareUpdate.update({
        where: { id: updateId },
        data: {
          result,
          resultReason: reason,
          reportedFirmwareVersion: firmwareVersion,
          completedAt: new Date(),
        },
      });
      return { accepted: true };
    });
  }

  async requestUpdate(deviceId: string, body: unknown, actor: string) {
    this.requireEnabled();
    const input = isRecord(body) ? body : null;
    const releaseId = input?.releaseId;
    const reasonValue = input?.reason;
    if (
      !input ||
      typeof releaseId !== 'string' ||
      !releaseId ||
      typeof reasonValue !== 'string' ||
      reasonValue.trim().length < 3 ||
      reasonValue.length > 200
    )
      throw new BadRequestException('Provide a releaseId and audit reason');
    const reason = reasonValue.trim();

    const ttlMs = this.configuredNumber(
      'OTA_UPDATE_TTL_MS',
      DEFAULT_UPDATE_TTL_MS,
    );
    const maxBytes = this.configuredNumber(
      'OTA_MAX_IMAGE_BYTES',
      DEFAULT_MAX_IMAGE_BYTES,
    );
    return this.db.$transaction(async (tx) => {
      if (process.env.OTA_WINDOW_CONTROL === 'true') {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(180131020)`;
        const latest = await tx.otaWindowRequest.findFirst({orderBy:{requestedAt:'desc'}});
        if (latest?.operation !== 'open' || latest.status !== 'APPLIED')
          throw new ConflictException('Awaiting controller confirmation of the maintenance window');
      }

      await tx.$queryRaw`SELECT "id" FROM "LockerDevice" WHERE "id" = ${deviceId} FOR UPDATE`;
      const device = await tx.lockerDevice.findUnique({
        where: { id: deviceId },
      });
      if (!device) throw new NotFoundException();
      const now = Date.now();
      if (
        !device.enabled ||
        !device.lastSeen ||
        now - device.lastSeen.getTime() >= ONLINE_MS
      )
        throw new ConflictException('Device is disabled or offline');

      const dashboard = dashboardFamily(device.firmwareVersion);
      const compatible = dashboard
        ? device.actuationEnabled === true &&
          device.maxPulseMs === 5000 &&
          dashboardWindowDisarmed()
        : device.actuationEnabled === false && device.maxPulseMs === 0;
      if (device.outputState !== 'INACTIVE' || !compatible)
        throw new ConflictException(
          'OTA requires an idle compatible device and a disarmed maintenance window',
        );

      const release = await tx.firmwareRelease.findUnique({
        where: { id: releaseId },
      });
      if (!release || release.deviceId !== deviceId)
        throw new NotFoundException('Firmware release not found for device');
      if (dashboardFamily(release.version) !== dashboard)
        throw new ConflictException(
          'Firmware family must match the installed bootstrap',
        );
      if (
        !Number.isInteger(release.sizeBytes) ||
        release.sizeBytes <= 0 ||
        release.sizeBytes > maxBytes
      )
        throw new ConflictException('Firmware release exceeds configured size');
      await this.releaseFile(release);

      const currentRelease = await tx.firmwareRelease.findFirst({
        where: { deviceId, version: device.firmwareVersion },
      });
      const installedBuild = /^ota-(?:dashboard-)?([1-9]\d*)-[0-9a-f]{12}$/.exec(device.firmwareVersion);
      if (!installedBuild || release.buildNumber <= Math.max(Number(installedBuild[1]), currentRelease?.buildNumber ?? 0))
        throw new ConflictException('Firmware build must increase');

      const command = await tx.deviceCommand.findFirst({
        where: { deviceId, ...unresolvedCommand },
      });
      if (command)
        throw new ConflictException('An unlock command is still in flight');

      const deliveredGrace = new Date(
        now -
          this.configuredNumber(
            'OTA_DELIVERED_GRACE_MS',
            DEFAULT_DELIVERED_GRACE_MS,
          ),
      );
      const inFlight = await tx.firmwareUpdate.findFirst({
        where: {
          deviceId,
          result: null,
          OR: [
            { deliveredAt: null, expiresAt: { gt: new Date(now) } },
            { deliveredAt: { not: null, gt: deliveredGrace } },
          ],
        },
      });
      if (inFlight)
        throw new ConflictException('A firmware update is already in flight');

      return tx.firmwareUpdate.create({
        data: {
          deviceId,
          releaseId: release.id,
          requestedBy: actor,
          reason,
          expiresAt: new Date(now + ttlMs),
        },
        select: {
          id: true,
          deviceId: true,
          releaseId: true,
          issuedAt: true,
          expiresAt: true,
        },
      });
    });
  }

  async listUpdates(deviceId: string, requestedLimit?: string) {
    this.requireEnabled();
    const parsedLimit =
      requestedLimit === undefined ? 5 : Number(requestedLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 20)
      throw new BadRequestException('limit must be between 1 and 20');
    return this.db.firmwareUpdate.findMany({
      where: { deviceId },
      orderBy: { issuedAt: 'desc' },
      take: parsedLimit,
      include: {
        release: { select: { version: true, buildNumber: true } },
      },
    });
  }
}
