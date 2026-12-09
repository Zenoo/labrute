import { isUuid } from '@labrute/core';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField,
} from '@mui/material';
import React, { useState } from 'react';
import { useAlert } from '../../hooks/useAlert';
import { useServer } from '../../hooks/useServer';
import { catchError } from '../../utils/catchError';

export const CreateMultipleAccountCaseDialog = ({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) => {
  const Server = useServer();
  const alert = useAlert();
  const [accounts, setAccounts] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const userIds = accounts.trim().split(/[\s,]+/).filter(Boolean).map((id) => id.toLowerCase());
  const invalidIds = userIds.some((id) => !isUuid(id));
  const duplicates = new Set(userIds).size !== userIds.length;

  const canSubmit = userIds.length >= 2 && userIds.length <= 25
    && !invalidIds && !duplicates && !!reason.trim();

  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!canSubmit || saving) {
      return;
    }

    setSaving(true);

    try {
      const { id } = await Server.User.createMultipleAccountCase({
        userIds,
        reason: reason.trim(),
      });

      alert.open('success', 'Case created and accounts banned.');
      onCreated(id);
    } catch (error) {
      catchError(alert)(error);
      setSaving(false);
    }
  };

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={saving ? undefined : onClose}
      aria-labelledby="create-multiple-account-case-title">
      <form autoComplete="off" onSubmit={submit}>
        <DialogTitle id="create-multiple-account-case-title">Create multiple-account case</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="warning">Creating this case bans every listed account and removes its brutes.</Alert>
            <TextField autoFocus required multiline minRows={4} label="Account IDs"
              value={accounts} disabled={saving}
              onChange={(event) => setAccounts(event.target.value)}
              error={invalidIds || duplicates || userIds.length > 25}
              helperText={invalidIds || duplicates
                ? 'Enter a valid, unique UUID for each account.'
                : 'Enter 2-25 account IDs separated by spaces, commas or new lines.'} />
            <TextField required multiline minRows={3} label="Explanation"
              value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)}
              inputProps={{ maxLength: 500 }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" color="error"
            disabled={!canSubmit || saving}>
            {saving ? 'Creating case...' : 'Create case and ban accounts'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
};
