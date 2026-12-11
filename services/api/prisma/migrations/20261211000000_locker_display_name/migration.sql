ALTER TABLE "Locker" ADD COLUMN "displayName" TEXT;

UPDATE "Locker" SET "displayName" = 'L-001'
WHERE "id" = '518cf2f3-c0db-46b0-8138-f579f76aac3c';
