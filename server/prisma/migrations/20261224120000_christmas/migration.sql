CREATE TABLE "ChristmasPlayer" (
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "year" INTEGER NOT NULL,
  "opened" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("year", "userId")
);
CREATE INDEX "ChristmasPlayer_userId_year_idx" ON "ChristmasPlayer" ("userId", "year");
