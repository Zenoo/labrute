import {
  BruteRanking, getCalculatedBrute, getFightsLeft, getMaxFightsPerDay,
  getWinsNeededToRankUp, getXPNeeded,
} from '@labrute/core';
import { Lang } from '@labrute/prisma';
import {
  AlertTitle, Box, BoxProps, Alert as MuiAlert, Stack, Tooltip,
} from '@mui/material';
import dayjs from 'dayjs';
import React, {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useAlert } from '../../hooks/useAlert';
import { useAuth } from '../../hooks/useAuth';
import { useBrute } from '../../hooks/useBrute';
import { useConfirm } from '../../hooks/useConfirm';
import { Fetch } from '../../utils/Fetch';
import { BruteBodyAndStats } from '../Brute/BruteBodyAndStats';
import { BruteLevelAndXP } from '../Brute/BruteLevelAndXP';
import { FantasyButton } from '../FantasyButton';
import { Link } from '../Link';
import { StyledButton } from '../StyledButton';
import { Text } from '../Text';
import { CellGlobalTournament } from './CellGlobalTournament';
import { CellTournament } from './CellTournament';
import { useServer } from '../../hooks/useServer';
import { catchError } from '../../utils/catchError';
import { isChristmas } from '../../utils/christmas';
import { useFingerprint } from '../../hooks/useFingerprint';

export interface CellMainProps extends BoxProps {
  language: Lang;
  smallScreen?: boolean;
  confirmSacrifice?: () => void;
  confirmReset?: () => void;
}

export const CellMain = ({
  language,
  smallScreen,
  confirmSacrifice,
  confirmReset,
  ...rest
}: CellMainProps) => {
  const { t } = useTranslation('cell');
  const Confirm = useConfirm();
  const Alert = useAlert();
  const { brute, owner } = useBrute();
  const Server = useServer();
  const fingerprint = useFingerprint();

  const {
    user, authing, currentEvent, updateData, signout,
  } = useAuth();


  const [christmasGiftLoading, setChristmasGiftLoading] = useState(false);

  const [
    christmasState,
    setChristmasState,
  ] = useState<Awaited<ReturnType<typeof Server.User.christmas>>>();

  const xpNeededForNextLevel = useMemo(
    () => (brute ? getXPNeeded(brute.level + 1) : 0),
    [brute],
  );

  const fightsLeft = useMemo(
    () => (brute ? getFightsLeft(brute) : 0),
    [brute],
  );

  // Fetch Christmas state on mount
  useEffect(() => {
    if (!brute || !isChristmas()) {
      return undefined;
    }

    let disposed = false;


    if (!document.hidden) {
      Server.User.christmas(brute.id, 'status').then((data) => {
        if (!disposed) {
          setChristmasState(data);
        }
      }).catch(catchError(Alert));
    }

    return () => {
      disposed = true;
    };
  }, [Server.User, Alert, brute]);

  // Rank up
  const rankUp = useCallback(() => {
    if (!brute) {
      return;
    }

    Confirm.open(t('rankUp'), t('rankUpConfirm'), async () => {
      try {
        await Server.Brute.rankUp(brute.name);
        // Reload page
        window.location.reload();
      } catch (error) {
        catchError(Alert, error);
      }
    });
  }, [Alert, Confirm, Server.Brute, brute, t]);

  // Login
  const login = useCallback(async () => {
    try {
      const { url } = await Fetch<{ url: string }>('/api/oauth/redirect');

      window.location.href = url;
    } catch (error) {
      catchError(Alert, error);
    }
  }, [Alert]);

  const claimChristmasGift = async () => {
    if (!brute) {
      return;
    }

    setChristmasGiftLoading(true);

    try {
      const result = await Server.User.christmas(brute?.id ?? '', 'open');

      setChristmasState(result);

      Alert.open('success', t('christmas.claimed'));

      // Refresh user
      if (!fingerprint.eventId) {
        Alert.open('error', t('fingerprintError'));

        return;
      }

      const response = await Server.User.authenticate({
        eventId: fingerprint.eventId,
      });

      if (!response.user) {
        await signout({ sessionCleared: true });

        return;
      }

      updateData({
        ...response.user,
        brutes: response.user.brutes.map((b) => getCalculatedBrute(b, response.modifiers)),
      });
    } catch (error) {
      catchError(Alert, error);
    } finally {
      setChristmasGiftLoading(false);
    }
  };

  const renderArenaAction = () => {
    if (!brute) {
      return null;
    }

    if ((brute.xp < xpNeededForNextLevel
        || (brute.eventId && brute.level >= (currentEvent?.maxLevel ?? 999)))) {
      if (fightsLeft > 0) {
        return (
          <Stack spacing={1} sx={{
            alignItems: 'center',
            mt: 1,
          }}>
            <Text bold sx={{ pl: 1 }}>{t('callToFight')}</Text>
            <Link to={`/${brute.name}/arena`}>
              <StyledButton
                sx={{
                  height: 72,
                  width: 218,
                }}
                image={`/images/${language}/cell/arena.webp`}
                imageHover={`/images/${language}/cell/arena-hover.webp`}
                shadow={false}
                contrast={false}
              />
            </Link>
            <Text bold color="error">{fightsLeft > 1 ? t('fightsLeft', { value: fightsLeft }) : t('fightLeft')}</Text>
          </Stack>
        );
      }

      return (
        <Box sx={{ textAlign: 'center' }}>
          <Text bold color="error">{t('bruteIsResting', { brute: brute.name })}</Text>
          <Text color="error">{t('newFightsTomorrow', { amount: getMaxFightsPerDay(brute) })}</Text>
        </Box>
      );
    }

    if ((!brute.eventId || brute.level < (currentEvent?.maxLevel ?? 999))) {
      return (
        <FantasyButton color="success" to={`/${brute.name}/level-up`}>
          {t('levelUp')}
        </FantasyButton>
      );
    }

    return null;
  };

  return brute && (
    <Box {...rest}>
      {/* DELETION ALERT */}
      {owner && brute.willBeDeletedAt && (
        <MuiAlert
          severity="error"
          variant="filled"
        >
          <AlertTitle>{t('taggedForDeletion', { days: dayjs.utc(brute.willBeDeletedAt).diff(dayjs.utc(), 'days') })}</AlertTitle>
          {t(`deletionReason.${brute.deletionReason}`, { days: dayjs.utc(brute.willBeDeletedAt).diff(dayjs.utc(), 'days') })}
        </MuiAlert>
      )}
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 2 }}>
        {/* LEVEL + XP */}
        <BruteLevelAndXP brute={brute} sx={{ pl: 1 }} />
        {/* RANKING */}
        {!brute.eventId && (
          <Box sx={{
            width: 140,
            display: 'flex',
            flexDirection: 'row',
          }}>
            <Box component="img" sx={{
              width: 40,
              height: 40,
            }} src={`/images/rankings/lvl_${brute.ranking}.webp`} />
            <Box sx={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
            }}>
              <Text bold color="secondary" sx={{ pl: 0.5 }}>{t(`lvl_${brute.ranking as BruteRanking}`)}</Text>
              {brute.ascensions > 0 && (
                <Tooltip title={t('ascensions')}>
                  <Box sx={{
                    display: 'flex',
                    flexDirection: 'row',
                    marginLeft: 'auto',
                  }}>
                    <Text bold color="secondary" sx={{ pl: 0.5 }}>{`x${brute.ascensions}`}</Text>
                    <Box component="img" sx={{
                      width: 16,
                      height: 16,
                    }} src="/images/ear.gif" />
                  </Box>
                </Tooltip>
              )}
            </Box>
          </Box>
        )}
      </Box>
      <BruteBodyAndStats brute={brute} sx={{ mb: 1 }} />
      {/* Tournament wins until rank up */}
      {(!owner || (!brute.tournaments.length || brute.currentTournamentStepWatched === 6))
        && !brute.eventId
        && (
          <Tooltip title={t(
            brute.ranking === 0 ? 'tournamentVictoriesUntilAscend' : 'tournamentVictoriesUntilRankUp',
            { value: getWinsNeededToRankUp(brute) },
          )}
          >
            <Box textAlign="center">
              <Box component="img" src={`/images/${brute && brute.ranking === 0 ? 'ascend' : 'ranking'}.png`} alt="Tournament victories until rank up" sx={{
                width: 22,
                mr: 1,
              }} />
              {new Array(getWinsNeededToRankUp(brute)).fill(0).map((_, i) => (
                <Box

                  key={i}
                  sx={{
                    height: 20,
                    width: 12,
                    mr: 0.25,
                    display: 'inline-block',
                    border: '2px solid',
                    borderColor: 'divider',
                    bgcolor: brute.tournamentWins > i ? 'success.light' : 'transparent',
                  }}
                />
              ))}
            </Box>
          </Tooltip>
        )}

      {/* Christmas */}
      {isChristmas() && christmasState && !christmasState.opened && (
        <Box sx={{ mt: 2 }}>
          <FantasyButton
            color="success"
            onClick={claimChristmasGift}
            disabled={christmasGiftLoading}
          >
            {t('christmas.claim')}
          </FantasyButton>
        </Box>
      )}
      {/* Rank up */}
      {owner && brute.canRankUpSince && brute.ranking > 0 && (!dayjs.utc(brute.canRankUpSince).isSame(dayjs.utc(), 'day') || brute.currentTournamentStepWatched === 6) && (
        <FantasyButton color="warning" onClick={rankUp} sx={{ mb: 1 }}>
          {t('rankUp')}
        </FantasyButton>
      )}
      {/* Ascend */}
      {owner && brute.canRankUpSince && brute.ranking === 0 && (!dayjs.utc(brute.canRankUpSince).isSame(dayjs.utc(), 'day') || brute.currentTournamentStepWatched === 6) && (
        <Link
          to={`/${brute.name}/ascend`}
          sx={{
            '&:hover': {
              textDecoration: 'none',
            },
          }}
        >
          <FantasyButton color="warning" sx={{ mb: 1 }}>
            {t('ascend')}
          </FantasyButton>
        </Link>
      )}
      {!authing && !user && (
        <FantasyButton
          color="success"
          onClick={login}
          sx={{ mt: 2 }}
        >
          {t('connect')}
        </FantasyButton>
      )}
      {owner && (renderArenaAction())}
      {/* TOURNAMENT */}
      {!smallScreen && !brute.eventId && (
        <CellTournament
          language={language}
        />
      )}
      {/* GLOBAL TOURNAMENT */}
      {!smallScreen && !brute.eventId && (
        <CellGlobalTournament sx={{ mt: 3 }} />
      )}
      {/* BRUTE SACRIFICE */}
      {owner
        && dayjs.utc().isAfter(dayjs.utc(brute.createdAt), 'day')
        && !!confirmSacrifice
        && (
          <FantasyButton
            color="error"
            onClick={confirmSacrifice}
            sx={{
              mt: 1,
            }}
          >
            {t('sacrifice')}
          </FantasyButton>
        )}
      {/* BRUTE RESET */}
      {owner && !!confirmReset && (
        <FantasyButton
          color="warning"
          onClick={confirmReset}
          sx={{
            mt: 2,
          }}
        >
          {t('reset')}
        </FantasyButton>
      )}
    </Box>
  );
};
