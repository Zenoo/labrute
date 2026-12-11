import {
  alpha, darken, decomposeColor, hexToRgb, lighten, Palette, PaletteMode, rgbToHex, Theme,
} from '@mui/material';
import { LS_KEY_GAME_THEME_COLORS, LS_KEY_THEME } from '../utils/constants';
import { dark } from './dark';
import { light } from './light';
import { getGameFrameComponents } from './ThemeOptions';
import { gameColorEntries, gameColorGroups } from './gameColors';

export const gameBaseThemes = {
  light,
  dark,
};

export type GameThemeColor = keyof typeof gameColorEntries;
export type GameThemeColors = Partial<Record<GameThemeColor, string>>;
export type GameThemePalettes = Record<PaletteMode, GameThemeColors>;

export const gameThemeColorKeys = Object.keys(gameColorEntries);
const hexColorPattern = /^#[\da-f]{6}$/i;
const themeExportVersion = 1;

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

export const serializeGameThemeSettings = (
  mode: PaletteMode,
  palettes: GameThemePalettes,
) => JSON.stringify({
  version: themeExportVersion,
  mode,
  palettes,
});

export const parseGameThemeSettings = (text: string): {
  mode: PaletteMode;
  palettes: GameThemePalettes;
} | null => {
  let settings: unknown;

  try {
    settings = JSON.parse(text);
  } catch {
    return null;
  }

  if (
    !isRecord(settings)
    || settings.version !== themeExportVersion
    || !isRecord(settings.palettes)
  ) {
    return null;
  }

  const { mode } = settings;

  if (mode !== 'light' && mode !== 'dark') {
    return null;
  }

  const palettes: GameThemePalettes = {
    light: {},
    dark: {},
  };

  for (const base of ['light', 'dark'] as const) {
    const stored = settings.palettes[base];

    if (!isRecord(stored)) {
      return null;
    }

    for (const [key, color] of Object.entries(stored)) {
      if (!Object.hasOwn(gameColorEntries, key) || typeof color !== 'string' || !hexColorPattern.test(color)) {
        return null;
      }

      palettes[base][key] = color.toLowerCase();
    }
  }

  return {
    mode,
    palettes,
  };
};

const getPaletteColor = (palette: Palette, path: string[]) => path.reduce<unknown>(
  (value, key) => (value as Record<string, unknown>)[key],
  palette,
) as string;

const setPaletteValue = (source: object, [key, ...path]: string[], value: unknown): object => {
  if (key === undefined) {
    return source;
  }

  const updated = Array.isArray(source) ? [...source] : { ...source };
  const entries = updated as Record<string, unknown>;

  entries[key] = path.length ? setPaletteValue(entries[key] as object, path, value) : value;

  return updated;
};

export const getGameColor = (palette: Palette, key: GameThemeColor) => {
  const entry = gameColorEntries[key];

  if (!entry) {
    throw new Error(`Unknown game theme color: ${key}`);
  }

  const color = getPaletteColor(palette, entry[0].split('.'));

  return rgbToHex(color.length === 4 ? hexToRgb(color) : color).slice(0, 7).toLowerCase();
};

export const readGameThemeMode = () => {
  try {
    return localStorage.getItem(LS_KEY_THEME) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
};

export const readGameThemePalettes = (): GameThemePalettes => {
  const palettes: GameThemePalettes = {
    light: {},
    dark: {},
  };

  try {
    const stored = JSON.parse(localStorage.getItem(LS_KEY_GAME_THEME_COLORS) ?? 'null');

    for (const mode of ['light', 'dark'] as const) {
      for (const color of gameThemeColorKeys) {
        const value: unknown = stored?.[mode]?.[color];

        // Store normalized six-digit colors for the editor and MUI.
        if (typeof value === 'string' && hexColorPattern.test(value)) {
          palettes[mode][color] = value.toLowerCase();
        }
      }
    }
  } catch {
    // Missing storage access or malformed preferences use the built-in palettes.
  }

  return palettes;
};

export const getGamePalette = (mode: PaletteMode, colors: GameThemeColors) => {
  const { palette } = gameBaseThemes[mode];
  const navigationText = colors.navigation && palette.getContrastText(colors.navigation);

  const border = colors.frame ? {
    shadow: darken(colors.frame, 0.45),
    outer: darken(colors.frame, 0.3),
    main: colors.frame,
    inner: lighten(colors.frame, 0.2),
  } : palette.border;

  let updated = {
    ...palette,
    primary: colors.primary
      ? palette.augmentColor({ color: { main: colors.primary } })
      : palette.primary,
    secondary: colors.secondary
      ? palette.augmentColor({ color: { main: colors.secondary } })
      : palette.secondary,
    border,
    background: {
      ...palette.background,
      ...(colors.page && {
        default: colors.page,
        light: lighten(colors.page, 0.12),
      }),
      ...(colors.panel && {
        paper: colors.panel,
        paperLight: lighten(colors.panel, 0.08),
        paperDark: darken(colors.panel, 0.08),
        paperAccent: lighten(colors.panel, 0.14),
      }),
    },
    text: {
      ...palette.text,
      ...(colors.text && {
        primary: colors.text,
        secondary: alpha(colors.text, 0.7),
        disabled: alpha(colors.text, 0.3),
      }),
    },
    topbar: {
      ...palette.topbar,
      ...(colors.navigation && {
        background: colors.navigation,
        backgroundLight: lighten(colors.navigation, 0.08),
        divider: lighten(colors.navigation, 0.2),
      }),
      ...(navigationText && {
        color: navigationText,
        colorLight: navigationText,
        colorDark: alpha(navigationText, 0.75),
      }),
      ...(colors.navigationAccent && {
        contrast: colors.navigationAccent,
        contrastLight: lighten(colors.navigationAccent, 0.2),
        contrastShadow: darken(colors.navigationAccent, 0.3),
      }),
    },
  };

  for (const [key, value] of Object.entries(colors)) {
    const entry = gameColorEntries[key];

    if (!value || !entry || !Object.hasOwn(gameColorEntries, key)) {
      continue;
    }

    const [target] = entry;

    if (key !== target) {
      continue;
    }

    const path = target.split('.');

    if ((Object.hasOwn(gameColorGroups.feedback, key) && path.length === 2) || path[0] === 'achievements') {
      // These semantic colors also drive MUI hover shades and contrast text.
      const shades = palette.augmentColor({ color: { main: value } });

      updated = setPaletteValue(updated, path.slice(0, -1), shades) as Palette;
    } else {
      const current = getPaletteColor(updated, path);
      const opacity = decomposeColor(current).values[3];

      const color = opacity === undefined ? value : alpha(value, opacity);

      updated = setPaletteValue(updated, path, color) as Palette;
    }
  }

  return updated;
};

export const createGameTheme = (mode: PaletteMode, colors: GameThemeColors): Theme => {
  const base = gameBaseThemes[mode];

  if (!Object.keys(colors).length) {
    return base;
  }

  const palette = getGamePalette(mode, colors);

  return {
    ...base,
    // Paper and button variants also use the frame colors in their shadow styles.
    components: palette.border !== base.palette.border
      ? {
        ...base.components,
        ...getGameFrameComponents(palette.border),
      }
      : base.components,
    palette,
  };
};
