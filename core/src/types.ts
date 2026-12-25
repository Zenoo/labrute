import {
  Achievement, AchievementName, BannedWord, BossDamage, Brute, BruteReport, BruteReportReason,
  BruteReportStatus, BruteStats,
  Clan, ClanPost, ClanRole, ClanThread, ClanWar, ClanWarFighters,
  Config, DestinyChoice, DestinyChoiceSide, DestinyChoiceType, Event, Fight, FightModifier, Gender,
  InventoryItem, InventoryItemType, KnownFingerprint, Log, MultipleAccountCase,
  MultipleAccountCaseReview, MultipleAccountCaseAction, Notification,
  PetName, SecurityAction, SharedBrowser, SharedBrowserExemption, SkillName, Tournament,
  User, UserLog, UserLogType, UserStats, WeaponName,
  ChristmasPlayer,
} from '@labrute/prisma';
import { SkillId } from './brute/skills.js';
import {
  Weapon, WeaponAnimation, WeaponId,
} from './brute/weapons.js';
import { BruteRanking } from './constants.js';

export { ClanPermission } from '@labrute/prisma';

export type AnimatedWeapon = {
  name: WeaponName;
  animation: WeaponAnimation;
}

export type SuperName =
  'thief'
  | 'fierceBrute'
  | 'tragicPotion'
  | 'net'
  | 'bomb'
  | 'hammer'
  | 'cryOfTheDamned'
  | 'hypnosis'
  | 'flashFlood'
  | 'tamer';

export type Stat = {
  stat: number;
  modifier: number;
  value: number;
}

export type BruteBodyPart = 'p1' | 'p1a' | 'p1b' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6' | 'p7' | 'p7b' | 'p8';
export type BruteColor = 'col0' | 'col0a' | 'col0c' | 'col1' | 'col1a' | 'col1b' | 'col1c' | 'col1d' | 'col2' | 'col2a' | 'col2b' | 'col3' | 'col3b' | 'col4' | 'col4a' | 'col4b';

export type Fighter = {
  id: string;
  index: number
  team: 'L' | 'R';
  name: string;
  gender?: Gender;
  body?: string;
  colors?: string;
  rank: BruteRanking;
  level: number;
  pupilsCount?: number;
  strength: number,
  agility: number,
  speed: number,
  type: 'brute' | 'pet' | 'boss';
  master?: string;
  maxHp: number;
  hp: number,
  size?: number;
  weapons: Partial<Record<WeaponId, number>>;
  skills: Partial<Record<SkillId, number>>;
  shield: boolean;
  eventId?: string;
}

export enum StepType {
  Saboteur,
  Leave,
  Arrive,
  Trash,
  Steal,
  Trap,
  Heal,
  Resist,
  Survive,
  Hit,
  FlashFlood,
  Hammer,
  Poison,
  Bomb,
  Hypnotise,
  Move,
  Eat,
  MoveBack,
  Equip,
  AttemptHit,
  Block,
  Evade,
  Sabotage,
  Disarm,
  Death,
  Throw,
  End,
  Counter,
  SkillActivate,
  SkillExpire,
  Spy,
  Vampirism,
  Haste,
  Treat,
  DropShield,
  Regeneration,
  Mimic,
  Reload,
  Rewind,
}

export type SaboteurStep = {
  /** Action */
  a: StepType.Saboteur;
  /** Brute ID */
  b: number;
  /** Weapon ID */
  w: WeaponId;
}

export type LeaveStep = {
  /** Action */
  a: StepType.Leave;
  /** Fighter ID */
  f: number;
}

export type ArriveStep = {
  /** Action */
  a: StepType.Arrive;
  /** Fighter ID */
  f: number;
  /** Current weapon ID */
  w?: WeaponId;
}

export type TrashStep = {
  /** Action */
  a: StepType.Trash;
  /** Brute ID */
  b: number;
}

export type StealStep = {
  /** Action */
  a: StepType.Steal;
  /** Brute ID */
  b: number;
  /** Weapon ID */
  w: WeaponId;
  /** Target ID */
  t: number;
}

export type TrapStep = {
  /** Action */
  a: StepType.Trap;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
}

export type HealStep = {
  /** Action */
  a: StepType.Heal;
  /** Brute ID */
  b: number;
  /** Amount healed */
  h: number;
  /** Cured poison? */
  c?: 1 | 0;
}

export type ResistStep = {
  /** Action */
  a: StepType.Resist;
  /** Brute ID */
  b: number;
}

export type SurviveStep = {
  /** Action */
  a: StepType.Survive;
  /** Brute ID */
  b: number;
}

export type HitStep = {
  /** Action */
  a: StepType.Hit | StepType.FlashFlood | StepType.Hammer | StepType.Poison;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Weapon ID */
  w?: WeaponId;
  /** Damage */
  d: number;
  /** Stunned? */
  s?: 1 | 0;
  /** Critical hit? */
  c?: 1 | 0;
}

export type BombStep = {
  /** Action */
  a: StepType.Bomb;
  /** Fighter ID */
  f: number;
  /** Targets IDs */
  t: number[];
  /** Damage dealt per fighter ID */
  d: Record<string, number | undefined>;
}

export type HypnotiseStep = {
  /** Action */
  a: StepType.Hypnotise;
  /** Brute ID */
  b: number;
  /** Brutes hypnotized IDs */
  t: number[];
  /** Pets hypnotized IDs */
  p: number[];
}

export type MoveStep = {
  /** Action */
  a: StepType.Move;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Should occupy the same visual space? */
  s?: 1 | 0;
  /** Got countered? */
  c?: 1 | 0;
  /** Melee repositioning? */
  r?: 1 | 0;
}

export type EatStep = {
  /** Action */
  a: StepType.Eat;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
  /** HP healed */
  h: number;
}

export type MoveBackStep = {
  /** Action */
  a: StepType.MoveBack;
  /** Fighter ID */
  f: number;
}

export type EquipStep = {
  /** Action */
  a: StepType.Equip;
  /** Brute ID */
  b: number;
  /** Weapon ID */
  w: WeaponId;
}

export type AttemptHitStep = {
  /** Action */
  a: StepType.AttemptHit;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Weapon ID */
  w?: WeaponId;
  /** Broke shield? */
  // Necessary since dropShield was added later
  // TODO: Remove on release
  b?: 1 | 0;
}

export type BlockStep = {
  /** Action */
  a: StepType.Block;
  /** Fighter ID */
  f: number;
}

export type EvadeStep = {
  /** Action */
  a: StepType.Evade;
  /** Fighter ID */
  f: number;
}

export type SabotageStep = {
  /** Action */
  a: StepType.Sabotage;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Weapon ID */
  w: WeaponId;
}

export type DisarmStep = {
  /** Action */
  a: StepType.Disarm;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Weapon ID */
  w: WeaponId;
}

export type DeathStep = {
  /** Action */
  a: StepType.Death;
  /** Fighter ID */
  f: number;
}

export type ThrowStep = {
  /** Action */
  a: StepType.Throw;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
  /** Weapon ID */
  w: WeaponId;
  /** Should keep the weapon? */
  k?: 1 | 0;
  /** Is returning the weapon? */
  r?: 1 | 0;
}

export type EndStep = {
  /** Action */
  a: StepType.End;
  /** Winner ID */
  w: number;
  /** Loser ID */
  l: number;
}

export type CounterStep = {
  /** Action */
  a: StepType.Counter;
  /** Fighter ID */
  f: number;
  /** Target ID */
  t: number;
}

export type SkillActivateStep = {
  /** Action */
  a: StepType.SkillActivate;
  /** Brute ID */
  b: number;
  /** Skill ID */
  s: SkillId;
  /** Unafraid pets */
  p?: number[];
}

export type SkillExpireStep = {
  /** Action */
  a: StepType.SkillExpire;
  /** Brute ID */
  // Necessary since f was added later
  // TODO: Remove on release
  b?: number;
  /** Fighter ID */
  // ? is necessary since f was added later
  // TODO: Remove ? on release
  f?: number;
  /** Skill ID */
  s: SkillId;
}

export type SpyStep = {
  /** Action */
  a: StepType.Spy;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
  /** Weapon IDs sent */
  s: WeaponId[];
  /** Weapon IDs received */
  r: WeaponId[];
}

export type VampirismStep = {
  /** Action */
  a: StepType.Vampirism;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
  /** Damage done */
  d: number;
  /** HP healed */
  h: number;
}

export type HasteStep = {
  /** Action */
  a: StepType.Haste;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
  /** Damage done */
  d: number;
  /** Critical hit? */
  c?: 1 | 0;
}

export type TreatStep = {
  /** Action */
  a: StepType.Treat;
  /** Brute ID */
  b: number;
  /** Target ID */
  t: number;
  /** HP healed */
  h: number;
  /** Cured poison? */
  c?: 1 | 0;
}

export type DropShieldStep = {
  /** Action */
  a: StepType.DropShield;
  /** Fighter ID */
  b: number;
}

export type RegenerationStep = {
  /** Action */
  a: StepType.Regeneration;
  /** Fighter ID */
  f: number;
  /** HP healed */
  h: number;
  /** Delay */
  d?: 1 | 0;
}

export type MimicStep = {
  /** Action */
  a: StepType.Mimic;
  /** Fighters ID */
  f: number[];
  /** Skill ID */
  s: SkillId;
  /** Skill tier */
  t: number;
}

export type ReloadStep = {
  /** Action */
  a: StepType.Reload;
  /** Fighter ID */
  f: number;
  /** Tiered weapons reloaded */
  w: { i: WeaponId; t: number; }[];
  /** Tiered skills reloaded */
  s: { i: SkillId; t: number; }[];
}

export type RewindStep = {
  a: StepType.Rewind;
  /** Caster index */
  f: number;
  /** Number of previous playback steps to undo */
  n: number;
  /** Number of fighter turns restored */
  t: number;
}

export type FightStep = SaboteurStep | LeaveStep | ArriveStep
  | TrashStep | StealStep | TrapStep | HealStep | ResistStep
  | SurviveStep | HitStep | BombStep | HypnotiseStep | MoveStep | EatStep
  | MoveBackStep | EquipStep | AttemptHitStep | BlockStep | EvadeStep
  | SabotageStep | DisarmStep | DeathStep | ThrowStep | EndStep
  | CounterStep | SkillActivateStep | SkillExpireStep | SpyStep
  | VampirismStep | HasteStep | TreatStep | DropShieldStep | RegenerationStep
  | MimicStep | ReloadStep | RewindStep;

export type AnimationModel =
  | 'bear'
  | 'dog'
  | 'panther'
  | 'male-brute'
  | 'female-brute';

export type DestinyBranch = Omit<DestinyChoice, 'path'> & {
  level: number;
  current: boolean;
  path: string;
  [DestinyChoiceSide.LEFT]: DestinyBranch | null;
  [DestinyChoiceSide.RIGHT]: DestinyBranch | null;
};

// MODEL EXPANSIONS

// User
export type UserWithBrutes = User & {
  brutes: Brute[];
};
export type AuthenticatedUser = Pick<User,
  'id' | 'name' | 'lang' | 'admin' | 'moderator' | 'bruteLimit' | 'gold' | 'fightSpeed'
  | 'backgroundMusic' | 'dinorpgDone' | 'displayVersusPage' | 'alwaysDisplayScrubber'
  | 'displayOpponentDetails' | 'transferedBrutesCount' | 'termsAccepted'
> & {
  brutes: Brute[];
  notifications: Notification[];
  following: Pick<Brute, 'id'>[];
};
export type UserWithAchievements = User & {
  achievements: Achievement[];
};

// Brute
export type ServerHookBrute = Brute & {
  master: Pick<Brute, 'id' | 'name'> | null;
  clan: Pick<Clan, 'id' | 'name'> | null;
  user: Pick<User, 'id' | 'name' | 'lastSeen'> | null;
  tournaments: Tournament[];
  clanRole: Pick<ClanRole, 'clanId' | 'permissions'> | null;
};
export type HookBrute = CalculatedBrute & {
  master: Pick<Brute, 'id' | 'name'> | null;
  clan: Pick<Clan, 'id' | 'name'> | null;
  user: Pick<User, 'id' | 'name' | 'lastSeen'> | null;
  tournaments: Tournament[];
  clanRole: Pick<ClanRole, 'clanId' | 'permissions'> | null;
};
export type BruteGetForAdminRequest = {
  identifier: string;
  includeDeleted?: string;
};
export type BruteGetForAdminResponse = {
  duplicates: (Pick<Brute, 'id' | 'name' | 'deletedAt' | 'deletionReason'> & {
    user: Pick<User, 'id' | 'name'> | null;
  })[],
  brute: Brute & {
    user: User | null;
  }
};

// Brute report
export type BruteReportWithNames = BruteReport & {
  brute: {
    id: string;
    name: string;
  } | null;
  users: {
    id: string;
    name: string;
  }[],
  handler: {
    id: string;
    name: string;
  } | null;
};

// Server return types
export type ParamsWithBruteName = {
  name: string;
};
export type BruteForRender = Pick<Brute, 'id' | 'gender' | 'name' | 'body' | 'colors'>;
export type BrutesGetForRankRequest = {
  name: string;
  rank: string;
};
export type BrutesGetForRankResponse = {
  topBrutes: Pick<Brute, 'id' | 'name' | 'body' | 'colors' | 'gender' | 'ranking' | 'level' | 'pupilsCount' | 'ascensions'>[],
  total: number,
  bruteInTop: boolean,
};
export type BrutesGetNeighborsForRankRequest = {
  name: string;
  rank: string;
};
export type BrutesGetNeighborsForRankResponse = {
  nearbyBrutes: Pick<Brute, 'id' | 'name' | 'body' | 'colors' | 'gender' | 'ranking' | 'level' | 'pupilsCount' | 'ascensions'>[],
  position: number,
};
export type BrutesGetRankingResponse = {
  ranking: number,
};
export type BrutesGetForVersusResponse = Pick<Brute, 'id' | 'name' | 'body' | 'colors' | 'gender' | 'level'>;
export type BrutesGetOpponentsResponse = Pick<Brute,
  'id' | 'xp' | 'name' | 'ranking' | 'gender' | 'level' | 'pupilsCount' | 'deletedAt' |
  'hpStat' |
  'hpModifier' |
  'hpValue' |
  'strengthStat' |
  'strengthModifier' |
  'strengthValue' |
  'agilityStat' |
  'agilityModifier' |
  'agilityValue' |
  'speedStat' |
  'speedModifier' |
  'speedValue' | 'body' | 'colors' | 'skills' | 'weapons' | 'pets' | 'eventId'>[];
export type BrutesExistsResponse = {
  exists: false
} | {
  exists: true,
  name: string,
};
export type BrutesGetClanIdAsMasterResponse = {
  id: string | null,
};

export type TournamentsGetDailyResponse = Tournament & {
  fights: (Pick<Fight, 'id' | 'winner' | 'loser' | 'winnerId' | 'loserId' | 'tournamentStep' | 'fighters'> & {
    brute1: Brute | null,
    brute2: Brute | null,
  })[]
};
export type TournamentsUpdateStepWatchedResponse = {
  step: number,
};
export type TournamentsGetGlobalFight = Pick<Fight, 'id' | 'winner' | 'winnerId' | 'fighters' | 'brute1Id' | 'brute2Id' | 'tournamentStep'>;
export type TournamentsGetGlobalResponse = {
  tournament: (Pick<Tournament, 'id' | 'rounds' | 'type'> & {
    fights: TournamentsGetGlobalFight[];
  }) | null,
  lastRounds: TournamentsGetGlobalFight[],
  done: boolean,
  nextOpponent: string | null | undefined,
  nextRound?: number,
};
export type TournementsUpdateGlobalRoundWatchedResponse = Pick<Brute, 'globalTournamentRoundWatched' | 'globalTournamentWatchedDate'>;
export type BrutesGetDestinyResponse = DestinyBranch;
export type BrutesGetFightsLeftResponse = {
  fightsLeft: number,
};
export type BrutesCreateResponse = {
  brute: Brute,
  goldLost: number,
  newLimit: number,
};
export type BrutesGetLevelUpChoicesResponse = {
  choices: [DestinyChoice, DestinyChoice],
};
export type BrutesListBannedWordsResponse = Pick<BannedWord, 'id' | 'word'>[];
export type BrutesRemoveBannedWordRequest = {
  id: string;
};
export type BrutesAddBannedWordRequest = {
  word: string;
};
export type BrutesGetPupilsResponse = BruteForRender[];

type UserStatsGetRequestBase = {
  userId: string;
  month?: number;
  year?: number;
};
export type UserStatsGetRequest =
  | (UserStatsGetRequestBase & { bruteId: string })
  | (UserStatsGetRequestBase & { bruteId?: undefined });
export type CalculatedLevelUpStats = Record<DestinyChoiceType, Partial<Record<string, {
  offered: number;
  picked: number;
}>>>;
export type UserStatsWithLevelUp = UserStats & {
  levelUp: CalculatedLevelUpStats;
};
export type BruteStatsWithLevelUp = BruteStats & {
  levelUp: CalculatedLevelUpStats;
};
type UserStatsGetResponseBase = {
  user: Pick<User, 'name' | 'id' | 'lang'> & {
    brutes: BruteForRender[],
  };
};
export type UserStatsGetResponse<TRequest extends UserStatsGetRequest = UserStatsGetRequest> =
  UserStatsGetResponseBase
  & (
    TRequest extends { bruteId: string }
    ? {
      daily: BruteStats[];
      current?: BruteStatsWithLevelUp;
    }
    : {
      daily: UserStats[];
      current?: UserStatsWithLevelUp;
    }
  );

export type ServerReadyResponse = {
  ready: boolean,
};
export type BruteRestoreResponse = {
  success: boolean,
};
export type UsersAdminUpdateRequest = {
  user: Partial<Pick<User, 'lang' | 'bruteLimit' | 'gold' | 'fightSpeed'
  | 'backgroundMusic' | 'transferedBrutesCount'>>,
  achievements: Pick<Achievement, 'count' | 'name'>[],
};
export type UsersAdminUpdateRolesRequest = Pick<User, 'admin' | 'moderator'>;

export type ClanAdminUpdateRequest = Partial<Pick<Clan,
  'name' | 'limit' | 'points' | 'elo' | 'boss' | 'damageOnBoss' | 'participateInClanWar'
>>;

export const bruteAdminEditableFields = [
  'destinyPath', 'level', 'xp', 'ranking', 'gender', 'userId', 'masterId', 'clanId', 'eventId',
  'hpStat', 'hpModifier', 'hpValue', 'strengthStat', 'strengthModifier', 'strengthValue',
  'agilityStat', 'agilityModifier', 'agilityValue', 'speedStat', 'speedModifier', 'speedValue',
  'weapons', 'skills', 'pets', 'pupilsCount', 'registeredForTournament', 'nextTournamentDate',
  'currentTournamentDate', 'currentTournamentStepWatched', 'lastFight', 'fightsLeft', 'victories',
  'opponentsGeneratedAt', 'canRankUpSince', 'tournamentWins', 'body', 'colors',
  'ascendedWeapons', 'ascendedSkills', 'ascendedPets',
] as const satisfies readonly (keyof Brute)[];

export type BruteAdminUpdateRequest = Partial<Pick<Brute, typeof bruteAdminEditableFields[number]>>;
export type OAuthTokenRequest = {
  code: string;
  state: string;
  eventId: string;
};
export type UsersAuthenticateRequest = {
  eventId: string;
};
export type UsersAuthenticateResponse = {
  user?: AuthenticatedUser,
  modifiers: Modifiers,
  currentEvent: Event | null,
  version: string,
};
export type UnbanFingerprintRequest = {
  fingerprint: string;
  reason: string;
};
export type BanFingerprintRequest = {
  fingerprint: string;
  reason: string;
};
export type BanBrowserRequest = {
  browserId: string;
  reason: string;
};
export type UnbanBrowserRequest = {
  browserId: string;
  reason: string;
};
export type UsersBanRequest = {
  userId: string;
  reason: string;
}
export type UsersUnbanRequest = {
  userId: string;
}

export type BruteReportsListRequest = {
  status: BruteReportStatus,
};
export type BruteReportsListResponse = {
  reports: BruteReportWithNames[];
  nextCursor: string | null;
};

export type BruteReportsSendRequest = {
  name: string,
  reason: BruteReportReason,
};
export type BruteGetInventoryResponse = InventoryItem[];
export type BruteUpdateEventRoundWatchedResponse = Pick<Brute, 'eventTournamentRoundWatched' | 'eventTournamentWatchedDate'>;
export type BruteResetVisualsRequest = {
  body: string;
  colors: string;
};
export type BruteUnlockColorRequest = {
  bodyPart: BruteColor;
  color: string;
}
export type BruteUnlockColorResponse = {
  colors: string;
};
export type BruteDeleteRequest = {
  id: string;
};
export type BruteResetResponse = ServerHookBrute;

export type GetSharedBrowserResponse = SharedBrowser & {
  users: Pick<User, 'id' | 'name'>[],
  exemptions: SharedBrowserExemption[],
  history: SecurityAction[],
}
export type EditSharedBrowserRequest = {
  id: string;
  users: string[];
  description: string;
};

export type TournamentHistoryResponse = (Pick<
  Tournament,
  'id' |
  'date' |
  'type' |
  'rounds'
> & {
  place: number,
})[];

export type ClanListResponse = (Clan & {
  brutes: Pick<Brute, 'id'>[],
  master: Pick<Brute, 'name'>,
})[];
export type ClanCreateResponse = Pick<Clan, 'id' | 'name'>;
type ClanBruteCard = BruteForRender & Pick<Brute, 'level' | 'ranking'>;

export type ClanMemberResponse = ClanBruteCard & Pick<Brute, 'pupilsCount' | 'victories'> & {
  user: Pick<User, 'lastSeen'> | null,
  clanRole: Pick<ClanRole, 'id' | 'clanId' | 'permissions'> | null,
};

export type ClanAcceptResponse = {
  message: string,
  member: ClanMemberResponse,
};

export type ClanGetResponse = Clan & {
  master: BruteForRender | null,
  brutes: ClanMemberResponse[],
  joinRequests: ClanBruteCard[],
  bossDamages: (Pick<BossDamage, 'damage'> & {
    brute: Pick<Brute, 'id' | 'name'> | null,
  })[],
  attacks: (Pick<ClanWar, 'id' | 'status' | 'type'> & {
    defender: (Pick<Clan, 'id' | 'name'> & {
      master: BruteForRender | null;
    }) | null,
  })[],
  defenses: (Pick<ClanWar, 'id' | 'status' | 'type'> & {
    attacker: (Pick<Clan, 'id' | 'name'> & {
      master: BruteForRender | null;
    }) | null,
  })[],
};
export type ClanGetThreadsResponse = {
  masterId: string | null,
  threads: (ClanThread & {
    creator: Pick<Brute, 'id' | 'name'> | null,
    posts: (Pick<ClanPost, 'date'> & {
      author: Pick<Brute, 'id' | 'name'> | null,
    })[];
  })[],
};
export type ClanGetThreadResponse = ClanThread & {
  posts: (ClanPost & {
    author: (BruteForRender & Pick<Brute, 'eventId' | 'ranking'>) | null,
  })[],
  clan: Pick<Clan, 'id' | 'masterId' | 'name'>,
};
export type ClanGetForAdminResponse = Clan & {
  brutes: Pick<Brute, 'id' | 'name'>[],
};
export type ClanTransferOwnershipRequest = {
  brute: string;
  id: string;
};

// Clan Roles Types
export type ClanRoleWithMemberCount = ClanRole & {
  memberCount: number;
};
export type ClanGetRolesResponse = ClanRoleWithMemberCount[];
export type ClanCreateRoleRequest = Pick<ClanRole, 'name' | 'permissions'>;
export type ClanCreateRoleResponse = Pick<ClanRole, 'id' | 'name' | 'permissions' | 'clanId'>;
export type ClanUpdateRoleRequest = Partial<Pick<ClanRole, 'name' | 'permissions'>>;
export type ClanUpdateRoleResponse = Pick<ClanRole, 'id' | 'name' | 'permissions' | 'clanId'>;
export type ClanAssignRoleResponse = { success: boolean };
export type ClanRemoveRoleResponse = { success: boolean };
export type ClanDeleteRoleResponse = { success: boolean };

export type UserGetAdminRequest = {
  identifier?: string;
};
export type UserGetAdminResponse = {
  duplicates: Pick<User, 'id' | 'name' | 'bannedAt' | 'banReason'>[],
  securityHistory: SecurityAction[],
  banHistory: Pick<UserLog, 'id' | 'date'>[],
  user: Omit<User, 'fingerprints' | 'browserIds' | 'ips' | 'sharedBrowserId'> & {
    achievements: Pick<Achievement, 'name' | 'count'>[],
    brutes: Pick<Brute, 'id' | 'name' | 'deletedAt' | 'deletionReason'>[],
  },
};
export type RelatedAccountRelation = 'ip' | 'fingerprint' | 'browserId';
export type UserRelatedAccountsResponse = {
  accounts: (Pick<User, 'id' | 'name' | 'bannedAt' | 'banReason' | 'createdAt' | 'lastSeen'> & {
    sharedBrowserIds: string[];
    sharedFingerprints: string[];
    sharedIps: string[];
    browserCount: number;
    fingerprintCount: number;
    ipCount: number;
  })[];
  nextCursor: string | null;
  identifierCounts: { browsers: number; fingerprints: number; ips: number };
};
export type UserGetProfileResponse = Pick<User, 'id' | 'name' | 'gold' | 'lang' | 'lastSeen'> & {
  brutes: Pick<
    Brute,
    'id' |
    'xp' |
    'name' |
    'gender' |
    'level' |
    'pupilsCount' |
    'hpStat' |
    'hpModifier' |
    'hpValue' |
    'strengthStat' |
    'strengthModifier' |
    'strengthValue' |
    'agilityStat' |
    'agilityModifier' |
    'agilityValue' |
    'speedStat' |
    'speedModifier' |
    'speedValue' |
    'ranking' |
    'body' |
    'colors' |
    'skills' |
    'weapons' |
    'pets' |
    'eventId'
  >[],
  achievements: AchievementsGetResponse,
  favoriteFights: (Pick<Fight, 'id' | 'date' | 'fighters'> & {
    brute1: Pick<Brute, 'id' | 'name'> | null,
    brute2: Pick<Brute, 'id' | 'name'> | null,
  })[],
};
export type UserBannedListResponse = Pick<User, 'id' | 'name' | 'bannedAt' | 'banReason'>[];

export type AdminListRows = {
  users: Pick<User, 'id' | 'name' | 'bannedAt' | 'createdAt' | 'lastSeen'>;
  'banned-users': UserBannedListResponse[number];
  brutes: Pick<Brute, 'id' | 'name' | 'level' | 'deletedAt'>;
  clans: Pick<Clan, 'id' | 'name' | 'points' | 'deletedAt'>;
  'banned-words': BrutesListBannedWordsResponse[number];
};

export type AdminListPage<Row> = {
  rows: Row[];
  hasNext: boolean;
};

export type AdminGridQuery = {
  sort?: { field: string; direction: 'asc' | 'desc' };
  filter?: { field: string; operator: string; value?: string | string[] };
};
export type MultipleAccountReviewDecision = 'open' | 'dismissed' | 'needs-action';
export type MultipleAccountCaseStatus = MultipleAccountReviewDecision | 'processed' | 'all';
export type MultipleAccountScore = {
  version: number;
  percentage: number;
  factors: {
    key: 'shared-browser' | 'fingerprint-ip' | 'repeated-days' | 'shared-visitor' | 'multiple-networks'
      | 'account-switching' | 'similar-user-names' | 'similar-brute-names';
    points: number;
    maxPoints: number;
    matchedAccounts: number;
    totalAccounts: number;
    examples?: string[];
  }[];
};
export type MultipleAccountCaseSummary = Omit<MultipleAccountCase, 'userIds' | 'exemptions' | 'scoreEvidence'> & {
  scoreEvidence: MultipleAccountScore | null;
  accountAction?: MultipleAccountCaseAction;
};
export type UserMultipleAccountsListResponse = {
  cases: MultipleAccountCaseSummary[];
  nextCursor: string | null;
};
export type MultipleAccountCaseExemption = {
  userId: string;
  browserId: string;
  reason: string;
  createdAt: string;
};
export type MultipleAccountCaseDetailResponse = {
  case: MultipleAccountCaseSummary;
  creationReview?: MultipleAccountCaseReviewEntry;
  appealingAccount?: {
    appealReference: string | null;
    id: string;
    name: string | null;
    bannedAt: Date | null;
    banReason: string | null;
    banAppealCode: string | null;
    deleted: boolean;
  };
  users: { id: string; name: string | null; bannedAt: Date | null; banReason: string | null;
    createdAt: Date | null; lastSeen: Date | null;
    automaticAction?: MultipleAccountCaseAction }[];
  nextAccountOffset: number | null;
  exemptions: MultipleAccountCaseExemption[];
  reviews: MultipleAccountCaseReviewEntry[];
};
export type MultipleAccountCaseReviewEntry = Omit<MultipleAccountCaseReview, 'decision'> & {
  decision: MultipleAccountReviewDecision | 'created';
};
export type ResolveAppealCodeResponse = { userId: string; caseCode: string | null };
export type CreateMultipleAccountCaseRequest = {
  userIds: string[];
  reason: string;
};
export type ReviewMultipleAccountCaseRequest = {
  revision: number;
  decision: MultipleAccountReviewDecision;
  reason: string;
};
export type UserUpdateSettingsRequest = Pick<User, 'fightSpeed' | 'backgroundMusic' | 'displayVersusPage' | 'displayOpponentDetails' | 'alwaysDisplayScrubber'>;
export type UserTransferBruteRequest = {
  bruteId: string;
  targetUserId: string;
};
export type UserDeleteAccountRequest = {
  id?: string;
};
export type KnownFingerprintListResponse = KnownFingerprint[];
export type KnownFingerprintAddRequest = {
  fingerprint: string;
  description?: string;
};
export type KnownFingerprintRemoveRequest = {
  fingerprint: string;
};

export type AchievementGetRankingsResponse = {
  name: AchievementName,
  user: Pick<User, 'name' | 'id'> | null,
  brute: Pick<Brute, 'name' | 'pupilsCount' | 'id'> | null,
  count: number,
}[];

export type AchievementsGetResponse = {
  tier: number,
  name: AchievementName,
  count: number,
}[];

export type FightCreateResponse = {
  id: string,
  fightsLeft: number,
  xpWon: number,
  victories: number,
  losses: number,
};
export type FightGetResponse = Fight & {
  favoritedBy: Pick<Brute, 'id'>[],
};
export type ClanChallengeBossResponse = {
  id: string,
  xp?: number,
  gold?: number,
};
export type UserGetNextModifiersResponse = Modifiers;

export type LogListResponse = (Log & {
  currentBrute: Pick<Brute, 'name'>,
})[];
export type LogGetForUserFeedResponse = {
  brutes: BruteForRender[],
  logs: (Log & {
    currentBrute: Pick<Brute, 'name'>,
    destinyChoice: DestinyChoice | null,
  })[],
};

export type ClanWarCreateResponse = Pick<ClanWar, 'id'>;
export type ClanWarGetResponse = ClanWar & {
  attacker: Pick<Clan, 'id' | 'name'> | null,
  defender: Pick<Clan, 'id' | 'name'> | null,
  fights?: (Pick<Fight, 'id' | 'date' | 'winner' | 'winnerId'> & {
    brute1?: Pick<Brute, 'id' | 'name'> | null,
  })[],
  fighters?: (ClanWarFighters & {
    attackers?: Pick<Brute, 'id' | 'name'>[],
    defenders?: Pick<Brute, 'id' | 'name'>[],
  })[],
};
export type ClanWarGetHistoryResponse = (ClanWar & {
  attacker: Pick<Clan, 'id' | 'name'> | null,
  defender: Pick<Clan, 'id' | 'name'> | null,
})[];
export type ClanWarGetAvailableFightersResponse = (BruteForRender & Pick<Brute, 'ranking' | 'level'>)[];
export type ClanWarGetUsedFightersResponse = (BruteForRender & Pick<Brute, 'ranking' | 'level'>)[];

export enum ClanSort {
  points,
  elo,
}

export type EventListResponse = (Event & {
  winner: Pick<Brute, 'name'> | null,
})[];
export type EventGetResponse = {
  event: Event & {
    tournament: Pick<Tournament, 'id' | 'rounds'> | null,
  },
  fights: Pick<Fight, 'id' | 'tournamentStep' | 'winner' | 'winnerId' | 'fighters' | 'brute1Id' | 'brute2Id'>[],
  lastRounds: Pick<Fight, 'id' | 'tournamentStep' | 'winner' | 'winnerId' | 'fighters' | 'brute1Id' | 'brute2Id'>[],
  participants: number,
};
export type EventListCurrentResponse = (Event & {
  tournament: Pick<Tournament, 'rounds'> | null,
} & {
  bruteCount: number,
})[];
export type EventGetRoundResponse = Event & {
  tournament: {
    fights: (Pick<Fight, 'id' | 'fighters'> & {
      brute1: Pick<Brute, 'id' | 'name'> | null,
      brute2: Pick<Brute, 'id' | 'name'> | null,
    })[],
  } | null,
};

export type NotificationListResponse = Notification[];

export type ConfigsListResponse = Config[];
export type ConfigsSetRequest = {
  key: string,
  value: string,
};
export type ConfigsSetResponse = Config;
export type ConfigsDecryptRequest = {
  value: string,
};
export type ConfigsDecryptResponse = {
  decrypted: string,
};

export type UserLogsListRequest = {
  userIds: string[],
  page: number,
  type?: UserLogType,
  grid?: AdminGridQuery,
};
export type UserLogsListResponse = {
  logs: (UserLog & {
    user: Pick<User, 'name'>,
    brute: Pick<Brute, 'name'> | null,
  })[],
  hasNext: boolean,
};
export type UserGiveItemRequest = {
  id: string,
  item: InventoryItemType,
};

export type GetFingerprintResponse = {
  eventId: string;
  visitorId: string;
};

export type ChristmasStatus = Pick<ChristmasPlayer, 'opened'>;

/** Here, sabotaged contains the initiative malus. damaged contains the damage malus. */
export type FightWeapon = Tiered<Weapon> & {
  sabotaged?: number;
  damaged?: number;
};

export type Tiered<T> = T & {
  tier: number;
};

export type TieredPerks = {
  weapons: Partial<Record<WeaponName, number>>;
  skills: Partial<Record<SkillName, number>>;
  pets: Partial<Record<PetName, number>>;
  /* Only used to display the random weapon differently in the brute cell */
  randomWeapon?: WeaponName;
  /* Only used to display the random skill differently in the brute cell */
  randomSkill?: SkillName;
};

export type CalculatedBrute = Omit<Brute, 'weapons' | 'skills' | 'pets'> & TieredPerks;

export type Modifiers = Partial<Record<FightModifier, true>>;
