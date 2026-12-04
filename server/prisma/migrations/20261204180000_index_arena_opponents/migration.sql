CREATE INDEX CONCURRENTLY "Brute_alive_level_id_idx" ON "Brute" ("level", "id") WHERE "deletedAt" IS NULL;
