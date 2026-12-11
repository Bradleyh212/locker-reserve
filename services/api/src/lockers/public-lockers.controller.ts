import { Controller, Get, Header, Headers, Query } from '@nestjs/common'
import { CheckAvailabilityDto } from './dto/check-availability.dto'
import { LockersService } from './lockers.service'

@Controller('public/lockers')
export class PublicLockersController {
	constructor(private readonly lockersService: LockersService) {}

	@Get('discovery')
	discover() {
		return this.lockersService.discover()
	}

	@Get('availability')
	@Header('Cache-Control', 'no-store')
	@Header('Vary', 'Accept')
	async checkAvailability(@Query() dto: CheckAvailabilityDto, @Headers('accept') accept?: string) {
		if (accept === 'application/vnd.lockerreserve.availability.v2+json') {
			const lockers = await this.lockersService.checkAvailability({ ...dto, includeUnavailable: 'true' })
			return { version: 2, lockers }
		}
		return this.lockersService.checkAvailability(dto)
	}
}
