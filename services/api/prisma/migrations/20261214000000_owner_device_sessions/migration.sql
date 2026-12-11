-- NULL is a durable owner device enrollment. Previously issued credentials
-- retain their expiry until they are successfully rotated.
ALTER TABLE "OwnerSession" ALTER COLUMN "refreshExpiresAt" DROP NOT NULL;
