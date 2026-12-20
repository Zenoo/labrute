import {
  type Brute, type Clan, type ClanThread, type ClanWar, DestinyChoiceSide,
  type Fight, Prisma, type User,
} from '@labrute/prisma';
import { traced } from './trace.js';

export type LockedModels = {
  Brute: Brute;
  Clan: Clan;
  ClanThread: ClanThread;
  ClanWar: ClanWar;
  Fight: Fight;
  User: User;
};

const arrayFields: Partial<Record<keyof LockedModels, ReadonlySet<string>>> = {
  Brute: new Set<keyof Brute>([
    'destinyPath',
    'previousDestinyPath',
    'pets',
    'skills',
    'weapons',
    'ascendedPets',
    'ascendedSkills',
    'ascendedWeapons',
  ]),
  Fight: new Set<keyof Fight>(['modifiers']),
  User: new Set<keyof User>(['ips', 'fingerprints', 'browserIds']),
};

const identifier = (name: string) => Prisma.raw(`"${name.replace(/"/g, '""')}"`);

// Related rows need a separate statement so they use the snapshot taken after any lock wait.
export const selectLockedRows = <
  Model extends keyof LockedModels, Field extends keyof LockedModels[Model] & string,
>(
    tx: Prisma.TransactionClient,
    model: Model,
    fields: readonly Field[],
    where: Prisma.Sql,
    options: { forUpdate?: boolean; orderById?: boolean } = {},
  ) => {
  const columns = ['id', ...fields].map((field) => {
    const column = identifier(field);

    if (!arrayFields[model]?.has(field)) {
      return column;
    }

    // Match Prisma's empty-list behavior for NULL arrays and decode enum arrays as text.
    const values = Prisma.sql`COALESCE(${column}::text[], ARRAY[]::text[])`;

    // PostgreSQL stores the mapped destiny side labels as 0 and 1.
    if (model === 'Brute' && (field === 'destinyPath' || field === 'previousDestinyPath')) {
      return Prisma.sql`
        array_replace(array_replace(${values}, '0', ${DestinyChoiceSide.LEFT}), '1', ${DestinyChoiceSide.RIGHT})
        AS ${column}
      `;
    }

    return Prisma.sql`${values} AS ${column}`;
  });

  const order = options.orderById ? Prisma.sql`ORDER BY id` : Prisma.empty;
  const lock = options.forUpdate ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR NO KEY UPDATE`;

  return traced(`lock.${model}`, () => tx.$queryRaw<Pick<LockedModels[Model], 'id' | Field>[]>`
    SELECT ${Prisma.join(columns)}
    FROM ${identifier(model)}
    WHERE ${where}
    ${order}
    ${lock}
  `);
};
