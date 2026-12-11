-- Preserve the device clock as an ordering watermark independent of freshness.
-- Existing rows fall back to their observation timestamps until a new sample arrives.
ALTER TABLE "LockerDevice"
  ADD COLUMN "doorSourceAt" TIMESTAMP(3),
  ADD COLUMN "outputSourceAt" TIMESTAMP(3);
