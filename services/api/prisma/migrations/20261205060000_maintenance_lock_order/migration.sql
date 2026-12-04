CREATE OR REPLACE FUNCTION guard_locker_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE held TEXT;
BEGIN
  SELECT "maintenanceUpdateId" INTO held FROM "Locker" WHERE id=NEW."lockerId" FOR SHARE;
  IF held IS NOT NULL THEN RAISE EXCEPTION 'Locker is undergoing firmware maintenance'; END IF;
  RETURN NEW;
END $$;
