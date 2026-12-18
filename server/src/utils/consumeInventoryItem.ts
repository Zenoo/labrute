import type { InventoryItemType, Prisma } from '@labrute/prisma';

export const consumeInventoryItem = async (
  tx: Prisma.TransactionClient,
  where: ({ bruteId: string } | { userId: string }) & { type: InventoryItemType },
) => {
  const { count } = await tx.inventoryItem.updateMany({
    where: {
      ...where,
      count: { gt: 0 },
    },
    data: { count: { decrement: 1 } },
  });

  return count > 0;
};
