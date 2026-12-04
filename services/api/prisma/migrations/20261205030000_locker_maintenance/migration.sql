-- Only the routine authorization path sets routineMaintenance. Legacy supervised
-- jobs keep their existing semantics. Locks are released explicitly after health
-- reconciliation, never by TTL or by a network disconnect.
ALTER TABLE "FirmwareUpdate" ADD COLUMN "routineMaintenance" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "Locker" ADD COLUMN "maintenanceUpdateId" TEXT UNIQUE REFERENCES "FirmwareUpdate"(id) ON DELETE RESTRICT;

CREATE FUNCTION guard_locker_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE held TEXT;
BEGIN
  SELECT "maintenanceUpdateId" INTO held FROM "Locker" WHERE id=NEW."lockerId" FOR UPDATE;
  IF held IS NOT NULL THEN RAISE EXCEPTION 'Locker is undergoing firmware maintenance'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER maintenance_reservation BEFORE INSERT OR UPDATE OF status,"lockerId","startTime","endTime" ON "Reservation"
FOR EACH ROW WHEN (NEW.status IN ('HOLD','CONFIRMED')) EXECUTE FUNCTION guard_locker_activity();
CREATE TRIGGER maintenance_command BEFORE INSERT OR UPDATE OF "deliveredAt" ON "DeviceCommand"
FOR EACH ROW EXECUTE FUNCTION guard_locker_activity();

CREATE FUNCTION acquire_locker_maintenance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target "LockerDevice"%ROWTYPE; held TEXT; observed TIMESTAMPTZ;
BEGIN
  SELECT * INTO STRICT target FROM "LockerDevice" WHERE id=NEW."deviceId" FOR UPDATE;
  SELECT "maintenanceUpdateId" INTO held FROM "Locker" WHERE id=target."lockerId" FOR UPDATE;
  observed := clock_timestamp();
  IF held IS NOT NULL OR NOT target.enabled OR target."doorState" <> 'CLOSED' OR target."outputState" <> 'INACTIVE'
    OR target."lastSeen" IS NULL OR target."doorObservedAt" IS NULL OR target."outputObservedAt" IS NULL
    OR LEAST(target."lastSeen",target."doorObservedAt",target."outputObservedAt") <= observed - interval '15 seconds'
    OR GREATEST(target."lastSeen",target."doorObservedAt",target."outputObservedAt") > observed
    OR EXISTS (SELECT FROM "Reservation" WHERE "lockerId"=target."lockerId" AND status IN ('HOLD','CONFIRMED')
        AND ("expiresAt">observed OR status='CONFIRMED') AND "endTime">observed
        AND "startTime"<NEW."expiresAt"+interval '5 minutes')
    OR EXISTS (SELECT FROM "DeviceCommand" c LEFT JOIN "DeviceCommandReconciliation" r ON r."commandId"=c.id
        WHERE c."deviceId"=target.id AND r."commandId" IS NULL AND (c.result IS NULL OR c.result='UNKNOWN'))
    OR EXISTS (SELECT FROM "FirmwareUpdate" u WHERE u."deviceId"=target.id AND u.id<>NEW.id
        AND ((u.result IS NULL AND (u."deliveredAt" IS NOT NULL OR u."expiresAt">observed)) OR u.result='UNKNOWN'))
    THEN RAISE EXCEPTION 'Locker is unavailable for firmware maintenance';
  END IF;
  UPDATE "Locker" SET "maintenanceUpdateId"=NEW.id WHERE id=target."lockerId";
  RETURN NULL;
END $$;
CREATE TRIGGER acquire_locker_maintenance AFTER INSERT ON "FirmwareUpdate"
FOR EACH ROW WHEN (NEW."routineMaintenance") EXECUTE FUNCTION acquire_locker_maintenance();
