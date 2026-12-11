import { FightStat } from '@labrute/core';
import { gameFeatureColors } from '../theme/gameColors';

export const StatColor = Object.fromEntries(
  Object.entries(gameFeatureColors.stats).map(([stat, color]) => [
    stat, `var(--game-stat-${stat}, ${color})`,
  ]),
) as Record<FightStat, string>;

export const PerkColor = Object.fromEntries(
  Object.entries(gameFeatureColors.perks).map(([perk, color]) => [
    perk, `var(--game-perk-${perk}, ${color})`,
  ]),
) as Record<keyof typeof gameFeatureColors.perks, string>;

export const TieredPerkColor: Record<number, string> = Object.fromEntries(
  Object.entries(gameFeatureColors.tiers).map(([tier, color]) => [tier, `var(--game-tier-${tier}, ${color})`]),
);
