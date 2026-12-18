import { gameEffectColor } from '../../theme/gameColors';
import {
  Backdrop, Box, Chip, IconButton, Modal, Paper,
  Table, TableBody, TableCell, TableHead, TableRow, Tooltip,
} from '@mui/material';
import {
  Delete, Edit, PersonAdd,
} from '@mui/icons-material';
import {
  canManageClanRole, ClanGetRolesResponse, hasPermission,
} from '@labrute/core';
import React, {
  useCallback, useEffect, useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { FantasyButton } from '../FantasyButton';
import { Text } from '../Text';
import { useAlert } from '../../hooks/useAlert';
import { useConfirm } from '../../hooks/useConfirm';
import { catchError } from '../../utils/catchError';
import { Clan, ClanPermission } from '@labrute/prisma';
import { useBrute } from '../../hooks/useBrute';
import { useServer } from '../../hooks/useServer';

type Role = ClanGetRolesResponse[number];

type RoleListViewProps = {
  clan: Pick<Clan, 'id' | 'masterId'>;
  open: boolean;
  onClose: () => void;
  clanId: string;
  heldRoleIds: (string | null)[];
  onEditRole: (role: Role | null) => void;
  onAssignRole: (role: Role) => void;
};

export const RoleListView: React.FC<RoleListViewProps> = ({
  clan,
  open,
  onClose,
  clanId,
  heldRoleIds,
  onEditRole,
  onAssignRole,
}) => {
  const { t } = useTranslation('clan');
  const Alert = useAlert();
  const Confirm = useConfirm();
  const { brute } = useBrute();
  const Server = useServer();

  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(false);

  const loadRoles = useCallback(() => {
    setLoading(true);
    Server.Clan.getRoles(clanId)
      .then((data) => {
        setRoles(data);
      })
      .catch(catchError(Alert))
      .finally(() => setLoading(false));
  }, [Server.Clan, clanId, Alert]);

  useEffect(() => {
    if (open) {
      loadRoles();
    }
  }, [open, loadRoles]);

  const handleDeleteRole = (role: Role) => {
    Confirm.open(
      t('deleteRole'),
      t('confirmDeleteRole', { name: role.name }),
      () => {
        Server.Clan.deleteRole(clanId, role.id)
          .then(() => {
            Alert.open('success', t('roleDeleted'));
            loadRoles();
          })
          .catch(catchError(Alert));
      },
    );
  };

  const getPermissionCount = (role: Role) => role.permissions?.length ?? 0;

  const renderRoles = () => {
    if (loading) {
      return <Text center>{t('loading')}</Text>;
    }

    if (roles.length === 0) {
      return <Text center color="text.secondary">{t('noRolesYet')}</Text>;
    }

    return (
      <Table>
        <TableHead>
          <TableRow>
            <TableCell><Text bold>{t('roleName')}</Text></TableCell>
            <TableCell><Text bold>{t('permissions')}</Text></TableCell>
            <TableCell><Text bold>{t('members')}</Text></TableCell>
            <TableCell><Text bold>{t('actions')}</Text></TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {roles.map((role) => (
            <TableRow key={role.id}>
              <TableCell>
                <Text bold color="secondary">{role.name}</Text>
              </TableCell>
              <TableCell>
                <Tooltip title={role.permissions?.map((p) => t(p)).join(', ') || ''}>
                  <Chip
                    label={`${getPermissionCount(role)} ${t('permissions')}`}
                    size="small"
                    color="primary"
                  />
                </Tooltip>
              </TableCell>
              <TableCell>
                <Text>{role.memberCount ?? 0}</Text>
              </TableCell>
              <TableCell>
                <Box sx={{
                  display: 'flex',
                  gap: 1,
                }}>
                  {canManageClanRole(
                    brute, clan, ClanPermission.canChangeRoles, role.permissions,
                  ) && (
                  <Tooltip title={t('assignRole')}>
                    <IconButton
                      size="small"
                      onClick={() => onAssignRole(role)}
                      color="primary"
                    >
                      <PersonAdd />
                    </IconButton>
                  </Tooltip>
                  )}
                  {(brute?.id === clan.masterId || !heldRoleIds.includes(role.id))
                    && canManageClanRole(
                      brute, clan, ClanPermission.canCreateRoles, role.permissions,
                    ) && (
                    <Tooltip title={t('editRole')}>
                      <IconButton
                        size="small"
                        onClick={() => onEditRole(role)}
                        color="secondary"
                      >
                        <Edit />
                      </IconButton>
                    </Tooltip>
                  )}
                  {brute?.id === clan.masterId && (
                  <Tooltip title={t('deleteRole')}>
                    <IconButton
                      size="small"
                      onClick={() => handleDeleteRole(role)}
                      color="error"
                    >
                      <Delete />
                    </IconButton>
                  </Tooltip>
                  )}
                </Box>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      slots={{ backdrop: Backdrop }}
      slotProps={{
        backdrop: {
          sx: {
            bgcolor: `color-mix(in srgb, ${gameEffectColor('modalBackdrop')} 80%, transparent)`,
          },
        },
      }}
    >
      <Box
        sx={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          maxWidth: 800,
          width: '90%',
          maxHeight: '90vh',
          outline: 'none',
        }}
      >
        <Paper
          sx={{
            maxHeight: '90vh',
            overflow: 'auto',
            p: 3,
          }}
        >
          <Text h3 bold color="secondary" sx={{ mb: 2 }}>
            {t('manageRoles')}
          </Text>

          {renderRoles()}

          <Box sx={{
            display: 'flex',
            justifyContent: 'space-between',
            mt: 3,
          }}>
            {hasPermission(brute, clan, ClanPermission.canCreateRoles) && (
              <FantasyButton color="success" onClick={() => onEditRole(null)}>
                {t('createNewRole')}
              </FantasyButton>
            )}
            <FantasyButton color="secondary" onClick={onClose}>
              {t('close')}
            </FantasyButton>
          </Box>
        </Paper>
      </Box>
    </Modal>
  );
};
