-- Conflict updates still evaluate the proposed row's default. Use PostgreSQL's
-- built-in v4 generator without changing existing IDs.
ALTER TABLE "Achievement" ALTER COLUMN id SET DEFAULT gen_random_uuid();

CREATE TABLE "TitleRequirement" (
  name "AchievementName" PRIMARY KEY,
  scores integer[] NOT NULL,
  "useMax" boolean NOT NULL
);

CREATE TABLE "TitleProgress" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "bruteId" uuid REFERENCES "Brute"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  name "AchievementName" NOT NULL,
  total integer NOT NULL,
  tier integer NOT NULL,
  initial integer,
  "initialTier" integer,
  pending timestamptz(3),
  revision integer NOT NULL DEFAULT 0,
  CHECK (num_nonnulls("userId", "bruteId") = 1)
) WITH (fillfactor = 80);

CREATE UNIQUE INDEX "TitleProgress_userId_name_key" ON "TitleProgress" ("userId", name);
CREATE UNIQUE INDEX "TitleProgress_bruteId_name_key" ON "TitleProgress" ("bruteId", name);
CREATE INDEX "TitleProgress_pending_idx" ON "TitleProgress" (pending);

-- Server startup supplies the rules from core before accepting requests.
-- Bootstrap only when the entire catalog was inserted in this statement.
-- Later rule changes and additions must not block achievement writes.
CREATE FUNCTION initialize_title_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM new_rules) OR EXISTS (
    SELECT name FROM "TitleRequirement" EXCEPT SELECT name FROM new_rules
  ) THEN
    RETURN NULL;
  END IF;

  -- Include writes completed before the new requirements became visible.
  LOCK TABLE "Achievement" IN SHARE MODE;

  WITH totals AS (
    SELECT a."userId", a.name,
      CASE WHEN r."useMax" THEN max(a.count) ELSE sum(a.count)::integer END AS total
    FROM "Achievement" a JOIN new_rules r USING (name)
    WHERE a."userId" IS NOT NULL
    GROUP BY a."userId", a.name, r."useMax"
  )
  INSERT INTO "TitleProgress" ("userId", name, total, tier, initial, "initialTier", pending)
  SELECT "userId", name, total, width_bucket(total, scores), total, width_bucket(total, scores), now()
  FROM totals JOIN new_rules USING (name)
  ON CONFLICT ("userId", name) DO NOTHING;

  INSERT INTO "TitleProgress" ("bruteId", name, total, tier)
  SELECT a."bruteId", a.name, r.scores[width_bucket(a.count, r.scores)],
    width_bucket(a.count, r.scores)
  FROM "Achievement" a JOIN new_rules r USING (name)
  WHERE a."bruteId" IS NOT NULL AND a.count >= r.scores[1]
  ON CONFLICT ("bruteId", name) DO NOTHING;

  RETURN NULL;
END $$;

CREATE TRIGGER initialize_title_progress AFTER INSERT ON "TitleRequirement"
REFERENCING NEW TABLE AS new_rules
FOR EACH STATEMENT EXECUTE FUNCTION initialize_title_progress();

-- Only decreases, transfers and deletes can invalidate a personal best.
CREATE FUNCTION reduce_account_title(owner_id uuid, stat "AchievementName", previous integer, delta integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  best boolean;
  value integer;
BEGIN
  SELECT "useMax" INTO best FROM "TitleRequirement" WHERE name = stat;
  IF best THEN
    -- Serialize a rescan with increments from other brutes on this account.
    PERFORM 1 FROM "TitleProgress"
      WHERE "userId" = owner_id AND name = stat AND total = previous FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT coalesce(max(count), 0) INTO value FROM "Achievement" WHERE "userId" = owner_id AND name = stat;
    IF value = previous THEN RETURN; END IF;
  END IF;
  UPDATE "TitleProgress" SET total = coalesce(value, total - delta),
    pending = coalesce(pending, now()), revision = revision + 1
    WHERE "userId" = owner_id AND name = stat;
END $$;

CREATE FUNCTION track_achievement_titles() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  thresholds integer[];
  best boolean;
  same_account boolean := false;
  previous integer := 0;
  earned integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    same_account := (OLD."userId", OLD.name) IS NOT DISTINCT FROM (NEW."userId", NEW.name);
    IF (OLD."bruteId", OLD.name) IS NOT DISTINCT FROM (NEW."bruteId", NEW.name) THEN
      previous := OLD.count;
    END IF;
  END IF;

  IF OLD."userId" IS NOT NULL AND NOT same_account THEN
    PERFORM reduce_account_title(OLD."userId", OLD.name, OLD.count, OLD.count);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;
  IF same_account AND NEW.count < OLD.count THEN
    PERFORM reduce_account_title(NEW."userId", NEW.name, OLD.count, OLD.count - NEW.count);
    IF OLD."bruteId" IS NOT DISTINCT FROM NEW."bruteId" THEN RETURN NULL; END IF;
  END IF;

  SELECT scores, "useMax" INTO thresholds, best FROM "TitleRequirement" WHERE name = NEW.name;
  -- Startup backfills any writes made between migration and first registration.
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF NEW."userId" IS NOT NULL THEN
    IF NOT same_account THEN
      INSERT INTO "TitleProgress" AS p ("userId", name, total, tier, pending)
      VALUES (NEW."userId", NEW.name, NEW.count, width_bucket(NEW.count, thresholds), now())
      ON CONFLICT ("userId", name) DO UPDATE SET
        total = CASE WHEN best THEN excluded.total ELSE p.total + excluded.total END,
        tier = greatest(p.tier, CASE WHEN best THEN excluded.tier
          ELSE width_bucket(p.total + excluded.total, thresholds) END),
        pending = coalesce(p.pending, now()), revision = p.revision + 1
      WHERE NOT best OR excluded.total > p.total;
    ELSIF NEW.count > OLD.count THEN
      -- Existing counters need one atomic update, without an upsert or a scan.
      UPDATE "TitleProgress" SET
        total = CASE WHEN best THEN NEW.count ELSE total + (NEW.count - OLD.count) END,
        tier = greatest(tier, width_bucket(
          CASE WHEN best THEN NEW.count ELSE total + (NEW.count - OLD.count) END, thresholds)),
        pending = coalesce(pending, now()), revision = revision + 1
      WHERE "userId" = NEW."userId" AND name = NEW.name AND (NOT best OR total < NEW.count);
    END IF;
  END IF;

  -- Achievement already holds the live brute count. Persist only earned thresholds.
  IF NEW."bruteId" IS NOT NULL AND NEW.count >= thresholds[1] THEN
    earned := width_bucket(NEW.count, thresholds);
    IF thresholds[earned] > previous THEN
      INSERT INTO "TitleProgress" AS p ("bruteId", name, total, tier)
      VALUES (NEW."bruteId", NEW.name, thresholds[earned], earned)
      ON CONFLICT ("bruteId", name) DO UPDATE SET total = excluded.total, tier = excluded.tier
      WHERE excluded.tier > p.tier;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER achievement_titles AFTER INSERT OR DELETE ON "Achievement"
FOR EACH ROW EXECUTE FUNCTION track_achievement_titles();

-- Skip unchanged personal bests before PostgreSQL even queues the trigger.
CREATE TRIGGER achievement_title_changes AFTER UPDATE ON "Achievement"
FOR EACH ROW WHEN (
  (OLD.count, OLD."userId", OLD."bruteId", OLD.name)
  IS DISTINCT FROM (NEW.count, NEW."userId", NEW."bruteId", NEW.name)
) EXECUTE FUNCTION track_achievement_titles();
