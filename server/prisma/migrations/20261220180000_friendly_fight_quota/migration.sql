ALTER TABLE "Brute"
  ADD COLUMN "lastFriendlyFight" DATE,
  ADD COLUMN "friendlyFightsLeft" INTEGER NOT NULL DEFAULT 100;
