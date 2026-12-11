import { createTheme } from '@mui/material';
import { gameModeColors } from './gameColors';
import { defaultTheme } from './ThemeOptions';

const { activity, ...colors } = gameModeColors.light;
const initial = defaultTheme({ border: colors.border });

export const light = createTheme({
  ...initial,
  palette: {
    ...initial.palette,
    ...colors,
    mode: 'light',
    activity,
  },
});
