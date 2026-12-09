import {
  Box, Chip, Paper, Stack, Typography,
} from '@mui/material';
import dayjs from 'dayjs';
import React, { ReactNode } from 'react';
import { Link } from '../Link';

export const AccountEvidenceCard = ({
  account, children, openInNewTab = false,
}: {
  account: {
    id: string;
    name: string | null;
    createdAt: Date | null;
    lastSeen: Date | null;
    bannedAt: Date | null;
    banReason: string | null;
  };
  children?: ReactNode;
  openInNewTab?: boolean;
}) => {
  const banStatus = account.bannedAt ? 'Banned' : 'Active';

  return (
    <Paper variant="outlined" sx={{
      p: 2,
      overflowWrap: 'anywhere',
    }}>
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography variant="subtitle1" fontWeight={600}>
              {account.name === null ? 'Deleted account' : (
                <Link to={`/admin-panel/user/${account.id}`} target={openInNewTab ? '_blank' : undefined}>
                  {account.name}
                </Link>
              )}
            </Typography>
            <Typography variant="caption" color="text.secondary">{account.id}</Typography>
          </Box>
          <Chip size="small" color={account.bannedAt ? 'error' : 'default'}
            label={account.name === null ? 'Deleted' : banStatus} />
        </Stack>
        {account.name !== null && (
          <Stack direction="row" useFlexGap flexWrap="wrap" spacing={2}>
            <Box>
              <Typography variant="caption" color="text.secondary">Created (UTC)</Typography>
              <Typography variant="body2">
                {account.createdAt ? dayjs.utc(account.createdAt).format('YYYY-MM-DD HH:mm') : 'Unavailable'}
              </Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">Last seen (UTC)</Typography>
              <Typography variant="body2">
                {account.lastSeen ? dayjs.utc(account.lastSeen).format('YYYY-MM-DD') : 'Unavailable'}
              </Typography>
            </Box>
          </Stack>
        )}
        {account.bannedAt && (
          <Typography variant="body2" color="text.secondary">
            Banned {dayjs.utc(account.bannedAt).format('YYYY-MM-DD HH:mm')} UTC
            {account.banReason ? ` · ${account.banReason}` : ''}
          </Typography>
        )}
        {children}
      </Stack>
    </Paper>
  );
};
