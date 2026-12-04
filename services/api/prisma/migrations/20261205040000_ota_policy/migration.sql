ALTER TABLE "LockerDevice" ADD COLUMN "maintenanceProtocol" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "updatePolicy" TEXT NOT NULL DEFAULT 'MANUAL' CHECK ("updatePolicy" IN ('MANUAL','AUTOMATIC','SCHEDULED')),
  ADD COLUMN "maintenanceStartUtc" INTEGER CHECK ("maintenanceStartUtc" BETWEEN 0 AND 1439),
  ADD COLUMN "maintenanceMinutes" INTEGER CHECK ("maintenanceMinutes" BETWEEN 15 AND 1440);
CREATE TABLE "OtaDeploymentFence" (id INTEGER PRIMARY KEY CHECK(id=1), blocked BOOLEAN NOT NULL);
INSERT INTO "OtaDeploymentFence" VALUES (1,true);
CREATE FUNCTION guard_routine_install() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT blocked FROM "OtaDeploymentFence" WHERE id=1 FOR SHARE) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Deployment fence is closed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER deployment_fence BEFORE INSERT ON "FirmwareUpdate"
FOR EACH ROW WHEN (NEW."routineMaintenance") EXECUTE FUNCTION guard_routine_install();
