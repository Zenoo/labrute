BEGIN;

ALTER TABLE "User"
    DROP COLUMN "connexionToken",
    ADD COLUMN "sessionTokenHash" BYTEA,
    ADD COLUMN "sessionBrowserId" UUID,
    ADD COLUMN "sessionExpiresAt" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "User_sessionTokenHash_key" ON "User"("sessionTokenHash");

COMMIT;
