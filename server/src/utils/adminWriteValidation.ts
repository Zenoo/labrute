import {
  type BruteAdminUpdateRequest, type ClanAdminUpdateRequest, isUuid,
  type UsersAdminUpdateRequest, type UsersAdminUpdateRolesRequest,
} from '@labrute/core';
import {
  AchievementName, BossName, DestinyChoiceSide, Gender, Lang, PetName, SkillName, WeaponName,
} from '@labrute/prisma';
import { BadRequestError } from './requestValidation.js';

type Validator = (value: unknown) => boolean;
type Validators<T> = { [Field in keyof T]-?: Validator };

const isBoolean = (value: unknown) => typeof value === 'boolean';
const isFiniteNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

const isInteger = (value: unknown) => (
  typeof value === 'number' && Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31
);

const isNonnegativeInteger = (value: unknown) => isInteger(value) && Number(value) >= 0;
const isNullableUuid = (value: unknown) => value === null || isUuid(value);

const isNullableDate = (value: unknown) => {
  if (value === null) {
    return true;
  }

  if (typeof value !== 'string') {
    return false;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime()) && date.toISOString() === value;
};

const isString = (max: number): Validator => (
  (value) => typeof value === 'string' && value.length > 0 && value.length <= max
);

const isEnum = (members: Record<string, string>): Validator => {
  const values = new Set<string>(Object.values(members));

  return (value) => typeof value === 'string' && values.has(value);
};

const isArray = (check: Validator): Validator => (
  (value) => Array.isArray(value) && value.every(check)
);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
);

// Never pass a request object to Prisma. Reject unknown keys and construct a fresh patch.
export const readAdminPatch = <T extends object>(value: unknown, fields: Validators<T>): T => {
  if (!isRecord(value)) {
    throw new BadRequestError('Invalid update');
  }

  const entries = Object.entries(value);

  for (const [field, entry] of entries) {
    const validate = (fields as Record<string, Validator>)[field];

    if (!Object.prototype.hasOwnProperty.call(fields, field) || !validate?.(entry)) {
      throw new BadRequestError('Invalid update field');
    }
  }

  return Object.fromEntries(entries) as T;
};

const userFields = {
  lang: isEnum(Lang),
  bruteLimit: isNonnegativeInteger,
  gold: isInteger,
  fightSpeed: isInteger,
  backgroundMusic: isBoolean,
  transferedBrutesCount: isNonnegativeInteger,
} satisfies Validators<UsersAdminUpdateRequest['user']>;

const achievementFields = {
  name: isEnum(AchievementName),
  count: isNonnegativeInteger,
} satisfies Validators<UsersAdminUpdateRequest['achievements'][number]>;

export const readUserAdminUpdate = (value: unknown): UsersAdminUpdateRequest => {
  if (!isRecord(value) || Object.keys(value).length !== 2 || !Array.isArray(value.achievements)
    || value.achievements.length > Object.keys(AchievementName).length) {
    throw new BadRequestError('Invalid account update');
  }

  const user = readAdminPatch<UsersAdminUpdateRequest['user']>(value.user, userFields);

  const achievements = value.achievements.map((entry) => (
    readAdminPatch<UsersAdminUpdateRequest['achievements'][number]>(entry, achievementFields)
  ));

  const names = new Set(achievements.map(({ name }) => name));

  if (names.size !== achievements.length
    || achievements.some(({ name, count }) => name === undefined || count === undefined)) {
    throw new BadRequestError('Invalid achievement update');
  }

  return {
    user,
    achievements,
  };
};

const roleFields = {
  admin: isBoolean,
  moderator: isBoolean,
} satisfies Validators<UsersAdminUpdateRolesRequest>;

export const readAdminRoles = (value: unknown) => {
  const roles = readAdminPatch<UsersAdminUpdateRolesRequest>(value, roleFields);

  if (roles.admin === undefined || roles.moderator === undefined) {
    throw new BadRequestError('Missing role flags');
  }

  return roles;
};

export const clanAdminFields = {
  name: isString(255),
  limit: isNonnegativeInteger,
  points: isInteger,
  elo: isInteger,
  boss: isEnum(BossName),
  damageOnBoss: isNonnegativeInteger,
  participateInClanWar: isBoolean,
} satisfies Validators<ClanAdminUpdateRequest>;

const weapons = isArray(isEnum(WeaponName));
const skills = isArray(isEnum(SkillName));
const pets = isArray(isEnum(PetName));

export const bruteAdminFields = {
  destinyPath: isArray(isEnum(DestinyChoiceSide)),
  level: isNonnegativeInteger,
  xp: isInteger,
  ranking: isInteger,
  gender: isEnum(Gender),
  userId: isNullableUuid,
  masterId: isNullableUuid,
  clanId: isNullableUuid,
  eventId: isNullableUuid,
  hpStat: isInteger,
  hpModifier: isFiniteNumber,
  hpValue: isInteger,
  strengthStat: isInteger,
  strengthModifier: isFiniteNumber,
  strengthValue: isInteger,
  agilityStat: isInteger,
  agilityModifier: isFiniteNumber,
  agilityValue: isInteger,
  speedStat: isInteger,
  speedModifier: isFiniteNumber,
  speedValue: isInteger,
  weapons,
  skills,
  pets,
  pupilsCount: isInteger,
  registeredForTournament: isBoolean,
  nextTournamentDate: isNullableDate,
  currentTournamentDate: isNullableDate,
  currentTournamentStepWatched: isInteger,
  lastFight: isNullableDate,
  fightsLeft: isInteger,
  victories: isInteger,
  opponentsGeneratedAt: isNullableDate,
  canRankUpSince: isNullableDate,
  tournamentWins: isInteger,
  body: isString(11),
  colors: isString(96),
  ascendedWeapons: weapons,
  ascendedSkills: skills,
  ascendedPets: pets,
} satisfies Validators<BruteAdminUpdateRequest>;
