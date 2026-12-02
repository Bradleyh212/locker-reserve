import { FirmwareManagementController } from './firmware-management.controller';
import { AdminEventsController } from './admin-events.controller';
import { CommitFeed } from './commit-feed';
import { DeviceSocket } from './device-socket';
import { DeviceReliabilityService } from './device-reliability.service';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DevicesService } from './devices.service';
import { AdminDevicesController, DeviceController } from './devices.controller';
import {
  AdminFirmwareReleasesController,
  AdminFirmwareUpdatesController,
  DeviceFirmwareController,
} from './firmware.controller';
import { FirmwareService } from './firmware.service';
@Module({
  imports: [PrismaModule],
  exports: [DevicesService],
  controllers: [
    AdminEventsController,
    FirmwareManagementController,
    AdminDevicesController,
    DeviceController,
    AdminFirmwareReleasesController,
    AdminFirmwareUpdatesController,
    DeviceFirmwareController,
  ],
  providers: [CommitFeed, DeviceSocket, DevicesService, DeviceReliabilityService, FirmwareService],
})
export class DevicesModule {}
