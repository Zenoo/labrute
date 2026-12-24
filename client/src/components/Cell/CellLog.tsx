import {
  InventoryItemType, Log, LogType,
} from '@labrute/prisma';
import {
  Box, Paper, PaperProps, Tooltip, useTheme,
} from '@mui/material';
import { isChristmas } from '../../utils/christmas';
import dayjs from 'dayjs';
import React from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from '../Link';
import { LogImage } from '../LogImage';
import { Text } from '../Text';
import { BruteName } from '../Brute/BruteName';

export interface CellLogProps extends PaperProps {
  log: Log & {
    currentBrute: { name: string };
  }
}

const negativeLogs: LogType[] = [LogType.lose, LogType.tournament, LogType.bossFight];
const combatLogs: LogType[] = [LogType.lose, LogType.win, LogType.bossFight];
const childLogs: LogType[] = [LogType.child, LogType.childup];

export const CellLog = ({
  log, sx, ...rest
}: CellLogProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const festive = isChristmas(new Date(log.date));
  let template = log.template ?? '0';

  if (festive && template === '34') {
    template = 'naughty';
  } else if (festive && Number(template) % 4 === 0) {
    template = 'snowball';
  }

  const getProgressionMessage = () => {
    if (log.type === LogType.lvl) {
      return t('log.lvl', {
        brute: log.currentBrute.name,
        value: t(`lvl_${log.level}`),
      });
    }

    if (log.type === LogType.up) {
      return t('log.up', {
        brute: log.currentBrute.name,
        value: log.level ?? 0,
      });
    }

    if (log.type === LogType.ascend) {
      return t(log.level && log.level > 1 ? 'log.ascends' : 'log.ascend', {
        brute: log.currentBrute.name,
        value: log.level ?? 0,
      });
    }

    if (log.type === LogType.tournament) {
      return t('log.tournament', { date: dayjs.utc(log.date).format('DD/MM/YY') });
    }

    return t(`log.${log.type}`, { value: log.brute });
  };

  const getRewardMessage = () => {
    if (log.xp) {
      if (log.gold) {
        return t('log.xpAndGold', {
          xp: log.xp,
          gold: log.gold,
        });
      }

      return t(log.xp === 1 ? 'log.xp' : 'log.xps', { xp: log.xp });
    }

    if (log.type === LogType.bossDefeat) {
      return t('log.itemAndGold', {
        count: 1,
        item: t(`inventory:item.${InventoryItemType.bossTicket}`),
        gold: log.gold,
      });
    }

    return t('log.gold', { gold: log.gold });
  };

  return (
    <Paper
      sx={{
        display: 'flex',
        width: 250,
        minHeight: 50,
        p: 0,
        m: 1,
        border: 2,
        borderColor: 'border.outer',
        borderRadius: 2,
        boxShadow: 3,
        overflow: 'hidden',
        ...sx,
      }}
      {...rest}
    >
      <Box
        sx={{
          width: 50,
          borderRight: 2,
          borderRightColor: 'border.outer',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: negativeLogs.includes(log.type) ? 'logs.error.light' : 'logs.success.light',
        }}
      >
        <LogImage log={log} />
      </Box>
      <Box
        sx={{
          p: 0.5,
          bgcolor: negativeLogs.includes(log.type) ? 'logs.error.main' : 'logs.success.main',
          flexGrow: 1,
        }}
      >
        {combatLogs.includes(log.type) || childLogs.includes(log.type)
          ? (
            <Tooltip title={combatLogs.includes(log.type) ? t('seeFight') : (
              <Trans
                i18nKey="bruteCell"
                components={{
                  name: <BruteName brute={{ name: log.brute ?? '' }} />,
                }}
              />)}>
              <Link
                to={combatLogs.includes(log.type) ? `/${log.currentBrute.name}/fight/${log.fightId || 0}` : `/${log.brute}/cell`}
                sx={{
                  textDecoration: 'none',
                  '&:hover': {
                    textDecoration: 'underline',
                    textDecorationColor: log.type === LogType.lose
                      ? theme.palette.error.main
                      : theme.palette.success.main,
                  },
                }}
              >
                <Text bold color={negativeLogs.includes(log.type) ? 'error.main' : 'success.main'} sx={{ lineHeight: '13px' }}>
                  {combatLogs.includes(log.type)
                    ? t(`log.fight.${template}`, {

                      winner: log.type === LogType.win ? log.currentBrute.name : log.brute,
                      loser: log.type === LogType.win ? log.brute : log.currentBrute.name,
                    })
                    : t(`log.${log.type}`, { value: log.brute })}
                </Text>
              </Link>
            </Tooltip>
          ) : (
            <Text bold color={negativeLogs.includes(log.type) ? 'error.main' : 'success.main'} sx={{ lineHeight: '13px' }}>
              {getProgressionMessage()}
            </Text>
          )}
        {(!!log.xp || !!log.gold) && (
          <Text
            color={negativeLogs.includes(log.type) ? 'error.main' : 'success.main'}
            sx={{
              fontSize: 10,
            }}
          >
            {getRewardMessage()}
          </Text>
        )}
      </Box>
    </Paper>
  );
};
