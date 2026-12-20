import { LimitError } from '@labrute/core';
import type { Prisma, User } from '@labrute/prisma';
import { traced } from '../trace.js';
import { translate } from '../translate.js';

const MAX_FRIENDLY_FIGHTS_PER_DAY = 100;

export const claimFriendlyFight = async (
  prisma: Pick<Prisma.TransactionClient, '$executeRaw'>,
  bruteId: string,
  user: Pick<User, 'id' | 'lang'>,
) => {
  // Like arena credits, start a new allowance on the first fight of the UTC day.
  // Reset and spend atomically before starting the simulation.
  const claimed = await traced('fightCredit.claimFriendly', () => prisma.$executeRaw`
    UPDATE "Brute" AS brute
    SET
      "friendlyFightsLeft" = CASE
        WHEN brute."lastFriendlyFight" = quota.today THEN brute."friendlyFightsLeft" - 1
        ELSE ${MAX_FRIENDLY_FIGHTS_PER_DAY - 1}
      END,
      "lastFriendlyFight" = quota.today
    FROM (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS today) AS quota
    WHERE brute.id = ${bruteId}::uuid
      AND brute."userId" = ${user.id}::uuid
      AND brute."deletedAt" IS NULL
      AND (
        brute."lastFriendlyFight" IS NULL
        OR brute."lastFriendlyFight" < quota.today
        OR (brute."lastFriendlyFight" = quota.today AND brute."friendlyFightsLeft" > 0)
      )
  `);

  if (!claimed) {
    throw new LimitError(translate('friendlyFightLimit', user, { max: MAX_FRIENDLY_FIGHTS_PER_DAY }));
  }
};
