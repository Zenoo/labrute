import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { ClanPermission } from '@labrute/prisma';

const clanId = '11111111-1111-4111-8111-111111111111';
const masterId = '22222222-2222-4222-8222-222222222222';
const roleId = '33333333-3333-4333-8333-333333333333';
const delegateId = '44444444-4444-4444-8444-444444444444';
const delegateRoleId = '55555555-5555-4555-8555-555555555555';
const userId = '66666666-6666-4666-8666-666666666666';
const secondDelegateId = '77777777-7777-4777-8777-777777777777';

const {
  canChangeRoles, canCreateRoles, canPinThreads, canRemoveMembers,
} = ClanPermission;

mock.module('../lib/context.js', {
  namedExports: {
    DISCORD: () => ({
      invalidAPIUse() {},
      sendError(error) {
        throw error;
      },
    }),
    GLOBAL: {},
    LOGGER: {},
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async () => ({ id: userId }) },
});
const { Clans } = await import('../lib/controllers/Clans.js');

const member = (permissions, options = {}) => ({
  id: delegateId,
  clanId,
  clanRole: {
    id: delegateRoleId,
    clanId,
    permissions,
    ...options,
  },
});

const run = async (handler, {
  actors,
  rolePermissions = [canPinThreads],
  targetPermissions = [],
  params = {},
  body = {},
}) => {
  const writes = [];

  const tx = {
    $queryRaw: async () => [],
    clan: {
      findFirst: async () => ({
        id: clanId,
        masterId,
        brutes: actors,
      }),
    },
    clanRole: {
      findUnique: async () => ({
        id: params.roleId ?? roleId,
        permissions: rolePermissions,
      }),
      create: async (args) => writes.push(args),
      update: async (args) => writes.push(args),
    },
    brute: {
      findFirst: async () => ({
        id: masterId,
        clanId,
      }),
      findMany: async () => [{
        clanRole: {
          clanId,
          permissions: targetPermissions,
        },
      }],
      update: async (args) => writes.push(args),
      updateMany: async (args) => {
        writes.push(args);

        return { count: 1 };
      },
    },
  };

  const res = {
    status(code) {
      this.code = code;

      return this;
    },
    send() {},
  };

  const prisma = { $transaction: async (callback) => callback(tx) };

  await Clans[handler](prisma)({
    params: {
      id: clanId,
      roleId,
      bruteId: masterId,
      ...params,
    },
    body,
  }, res);

  return {
    code: res.code,
    writes,
  };
};

test('role creation requires the same clan member to hold the management and granted permissions', async () => {
  const body = {
    name: 'Forum',
    permissions: [canPinThreads],
  };

  const rejected = [
    [member([canCreateRoles])],
    [member([canCreateRoles]), {
      ...member([canPinThreads]),
      id: secondDelegateId,
    }],
    [member([canCreateRoles, canPinThreads], { clanId: 'another clan' })],
  ];

  for (const actors of rejected) {
    assert.deepEqual(await run('createRole', {
      actors,
      body,
    }), {
      code: 403,
      writes: [],
    });
  }

  const allowed = await run('createRole', {
    actors: [member([canCreateRoles, canPinThreads])],
    body,
  });

  assert.equal(allowed.code, 200);
  assert.deepEqual(allowed.writes[0].data.permissions, [canPinThreads]);
});

test('delegates can edit a manageable role, and only the master can edit a role held by the acting account', async () => {
  const delegate = member([canCreateRoles, canPinThreads]);

  const heldRole = {
    ...member([canPinThreads], { id: roleId }),
    id: userId,
  };

  const body = { name: 'Updated forum role' };

  assert.equal((await run('updateRole', {
    actors: [delegate],
    body,
  })).code, 200);
  assert.deepEqual(await run('updateRole', {
    actors: [delegate, heldRole],
    body,
  }), {
    code: 403,
    writes: [],
  });
  assert.deepEqual(await run('updateRole', {
    actors: [delegate],
    rolePermissions: [canRemoveMembers],
    body: { permissions: [] },
  }), {
    code: 403,
    writes: [],
  });
  assert.equal((await run('updateRole', {
    actors: [{
      id: masterId,
      clanId,
      clanRole: heldRole.clanRole,
    }],
    body: { permissions: [canRemoveMembers] },
  })).code, 200);
});

test('assignment and removal enforce the permission ceiling and keep writes within the clan', async () => {
  const actors = [member([canChangeRoles, canPinThreads])];
  const body = { bruteIds: [masterId] };

  assert.deepEqual(await run('assignRoleBatch', {
    actors,
    rolePermissions: [canRemoveMembers],
    body,
  }), {
    code: 403,
    writes: [],
  });
  assert.deepEqual(await run('assignRoleBatch', {
    actors,
    targetPermissions: [canRemoveMembers],
    body,
  }), {
    code: 403,
    writes: [],
  });
  assert.deepEqual(await run('removeRole', {
    actors,
    rolePermissions: [canRemoveMembers],
  }), {
    code: 403,
    writes: [],
  });

  const assigned = await run('assignRoleBatch', {
    actors,
    body,
  });

  const removed = await run('removeRole', { actors });

  assert.equal(assigned.code, 200);
  assert.equal(removed.code, 200);
  assert.equal(assigned.writes[0].where.clanId, clanId);
  assert.equal(removed.writes[0].where.clanId, clanId);
});

test('the current master cannot be removed through member removal', async () => {
  assert.deepEqual(await run('remove', {
    actors: [member([canRemoveMembers])],
    params: { brute: 'Master' },
  }), {
    code: 403,
    writes: [],
  });
});
