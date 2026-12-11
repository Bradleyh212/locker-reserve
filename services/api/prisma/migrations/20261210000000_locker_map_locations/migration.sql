ALTER TABLE "Locker" ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION,
ADD COLUMN "mapPublished" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Locker" ADD CONSTRAINT "Locker_valid_map_location" CHECK (
  ("latitude" IS NULL AND "longitude" IS NULL AND NOT "mapPublished") OR
  ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND
   "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
