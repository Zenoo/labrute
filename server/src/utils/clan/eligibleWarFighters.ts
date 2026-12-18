import type { Prisma } from '@labrute/prisma';

export const eligibleWarFighters = (
  clanId: string,
  clanWarId: string,
  day: number,
): Prisma.BruteWhereInput => {
  const pastRounds = {
    clanWarId,
    day: { lt: day },
  };

  return {
    clanId,
    clan: { deletedAt: null },
    deletedAt: null,
    inClanWarAttackerFighters: { none: pastRounds },
    inClanWarDefenderFighters: { none: pastRounds },
  };
};
