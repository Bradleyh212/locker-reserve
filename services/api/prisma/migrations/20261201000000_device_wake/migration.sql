-- PostgreSQL delivers NOTIFY only after the enclosing transaction commits.
CREATE FUNCTION notify_device_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('locker_wake', NEW."deviceId");
  RETURN NEW;
END $$;
CREATE TRIGGER device_command_wake AFTER INSERT ON "DeviceCommand"
FOR EACH ROW EXECUTE FUNCTION notify_device_wake();
