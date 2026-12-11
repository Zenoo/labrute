import { gameEffectColor } from '../../theme/gameColors';
import {
  BARE_HANDS_DAMAGE, BASE_FIGHTER_STATS, getWeaponScaledStat,
  NO_WEAPON_TOSS, PERKS_TOTAL_ODDS, TieredNumberKeysOf, Weapon, WeaponTypeColor,
} from '@labrute/core';
import {
  Box, Tooltip, TooltipProps, useTheme,
} from '@mui/material';
import React, { Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from '../Text';
import { StatColor } from '../../utils/StatColor';
import { useAuth } from '../../hooks/useAuth';
import { TierStar } from './TierStar';
import { FightModifier } from '@labrute/prisma';
import { TieredStat } from '../TieredStat';

const textShadowBase = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => `${x}px ${y}px 0 ${gameEffectColor('tooltipOutline')}`).join(', ');

const textProps = {
  fontSize: 12,
  lineHeight: 1.2,
} as const;

export type WeaponTooltipProps = Omit<TooltipProps, 'title'> & {
  weapon?: Weapon | null;
  bareHands?: boolean;
  tier?: number;
  ascended?: boolean;
  random?: boolean;
}

export const WeaponTooltip = ({
  weapon,
  tier = 1,
  bareHands,
  ascended = false,
  random = false,
  children,
  ...rest
}: WeaponTooltipProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const { modifiers } = useAuth();

  const chaos = useMemo(() => !!modifiers[FightModifier.chaos], [modifiers]);

  const textShadow = useMemo(() => (theme.palette.mode === 'dark' ? textShadowBase : undefined), [theme.palette.mode]);

  const tieredWeapon = useMemo(() => (weapon ? ({
    ...weapon,
    tier,
  }) : undefined), [weapon, tier]);

  const statLine = (
    stat: TieredNumberKeysOf<Weapon>,
    percent: boolean,
    labelFirst: boolean,
    tierFormatter?: (tier: number) => number,
  ) => {
    if (!bareHands && !weapon?.[stat][0]) {
      return null;
    }

    let label;

    if (stat === 'tempo') {
      label = 'hitSpeed';
    } else if (stat === 'toss') {
      label = 'drawChance';
    } else {
      label = stat;
    }

    const color = stat === 'tempo' || stat === 'toss' ? { opacity: 0.7 } : { color: StatColor[stat] };

    const formatter = tierFormatter ?? ((currentTier: number) => {
      // Those stats will always use a formatter
      if (stat === 'damage' || stat === 'toss') {
        return 0;
      }

      return Math.round(
        (tieredWeapon
          ? getWeaponScaledStat(chaos, {
            ...tieredWeapon,
            tier: currentTier,
          }, stat, 2)
          : BASE_FIGHTER_STATS[stat]) * 100,
      );
    });

    if (labelFirst) {
      return (
        <Box sx={{
          display: 'flex',
          alignItems: 'center',
        }}>
          <Box component="img" sx={{
            width: 11,
            height: 11,
            mr: 0.5,
          }} src={`/images/stats/${label}.webp`} />
          <Text {...textProps}>
            {t(label)}:
            {' '}
            <Text component="span" bold sx={color} {...textProps}>
              {tieredWeapon ? (
                <TieredStat
                  values={tieredWeapon[stat]}
                  tier={tier}
                  formatter={(_, index) => formatter(index + 1)}
                />
              ) : formatter(tier)}
              {percent ? '%' : ''}
            </Text>
          </Text>
        </Box>
      );
    }

    // These stats will always be paired with labelFirst
    if (stat === 'tempo' || stat === 'toss' || stat === 'damage') {
      return null;
    }

    return (
      <Text bold sx={{
        color: StatColor[stat],
        textShadow,
      }} {...textProps}>
        <Box component="span" sx={{
          display: 'inline-flex',
          alignItems: 'center',
        }}>
          {tieredWeapon ? (
            <>
              {(tieredWeapon[stat][tieredWeapon.tier - 1] ?? 0) > 0 ? '+' : '-'}
              <TieredStat
                values={tieredWeapon[stat]}
                tier={tier}
                formatter={(_, index) => Math.abs(formatter(index + 1))}
              />
            </>
          ) : (
            <>
              {BASE_FIGHTER_STATS[stat] > 0 ? '+' : '-'}
              {Math.abs(formatter(tier))}
            </>
          )}
          {percent && <Box component="span">%</Box>}
          <Box component="img" sx={{
            width: 11,
            height: 11,
            mx: 0.5,
          }} src={`/images/stats/${label}.webp`} />
          <Box component="span">{t(label)}</Box>
        </Box>
      </Text>
    );
  };

  return (
    <Tooltip
      {...rest}
      title={(weapon || bareHands) ? (
        <>
          <Box sx={{
            textAlign: 'center',
            my: 0.5,
          }}>
            {tier > 1 && (
              <Box>
                {Array.from({ length: tier - 1 }).map((_, index) => (
                  <TierStar key={index} />
                ))}
              </Box>
            )}
            {/* NAME */}
            <Box sx={{
              display: 'flex',
              gap: 0.5,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
              <Text bold h5>{weapon ? t(weapon.name) : t('bareHands')}</Text>
              {ascended && <Box component="img" sx={{
                width: 16,
                height: 16,
              }} src="/images/ear.gif" />}
            </Box>
            {/* ILLUSTRATION */}
            {weapon && (
              <Box
                component="img"
                src={`/images/weapons/${weapon.name}.png`}
                sx={{
                  display: 'inline-block',
                  filter: `drop-shadow(2px 2px 2px ${gameEffectColor('tooltipOutline')})`,
                }}
              />
            )}
          </Box>
          {/* TYPES */}
          {weapon && (
            <Text {...textProps}>
              {t('types')}:
              {' '}
              {weapon.types.map((type, index) => (
                <Fragment key={type}>
                  <Text
                    component="span"
                    bold
                    sx={{
                      color: WeaponTypeColor[type],
                      textTransform: 'capitalize',
                      textShadow,
                    }}
                    {...textProps}
                  >
                    {t(type)}
                  </Text>
                  {index < weapon.types.length - 1 && ', '}
                </Fragment>
              ))}
            </Text>
          )}
          {/* ODDS */}
          {weapon && (
            <Box sx={{
              display: 'flex',
              alignItems: 'center',
            }}>
              <Box component="img" sx={{
                width: 11,
                height: 11,
                mr: 0.5,
              }} src="/images/stats/odds.webp" />
              <Text {...textProps}>
                {t('odds')}:
                {' '}
                <Text bold component="span" sx={{ opacity: 0.7 }} {...textProps}>
                  {((weapon.odds / PERKS_TOTAL_ODDS) * 100).toFixed(2)}%
                </Text>
              </Text>
            </Box>
          )}
          {/* HIT SPEED */}
          {statLine('tempo', true, true, (currentTier) => Math.round(
            (BASE_FIGHTER_STATS.tempo
              / (tieredWeapon ? getWeaponScaledStat(chaos, {
                ...tieredWeapon,
                tier: currentTier,
              }, 'tempo', 2) : BASE_FIGHTER_STATS.tempo)) * 100,
          ))}
          {/* DAMAGE */}
          {statLine('damage', false, true, (currentTier) => (tieredWeapon ? getWeaponScaledStat(chaos, {
            ...tieredWeapon,
            tier: currentTier,
          }, 'damage') : BARE_HANDS_DAMAGE))}
          {/* DRAW CHANCE */}
          {tieredWeapon && statLine('toss', true, true, (currentTier) => Math.round((getWeaponScaledStat(chaos, {
            ...tieredWeapon,
            tier: currentTier,
          }, 'toss') / (NO_WEAPON_TOSS + getWeaponScaledStat(chaos, {
            ...tieredWeapon,
            tier: currentTier,
          }, 'toss'))) * 100))}
          {/* REACH */}
          {tieredWeapon && (
            <Box sx={{
              display: 'flex',
              alignItems: 'center',
            }}>
              <Box component="img" sx={{
                width: 11,
                height: 11,
                mr: 0.5,
              }} src="/images/stats/reach.webp" />
              <Text {...textProps}>
                {t('reach')}:
                {' '}
                <Text component="span" bold sx={{ opacity: 0.7 }} {...textProps}>
                  {tieredWeapon.reach}
                </Text>
              </Text>
            </Box>
          )}
          {statLine('criticalChance', true, false)}
          {statLine('criticalDamage', true, false)}
          {statLine('reversal', true, false)}
          {statLine('evasion', true, false)}
          {statLine('dexterity', true, false)}
          {statLine('block', true, false)}
          {statLine('accuracy', true, false)}
          {statLine('disarm', true, false)}
          {statLine('combo', true, false)}
          {statLine('deflect', true, false)}
          {ascended && (
            <Text caption sx={{
              display: 'block',
              opacity: 0.7,
              pt: 1,
              lineHeight: 1,
            }}>{t('perk.ascended.weapon')} {t('perk.ascended.desc')}</Text>
          )}
          {random && (
            <Text caption sx={{
              display: 'block',
              opacity: 0.7,
              pt: 1,
              lineHeight: 1,
            }}>{t('perk.random.weapon')} {t('perk.random.desc')}</Text>
          )}
        </>
      ) : ''}
      componentsProps={{
        tooltip: {
          sx: {
            minHeight: 68,
          },
        },
        popper: { sx: { width: 250 } },
      }}
    >
      {children}
    </Tooltip>
  );
};
