import { gameIconShadow } from '../../theme/gameColors';
import { entries, weapons } from '@labrute/core';
import { Box, BoxProps } from '@mui/material';
import React from 'react';
import { TieredPerkColor } from '../../utils/StatColor';
import { WeaponTooltip } from './WeaponTooltip';
import { WeaponName } from '@labrute/prisma';

interface BruteSmallWeaponListProps extends BoxProps {
  weapons: Partial<Record<WeaponName, number>>;
}

export const BruteSmallWeaponList = ({
  weapons: bruteWeapons,
  sx,
  ...rest
}: BruteSmallWeaponListProps) => (
  <Box sx={sx} {...rest}>
    {entries(bruteWeapons).map(([weapon, tier]) => (
      <WeaponTooltip
        weapon={weapons[weapon]}
        tier={tier}
        key={weapon}
      >
        <Box component="img" src={`/images/game/resources/misc/weapons/${weapon}.png`} sx={{ filter: tier > 1 ? `${gameIconShadow} drop-shadow(0 -0.1px 0 ${TieredPerkColor[tier]}) drop-shadow(0.1px 0 0 ${TieredPerkColor[tier]}) drop-shadow(0 0.1px 0 ${TieredPerkColor[tier]}) drop-shadow(-0.1px 0 0 ${TieredPerkColor[tier]})` : gameIconShadow }} />
      </WeaponTooltip>
    ))}
  </Box>
);
