import { Controller, Get, Header, Headers, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CheckAvailabilityDto } from './dto/check-availability.dto';
import { customerInventoryScope, prototypeInventoryInvite, prototypeInviteRemaining } from './inventory-visibility';
import { RedisCacheService } from '../cache/redis-cache.service';
import { digest } from '../customer/access-policy';
import { ownerAuthorization } from '../owner/owner-policy';
import { OwnerService } from '../owner/owner.service';
import { LockersService } from './lockers.service';

@Controller('public/lockers')
export class PublicLockersController {
  constructor(private readonly lockersService: LockersService, private readonly owner: OwnerService,
    private readonly cache: RedisCacheService) {}

  private async grant(req: Request, token?: string) {
    if (process.env.NODE_ENV === 'production')
      await this.cache.limitAccess('inventory:' + digest(req.ip ?? 'unknown'), 120, 60);
    return req.secure ? this.owner.prototype(token) : undefined;
  }

  @Get('discovery')
  @Header('Cache-Control', 'no-store')
  @Header('Vary', 'Origin, Authorization')
  async discover(@Req() req: Request, @Headers('authorization') auth?: string) {
    const owner = await this.grant(req, ownerAuthorization(auth)?.token);
    return this.lockersService.discover(owner ? 'prototype' : customerInventoryScope(req.secure, prototypeInventoryInvite(auth)));
  }

  @Get('availability')
  @Header('Cache-Control', 'no-store')
  @Header('Vary', 'Origin, Accept, Authorization')
  async checkAvailability(
    @Query() dto: CheckAvailabilityDto,
    @Req() req: Request,
    @Headers('accept') accept?: string,
    @Headers('authorization') auth?: string,
  ) {
    const owner = await this.grant(req, ownerAuthorization(auth)?.token);
    const scope = owner ? 'prototype' : customerInventoryScope(req.secure, prototypeInventoryInvite(auth));
    const expanded = accept === 'application/vnd.lockerreserve.availability.v2+json';
    const lockers = await this.lockersService.checkAvailability(dto, scope, expanded);
    if (!expanded) return lockers;
    return {
      version: 2,
      lockers,
      ...(scope === 'prototype' ? { prototypeVisibilityMs: owner ? Math.max(0, owner.accessExpiresAt.getTime() - Date.now()) : prototypeInviteRemaining() } : {}),
    };
  }
}
