import {
  AchievementsStore,
  Boss,
  BruteRanking,
  CalculatedBrute,
  ExpectedError,
  FightStep,
  FightWeapon,
  Fighter, ForbiddenError, Modifiers, Skill, SkillByName,
  SkillId,
  StepType, Tiered, WeaponByName,
  WeaponId,
  bossBackground,
  fightBackgrounds,
  getCalculatedBrute,
  randomItem,
  tournamentBackground,
  weightedRandom,
} from '@labrute/core';
import {
  Gender, Prisma,
  SkillName,
  WeaponName,
} from '@labrute/prisma';
import { DISCORD, LOGGER } from '../../context.js';
import { applySpy } from './applySpy.js';
import { createFightRewind, FightRewind } from './fightRewind.js';
import {
  Stats,
  checkDeaths, fighterArrives,
  orderFighters, playFighterTurn,
  saboteur,
} from './fightMethods.js';
import { getFighters } from './getFighters.js';
import { handleStats } from './handleStats.js';
import { updateAchievements } from './updateAchievements.js';
import { traced } from '../trace.js';


export type DetailedFighter = {
  // Metadata
  id: string;
  eventId?: string;
  index: number;
  team: 'L' | 'R';
  name: string;
  gender?: Gender;
  body?: string;
  colors?: string;
  rank: BruteRanking;
  level: number;
  pupilsCount?: number;
  type: 'brute' | 'pet' | 'boss';
  // Follower/Backup variables
  master?: string;
  arrivesAtInitiative?: number;
  leavesAtInitiative?: number;
  // Pet variables
  eaten?: boolean;
  // Raw stats
  maxHp: number;
  hp: number;
  strength: number;
  agility: number;
  speed: number;
  criticalChance: number;
  criticalDamage: number;
  regeneration: number;
  // Initiative
  initiative: number; // Lower attacks next
  hitSpeed: number;
  tempo: number; // Lower is better
  // hit stats
  baseDamage: number,
  counter: number,
  reversal: number,
  combo: number,
  deflect: number,
  block: number,
  accuracy: number,
  armor: number,
  disarm: number,
  weaponGrip: number;
  sabotage: number;
  evasion: number,
  reach: number,
  size: number;
  // Chance of re-attacking on misses (evasion or block)
  determination: number;
  // Max % max HP per hit
  resistant: number;
  // Chance of disarming when being hit
  ironHead: number;
  // Passives
  // Flag set if determination triggers
  retryAttack: boolean;
  // tempo -25% for heavy weapons
  bodybuilder: boolean;
  // Survive with 1 HP on first death
  survival: boolean;
  // First hit of the fight is evaded
  balletShoes: boolean;
  // Regen boost at 50% HP
  fastMetabolism: number | null;
  // Available skills
  skills: Partial<Record<SkillName, Tiered<Skill>>>;
  // Available weapons
  weapons: Partial<Record<WeaponName, FightWeapon>>;
  // Reloadable skills
  reloadableSkills: Partial<Record<SkillName, Tiered<Skill>>>;
  // Reloadable weapons
  reloadableWeapons: Partial<Record<WeaponName, FightWeapon>>;
  // Shield state
  shield: boolean;
  // Active skills
  activeSkills: Tiered<Skill>[];
  // Active weapon
  activeWeapon: FightWeapon | null;
  keepWeaponChance: number;
  // Status effects
  dead?: boolean;
  poisonedBy: number | null; // Fighter index
  trapped: boolean;
  // Keep track of consecutive hits for stun status
  hitBy: Record<number, number>;
  stunned?: boolean;
  hypnotized?: boolean;
  // Bare hand hit (for the fight modifier)
  bareHandHit?: boolean;
  // Damage immunity
  immune?: boolean;
}

export type DetailedFight = {
  modifiers: Modifiers;
  fighters: DetailedFighter[];
  initialFighters: DetailedFighter[];
  steps: FightStep[];
  initiative: number;
  winner: string | null;
  loser: string | null;
  overtime: boolean;
  // Only set when a fighter starts with Rewind; null skips all snapshot work.
  rewind?: FightRewind | null;
}

export type GenerateFightResult = {
  winnerHp?: number;
  data: Prisma.FightCreateInput;
  boss?: {
    defeated: boolean;
    damage: number;
  };
  deferredAchievements?: AchievementsStore;
};

type Team = {
  brutes?: CalculatedBrute[];
  bosses?: (Boss & {
    startHP: number;
  })[];
};

const expandBosses = (teamBosses: NonNullable<Team['bosses']>) => [
  ...teamBosses,
  ...teamBosses.flatMap((boss) => Array.from({ length: boss.count - 1 }, () => ({ ...boss }))),
];

type GenerateFightParams = {
  prisma: Pick<Prisma.TransactionClient, 'brute' | '$executeRaw'>;
  team1: Team;
  team2: Team;
  modifiers: Modifiers;
  backups: boolean;
  achievements: boolean | 'deferred';
  tournament?: 'fight' | 'finals';
  clanWar?: boolean;
};

export const generateFight = async ({
  prisma,
  team1,
  team2,
  modifiers,
  backups,
  achievements,
  tournament,
  clanWar,
}: GenerateFightParams): Promise<GenerateFightResult> => {
  if (team1.brutes?.some((brute) => team2.brutes?.some((b) => b.id === brute.id))) {
    throw new ForbiddenError('Attempted to created a fight between the same brutes');
  }

  let background;

  if ((team1.bosses?.length || team2.bosses?.length)) {
    background = bossBackground;
  } else if (tournament) {
    background = tournamentBackground;
  } else {
    background = weightedRandom(fightBackgrounds);
  }

  // Achievements
  const achievementsStore: AchievementsStore = {};
  // Stats
  const stats: Stats = {};

  team1.brutes?.concat(team2.brutes ?? []).forEach((brute) => {
    achievementsStore[brute.id] = {
      userId: brute.userId,
      eventId: brute.eventId,
      achievements: {},
    };

    stats[brute.id] = {
      userId: brute.userId,
    };
  });

  // Get brute backups
  const team1Backups: CalculatedBrute[] = [];
  const team2Backups: CalculatedBrute[] = [];

  if (backups) {
    const brute1 = team1.brutes?.[0];
    const brute2 = team2.brutes?.[0];

    if (!brute1) {
      throw new Error('No brute 1');
    }

    if (brute1.skills[SkillName.backup]) {
      const brute1Backups = await traced('generateFight.findBrute1Backups', () => prisma.brute.findMany({
        where: {
          deletedAt: null,
          userId: brute1.userId,
          id: { not: brute1.id },
          level: { lt: brute1.level },
        },
      }));

      if (brute1Backups.length) {
        team1Backups.push(getCalculatedBrute(randomItem(brute1Backups), modifiers));
      }
    }

    if (brute2 && brute2.skills[SkillName.backup]) {
      const brute2Backups = await traced('generateFight.findBrute2Backups', () => prisma.brute.findMany({
        where: {
          deletedAt: null,
          userId: brute2.userId,
          id: { not: brute2.id },
          level: { lt: brute2.level },
        },
      }));

      if (brute2Backups.length) {
        team2Backups.push(getCalculatedBrute(randomItem(brute2Backups), modifiers));
      }
    }
  }

  // Global fight data
  const fightDataFighters = getFighters({
    team1: {
      brutes: team1.brutes ?? [],
      backups: team1Backups,
      bosses: team1.bosses?.length ? expandBosses(team1.bosses) : [],
    },
    team2: {
      brutes: team2.brutes ?? [],
      backups: team2Backups,
      bosses: team2.bosses?.length ? expandBosses(team2.bosses) : [],
    },
    modifiers,
    clanFight: clanWar,
  });

  const fightData: DetailedFight = {
    modifiers,
    fighters: fightDataFighters,
    initialFighters: JSON.parse(JSON.stringify(fightDataFighters)) as DetailedFighter[],
    steps: [],
    initiative: 0,
    winner: null,
    loser: null,
    overtime: false,
    rewind: createFightRewind(fightDataFighters),
  };

  // Add arrive step for all fighters
  fightData.fighters.forEach((fighter) => {
    // Ignore backups
    if (fighter.type === 'brute' && fighter.master) {
      return;
    }

    fighterArrives(fightData, fighter);
  });

  // Add spy steps (only 1v1)
  if (team1.brutes?.length === 1 && team2.brutes?.length === 1) {
    orderFighters(fightData);

    const mainFighters = fightData.fighters.filter((f) => f.type === 'brute' && !f.master);

    mainFighters.forEach((brute) => {
      const opponent = mainFighters.find((f) => f.id !== brute.id);

      if (!opponent) {
        throw new Error('Opponent not found');
      }

      applySpy(fightData, brute, opponent);
    });
  }

  // Pre-fight saboteur
  saboteur(fightData, achievementsStore);

  let turn = 0;

  // Fight loop
  while (!fightData.loser && turn < 2000) {
    // Order fighters by initiative (random if equal)
    orderFighters(fightData);

    const firstFighter = fightData.fighters[0];

    if (!firstFighter) {
      // No fighters left
      break;
    }

    // Set current initiative to first fighter
    fightData.initiative = firstFighter.initiative;

    // Set overtime
    if (turn > 1000) {
      fightData.overtime = true;
    }

    // Play fighter turn
    playFighterTurn(fightData, stats, achievementsStore);

    // Check deaths
    checkDeaths(fightData, stats);

    turn += 1;
  }

  if (!fightData.loser) {
    throw new Error('Fight not finished');
  }

  // Get loser
  const loser = fightData.fighters.find((fighter) => fighter.id === fightData.loser);

  if (!loser) {
    throw new Error('No loser found');
  }

  // Get winner
  const winner = loser.team === 'L'
    ? fightData.fighters.find((fighter) => fighter.team === 'R' && (fighter.type === 'boss' || fighter.id === team2.brutes?.[0]?.id))
    : fightData.fighters.find((fighter) => fighter.team === 'L' && (fighter.type === 'boss' || fighter.id === team1.brutes?.[0]?.id));

  if (!winner) {
    throw new Error('No winner found');
  }

  // Set fight winner and loser
  fightData.winner = winner.id;

  // Add end step
  fightData.steps.push({
    a: StepType.End,
    w: winner.index,
    l: loser.index,
  });

  // Reduce the size of the fighters data
  const fighters: Fighter[] = fightData.initialFighters.map((fighter) => {
    const object: Fighter = {
      id: fighter.id,
      index: fighter.index,
      team: fighter.team,
      name: fighter.name,
      gender: fighter.gender,
      body: fighter.body,
      colors: fighter.colors,
      rank: fighter.rank,
      level: fighter.level,
      pupilsCount: fighter.pupilsCount,
      agility: fighter.agility,
      strength: fighter.strength,
      speed: fighter.speed,
      type: fighter.type,
      master: fighter.master,
      maxHp: fighter.maxHp,
      hp: fighter.hp,
      weapons: Object.values(fighter.weapons)
        .reduce<Partial<Record<WeaponId, number>>>((acc, weapon) => {
          const weaponId = WeaponByName[weapon.name];

          acc[weaponId] = weapon.tier;

          return acc;
        }, {}),
      skills: Object.values(fighter.skills)
        .reduce<Partial<Record<SkillId, number>>>((acc, skill) => {
          const skillId = SkillByName[skill.name];

          acc[skillId] = skill.tier;

          return acc;
        }, {}),
      shield: fighter.shield,
    };

    if (fighter.size !== 1) {
      object.size = fighter.size;
    }

    if (fighter.eventId) {
      object.eventId = fighter.eventId;
    }

    return object;
  });

  const brute1 = team1.brutes?.[0];
  const brute2 = team2.brutes?.[0];

  if (!brute1) {
    throw new Error('No brute 1');
  }

  const result: GenerateFightResult = {
    winnerHp: winner.hp,
    data: {
      brute1: { connect: { id: brute1.id } },
      winnerId: winner.id,
      loserId: loser.id,
      winner: winner.name,
      loser: loser.name,
      steps: JSON.stringify(fightData.steps),
      fighters: JSON.stringify(fighters),
      background: background.name,
    },
  };

  if (brute2) {
    result.data.brute2 = { connect: { id: brute2.id } };
  }

  if (team1.bosses?.length || team2.bosses?.length) {
    const anyBossStillAlive = fightData.fighters
      .some((fighter) => fighter.type === 'boss' && fighter.hp > 0);

    const initialBossesHp = fightData.initialFighters
      .filter((fighter) => fighter.type === 'boss')
      .reduce((sum, boss) => (boss.hp > 0 ? sum + boss.hp : sum), 0);

    const finalBossesHp = fightData.fighters
      .filter((fighter) => fighter.type === 'boss')
      .reduce((sum, boss) => (boss.hp > 0 ? sum + boss.hp : sum), 0);

    result.boss = {
      defeated: !anyBossStillAlive,
      damage: initialBossesHp - finalBossesHp,
    };
  }

  // Add achievements from stats
  handleStats(fightData, stats, achievementsStore, tournament);

  // Update achievements
  if (achievements === 'deferred') {
    result.deferredAchievements = achievementsStore;
  } else if (achievements) {
    await updateAchievements(prisma, achievementsStore, !!tournament);
  }

  return result;
};

export const generateFightWithRetry = async (params: GenerateFightParams, participants: string) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await generateFight(params);
    } catch (error) {
      if (!(error instanceof Error) || error instanceof ExpectedError || attempt === 10) {
        throw error;
      }

      LOGGER.log(`Error while generating fight between ${participants}, retrying...`);
      DISCORD().sendError(error);
    }
  }
};
