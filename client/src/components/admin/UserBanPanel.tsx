import {
  BanReason, formatAppealCode, UserGetAdminResponse,
} from '@labrute/core';
import {
  Box, Button, Chip, Divider, Paper, Stack, Typography,
} from '@mui/material';
import dayjs from 'dayjs';
import React, {
  ReactNode, useId, useState,
} from 'react';
import { Link } from '../Link';
import { UserCasePanel } from './UserCasePanel';

const utcDate = (date: Date) => dayjs.utc(date).format('YYYY-MM-DD HH:mm:ss [UTC]');
const recentEventLimit = 5;

const sameBanTime = (first: Date, second: Date) => (
  Math.abs(new Date(first).getTime() - new Date(second).getTime()) < 1000
);

export const UserBanPanel = ({
  user, banHistory, securityHistory, children,
}: {
  user: Pick<UserGetAdminResponse['user'], 'id' | 'bannedAt' | 'banReason'
    | 'banAppealCode' | 'appealReference'>;
  banHistory: UserGetAdminResponse['banHistory'];
  securityHistory: UserGetAdminResponse['securityHistory'];
  children: ReactNode;
}) => {
  const [showAll, setShowAll] = useState(false);
  const historyId = useId();
  const appeal = formatAppealCode(user.id, user.banAppealCode, user.appealReference);

  // Each ban writes a log and an audit a few milliseconds apart. Match each audit only once.
  const unmatchedBanAudits = securityHistory.filter(({ action }) => action === 'ban');

  const history = [
    ...securityHistory.map(({
      id, action, actorId, createdAt, reason,
    }) => ({
      id: `audit-${id}`,
      action,
      actorId,
      date: createdAt,
      reason,
    })),
    ...banHistory.filter(({ date }) => {
      const match = unmatchedBanAudits.findIndex(({ createdAt }) => sameBanTime(date, createdAt));

      if (match === -1) {
        return true;
      }

      unmatchedBanAudits.splice(match, 1);

      return false;
    })
      .map(({ id, date }) => ({
        id: `log-${id}`,
        action: 'ban',
        actorId: null,
        date,
        reason: null,
      })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const latestBanEvent = history.findIndex(({ action }) => action === 'ban' || action === 'unban');
  const latest = history[latestBanEvent];

  const currentBan = user.bannedAt && latest?.action === 'ban' && sameBanTime(user.bannedAt, latest.date)
    ? history.splice(latestBanEvent, 1)[0] : undefined;

  const explanation = currentBan?.reason === user.banReason ? null : currentBan?.reason;
  const currentCaseCode = user.bannedAt ? user.banAppealCode : null;
  const visibleHistory = showAll ? history : history.slice(0, recentEventLimit);

  return (
    <Paper sx={{
      p: 2,
      overflowWrap: 'anywhere',
    }}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
          <Typography component="h2" variant="h5">Account moderation</Typography>
          <Chip label={user.bannedAt ? 'Banned' : 'Active'} color={user.bannedAt ? 'error' : 'default'} />
        </Stack>
        {user.bannedAt && (
          <Stack component="dl" direction="row" spacing={3} useFlexGap flexWrap="wrap" sx={{ m: 0 }}>
            <Box>
              <Typography component="dt" variant="caption" color="text.secondary">Banned at</Typography>
              <Typography component="dd" sx={{ m: 0 }}>{utcDate(user.bannedAt)}</Typography>
            </Box>
            <Box>
              <Typography component="dt" variant="caption" color="text.secondary">Ban reason</Typography>
              <Typography component="dd" sx={{ m: 0 }}>
                {user.banReason === BanReason.MULTIPLE_ACCOUNTS ? 'Multiple accounts' : user.banReason || 'Unrecorded'}
              </Typography>
            </Box>
            <Box>
              <Typography component="dt" variant="caption" color="text.secondary">Appeal code</Typography>
              <Typography component="dd" sx={{
                m: 0,
                fontFamily: 'monospace',
              }}>
                {appeal}
              </Typography>
            </Box>
          </Stack>
        )}
        {explanation && (
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{explanation}</Typography>
        )}
        {currentBan?.actorId && (
          <Typography variant="caption" color="text.secondary">Banned by {currentBan.actorId}</Typography>
        )}
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
          {children}
          {currentCaseCode && (
            <Button component={Link}
              to={`/admin-panel/multiple-accounts?case=MC-${currentCaseCode}&account=${user.id}`}>
              View ban case
            </Button>
          )}
        </Stack>
        {history.length > 0 && <>
          <Divider />
          <Stack component="section" aria-label="Previous sanctions" spacing={1}>
            <Typography component="h3" variant="h6">Previous sanctions</Typography>
            {visibleHistory.length > 0 && (
              <Box component="ol" id={historyId} sx={{
                listStyle: 'none',
                m: 0,
                p: 0,
                '& > li + li': {
                  borderTop: 1,
                  borderColor: 'divider',
                },
              }}>
                {visibleHistory.map((entry) => (
                  <Stack component="li" key={entry.id} spacing={0.75} sx={{ py: 1.25 }}>
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                      <Chip size="small" label={entry.action} sx={{ textTransform: 'capitalize' }}
                        color={entry.action === 'ban' ? 'error' : 'default'} />
                      <Typography variant="caption" color="text.secondary">{utcDate(entry.date)}</Typography>
                    </Stack>
                    {entry.reason === null ? (
                      <Typography variant="body2" color="text.secondary">
                        Legacy ban log · Reason and actor unavailable
                      </Typography>
                    ) : (
                      <>
                        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{entry.reason}</Typography>
                        {entry.actorId && (
                          <Typography variant="caption" color="text.secondary">By {entry.actorId}</Typography>
                        )}
                      </>
                    )}
                  </Stack>
                ))}
              </Box>
            )}
            {history.length > recentEventLimit && (
              <Button sx={{ alignSelf: 'flex-start' }} aria-expanded={showAll} aria-controls={historyId}
                onClick={() => setShowAll((value) => !value)}>
                {showAll ? 'Show recent sanctions' : `Show all ${history.length} sanctions`}
              </Button>
            )}
          </Stack>
        </>}
        <UserCasePanel userId={user.id} currentCaseCode={currentCaseCode} />
      </Stack>
    </Paper>
  );
};
