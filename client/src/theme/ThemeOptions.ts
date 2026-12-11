import { ThemeOptions, createTheme } from '@mui/material/styles';
import { FontStyle } from '@mui/material/styles/createTypography';
import {
  achievementColors, gameFeatureColors, sharedPaletteColors,
} from './gameColors';
import { defaultTypography as typography } from './typography';

type TypeTransition = {
  time: string;
}

type TypeScrollbar = {
  main: string;
  hover: string;
}

type TypeBorder = {
  shadow: string;
  outer: string;
  main: string;
  inner: string;
}

type TypeHover = {
  main: string;
  hover: string;
}

type TypeButton = {
  shadow: TypeHover
}

type TypeLog = {
  main: string;
  light: string;
}

type TypeLogs = {
  success: TypeLog
  error: TypeLog
}

type TypeTopbar = {
  background: string;
  backgroundLight: string;
  divider: string;
  color: string;
  colorLight: string;
  colorDark: string;
  contrast: string;
  contrastLight: string;
  contrastShadow: string;
}

declare module '@mui/material/Paper' {
  interface PaperPropsVariantOverrides {
    mybrute: true;
  }
}

declare module '@mui/material/Button' {
  interface ButtonPropsVariantOverrides {
    mybrute: true;
  }
}

declare module '@mui/material/styles' {
  interface TypeBackground {
    light: string;
    paperLight: string;
    paperDark: string;
    paperAccent: string;
  }

  interface Palette {
    transition?: TypeTransition,
    scrollbar?: TypeScrollbar,
    border: TypeBorder,
    button: TypeButton,
    logs: TypeLogs,
    achievements: {
      common: Palette['primary'];
      uncommon: Palette['primary'];
      rare: Palette['primary'];
      epic: Palette['primary'];
      legendary: Palette['primary'];
    },
    game: typeof gameFeatureColors,
    activity: string[],
    heat: (null | string)[],
    level: string,
    hpBar: {
      main: string;
      dark: string;
    },
    topbar: TypeTopbar,
  }
  interface PaletteOptions {
    transition?: TypeTransition,
    scrollbar?: TypeScrollbar,
    border?: TypeBorder,
    button?: TypeButton,
    logs?: TypeLogs,
    achievements?: {
      common: PaletteOptions['primary'];
      uncommon: PaletteOptions['primary'];
      rare: PaletteOptions['primary'];
      epic: PaletteOptions['primary'];
      legendary: PaletteOptions['primary'];
    },
    game?: typeof gameFeatureColors,
    activity?: string[],
    heat?: (null | string)[],
    level?: string,
    hpBar?: {
      main: string;
      dark: string;
    },
    topbar?: TypeTopbar,
  }
  interface TypeText {
    white: string;
  }

  interface Typography {
    handwritten: FontStyle
    Pixelized: FontStyle
    GameFont: FontStyle
  }

  interface TypographyVariants {
    handwritten: React.CSSProperties
    Pixelized: React.CSSProperties
    GameFont: React.CSSProperties
  }

  // allow configuration using `createTheme`
  interface TypographyVariantsOptions {
    handwritten?: React.CSSProperties
    Pixelized?: React.CSSProperties
    GameFont?: React.CSSProperties
  }
}

// Update the Typography's variant prop options
declare module '@mui/material/Typography' {
  interface TypographyPropsVariantOverrides {
    handwritten: true
    Pixelized: true
    GameFont: true
  }
}

const { palette } = createTheme();

const achievements = {
  common: palette.augmentColor({ color: { main: achievementColors.common } }),
  uncommon: palette.augmentColor({ color: { main: achievementColors.uncommon } }),
  rare: palette.augmentColor({ color: { main: achievementColors.rare } }),
  epic: palette.augmentColor({ color: { main: achievementColors.epic } }),
  legendary: palette.augmentColor({ color: { main: achievementColors.legendary } }),
};

export const getGameFrameComponents = (border: TypeBorder) => ({
  MuiPaper: {
    defaultProps: {
      variant: 'mybrute' as const,
    },
    variants: [
      {
        props: { variant: 'mybrute' as const },
        style: {
          boxShadow: `0 0 0 1px ${border.inner},
          0 0 1px 4.5px ${border.main},
          0 0 0 6px ${border.outer},
          3px 3px 0 6px ${border.shadow}`,
          bgcolor: 'background.paper',
          borderRadius: '5px',
          padding: 16,
          margin: 16,
          border: 'none',
        },
      },
    ],
  },
  MuiButton: {
    variants: [
      {
        props: { variant: 'mybrute' as const },
        style: {
          border: `2px solid ${border.outer}`,
          bgcolor: 'background.paperLight',
          borderRadius: '4px',
          boxShadow: `2px 2px 1px 1px ${border.shadow}`,
          transition: '.13s ease-in-out',
          paddingTop: 0,
          paddingBottom: 0,
          paddingLeft: 8,
          paddingRight: 8,
          typography: 'handwritten',
          '&:hover': {
            bgcolor: 'background.paper',
            boxShadow: `2px 2px 1px 1px ${border.shadow}`,
          },
          '&:active': {
            boxShadow: 'none',
            '&>div': {
              boxShadow: 'none',
              '&>div': {
                transform: 'translate3d(0px, 0px, 0px)',
              },
            },
          },
        },
      },
    ],
  },
});

type ThemeGeneratorOptions = {
  border: TypeBorder;
};

export const defaultTheme: (option: ThemeGeneratorOptions) => ThemeOptions = ({
  border,
}) => ({
  palette: {
    transition: { // Custom
      time: '0.5s',
    },
    ...sharedPaletteColors,
    game: gameFeatureColors,
    border,
    achievements,
  },
  typography,
  components: {
    ...getGameFrameComponents(border),
    MuiButtonBase: {
      defaultProps: {
        disableRipple: true,
      },
    },
    MuiTooltip: {
      defaultProps: {
        followCursor: true,
        placement: 'top' as const,
        enterTouchDelay: 100,
      },
      styleOverrides: {
        tooltip: ({ theme }) => theme.unstable_sx({
          bgcolor: 'background.paper',
          color: 'secondary.main',
          borderColor: 'secondary.main',
          borderWidth: '1.5px',
          borderStyle: 'solid',
        }),
      },
    },
    MuiLink: {
      defaultProps: {
        color: 'inherit',
        underline: 'hover' as const,
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: ({ theme }) => theme.unstable_sx({
          boxShadow: 1,
        }),
      },
    },
    MuiMenu: {
      defaultProps: {
        slotProps: {
          paper: {
            variant: 'elevation',
          },
        },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: ({ theme }) => theme.unstable_sx({
          '&.Mui-selected': {
            bgcolor: 'background.paperDark',
          },
        }),
      },
    },
  },
});
