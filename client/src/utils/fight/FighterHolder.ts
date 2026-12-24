import {
  bosses, Fighter, FIGHTER_HEIGHT, FIGHTER_WIDTH, readBodyString, readColorString, SkillId,
} from '@labrute/core';
import {
  BossName, Gender, PetName,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import { isChristmas } from '../christmas';
import { AdjustmentFilter } from 'pixi-filters/adjustment';
import { Application, Filter } from 'pixi.js';
import {
  Animation, FighterAppearance, FighterHolder as PixiFighterHolder, SpeedRef,
} from 'labrute-pixi-fighter';

const appearance = (fighter: Fighter, christmas: boolean): FighterAppearance => {
  const boss = fighter.type === 'boss' ? bosses.find(({ name }) => name === fighter.name) : undefined;

  if (fighter.type === 'boss' && !boss) {
    throw new Error(`Boss not found: ${fighter.name}`);
  }

  const base = boss?.base ?? fighter.name;

  let model: FighterAppearance['model'] = 'dog';

  if (fighter.type === 'brute') {
    model = fighter.gender ?? Gender.male;
  } else if (base === 'bear') {
    model = 'bear';
  }

  let dimensionType: keyof typeof FIGHTER_WIDTH = 'dog';

  if (fighter.type === 'brute') {
    dimensionType = 'brute';
  } else if (model === 'bear') {
    dimensionType = 'bear';
  }

  let filters: Filter[] = [];

  let furColor: string | undefined;

  if (boss) {
    const now = dayjs.utc();
    const aprilFools = now.month() === 3 && now.date() === 1;

    if (boss.name === BossName.GoldClaw) {
      furColor = aprilFools ? '#ce4021' : '#f5b438';
    } else if (boss.name === BossName.EmberFang) {
      furColor = aprilFools ? '#436def' : '#cf4026';
    } else if (boss.name === BossName.Cerberus) {
      furColor = '#422f2c';
    }
  }

  // Change color for dog2 and dog3
  if (fighter.type === 'pet') {
    if (fighter.name === PetName.dog2) {
      filters = [new AdjustmentFilter({
        gamma: 1,
        brightness: 1.1,
        red: 1.3,
      })];
    } else if (fighter.name === PetName.dog3) {
      filters = [new AdjustmentFilter({
        brightness: 2.5,
        red: 0.7,
      })];
    }
  }

  return {
    type: fighter.type,
    name: fighter.name,
    model,
    furColor,
    santaHat: christmas,
    team: fighter.team,
    shield: fighter.shield,
    parts: readBodyString(fighter.body || '0'.repeat(11)),
    colors: readColorString(fighter.gender ?? Gender.male, fighter.colors || '0'.repeat(96)),
    width: FIGHTER_WIDTH[dimensionType],
    height: FIGHTER_HEIGHT[dimensionType],
    filters,
    colorOffset: fighter.type === 'pet' && fighter.name === PetName.panther
      ? {
        r: -82,
        g: -97,
        b: -82,
      } : undefined,
  };
};

export class FighterHolder extends PixiFighterHolder {
  declare readonly name: Fighter['name'];
  readonly skills: Fighter['skills'];

  constructor(
    app: Application, fighter: Fighter, speed: SpeedRef, scale = 1, christmas = isChristmas(),
  ) {
    const boss = fighter.type === 'boss' ? bosses.find(({ name }) => name === fighter.name) : undefined;
    const modelScale = fighter.type === 'pet' && fighter.name === PetName.panther ? 1.5 : boss?.scale ?? 1;

    super(app, appearance(fighter, christmas), speed, scale * modelScale);
    this.skills = fighter.skills;
  }

  override setAnimation(animation: Animation, frame = 0, seeking = false) {
    this.idleAnimation = this.skills[SkillId.monk] ? 'monk' : 'idle';
    super.setAnimation(animation, frame, seeking);
  }
}
