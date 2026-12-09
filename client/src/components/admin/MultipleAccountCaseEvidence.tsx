import type { MultipleAccountCaseDetailResponse, MultipleAccountScore } from '@labrute/core';
import { formatAppealCode } from '@labrute/core';
import {
  Alert, Box, Chip, Paper, Stack, Typography,
} from '@mui/material';
import React from 'react';
import { Link } from '../Link';
import { AccountEvidenceCard } from './AccountEvidenceCard';

const date = (value: Date | string) => new Date(value).toLocaleString();

const factorLabels: Record<MultipleAccountScore['factors'][number]['key'], string> = {
  'shared-browser': 'Accounts sharing one browser',
  'fingerprint-ip': 'Shared fingerprint and IP (anchor top-up)',
  'repeated-days': 'Accounts observed on at least 3 distinct days',
  'shared-visitor': 'Accounts sharing one visitor fingerprint in this browser',
  'multiple-networks': 'Accounts using this browser on at least 2 distinct IPs each',
  'account-switching': 'Accounts involved in at least 3 rapid browser account changes',
  'similar-user-names': 'Accounts with similar user names',
  'similar-brute-names': 'Accounts with similar brute names across different owners',
};

export const MultipleAccountCaseEvidence = ({ detail, accountPagination }: {
  detail: MultipleAccountCaseDetailResponse;
  accountPagination?: React.ReactNode;
}) => {
  const { case: reviewCase, creationReview } = detail;
  const manual = reviewCase.signal === 'manual';

  const statusLabels: Record<string, string> = {
    open: 'Open',
    processed: 'Processed',
    'needs-action': 'Needs action',
    dismissed: 'Dismissed',
  };

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{
        p: 2,
        overflowWrap: 'anywhere',
      }}>
        <Stack spacing={2}>
          <Box>
            <Typography variant="h5">{manual ? 'Manual ban case' : 'Multiple-account review case'}</Typography>
            <Typography variant="body2" color="text.secondary">MC-{reviewCase.appealCode}</Typography>
          </Box>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Chip label={statusLabels[reviewCase.status] ?? reviewCase.status}
              color={reviewCase.status === 'needs-action' ? 'warning' : 'primary'} />
            <Chip label={`${reviewCase.accountCount} accounts`} variant="outlined" />
            {!manual && <Chip label={`Rule ${reviewCase.signal} v${reviewCase.ruleVersion}`} variant="outlined" />}
            {!manual && <Chip label={`Threshold > ${reviewCase.threshold}`} variant="outlined" />}
          </Stack>
          {creationReview && (
            <Box>
              <Typography variant="subtitle2">Ban explanation</Typography>
              <Typography sx={{ whiteSpace: 'pre-wrap' }}>{creationReview.reason}</Typography>
              <Typography variant="caption" color="text.secondary">
                Created {date(reviewCase.detectedAt)} by {creationReview.reviewerId}
              </Typography>
            </Box>
          )}
        </Stack>
      </Paper>
      {detail.appealingAccount ? <Alert severity="info">
        <Typography variant="h6">Appealing account</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>
          {detail.appealingAccount.name ?? 'Deleted account'} ({detail.appealingAccount.id})
        </Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>
          Appeal code: {formatAppealCode(
          detail.appealingAccount.id,
          reviewCase.appealCode,
          detail.appealingAccount.appealReference,
        )}
        </Typography>
        {detail.appealingAccount.deleted ? <Typography>
          This account has been deleted and cannot be unbanned.
        </Typography> : <>
          <Typography>
            {detail.appealingAccount.bannedAt
              ? `Currently banned: ${detail.appealingAccount.banReason ?? 'Reason not recorded'}`
              : 'This account is not currently banned.'}
          </Typography>
          {detail.appealingAccount.bannedAt
            && detail.appealingAccount.banAppealCode !== detail.case.appealCode && <Typography>
              The current ban does not reference this case. Review its current ban before unbanning.
            </Typography>}
          <Link to={`/admin-panel/user/${detail.appealingAccount.id}`}>
            Open this account to review / unban
          </Link>
        </>}
      </Alert> : <Alert severity="info">
        This code identifies a case shared by several accounts, not the account making the appeal.
        Ask for the user&apos;s AP- code or account ID before choosing who to unban.
      </Alert>}
      {!manual && <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Alert severity="info">
            Uncalibrated signal: shared devices and networks can belong to different people.
            The automatic policy uses these thresholds and excludes staff and approved pairs.
            A manual review stops remaining automatic actions; it does not ban accounts directly.
            Use account Unban to reverse a completed ban. Review affects this snapshot only;
            use shared-browser approvals or known-fingerprint exceptions for ongoing exceptions.
          </Alert>
          <Link to="/admin-panel/shared-browser">Manage shared-browser approvals</Link>
          <Typography variant="h6">
            Suspicion score: {detail.case.scoreEvidence
            ? `${detail.case.scoreEvidence.percentage}%` : 'Unavailable for this snapshot'}
          </Typography>
          {detail.case.scoreEvidence && <>
            <Typography variant="body2">
              Heuristic v{detail.case.scoreEvidence.version}, not a calibrated probability
              or proof of common ownership. Points reflect the proportion of accounts
              supporting each signal;
              a subgroup does not implicate everyone.
              Scores are capped at 95%. The score does not affect automatic sanctions.
            </Typography>
            {detail.case.scoreEvidence.factors.map((factor) => (
              <Box key={factor.key} sx={{
                borderTop: 1,
                borderColor: 'divider',
                pt: 1,
              }}>
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap"
                  justifyContent="space-between" alignItems="center">
                  <Typography variant="body2">
                    {factorLabels[factor.key]}: {factor.matchedAccounts}/{factor.totalAccounts}
                    {' '}accounts
                  </Typography>
                  <Chip size="small" label={`+${factor.points} / ${factor.maxPoints} points`} />
                </Stack>
                {factor.examples?.map((example) => (
                  <Typography key={example} variant="caption" color="text.secondary" sx={{
                    display: 'block',
                    overflowWrap: 'anywhere',
                  }}>
                    {example}
                  </Typography>
                ))}
              </Box>
            ))}
          </>}
          {detail.case.signal === 'fingerprint-ip' && (
            <Link to="/admin-panel/known-fingerprints">Manage known fingerprint exceptions</Link>
          )}
          {detail.case.status === 'open' && detail.case.revision > 1 && (
            <Typography>Automatic processing is paused by a manual review.</Typography>
          )}
          {detail.case.automaticAt && <Typography>
            Automatically processed {date(detail.case.automaticAt)}: {detail.case.automaticNote}
          </Typography>}
          <Box component="dl" sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr',
              sm: 'max-content minmax(0, 1fr)',
            },
            m: 0,
            gap: 1,
            overflowWrap: 'anywhere',
          }}>
            {[
              ['Detected', date(reviewCase.detectedAt)],
              ['Evidence window', `${date(reviewCase.windowStart)} – ${date(reviewCase.windowEnd)}`],
              ['First observed', date(reviewCase.firstSeen)],
              ['Last observed', date(reviewCase.lastSeen)],
              ['Browser', reviewCase.browserId],
              ['Fingerprint', reviewCase.fingerprint],
              ['IP', reviewCase.ip],
            ].filter(([, value]) => value).map(([label, value]) => (
              <React.Fragment key={label}>
                <Typography component="dt" variant="subtitle2">{label}</Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0 }}>{value}</Typography>
              </React.Fragment>
            ))}
          </Box>
        </Stack>
      </Paper>}
      <Typography variant="h6">Accounts in this case</Typography>
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: {
          xs: '1fr',
          lg: 'repeat(2, minmax(0, 1fr))',
        },
        gap: 1.5,
      }}>
        {detail.users.map((user) => (
          <AccountEvidenceCard key={user.id} account={user} openInNewTab>
            {user.automaticAction && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
              Automatic policy v{user.automaticAction.policyVersion}: {user.automaticAction.status}
              {' '}({user.automaticAction.attempts} attempts). {user.automaticAction.reason}
            </Typography>}
          </AccountEvidenceCard>
        ))}
      </Box>
      {accountPagination}
      {!manual && <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1}>
          <Typography variant="h6">
            Exempt account/browser pairs excluded at detection: {detail.case.excludedCount}
          </Typography>
          <Typography variant="body2">
            The account count excludes pairs with an active approval at detection.
            This list shows approvals as they were at detection.
          </Typography>
          {detail.exemptions.map((entry) => (
            <Typography key={`${entry.userId}:${entry.browserId}`} sx={{ overflowWrap: 'anywhere' }}>
              {entry.userId} / {entry.browserId}: {entry.reason} (approved {date(entry.createdAt)})
            </Typography>
          ))}
          {detail.case.excludedCount > detail.exemptions.length && (
            <Typography>Showing the first 100 excluded pairs.</Typography>
          )}
        </Stack>
      </Paper>}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <Typography variant="h6">Review history</Typography>
          {detail.reviews.length === 0 && <Typography>No review decisions yet.</Typography>}
          {detail.reviews.map((review) => (
            <Box key={review.id} sx={{
              overflowWrap: 'anywhere',
              borderTop: 1,
              borderColor: 'divider',
              pt: 1,
            }}>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                <Chip size="small" label={statusLabels[review.decision] ?? review.decision} />
                <Typography variant="caption" color="text.secondary">
                  {date(review.createdAt)} · {review.reviewerId}
                </Typography>
              </Stack>
              <Typography sx={{
                whiteSpace: 'pre-wrap',
                mt: 1,
              }}>{review.reason}</Typography>
            </Box>
          ))}
        </Stack>
      </Paper>
    </Stack>
  );
};
