import { BadRequestException } from '@nestjs/common';

export type MapLocation = {
  latitude: number | null;
  longitude: number | null;
  mapPublished: boolean;
};

export function mapLocation(value: unknown): MapLocation {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('Invalid map location');
  const v = value as Record<string, unknown>;
  const { latitude, longitude, mapPublished } = v;
  if (Object.keys(v).length !== 3 || typeof mapPublished !== 'boolean')
    throw new BadRequestException('Supply latitude, longitude and mapPublished');
  if (latitude === null && longitude === null && !mapPublished)
    return { latitude, longitude, mapPublished };
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
    throw new BadRequestException('Supply a valid coordinate pair');
  return { latitude, longitude, mapPublished };
}
