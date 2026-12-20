import { Prisma } from '@labrute/prisma';
import { type LockedModels, selectLockedRows } from './selectLockedRows.js';

type ExtraField<Model extends keyof LockedModels> = Exclude<keyof LockedModels[Model] & string, 'id'>;

const byId = <Model extends 'User' | 'Clan' | 'ClanThread' | 'ClanWar' | 'Fight'>(
  model: Model,
  filter: Prisma.Sql = Prisma.empty,
  options: { forUpdate?: boolean } = {},
) => async <Field extends ExtraField<Model> = never>(
    tx: Prisma.TransactionClient,
    id: string,
    fields: readonly Field[] = [],
  ) => {
    const [row] = await selectLockedRows(
      tx, model, fields, Prisma.sql`id = ${id}::uuid ${filter}`, options,
    );

    return row;
  };

const activeOwnedBrutes = (userId: string) => Prisma.sql`
  "userId" = ${userId}::uuid AND "deletedAt" IS NULL
`;

/** Call inside a transaction. Every selected row includes its ID. */
export const lock = {
  User: byId('User'),
  Fight: byId('Fight'),
  ClanThread: byId('ClanThread'),
  ClanWar: byId('ClanWar'),
  // Clan membership and role changes serialize against an active clan.
  Clan: byId('Clan', Prisma.sql`AND "deletedAt" IS NULL`, { forUpdate: true }),

  // Order accounts consistently when an operation locks more than one.
  Users: <Field extends ExtraField<'User'> = never>(
    tx: Prisma.TransactionClient,
    ids: readonly [string, ...string[]],
    fields: readonly Field[] = [],
  ) => selectLockedRows(tx, 'User', fields, Prisma.sql`
    id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
  `, { orderById: true }),

  OwnedBrute: async <Field extends ExtraField<'Brute'> = never>(
    tx: Prisma.TransactionClient,
    userId: string,
    name: string | undefined,
    fields: readonly Field[] = [],
  ) => {
    if (!name) {
      return undefined;
    }

    const [brute] = await selectLockedRows(tx, 'Brute', fields, Prisma.sql`
      ${activeOwnedBrutes(userId)} AND "nameLower" = ${name.toLowerCase()}
    `);

    return brute;
  },

  OwnedBrutes: <Field extends ExtraField<'Brute'> = never>(
    tx: Prisma.TransactionClient,
    userId: string,
    fields: readonly Field[] = [],
  ) => selectLockedRows(tx, 'Brute', fields, activeOwnedBrutes(userId), { orderById: true }),
};
