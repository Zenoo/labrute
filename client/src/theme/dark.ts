import { createTheme } from '@mui/material';
import { gameModeColors } from './gameColors';
import { defaultTheme } from './ThemeOptions';

const { activity, ...colors } = gameModeColors.dark;
const initial = defaultTheme({ border: colors.border });

export const dark = createTheme({
  ...initial,
  palette: {
    ...initial.palette,
    ...colors,
    mode: 'dark',
    activity,
  },
});
