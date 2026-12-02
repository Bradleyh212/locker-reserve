CREATE TABLE "OtaWindowRequest" (
  id uuid PRIMARY KEY, operation text NOT NULL CHECK(operation IN ('open','close')),
  revision text NOT NULL, actor text NOT NULL, reason text NOT NULL, "requestedAt" timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','APPLYING','APPLIED','FAILED')),
  "finishedAt" timestamptz
);
CREATE UNIQUE INDEX ota_window_single_request ON "OtaWindowRequest" ((1)) WHERE status IN ('QUEUED','APPLYING');
CREATE FUNCTION ota_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(180131020);
  IF EXISTS (SELECT FROM "OtaWindowRequest" WHERE status IN ('QUEUED','APPLYING')) THEN
    RAISE EXCEPTION 'OTA maintenance transition in progress';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_command_issue BEFORE INSERT ON "DeviceCommand" FOR EACH ROW EXECUTE FUNCTION ota_transition_guard();
CREATE TRIGGER protect_update_approval BEFORE INSERT ON "FirmwareUpdate" FOR EACH ROW EXECUTE FUNCTION ota_transition_guard();
CREATE TRIGGER admin_window AFTER INSERT OR UPDATE ON "OtaWindowRequest" FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_release AFTER INSERT ON "FirmwareRelease" FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');

CREATE FUNCTION ota_window_safe() RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT FROM "LockerDevice" WHERE enabled)
 AND NOT EXISTS(SELECT FROM "LockerDevice" WHERE enabled AND
   ("lastSeen" IS NULL OR "lastSeen" <= clock_timestamp() - interval '15 seconds' OR "outputState" <> 'INACTIVE'))
 AND NOT EXISTS(SELECT FROM "DeviceCommand" c LEFT JOIN "DeviceCommandReconciliation" r ON c.id=r."commandId"
   WHERE r."commandId" IS NULL AND (c.result IS NULL OR c.result='UNKNOWN'))
 AND NOT EXISTS(SELECT FROM "FirmwareUpdate" WHERE (result IS NULL AND ("deliveredAt" IS NOT NULL OR "expiresAt">clock_timestamp())) OR result='UNKNOWN')
$$;
