CREATE FUNCTION notify_firmware_available() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('locker_firmware', NEW."deviceId");
  RETURN NULL;
END $$;
CREATE TRIGGER firmware_release_hint AFTER INSERT ON "FirmwareRelease"
FOR EACH ROW EXECUTE FUNCTION notify_firmware_available();
CREATE TRIGGER firmware_authorization_hint AFTER INSERT ON "FirmwareUpdate"
FOR EACH ROW EXECUTE FUNCTION notify_firmware_available();
