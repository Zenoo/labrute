import {
  Brute, Clan, ClanPermission, ClanRole,
} from '@labrute/prisma';

type ClanMember = Pick<Brute, 'id' | 'clanId'> & {
  clanRole: Pick<ClanRole, 'clanId' | 'permissions'> | null;
};

/**
 * Check if a brute has at least one of the specified permissions in the clan
 */
export const hasPermission = (
  brute: ClanMember | null,
  clan: Pick<Clan, 'id' | 'masterId'>,
  permissions: ClanPermission | ClanPermission[],
) => {
  if (!brute) {
    return false;
  }

  if (brute.clanId !== clan.id) {
    return false;
  }

  if (clan.masterId === brute.id) {
    return true;
  }

  // Check for invalid role
  if (brute.clanRole && brute.clanRole.clanId !== clan.id) {
    return false;
  }

  const permissionsArray = Array.isArray(permissions) ? permissions : [permissions];

  return permissionsArray.some((p) => brute.clanRole?.permissions.includes(p));
};

// The same member must hold the management permission and every delegated permission.
export const canManageClanRole = (
  brute: ClanMember | null,
  clan: Pick<Clan, 'id' | 'masterId'>,
  capability: typeof ClanPermission.canCreateRoles | typeof ClanPermission.canChangeRoles,
  permissions: readonly ClanPermission[],
) => hasPermission(brute, clan, capability)
  && permissions.every((permission) => hasPermission(brute, clan, permission));
