#!/bin/sh
# CI PostgreSQL only. CREATE DATABASE must succeed before this fixture can write.
set -eu
cd "$(dirname "$0")/../.."
export PGHOST=127.0.0.1 PGUSER=ci PGPASSWORD=ci
schema=services/api/prisma/migrations
db=locker_ci_upgrade_$$
case "$db" in locker_ci_upgrade_*) ;; *) exit 1;; esac
pin=$(git ls-tree "HEAD:$schema" | awk '$4 !~ /^20261205/' | sha256sum | cut -d' ' -f1)
test "$pin" = c2365aac3ed63dde18fb51de5c758193a83c27ef300026ad276571c4dc99529e
createdb --maintenance-db=locker_ci "$db"
trap 'dropdb --maintenance-db=locker_ci "$db"' EXIT
sql() { psql -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
for path in "$schema"/20*/migration.sql; do
  case "$path" in */20261205*) break;; esac
  sql -f "$path"
done
sql <<'SQL'
INSERT INTO "Locker"(id,code,location,"updatedAt") VALUES ('l','F-94','Fixture',now());
INSERT INTO "LockerDevice"(id,"lockerId","tokenHash","firmwareVersion") VALUES ('d','l','fixture','ota-dashboard-94-aaaaaaaaaaaa');
INSERT INTO "Reservation"(id,"lockerId",status,"startTime","endTime","expiresAt","updatedAt") VALUES ('r','l','CONFIRMED',now(),now()+interval '1 hour',now(),now());
INSERT INTO "DeviceCommand"(id,"deviceId","lockerId","requestedBy",reason,"pulseMs","expiresAt") VALUES ('c','d','l','fixture','unresolved',200,now());
INSERT INTO "DeviceEvent"(id,"deviceId",type,severity,"dedupeKey",details) VALUES ('e','d','BOOT','INFO','fixture','{"boot":"prior"}');
INSERT INTO "FirmwareRelease"(id,"deviceId",version,"buildNumber",sha256,"sizeBytes","fileName") VALUES ('f','d','ota-dashboard-94-aaaaaaaaaaaa',94,repeat('a',64),1024,'fixture.bin');
SQL
# Compare all original columns and values, even when the upgrade adds columns.
for table in Locker LockerDevice Reservation DeviceCommand DeviceEvent FirmwareRelease; do
  columns=$(sql -c "select string_agg(quote_ident(column_name),',' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='$table'")
  sql -c "create view \"fixture_$table\" as select $columns from \"$table\""
done
snapshot() {
  for table in Locker LockerDevice Reservation DeviceCommand DeviceEvent FirmwareRelease; do
    sql -c "select row_to_json(v) from \"fixture_$table\" v order by id"
  done
}
before=$(snapshot)
for path in "$schema"/20261205*/migration.sql; do sql -f "$path"; done
test "$(snapshot)" = "$before"
test "$(sql -c "select \"updatePolicy\"='MANUAL' and \"maintenanceProtocol\"=0 and \"outputObservedAt\" is null from \"LockerDevice\"")" = t
test "$(sql -c 'select blocked from "OtaDeploymentFence" where id=1')" = t
