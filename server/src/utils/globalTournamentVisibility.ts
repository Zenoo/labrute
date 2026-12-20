import { GLOBAL_TOURNAMENT_START_HOUR } from '@labrute/core';
import { TournamentType } from '@labrute/prisma';
import dayjs from 'dayjs';

export const globalTournamentTypes: TournamentType[] = [
  TournamentType.GLOBAL,
  TournamentType.UNLIMITED_GLOBAL,
];

// Past tournaments have no round limit. Future tournaments have no visible rounds.
export const getGlobalTournamentRoundLimit = (date: dayjs.Dayjs, now = dayjs.utc()) => {
  if (date.isBefore(now, 'day')) {
    return undefined;
  }

  if (date.isAfter(now, 'day')) {
    return -1;
  }

  return now.hour() - GLOBAL_TOURNAMENT_START_HOUR + 1;
};
