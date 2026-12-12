CREATE TABLE "OwnerAccount" (
    "id" TEXT PRIMARY KEY CHECK ("id" = 'prototype-owner'),
    "credentialHash" TEXT NOT NULL CHECK ("credentialHash" ~ '^[a-f0-9]{64}$'),
    "disabledAt" TIMESTAMP(3),
    "prototypeEnabledAt" TIMESTAMP(3),
    "policyVersion" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE "OwnerSession" (
    "id" TEXT PRIMARY KEY,
    "accountId" TEXT NOT NULL REFERENCES "OwnerAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "accessHash" TEXT NOT NULL UNIQUE,
    "refreshHash" TEXT NOT NULL UNIQUE,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3)
);

CREATE INDEX "OwnerSession_accountId_revokedAt_idx" ON "OwnerSession"("accountId", "revokedAt");

ALTER TABLE "DeviceCommand"
    ADD COLUMN "ownerSessionId" TEXT REFERENCES "OwnerSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN "ownerPolicyVersion" INTEGER,
    ADD CONSTRAINT "DeviceCommand_owner_scope_check" CHECK (
        ("ownerSessionId" IS NULL AND "ownerPolicyVersion" IS NULL) OR
        ("ownerSessionId" IS NOT NULL AND "ownerPolicyVersion" IS NOT NULL AND "reservationId" IS NOT NULL)
    ) NOT VALID;

-- The legacy wake stays unchanged so older API images can still wake devices.
CREATE OR REPLACE FUNCTION notify_device_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('locker_wake', NEW."deviceId");
  PERFORM pg_notify('locker_wake_trace', json_build_object(
      'deviceId', NEW."deviceId", 'commandId', NEW.id)::text);
  RETURN NEW;
END $$;
