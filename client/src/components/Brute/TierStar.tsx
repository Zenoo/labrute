import { gameEffectColor } from '../../theme/gameColors';
import React from 'react';

export const TierStar = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -0.10 1 1.25" preserveAspectRatio="xMidYMid meet">
    <path fill={gameEffectColor('tierStarFill')} stroke={gameEffectColor('tierStarOutline')} strokeWidth="0.12" d="M0.15 0.95            L0.27 0.62            Q0.05 0.37 0.07 0.33            L0.32 0.33            Q0.48 0.05 0.50 0.05            Q0.52 0.05 0.68 0.33            L0.93 0.33            Q0.95 0.37 0.73 0.62            L0.85 0.95            L0.50 0.83            Z" />
  </svg>
);
