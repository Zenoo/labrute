BEGIN;

ALTER TABLE "TournamentAchievement"
  ALTER COLUMN "bruteId" DROP NOT NULL,
  ADD COLUMN "userId" uuid REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "TournamentAchievement_owner_check" CHECK (num_nonnulls("userId", "bruteId") = 1);
CREATE INDEX "TournamentAchievement_userId_idx" ON "TournamentAchievement" ("userId");

UPDATE "TournamentAchievement" t SET "userId" = b."userId", "bruteId" = NULL
FROM "Brute" b WHERE b.id = t."bruteId" AND b."deletedAt" IS NOT NULL AND b."userId" IS NOT NULL;

-- This one-time consolidation changes neither account totals nor earned tiers.
-- Avoid queuing historical awards while the table is locked for the migration.
ALTER TABLE "Achievement" DISABLE TRIGGER achievement_titles;
ALTER TABLE "Achievement" DISABLE TRIGGER achievement_title_changes;

-- Identify each source once. Join back by primary key instead of looking up
-- duplicates by account before the partial account index exists.
WITH candidates AS (
  SELECT id, "userId", name, count, false AS linked
  FROM "Achievement" WHERE "bruteId" IS NULL AND "userId" IS NOT NULL
  UNION ALL
  SELECT a.id, a."userId", a.name, a.count, true
  FROM "Achievement" a JOIN "Brute" b ON b.id = a."bruteId"
  WHERE b."deletedAt" IS NOT NULL AND a."userId" IS NOT NULL
), groups AS (
  SELECT array_agg(a.id ORDER BY a.linked, a.id) AS ids,
    CASE WHEN coalesce(r."useMax", a.name IN ('maxDamage', 'maxLevel'))
      THEN max(a.count) ELSE sum(a.count) END AS total
  FROM candidates a LEFT JOIN "TitleRequirement" r USING (name)
  GROUP BY a."userId", a.name, r."useMax" HAVING count(*) > 1 OR bool_or(a.linked)
), merged AS (
  UPDATE "Achievement" a SET count = g.total, "bruteId" = NULL FROM groups g WHERE a.id = g.ids[1]
)
DELETE FROM "Achievement" a USING (SELECT unnest(ids[2:]) AS id FROM groups) d WHERE a.id = d.id;

CREATE UNIQUE INDEX "Achievement_account_name_key" ON "Achievement" ("userId", name)
  WHERE "bruteId" IS NULL;

ALTER TABLE "Achievement" ENABLE TRIGGER achievement_titles;
ALTER TABLE "Achievement" ENABLE TRIGGER achievement_title_changes;

-- A detach only relocates the same player's counters. Don't rescan personal
-- bests or queue unchanged totals for EternalTwin. Direct writes short-circuit
-- before reading the transaction-local flag, including normal fight upserts.
CREATE OR REPLACE TRIGGER achievement_titles AFTER INSERT OR DELETE ON "Achievement"
FOR EACH ROW WHEN (pg_trigger_depth() = 0 OR current_setting('labrute.detaching', true) IS DISTINCT FROM 'on')
EXECUTE FUNCTION track_achievement_titles();

CREATE OR REPLACE TRIGGER achievement_title_changes AFTER UPDATE ON "Achievement"
FOR EACH ROW WHEN (
  (OLD.count, OLD."userId", OLD."bruteId", OLD.name)
  IS DISTINCT FROM (NEW.count, NEW."userId", NEW."bruteId", NEW.name)
  AND (NEW."bruteId" IS NOT NULL OR pg_trigger_depth() = 0
    OR current_setting('labrute.detaching', true) IS DISTINCT FROM 'on')
) EXECUTE FUNCTION track_achievement_titles();

CREATE FUNCTION detach_brute_achievements() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Keep the original payout date even when the brute changes hands.
  IF OLD."userId" IS NOT NULL THEN
    UPDATE "TournamentAchievement" SET "userId" = OLD."userId", "bruteId" = NULL
    WHERE "bruteId" = OLD.id;
  END IF;

  PERFORM set_config('labrute.detaching', 'on', true);
  -- Merge in a consistent order, retaining the original id for new account rows.
  WITH moved AS (
    DELETE FROM "Achievement" WHERE "bruteId" = OLD.id AND "userId" IS NOT NULL
    RETURNING id, "userId", name, count
  )
  INSERT INTO "Achievement" AS a (id, "userId", name, count)
  SELECT id, "userId", name, count FROM moved ORDER BY name
  ON CONFLICT ("userId", name) WHERE "bruteId" IS NULL DO UPDATE
  SET count = CASE WHEN coalesce((SELECT "useMax" FROM "TitleRequirement" WHERE name = a.name),
      a.name IN ('maxDamage', 'maxLevel')) THEN greatest(a.count, excluded.count)
    ELSE a.count + excluded.count END;
  PERFORM set_config('labrute.detaching', 'off', true);

  RETURN OLD;
END $$;

CREATE TRIGGER detach_brute_achievements AFTER UPDATE OF "deletedAt", "userId" ON "Brute"
FOR EACH ROW WHEN ((OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL)
  OR OLD."userId" IS DISTINCT FROM NEW."userId")
EXECUTE FUNCTION detach_brute_achievements();

CREATE TRIGGER preserve_brute_achievements BEFORE DELETE ON "Brute"
FOR EACH ROW EXECUTE FUNCTION detach_brute_achievements();

COMMIT;
