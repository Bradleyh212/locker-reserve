import { Equals, IsDateString, IsOptional, IsString } from 'class-validator'

export class CheckAvailabilityDto {
	@IsDateString()
	startTime: string

	@IsDateString()
	endTime: string

	@IsOptional()
	@IsString()
	location?: string

	@IsOptional()
	@Equals('true')
	includeUnavailable?: string
}