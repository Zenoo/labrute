import { PaletteMode, ThemeProvider } from '@mui/material';
import React, {
  createContext, useContext, useMemo, useState,
} from 'react';
import { useMatch } from 'react-router';
import { LS_KEY_GAME_THEME_COLORS, LS_KEY_THEME } from '../utils/constants';
import {
  createGameTheme, GameThemeColors, GameThemePalettes, readGameThemeMode, readGameThemePalettes,
} from './game';

const GameThemeContext = createContext<{
  mode: PaletteMode;
  palettes: GameThemePalettes;
  setLiveColors: (colors?: GameThemeColors) => void;
  selectMode: (mode: PaletteMode) => void;
  save: (mode: PaletteMode, palettes: GameThemePalettes) => boolean;
    } | null>(null);

export const useGameTheme = () => {
  const gameTheme = useContext(GameThemeContext);

  if (!gameTheme) {
    throw new Error('useGameTheme requires GameThemeProvider');
  }

  return gameTheme;
};

export const GameThemeProvider = ({ children }: { children: React.ReactNode }) => {
  const [mode, setMode] = useState<PaletteMode>(readGameThemeMode);
  const [palettes, setPalettes] = useState(readGameThemePalettes);
  const [liveColors, setLiveColors] = useState<GameThemeColors>();
  const themeSettings = useMatch('/settings/theme');
  const activeColors = (themeSettings ? liveColors : undefined) ?? palettes[mode];
  const theme = useMemo(() => createGameTheme(mode, activeColors), [mode, activeColors]);

  const gameTheme = useMemo(() => ({
    mode,
    palettes,
    setLiveColors,
    selectMode: (nextMode: PaletteMode) => {
      try {
        localStorage.setItem(LS_KEY_THEME, nextMode);
      } catch {
        // The quick toggle can still change the mode for the current page.
      }

      setMode(nextMode);
    },
    save: (nextMode: PaletteMode, nextPalettes: GameThemePalettes) => {
      try {
        const previousMode = localStorage.getItem(LS_KEY_THEME);

        localStorage.setItem(LS_KEY_THEME, nextMode);

        try {
          localStorage.setItem(LS_KEY_GAME_THEME_COLORS, JSON.stringify(nextPalettes));
        } catch {
          // Keep the old base if writing the palettes fails.
          if (previousMode === null) {
            localStorage.removeItem(LS_KEY_THEME);
          } else {
            localStorage.setItem(LS_KEY_THEME, previousMode);
          }

          return false;
        }
      } catch {
        return false;
      }

      setPalettes(nextPalettes);
      setMode(nextMode);

      return true;
    },
  }), [mode, palettes]);

  return (
    <GameThemeContext.Provider value={gameTheme}>
      <ThemeProvider theme={theme}>
        {children}
      </ThemeProvider>
    </GameThemeContext.Provider>
  );
};
