import type { RelatedAccountRelation, UserRelatedAccountsResponse } from '@labrute/core';
import {
  Alert, Box, Button, Checkbox, Chip, FormControl, FormControlLabel, FormGroup,
  FormLabel, Paper, Stack, Typography,
} from '@mui/material';
import React, { useEffect, useState } from 'react';
import { useServer } from '../../hooks/useServer';
import { useAlert } from '../../hooks/useAlert';
import { catchError } from '../../utils/catchError';
import { AccountEvidenceCard } from './AccountEvidenceCard';

const relations = [
  {
    value: 'ip',
    label: 'IP addresses',
    count: 'ips',
  },
  {
    value: 'fingerprint',
    label: 'Fingerprints',
    count: 'fingerprints',
  },
  {
    value: 'browserId',
    label: 'Browser IDs',
    count: 'browsers',
  },
] as const;

export const UserRelatedAccountsPanel = ({ userId }: { userId: string }) => {
  const Server = useServer();
  const AlertMessage = useAlert();

  const [selected, setSelected] = useState<RelatedAccountRelation[]>(
    () => relations.map((relation) => relation.value),
  );

  const [enabled, setEnabled] = useState(false);
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [data, setData] = useState<UserRelatedAccountsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const cursor = pages[pages.length - 1];

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    let active = true;

    setLoading(true);
    setFailed(false);
    setData(null);

    Server.User.relatedAccounts(userId, cursor, selected).then((result) => {
      if (active) {
        setData(result);
      }
    }).catch((error) => {
      if (active) {
        setFailed(true);
        catchError(AlertMessage)(error);
      }
    }).finally(() => {
      if (active) {
        setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [enabled, userId, cursor, refresh, selected, Server.User, AlertMessage]);

  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography variant="h5">Related accounts</Typography>
        <Alert severity="info">
          Shared identifiers can come from shared devices, networks, or approved households.
          A match does not prove common ownership or explain an earlier ban.
        </Alert>
        <Stack direction={{
          xs: 'column',
          sm: 'row',
        }} spacing={2} alignItems={{ sm: 'center' }}>
          <FormControl component="fieldset">
            <FormLabel component="legend">Match any selected relation</FormLabel>
            <FormGroup row>
              {relations.map(({ value, label }) => (
                <FormControlLabel key={value} label={label} control={(
                  <Checkbox checked={selected.includes(value)} onChange={(_, checked) => {
                    setSelected((current) => checked
                      ? [...current, value] : current.filter((relation) => relation !== value));
                    setEnabled(false);
                    setData(null);
                    setLoading(false);
                    setFailed(false);
                    setPages([undefined]);
                  }} />
                )} />
              ))}
            </FormGroup>
          </FormControl>
          <Button variant="outlined" disabled={loading || selected.length === 0} onClick={() => {
            setEnabled(true);
            setPages([undefined]);
            setRefresh((value) => value + 1);
          }}>{enabled ? 'Refresh related accounts' : 'Check related accounts'}</Button>
        </Stack>
        {loading && <Typography role="status">Loading related accounts…</Typography>}
        {failed && <Typography>
          Could not load related accounts. Use Refresh related accounts to retry.
        </Typography>}
        {data && <>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" aria-label="Retained identifiers">
            {relations.filter(({ value }) => selected.includes(value)).map(({
              value, label, count,
            }) => (
              <Chip size="small" key={value} label={`${label}: ${data.identifierCounts[count]}`} />
            ))}
          </Stack>
          {data.accounts.length === 0 && <Typography>
            No matches found for the selected relations in the retained identifiers.
          </Typography>}
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr',
              lg: 'repeat(2, minmax(0, 1fr))',
            },
            gap: 1.5,
          }}>
            {data.accounts.map((account) => (
              <AccountEvidenceCard key={account.id} account={account}>
                {[
                  {
                    label: 'Browser IDs',
                    count: account.browserCount,
                    values: account.sharedBrowserIds,
                  },
                  {
                    label: 'Fingerprints',
                    count: account.fingerprintCount,
                    values: account.sharedFingerprints,
                  },
                  {
                    label: 'IPs',
                    count: account.ipCount,
                    values: account.sharedIps,
                  },
                ].map((channel) => (
                  channel.count > 0 && (
                    <Box key={channel.label}>
                      <Chip size="small" variant="outlined" label={`${channel.label} (${channel.count})`} />
                      <Typography variant="body2" sx={{ mt: 0.5 }}>
                        {channel.values.join(', ')}
                        {channel.count > 10 ? ' (first 10 shown)' : ''}
                      </Typography>
                    </Box>
                  )
                ))}
              </AccountEvidenceCard>
            ))}
          </Box>
          <Stack direction="row" spacing={1}>
            <Button disabled={loading || pages.length === 1}
              onClick={() => setPages((values) => values.slice(0, -1))}>
              Previous related accounts
            </Button>
            <Button disabled={loading || !data.nextCursor} onClick={() => {
              if (data.nextCursor) {
                setPages((values) => [...values, data.nextCursor ?? undefined]);
              }
            }}>Next related accounts</Button>
          </Stack>
        </>}
      </Stack>
    </Paper>
  );
};
