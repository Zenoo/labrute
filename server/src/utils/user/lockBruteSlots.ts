import { Prisma } from '@labrute/prisma';

// Keep the capacity check and ownership write under the same account lock.
// Order multiple accounts consistently when transferring between them.
export const lockBruteSlots = (tx: Prisma.TransactionClient, ...userIds: string[]) => (
  tx.$queryRaw`
    SELECT id FROM "User"
    WHERE id IN (${Prisma.join(userIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id
    FOR NO KEY UPDATE
  `
);
