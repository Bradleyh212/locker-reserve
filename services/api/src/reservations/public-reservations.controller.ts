import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ownerAuthorization } from '../owner/owner-policy';
import { OwnerService } from '../owner/owner.service';
import type { Request } from 'express';
import { customerInventoryScope, prototypeBookingCredentials } from '../lockers/inventory-visibility';
import { bearerHash, creationKey } from '../customer/access-policy';
import { ReservationCredentialGuard } from '../customer/reservation-credential.guard';
import { PaymentsService } from '../payments/payments.service';
import { CreateHoldDto } from './dto/create-hold.dto';
import { ReservationsService } from './reservations.service';

@Controller('public/reservations')
@UseGuards(ReservationCredentialGuard)
export class PublicReservationsController {
  constructor(
    private readonly holds: ReservationsService,
    private readonly payments: PaymentsService,
    private readonly mobileOwner: OwnerService,
  ) {}
  @Post('hold')
  async hold(
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    dto: CreateHoldDto,
    @Req() req: Request,
    @Headers('authorization') header?: string,
    @Headers('idempotency-key') key?: string,
  ) {
    const session = ownerAuthorization(header);
    const { owner, invite } = prototypeBookingCredentials(header);
    const hash = bearerHash(session?.receipt ?? owner);
    const grant = req.secure ? await this.mobileOwner.prototype(session?.token) : undefined;
    const r = await this.holds.createHold(dto, hash, creationKey(key),
      grant ? 'prototype' : customerInventoryScope(req.secure, invite), grant);
    return this.payments.snapshot(r.id, hash);
  }
  @Get('recovery')
  async recover(
    @Headers('authorization') header?: string,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.payments.recover(creationKey(key), bearerHash(header));
  }
  @Get(':id')
  status(@Param('id') id: string, @Headers('authorization') header?: string) {
    return this.payments.status(id, bearerHash(header));
  }
  @Post(':id/cancel')
  async cancel(
    @Param('id') id: string,
    @Headers('authorization') header?: string,
  ) {
    const hash = bearerHash(header);
    await this.payments.owner(id, hash);
    await this.holds.cancel(id);
    await this.payments.reconcileReservation(id);
    return this.payments.snapshot(id, hash);
  }
}
