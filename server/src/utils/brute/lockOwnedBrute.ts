import type { Prisma } from '@labrute/prisma';

export const lockOwnedBrute = async (
  tx: Prisma.TransactionClient,
  userId: string,
  name?: string,
) => {
  if (!name) {
    return undefined;
  }

  const [brute] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Brute"
    WHERE "userId" = ${userId}::uuid AND "nameLower" = ${name.toLowerCase()} AND "deletedAt" IS NULL
    FOR NO KEY UPDATE
  `;

  return brute?.id;
};
