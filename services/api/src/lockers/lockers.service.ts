import {
	BadRequestException,
	ConflictException,
	Injectable,
	NotFoundException,
} from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ReservationStatus, type Locker } from '@prisma/client'
import { CreateLockerDto } from './dto/create-locker.dto'
import { UpdateLockerDto } from './dto/update-locker.dto'
import { CheckAvailabilityDto } from './dto/check-availability.dto'
import { RedisCacheService } from '../cache/redis-cache.service'
import { mapLocation } from './map-location'
import { inventoryWhere, type InventoryScope } from './inventory-visibility'

const LOCKERS_LIST_CACHE_KEY = 'lockers:list:v2'
const LOCKERS_LIST_CACHE_TTL_SECONDS = 60
const LOCKERS_AVAILABILITY_CACHE_KEY_PREFIX = 'lockers:availability:v3'
const LOCKERS_AVAILABILITY_CACHE_TTL_SECONDS = 30

@Injectable()
export class LockersService {
	constructor(
		private prisma: PrismaService,
		private cache: RedisCacheService,
	) {}

	async findAll() {
		const cached = await this.cache.get<Locker[]>(LOCKERS_LIST_CACHE_KEY)

		if (cached !== null) {
			return cached
		}

		const lockers = await this.prisma.locker.findMany({
			orderBy: { createdAt: 'desc' },
		})

		await this.cache.set(
			LOCKERS_LIST_CACHE_KEY,
			lockers,
			LOCKERS_LIST_CACHE_TTL_SECONDS,
		)

		return lockers
	}

	async create(dto: CreateLockerDto) {
		try {
			const locker = await this.prisma.locker.create({
				data: {
					code: dto.code,
					location: dto.location,
					isActive: dto.isActive ?? true,
				},
			})

			await this.invalidateLockerCaches()

			return locker
		} catch (e: any) {
			if (e?.code === 'P2002') {
				throw new ConflictException(`Locker code "${dto.code}" already exists`)
			}
			throw e
		}
	}

	async update(id: string, dto: UpdateLockerDto) {
		try {
			const locker = await this.prisma.locker.update({
				where: { id },
				data: {
					code: dto.code,
					location: dto.location,
					displayName: dto.displayName === undefined ? undefined : dto.displayName?.trim() || null,
					isActive: dto.isActive,
				},
			})

			await this.invalidateLockerCaches()

			return locker
		} catch (e: any) {
			// Prisma "record not found"
			if (e?.code === 'P2025') {
				throw new NotFoundException(`Locker ${id} not found`)
			}
			throw e
		}
	}

	async updateMapLocation(id: string, body: unknown) {
		const data = mapLocation(body)
		try {
			const locker = await this.prisma.locker.update({ where: { id }, data })
			await this.invalidateLockerCaches()
			return locker
		} catch (e: any) {
			if (e?.code === 'P2025') throw new NotFoundException('Locker not found')
			throw e
		}
	}

	async discover(scope: InventoryScope = 'public') {
		return this.prisma.locker.findMany({
			where: { isActive: true, AND: inventoryWhere(scope), latitude: { not: null }, longitude: { not: null } },
			select: { id: true, code: true, displayName: true, location: true, latitude: true, longitude: true },
			orderBy: { code: 'asc' },
		})
	}

	async checkAvailability(dto: CheckAvailabilityDto, scope: InventoryScope = 'public', expanded = false) {
		const start = new Date(dto.startTime)
		const end = new Date(dto.endTime)

		if (isNaN(start.getTime()) || isNaN(end.getTime())) {
			throw new BadRequestException('Invalid startTime or endTime')
		}

		if (end <= start) {
			throw new BadRequestException('endTime must be after startTime')
		}

		if (expanded) return this.liveAvailability(dto, start, end, scope)
		const cacheKey = this.availabilityCacheKey(dto, start, end)
		let unavailableLockerIds = await this.cache.get<string[]>(cacheKey)
		if (unavailableLockerIds === null) {
			const unavailable = await this.prisma.reservation.findMany({
				where: {
					startTime: { lt: end },
					endTime: { gt: start },
					OR: [
						{ status: ReservationStatus.CONFIRMED },
						{ status: ReservationStatus.HOLD, expiresAt: { gt: new Date() } },
					],
				},
				select: { lockerId: true },
			})
			unavailableLockerIds = unavailable.map(({ lockerId }) => lockerId)
			await this.cache.set(cacheKey, unavailableLockerIds, LOCKERS_AVAILABILITY_CACHE_TTL_SECONDS)
		}

		// Resolve visibility from current inventory on every request, even on a cache hit.
		const lockers = await this.prisma.locker.findMany({
			where: {
				isActive: true,
				AND: inventoryWhere(scope),
				...(dto.location ? { location: dto.location } : {}),
				id: {
					notIn: unavailableLockerIds,
				},
			},
			select: { id: true, code: true, displayName: true, location: true, isActive: true, createdAt: true, updatedAt: true },
			orderBy: {
				code: 'asc',
			},
		})

		return lockers
	}

	private availabilityCacheKey(
		dto: CheckAvailabilityDto,
		start: Date,
		end: Date,
	) {
		const location = dto.location || 'all'
		return `${LOCKERS_AVAILABILITY_CACHE_KEY_PREFIX}:start=${encodeURIComponent(
			start.toISOString(),
		)}:end=${encodeURIComponent(end.toISOString())}:location=${encodeURIComponent(
			location,
		)}`
	}

	private async liveAvailability(dto: CheckAvailabilityDto, start: Date, end: Date, scope: InventoryScope) {
		const [lockers] = await this.prisma.$transaction([this.prisma.locker.findMany({
			where: {
				isActive: true,
				AND: inventoryWhere(scope),
				...(dto.location ? { location: dto.location } : {}),
			},
			select: {
				id: true, code: true, displayName: true, location: true,
				isActive: true, createdAt: true, updatedAt: true,
				reservations: {
					where: {
						startTime: { lt: end },
						endTime: { gt: start },
						OR: [
							{ status: ReservationStatus.CONFIRMED },
							{ status: ReservationStatus.HOLD, expiresAt: { gt: new Date() } },
						],
					},
					select: { id: true },
					take: 1,
				},
			},
			orderBy: { code: 'asc' },
		})], { isolationLevel: 'RepeatableRead' })
		return lockers.map(({ reservations, ...locker }) => ({ ...locker, available: reservations.length === 0 }))
	}

	private async invalidateLockerCaches() {
		await this.cache.delete(LOCKERS_LIST_CACHE_KEY)
		await this.cache.deleteByPattern(
			`${LOCKERS_AVAILABILITY_CACHE_KEY_PREFIX}:*`,
		)
	}
}
