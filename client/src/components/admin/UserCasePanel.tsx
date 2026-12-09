import type { UserMultipleAccountsListResponse } from '@labrute/core';
import {
  Box, Button, Chip, Stack, Typography,
} from '@mui/material';
import dayjs from 'dayjs';
import React, { useEffect, useState } from 'react';
import { useServer } from '../../hooks/useServer';
import { useAlert } from '../../hooks/useAlert';
import { catchError } from '../../utils/catchError';
import { Link } from '../Link';

const signalLabels: Record<string, string> = {
  browser: 'Shared browser',
  'fingerprint-ip': 'Shared fingerprint and IP',
  manual: 'Manual case',
};

const date = (value: Date) => dayjs.utc(value).format('YYYY-MM-DD HH:mm [UTC]');

export const UserCasePanel = ({ userId, currentCaseCode }: {
  userId: string;
  currentCaseCode: string | null;
}) => {
  const Server = useServer();
  const Alert = useAlert();

  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [data, setData] = useState<UserMultipleAccountsListResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const cursor = pages[pages.length - 1];

  useEffect(() => {
    let active = true;

    setData(null);
    setFailed(false);

    Server.User.multipleAccounts('all', cursor, userId).then((result) => {
      if (active) {
        setData(result);
      }
    }).catch((error) => {
      if (active) {
        setFailed(true);
        catchError(Alert)(error);
      }
    });

    return () => {
      active = false;
    };
  }, [Server.User, Alert, cursor, userId, refresh]);

  const cases = data?.cases.filter(({ appealCode }) => appealCode !== currentCaseCode);
  const paginated = pages.length > 1 || !!data?.nextCursor;

  if (cases?.length === 0 && !paginated) {
    return null;
  }

  return (
    <Stack component="section" aria-label="Multiple-account cases" spacing={1}>
      <Typography component="h3" variant="h6">Multiple-account cases</Typography>

      {!data && !failed && <Typography>Loading cases...</Typography>}

      {failed && <Button onClick={() => setRefresh((value) => value + 1)}>Retry cases</Button>}

      {cases?.map((row) => (
        <Stack key={row.id} spacing={0.75} sx={{
          py: 1.25,
          borderTop: 1,
          borderColor: 'divider',
        }}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap"
            alignItems="center" justifyContent="space-between">
            <Box>
              <Typography variant="subtitle1" fontWeight={600}>
                <Link to={`/admin-panel/multiple-accounts?case=${row.id}&account=${userId}`}>
                  {signalLabels[row.signal] ?? row.signal}
                </Link>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {row.signal === 'manual' ? date(row.detectedAt)
                  : `${date(row.firstSeen)} - ${date(row.lastSeen)}`}
              </Typography>
            </Box>
            <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.75}>
              <Chip size="small" label={row.status.replace('-', ' ')}
                color={row.status === 'needs-action' ? 'warning' : 'default'}
                sx={{ textTransform: 'capitalize' }} />
              <Chip size="small" variant="outlined" label={`${row.accountCount} accounts`} />
              {row.scoreEvidence && (
                <Chip size="small" variant="outlined"
                  label={`${row.scoreEvidence.percentage}% suspicion`} />
              )}
              {row.signal !== 'manual' && !row.scoreEvidence && (
                <Chip size="small" variant="outlined" label="Score unavailable" />
              )}
            </Stack>
          </Stack>
          {row.accountAction && row.accountAction.status !== 'banned' && (
            <Stack spacing={0.5}>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                <Typography variant="subtitle2">Automatic action</Typography>
                <Chip size="small" label={row.accountAction.status}
                  sx={{ textTransform: 'capitalize' }} />
              </Stack>
              <Typography variant="body2">{row.accountAction.reason}</Typography>
              <Typography variant="caption" color="text.secondary">
                Policy v{row.accountAction.policyVersion}
                {' · '}Attempts {row.accountAction.attempts}
                {' · '}{date(row.accountAction.updatedAt)}
              </Typography>
            </Stack>
          )}
        </Stack>
      ))}
      {paginated && <Stack direction="row" spacing={1}>
        <Button disabled={!data || pages.length === 1}
          onClick={() => setPages((values) => values.slice(0, -1))}>Previous cases</Button>
        <Button disabled={!data?.nextCursor} onClick={() => {
          const next = data?.nextCursor;

          if (next) {
            setPages((values) => [...values, next]);
          }
        }}>Next cases</Button>
      </Stack>}
    </Stack>
  );
};
