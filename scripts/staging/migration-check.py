#!/usr/bin/env python3
"""Rehearse an incremental upgrade and a fresh installation in disposable databases."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

if os.environ.get('STAGING_PROJECT_NAME') != 'locker-staging-validation':
    raise SystemExit('Only disposable validation project allowed')
root = Path(__file__).resolve().parents[2]
wrapper = ['sh', str(root/'scripts/staging/compose.sh')]

def run(*args, **kwargs):
    return subprocess.run(wrapper+list(args), check=True, **kwargs)

def sql(statement):
    return run('exec','-T','db','psql','-U','locker','-d','staging_upgrade_fixture','-v','ON_ERROR_STOP=1','-At',input=statement,text=True,capture_output=True).stdout.strip()

# Refuse an existing database; never drop or overwrite one.
run('exec','-T','db','createdb','-U','locker','staging_upgrade_fixture')
source = root/'services/api/prisma'
new_migration = '20261116000000_customer_command_access'
migrations = sorted(p for p in (source/'migrations').iterdir() if p.is_dir())
if [m.name for m in migrations[6:]] != [new_migration, '20261126000000_firmware_ota', '20261201000000_device_wake', '20261201010000_admin_events', '20261202000000_ota_window', '20261204000000_heartbeat_observation_time', '20261205000000_firmware_hint', '20261205010000_output_observation', '20261205020000_firmware_input_digest', '20261210000000_locker_map_locations', '20261211000000_locker_display_name', '20261212000000_observation_source_clocks', '20261213000000_owner_access', '20261214000000_owner_device_sessions']:
    raise SystemExit('Review migration fixture baseline for changed history')
with tempfile.TemporaryDirectory(prefix='staging-migrations-') as directory:
    target = Path(directory)
    target.chmod(0o755)  # Non-root migrator must be able to read this fixture mount.
    shutil.copy(source/'schema.prisma', target/'schema.prisma')
    (target/'migrations').mkdir()
    shutil.copy(source/'migrations/migration_lock.toml', target/'migrations/migration_lock.toml')
    for migration in migrations[:6]:
        shutil.copytree(migration, target/'migrations'/migration.name)
    def migrate(database='staging_upgrade_fixture'):
        run('run','--rm','--no-deps','-e','STAGING_CONFIG_FILE=',
            '-e',f'DATABASE_URL=postgresql://locker:fixture-password-only@db:5432/{database}?schema=public',
            '-v',str(target)+':/fixture-migrations:ro','migrate',
            'node_modules/.bin/prisma','migrate','deploy','--schema','/fixture-migrations/schema.prisma')
    migrate()
    sql('''
INSERT INTO "Locker" (id,code,location,"updatedAt") VALUES ('518cf2f3-c0db-46b0-8138-f579f76aac3c','STAGING-PHYSICAL-20261122','Simulated',NOW());
INSERT INTO "LockerDevice" (id,"lockerId","tokenHash") VALUES ('upgrade-fixture','518cf2f3-c0db-46b0-8138-f579f76aac3c','fixture-only-upgrade-token-hash');
INSERT INTO "DeviceCommand" (id,"deviceId","lockerId","requestedBy",reason,"pulseMs","expiresAt",result) VALUES ('upgrade-unknown','upgrade-fixture','518cf2f3-c0db-46b0-8138-f579f76aac3c','fixture','Historical simulation',500,NOW()-INTERVAL '1 day','UNKNOWN');
INSERT INTO "DeviceCommandReconciliation" ("commandId","deviceId","operatorId",reason,evidence,"physicalSafetyConfirmed","originalResult") VALUES ('upgrade-unknown','upgrade-fixture','fixture-operator','Fixture acknowledgement','Fixture evidence',true,'UNKNOWN');
INSERT INTO "DeviceEvent" (id,"deviceId",type,severity,"dedupeKey") VALUES ('upgrade-event','upgrade-fixture','FIXTURE','INFO','upgrade-event');
INSERT INTO "DeviceHealth" ("deviceId","bootId","updatedAt") VALUES ('upgrade-fixture','fixture-boot',NOW());
INSERT INTO "Reservation" (id,"lockerId",status,"startTime","endTime","expiresAt","updatedAt") VALUES ('upgrade-paid','518cf2f3-c0db-46b0-8138-f579f76aac3c','CONFIRMED',NOW(),NOW()+INTERVAL '1 hour',NOW()+INTERVAL '10 minutes',NOW());
INSERT INTO "CustomerReservationAccess" ("reservationId","tokenHash","paymentIntentId","paidAt","expectedAmount","paymentState","requestKey") VALUES ('upgrade-paid','fixture-only-owner-hash','pi_upgrade_fixture',NOW(),500,'SUCCEEDED','f90b1379-c509-413d-a330-e82cf358520f');
''')
    snapshot = '''SELECT json_build_object(
'association',(SELECT json_build_array(id,"lockerId","tokenHash") FROM "LockerDevice" WHERE id='upgrade-fixture'),
'reservation',(SELECT to_jsonb(r) FROM "Reservation" r WHERE id='upgrade-paid'),
'command',(SELECT to_jsonb(c)-'reservationId'-'requestKey'-'ownerSessionId'-'ownerPolicyVersion' FROM "DeviceCommand" c WHERE id='upgrade-unknown'),
'review',(SELECT to_jsonb(r) FROM "DeviceCommandReconciliation" r WHERE "commandId"='upgrade-unknown'),
'event',(SELECT to_jsonb(e) FROM "DeviceEvent" e WHERE id='upgrade-event'),
'health',(SELECT to_jsonb(h) FROM "DeviceHealth" h WHERE "deviceId"='upgrade-fixture'),
'access',(SELECT to_jsonb(a) FROM "CustomerReservationAccess" a WHERE "reservationId"='upgrade-paid'));'''
    before = json.loads(sql(snapshot))
    for migration in migrations[6:]:
        if migration.name == '20261210000000_locker_map_locations':
            sql("""INSERT INTO "DeviceCommand" (id,"deviceId","lockerId","requestedBy",reason,"pulseMs",
                "expiresAt",result,"reservationId","requestKey") VALUES ('customer-history','upgrade-fixture',
                '518cf2f3-c0db-46b0-8138-f579f76aac3c','fixture','Simulated receipt',5000,now(),
                'OUTPUT_PULSE_COMPLETED','upgrade-paid','bf5c5432-4c71-4b6a-bc15-0b05819966d7')""")
            customer_history = sql("""SELECT to_jsonb(c)-'ownerSessionId'-'ownerPolicyVersion' FROM "DeviceCommand" c WHERE id='customer-history'""")
        if migration.name == '20261211000000_locker_display_name':
            sql("""INSERT INTO "Locker" (id,code,location,"updatedAt",latitude,longitude)
                VALUES ('private-map','PRIVATE-FIXTURE','Simulated',now(),45.0,-75.0)""")
        if migration.name == '20261214000000_owner_device_sessions':
            sql('''
INSERT INTO "OwnerAccount" (id,"credentialHash","prototypeEnabledAt")
VALUES ('prototype-owner',repeat('a',64),NOW());
INSERT INTO "OwnerSession" (id,"accountId","accessHash","refreshHash","accessExpiresAt","refreshExpiresAt")
VALUES ('upgrade-owner-session','prototype-owner',repeat('b',64),repeat('c',64),
        NOW()+INTERVAL '15 minutes',NOW()+INTERVAL '30 days');
''')
            owner_before = sql('SELECT to_jsonb(s) FROM "OwnerSession" s;')
        shutil.copytree(migration, target/'migrations'/migration.name)
        migrate()
        if migration.name == '20261214000000_owner_device_sessions':
            if sql('SELECT to_jsonb(s) FROM "OwnerSession" s;') != owner_before:
                raise SystemExit('Migration changed the existing owner session')
            sql("""UPDATE "OwnerSession" SET "refreshExpiresAt"=NULL WHERE id='upgrade-owner-session';""")
            if sql('SELECT COUNT(*) FROM "OwnerSession" WHERE "refreshExpiresAt" IS NULL;') != '1':
                raise SystemExit('Durable owner session could not be recorded')
            sql('DELETE FROM "OwnerSession"; DELETE FROM "OwnerAccount";')
        if json.loads(sql(snapshot)) != before:
            raise SystemExit('Incremental migration changed fixture history')
    if sql("""SELECT to_jsonb(c)-'ownerSessionId'-'ownerPolicyVersion' FROM "DeviceCommand" c WHERE id='customer-history'""") != customer_history:
        raise SystemExit('Customer command history or recovery UUID changed')
    if sql("""SELECT count(*) FROM "Locker" WHERE id='private-map' AND latitude=45 AND longitude=-75
              AND NOT "mapPublished" AND "displayName" IS NULL""") != '1':
        raise SystemExit('Unpublished coordinates or unrelated locker name changed')
    if sql("""SELECT count(*) FROM "Locker" WHERE id='518cf2f3-c0db-46b0-8138-f579f76aac3c' AND code='STAGING-PHYSICAL-20261122'
              AND "displayName"='L-001' AND latitude IS NULL AND longitude IS NULL AND NOT "mapPublished" """) != '1':
        raise SystemExit('Prototype backfill or coordinate privacy changed')
    if json.loads(sql(snapshot)) != before:
        raise SystemExit('Migration altered fixture history or payment proof')
    if sql("""SELECT COUNT(*) FROM "LockerDevice" WHERE id='upgrade-fixture' AND "heartbeatObservedAt" IS NULL AND "doorSourceAt" IS NULL AND "outputSourceAt" IS NULL;""") != '1':
        raise SystemExit('Existing device acquired an invented heartbeat timestamp')
    if sql('SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;') != str(len(migrations)):
        raise SystemExit('Unexpected migration history')
    if sql('SELECT COUNT(*) FROM "OwnerAccount";') != '0' or sql('SELECT COUNT(*) FROM "OwnerSession";') != '0':
        raise SystemExit('Migration provisions an unexpected owner or session')
    if sql('SELECT COUNT(*) FROM "DeviceCommand" WHERE "ownerSessionId" IS NOT NULL OR "ownerPolicyVersion" IS NOT NULL;') != '0':
        raise SystemExit('Migration changed existing command authorization')
    if sql('SELECT COUNT(*) FROM "DeviceCommand" WHERE "reservationId" IS NULL AND "requestKey" IS NULL;') != '1':
        raise SystemExit('Unexpected association for old administrator command')
    run('exec','-T','db','createdb','-U','locker','staging_fresh_fixture')
    migrate('staging_fresh_fixture')
    installed = run('exec','-T','db','psql','-U','locker','-d','staging_fresh_fixture','-Atc',
                    'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
                    capture_output=True, text=True)
    if installed.stdout.strip() != str(len(migrations)):
        raise SystemExit('Incomplete fresh installation')
print('PASS fresh installation and incremental migration upgrade preserves unknown command, operator audit, event, health and payment proof')
