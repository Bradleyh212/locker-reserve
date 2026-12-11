import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DeviceReliabilityService } from './device-reliability.service';
import { DevicesService } from './devices.service';

@Controller('v1/admin/devices')
@UseGuards(JwtAuthGuard)
export class AdminDevicesController {
  constructor(
    private readonly service: DevicesService,
    private readonly reliability: DeviceReliabilityService,
  ) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.service.list();
  }
  @Get(':id/reliability')
  reliabilityHistory(@Param('id') id: string) {
    return this.reliability.history(id);
  }
  @Post(':id/commands/:commandId/reconciliation')
  @HttpCode(200)
  reconcile(
    @Param('id') id: string,
    @Param('commandId') commandId: string,
    @Body() body: unknown,
    @Req() req: { admin?: { sub?: string; role?: string } },
  ) {
    return this.service.reconcile(id, commandId, body, req.admin);
  }
  @Post(':id/unlock-requests')
  @HttpCode(202)
  unlock(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: { admin?: { sub?: string; role?: string } },
  ) {
    const actor = req.admin;
    if (
      actor?.role !== 'admin' ||
      typeof actor.sub !== 'string' ||
      !actor.sub.trim()
    )
      throw new ForbiddenException('An identified administrator is required');
    return this.service.enqueue(id, body, actor.sub);
  }
}

@Controller('v1/device')
export class DeviceController {
  private readonly logger = new Logger(DeviceController.name);
  constructor(private readonly service: DevicesService) {}
  @Post('heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Headers('authorization') auth: string,
    @Body() body: unknown,
  ) {
    const receivedAt = Date.now();
    const d = await this.service.authenticate(auth);
    return this.service.heartbeat(d.id, body, receivedAt);
  }
  @Get('commands/next')
  async next(@Headers('authorization') auth: string, @Res() res: Response) {
    const receivedAt = Date.now();
    const d = await this.service.authenticate(auth);
    const c = await this.service.next(d.id);
    if (c) this.logger.log({ event: 'device_command_response', commandId: c.commandId,
      receivedAt: new Date(receivedAt).toISOString(), respondingAt: new Date().toISOString() });
    res.setHeader('Cache-Control', 'no-store');
    return c ? res.json(c) : res.status(204).send();
  }
  @Post('commands/:id/result')
  @HttpCode(200)
  async result(
    @Headers('authorization') auth: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const d = await this.service.authenticate(auth);
    return this.service.result(d.id, id, body);
  }
}
