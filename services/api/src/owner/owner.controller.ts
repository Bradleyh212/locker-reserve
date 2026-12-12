import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { digest } from '../customer/access-policy';
import { ReservationCredentialGuard } from '../customer/reservation-credential.guard';
import { RedisCacheService } from '../cache/redis-cache.service';
import { OwnerService } from './owner.service';

@Controller('v1/owner/session')
@UseGuards(ReservationCredentialGuard)
export class OwnerController {
  constructor(
    private readonly owner: OwnerService,
    private readonly cache: RedisCacheService,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Req() request: Request,
    @Body('credential') credential: unknown,
  ) {
    await this.cache.limitAccess(
      'owner-login:' + digest(request.ip ?? 'unknown'),
      8,
      60,
    );
    await this.cache.limitAccess('owner-login:all', 60, 60);
    return this.owner.login(credential);
  }

  @Post('renew')
  @HttpCode(200)
  async renew(
    @Req() request: Request,
    @Body('refreshToken') token: unknown,
    @Body('nextRefreshToken') replacement: unknown,
  ) {
    await this.cache.limitAccess(
      'owner-renew:' + digest(request.ip ?? 'unknown'),
      30,
      60,
    );
    return this.owner.renew(token, replacement);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Body('refreshToken') token: unknown,
    @Body('nextRefreshToken') pending: unknown,
  ) {
    await this.cache.limitAccess(
      'owner-logout:' + digest(request.ip ?? 'unknown'),
      30,
      60,
    );
    await this.owner.logout(token, pending);
  }
}
