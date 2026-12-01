-- Payloads are invalidations only. No credentials, tenant data or command bodies.
CREATE FUNCTION notify_admin_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('locker_admin', TG_ARGV[0]);
  RETURN NULL;
END $$;
CREATE TRIGGER admin_devices AFTER INSERT OR UPDATE OR DELETE ON "LockerDevice"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_health AFTER INSERT OR UPDATE OR DELETE ON "DeviceHealth"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_commands AFTER INSERT OR UPDATE OR DELETE ON "DeviceCommand"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_reconciliation AFTER INSERT OR UPDATE OR DELETE ON "DeviceCommandReconciliation"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_events AFTER INSERT ON "DeviceEvent"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_firmware AFTER INSERT OR UPDATE OR DELETE ON "FirmwareUpdate"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('devices');
CREATE TRIGGER admin_lockers AFTER INSERT OR UPDATE OR DELETE ON "Locker"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('inventory');
CREATE TRIGGER admin_reservations AFTER INSERT OR UPDATE OR DELETE ON "Reservation"
FOR EACH ROW EXECUTE FUNCTION notify_admin_snapshot('inventory');
