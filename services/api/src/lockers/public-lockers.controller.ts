import { Controller, Get, Header, Headers, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CheckAvailabilityDto } from './dto/check-availability.dto';
import { customerInventoryScope, prototypeInventoryInvite, prototypeInviteRemaining } from './inventory-visibility';
import { LockersService } from './lockers.service';

@Controller('public/lockers')
export class PublicLockersController {
  constructor(private readonly lockersService: LockersService) {}

  @Get('discovery')
  @Header('Cache-Control', 'no-store')
  @Header('Vary', 'Origin, Authorization')
  discover(@Req() req: Request, @Headers('authorization') auth?: string) {
    return this.lockersService.discover(customerInventoryScope(req.secure, prototypeInventoryInvite(auth)));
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
    const scope = customerInventoryScope(req.secure, prototypeInventoryInvite(auth));
    const expanded = accept === 'application/vnd.lockerreserve.availability.v2+json';
    const lockers = await this.lockersService.checkAvailability(dto, scope, expanded);
    if (!expanded) return lockers;
    return {
      version: 2,
      lockers,
      ...(scope === 'prototype' ? { prototypeVisibilityMs: prototypeInviteRemaining() } : {}),
    };
  }
}
