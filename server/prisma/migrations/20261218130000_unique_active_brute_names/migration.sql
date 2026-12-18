CREATE UNIQUE INDEX CONCURRENTLY "Brute_active_nameLower_key" ON "Brute" ("nameLower") WHERE "deletedAt" IS NULL;
