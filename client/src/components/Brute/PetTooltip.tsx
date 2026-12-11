import { gameEffectColor } from '../../theme/gameColors';
import {
  PERKS_TOTAL_ODDS, Pet, TieredNumberKeysOf, getPetScaledStat,
} from '@labrute/core';
import { Brute, FightModifier } from '@labrute/prisma';
import {
  Box, Tooltip, TooltipProps, useTheme,
} from '@mui/material';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { useBrute } from '../../hooks/useBrute';
import { StatColor } from '../../utils/StatColor';
import { Text } from '../Text';
import { TierStar } from './TierStar';
import { TieredStat } from '../TieredStat';

const textShadowBase = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => `${x}px ${y}px 0 ${gameEffectColor('tooltipOutline')}`).join(', ');

const textProps = {
  fontSize: 12,
  lineHeight: 1.2,
} as const;

export interface PetTooltipProps extends Omit<TooltipProps, 'title'> {
  pet?: Pet | null;
  tier?: number;
  brute?: Pick<Brute, 'hpValue' | 'strengthValue' | 'agilityValue' | 'speedValue'>;
  ascended?: boolean;
  random?: boolean;
}

export const PetTooltip = ({
  pet,
  brute: specificBrute,
  tier = 1,
  ascended = false,
  random = false,
  children,
  ...rest
}: PetTooltipProps) => {
  const { t } = useTranslation();
  const { brute: authedBrute } = useBrute();
  const theme = useTheme();
  const { modifiers } = useAuth();
  const chaos = useMemo(() => !!modifiers[FightModifier.chaos], [modifiers]);

  const textShadow = useMemo(() => (theme.palette.mode === 'dark' ? textShadowBase : undefined), [theme.palette.mode]);

  const tieredPet = useMemo(() => {
    if (!pet) {
      return null;
    }

    return {
      ...pet,
      tier,
    };
  }, [pet, tier]);

  const brute = specificBrute || authedBrute;

  const statLine = (
    stat: TieredNumberKeysOf<Pet>,
    percent: boolean,
    precision?: number,
    labelFirst?: boolean,
  ) => {
    if (!brute || !tieredPet?.[stat][0]) {
      return null;
    }

    const color = stat === 'hpMalus' ? StatColor.hp : StatColor[stat];

    const formatter = (currentTier: number) => Math.abs(Math.round(
      getPetScaledStat(chaos, brute, {
        ...tieredPet,
        tier: currentTier,
      }, stat, precision) * (percent ? 100 : 1),
    ));

    if (labelFirst) {
      return (
        <Text {...textProps}>
          {t(stat)}:
          {' '}
          <Text component="span" bold sx={{
            color,
            textShadow,
          }} {...textProps}>
            <TieredStat
              values={tieredPet[stat]}
              tier={tier}
              formatter={(_, index) => formatter(index + 1)}
              percent={percent}
            />
          </Text>
        </Text>
      );
    }

    return (
      <Text bold sx={{
        color,
        textShadow,
      }} {...textProps}>
        {(tieredPet[stat][tieredPet.tier - 1] ?? 0) > 0 ? '+' : '-'}
        <TieredStat
          values={tieredPet[stat]}
          tier={tier}
          formatter={(_, index) => formatter(index + 1)}
          percent={percent}
        />
        {' '}{t(stat)}
      </Text>
    );
  };

  return (
    <Tooltip
      {...rest}
      title={(tieredPet && brute) ? (
        <>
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
            <Text bold h5>{t(tieredPet.name)}</Text>
            {ascended && <Box component="img" sx={{
              width: 16,
              height: 16,
            }} src="/images/ear.gif" />}
          </Box>
          {/* ODDS */}
          <Text {...textProps}>
            {t('odds')}:
            {' '}
            <Text component="span" bold sx={{ opacity: 0.7 }} {...textProps}>
              {((tieredPet.odds / PERKS_TOTAL_ODDS) * 100).toFixed(2)}%
            </Text>
          </Text>
          {statLine('hpMalus', true, undefined, true)}
          {statLine('initiative', false, 2, true)}
          {statLine('strength', false, undefined, true)}
          {statLine('agility', false, undefined, true)}
          {statLine('speed', false, undefined, true)}
          {statLine('hp', false, undefined, true)}
          {statLine('damage', false, undefined, true)}
          {statLine('evasion', true, 2)}
          {statLine('accuracy', true, 2)}
          {statLine('disarm', true, 2)}
          {statLine('block', true, 2)}
          {statLine('combo', true, 2)}
          {ascended && (
            <Text caption sx={{
              display: 'block',
              opacity: 0.7,
              pt: 1,
              lineHeight: 1,
            }}>{t('perk.ascended.pet')} {t('perk.ascended.desc')}</Text>
          )}
          {random && (
            <Text caption sx={{
              display: 'block',
              opacity: 0.7,
              pt: 1,
              lineHeight: 1,
            }}>{t('perk.random.pet')} {t('perk.random.desc')}</Text>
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
