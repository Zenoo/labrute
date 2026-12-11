import { DarkMode, LightMode } from '@mui/icons-material';
import {
  Alert, Box, Button, ButtonBase, MenuItem, PaletteMode, Paper, Select, Stack,
  TextField, ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import React, {
  startTransition, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { HexColorInput, HexColorPicker } from 'react-colorful';
import { useTranslation } from 'react-i18next';
import { Page } from '../components/Page';
import { Text } from '../components/Text';
import {
  GameThemeColor, gameThemeColorKeys, getGameColor, getGamePalette,
  parseGameThemeSettings, serializeGameThemeSettings,
} from '../theme/game';
import { gameColorEntries, gameColorGroups } from '../theme/gameColors';
import { useGameTheme } from '../theme/GameThemeProvider';

type ThemeSettingsStatus = 'saved' | 'saveError' | 'copied' | 'imported' | 'importError';

export const ThemeSettingsView = () => {
  const { t } = useTranslation('gameTheme');
  const gameTheme = useGameTheme();
  const { mode, setLiveColors } = gameTheme;

  const [draft, setDraft] = useState(gameTheme.palettes);
  const [group, setGroup] = useState<keyof typeof gameColorGroups>('appearance');
  const [selected, setSelected] = useState<GameThemeColor>('page');
  const [status, setStatus] = useState<ThemeSettingsStatus | null>(null);
  const [transfer, setTransfer] = useState<{ kind: 'copy' | 'import'; text: string } | null>(null);
  const pickerActive = useRef(false);
  const frame = useRef<number | undefined>(undefined);
  const pendingColor = useRef('');

  const colors = draft[mode];

  const canReset = Object.keys(colors).length > 0
    || Object.keys(gameTheme.palettes[mode]).length > 0;

  const palette = useMemo(() => getGamePalette(mode, colors), [mode, colors]);
  const color = getGameColor(palette, selected);

  const colorLabel = (key: GameThemeColor) => {
    const label = gameColorEntries[key]?.[1] ?? key;

    return key.startsWith('game.stats.') ? t(label) : t(`color.${key}`, { defaultValue: label });
  };

  const dirty = gameThemeColorKeys.some((key) => (
    draft.light[key] !== gameTheme.palettes.light[key]
    || draft.dark[key] !== gameTheme.palettes.dark[key]
  ));

  useLayoutEffect(() => {
    // The picker can emit a rounded HSV conversion when its color prop changes.
    pickerActive.current = false;
  }, [color, mode, selected]);

  useLayoutEffect(() => {
    setLiveColors(colors);

    return () => {
      if (frame.current !== undefined) {
        cancelAnimationFrame(frame.current);
        frame.current = undefined;
      }
    };
  }, [colors, selected, setLiveColors]);

  useLayoutEffect(() => () => setLiveColors(undefined), [setLiveColors]);

  const showLiveColor = (value: string) => {
    pendingColor.current = value;

    // Keep pointer updates urgent while the actual page repaints at most once per frame.
    if (frame.current === undefined) {
      frame.current = requestAnimationFrame(() => {
        frame.current = undefined;
        startTransition(() => setLiveColors({
          ...colors,
          [selected]: pendingColor.current,
        }));
      });
    }
  };

  const changeColor = (value: string) => {
    // The hex input also accepts three-digit shorthand.
    const hex = (value.length === 4 ? value.replace(/[\da-f]/gi, '$&$&') : value).toLowerCase();

    setDraft((previous) => {
      const updated = { ...previous[mode] };

      delete updated[selected];

      if (hex !== getGameColor(getGamePalette(mode, updated), selected)) {
        updated[selected] = hex;
      }

      return {
        ...previous,
        [mode]: updated,
      };
    });
    setStatus(null);
  };

  const resetColors = () => {
    const savedPalettes = {
      ...gameTheme.palettes,
      [mode]: {},
    };

    if (!gameTheme.save(mode, savedPalettes)) {
      setStatus('saveError');

      return;
    }

    // Keep edits to the other mode in the draft until the player saves them.
    setDraft((previous) => ({
      ...previous,
      [mode]: savedPalettes[mode],
    }));
    setStatus('saved');
  };

  const copySettings = async () => {
    const text = serializeGameThemeSettings(mode, draft);

    try {
      await navigator.clipboard.writeText(text);
      setTransfer((previous) => (previous?.kind === 'copy' ? null : previous));
      setStatus('copied');
    } catch {
      setTransfer((previous) => (previous?.kind === 'import' ? previous : {
        kind: 'copy',
        text,
      }));
      setStatus(null);
    }
  };

  const importSettings = () => {
    const settings = parseGameThemeSettings(transfer?.text ?? '');

    if (!settings) {
      setStatus('importError');

      return;
    }

    if (!gameTheme.save(settings.mode, settings.palettes)) {
      setStatus('saveError');

      return;
    }

    setDraft(settings.palettes);
    setTransfer(null);
    setStatus('imported');
  };

  const statusIsError = status === 'saveError' || status === 'importError';

  return (
    <Page component="main">
      <Paper sx={{
        mx: 4,
        display: 'flex',
        justifyContent: 'center',
        textAlign: 'center',
      }}>
        <Text component="h1" h3 bold upperCase typo="handwritten">{t('edit')}</Text>
      </Paper>
      <Paper sx={{
        bgcolor: 'background.paperLight',
        mt: -2,
      }}>
        <Box sx={{
          textAlign: 'center',
          mb: 2,
        }}>
          <Text bold>{t('description')}</Text>
          <ToggleButtonGroup
            value={mode}
            exclusive
            size="small"
            aria-label={t('base')}
            sx={{ mt: 2 }}
            onChange={(_, next: PaletteMode | null) => {
              if (next) {
                gameTheme.selectMode(next);
                setStatus(null);
              }
            }}
          >
            <ToggleButton value="light" sx={{ gap: 1 }}>
              <LightMode fontSize="small" />
              {t('lightMode')}
            </ToggleButton>
            <ToggleButton value="dark" sx={{ gap: 1 }}>
              <DarkMode fontSize="small" />
              {t('darkMode')}
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <Text component="h2" h4 bold>{t('colors')}</Text>
            <Select
              size="small"
              value={group}
              inputProps={{ 'aria-label': t('category') }}
              onChange={(event) => {
                const next = event.target.value as keyof typeof gameColorGroups;

                setGroup(next);
                setSelected(Object.keys(gameColorGroups[next])[0] ?? 'page');
              }}
            >
              {Object.keys(gameColorGroups).map((key) => (
                <MenuItem key={key} value={key}>{t(`group.${key}`)}</MenuItem>
              ))}
            </Select>
          </Stack>
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: 'minmax(0, 1fr)',
              md: 'minmax(0, 1.15fr) minmax(0, 1fr)',
            },
            alignItems: 'start',
            gap: 2,
          }}>
            <Box key={group} sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 1,
              maxHeight: 240,
              overflowY: 'auto',
              p: 0.5,
            }}>
              {Object.keys(gameColorGroups[group]).map((key) => {
                const value = getGameColor(palette, key);

                return (
                  <ButtonBase
                    key={key}
                    aria-pressed={selected === key}
                    onClick={() => setSelected(key)}
                    sx={{
                      justifyContent: 'flex-start',
                      textAlign: 'start',
                      gap: 1,
                      p: 1,
                      border: '1px solid',
                      borderColor: selected === key ? 'secondary.main' : 'divider',
                      borderRadius: 1,
                      bgcolor: selected === key ? 'action.selected' : 'transparent',
                      '&:hover': { bgcolor: 'action.hover' },
                      '&.Mui-focusVisible': { outline: '2px solid currentColor' },
                    }}
                  >
                    <Box aria-hidden="true" style={{ backgroundColor: value }} sx={{
                      width: 22,
                      height: 22,
                      flexShrink: 0,
                      borderRadius: 1,
                      border: '1px solid',
                      borderColor: 'divider',
                    }} />
                    <Text body2 sx={{ overflowWrap: 'anywhere' }}>
                      {colorLabel(key)}
                    </Text>
                  </ButtonBase>
                );
              })}
            </Box>
            <Box sx={{
              '& .react-colorful': {
                width: '100%',
                height: 172,
              },
              // The picker focuses the slider on press. Outline its handle instead of the gradient.
              '& .react-colorful__interactive:focus-visible .react-colorful__pointer': {
                outline: '2px solid currentColor',
                outlineOffset: 2,
              },
            }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{
                mb: 1,
                '& input': {
                  width: '10ch',
                  boxSizing: 'content-box',
                  flexShrink: 0,
                  p: 0.75,
                  bgcolor: 'background.default',
                  color: 'text.primary',
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: 1,
                  fontFamily: 'monospace',
                },
              }}>
                <Box component="label" htmlFor="theme-hex-color" sx={{
                  typography: 'body2',
                  fontWeight: 600,
                }}>
                  {colorLabel(selected)}
                </Box>
                <HexColorInput
                  id="theme-hex-color"
                  key={`${mode}-${selected}`}
                  color={color}
                  onChange={(value) => {
                    if (value.length === 7) {
                      changeColor(value);
                    }
                  }}
                  onBlur={(event) => {
                    if (/^#[\da-f]{3}$/i.test(event.target.value)) {
                      changeColor(event.target.value);
                    }
                  }}
                  prefixed
                />
              </Stack>
              <HexColorPicker
                key={`${mode}-${selected}`}
                aria-label={colorLabel(selected)}
                color={color}
                onMouseDownCapture={() => {
                  pickerActive.current = true;
                }}
                onTouchStartCapture={() => {
                  pickerActive.current = true;
                }}
                onKeyDownCapture={(event) => {
                  if (event.key.startsWith('Arrow')) {
                    pickerActive.current = true;
                  }
                }}
                onChange={(value) => {
                  if (pickerActive.current) {
                    showLiveColor(value);
                  }
                }}
                onChangeEnd={(value) => {
                  if (pickerActive.current) {
                    pickerActive.current = false;
                    changeColor(value);
                  }
                }}
              />
            </Box>
          </Box>
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
            <Button
              color="secondary"
              disabled={!canReset}
              onClick={resetColors}
            >
              {t('reset')}
            </Button>
            <Button
              color="secondary"
              disabled={!dirty}
              onClick={() => {
                setDraft(gameTheme.palettes);
                setStatus(null);
              }}
            >
              {t('discard')}
            </Button>
            <Button
              variant="mybrute"
              color="secondary"
              disabled={!dirty}
              sx={{ ml: 'auto' }}
              onClick={() => setStatus(gameTheme.save(mode, draft) ? 'saved' : 'saveError')}
            >
              {t('save')}
            </Button>
          </Stack>
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
            <Button color="secondary" onClick={copySettings}>{t('copySettings')}</Button>
            <Button
              color="secondary"
              aria-expanded={transfer?.kind === 'import'}
              onClick={() => {
                setTransfer(transfer?.kind === 'import' ? null : {
                  kind: 'import',
                  text: '',
                });
                setStatus(null);
              }}
            >
              {t('importSettings')}
            </Button>
          </Stack>
          {transfer && (
            <Stack spacing={1}>
              <Text body2>{t(transfer.kind === 'copy' ? 'copyHelp' : 'importHelp')}</Text>
              <TextField
                key={transfer.kind}
                label={t('settingsText')}
                value={transfer.text}
                onChange={(event) => {
                  setTransfer({
                    kind: 'import',
                    text: event.target.value,
                  });
                  setStatus(null);
                }}
                onFocus={(event) => {
                  if (transfer.kind === 'copy') {
                    event.target.select();
                  }
                }}
                inputProps={{
                  readOnly: transfer.kind === 'copy',
                  spellCheck: false,
                }}
                fullWidth
                multiline
                minRows={3}
                maxRows={8}
                autoFocus
              />
              <Stack direction="row" justifyContent="flex-end" spacing={1}>
                <Button color="secondary" onClick={() => {
                  setTransfer(null);
                  setStatus(null);
                }}>
                  {t(transfer.kind === 'copy' ? 'close' : 'cancel')}
                </Button>
                {transfer.kind === 'import' && (
                  <Button
                    variant="mybrute"
                    color="secondary"
                    disabled={!transfer.text.trim()}
                    onClick={importSettings}
                  >
                    {t('importAndSave')}
                  </Button>
                )}
              </Stack>
            </Stack>
          )}
          {status && (
            <Alert severity={statusIsError ? 'error' : 'success'} role={statusIsError ? 'alert' : 'status'}>
              {t(status)}
            </Alert>
          )}
        </Stack>
      </Paper>
    </Page>
  );
};
