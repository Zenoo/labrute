import type { PrismaClient } from '@labrute/prisma';
import Cryptr from 'cryptr';
import { legacyConfigKey, requireProductionSecret } from '../configOverrides.js';

export const migrateConfigEncryption = (
  prisma: PrismaClient,
  newSecret: string | undefined,
) => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`LOCK TABLE "Config" IN SHARE ROW EXCLUSIVE MODE`;

  // Another instance may have finished the migration while we waited for the lock.
  const legacy = await tx.config.findUnique({ where: { key: legacyConfigKey } });

  if (!legacy) {
    return;
  }

  const oldCipher = new Cryptr(legacy.value);
  const newCipher = new Cryptr(requireProductionSecret(legacyConfigKey, newSecret, legacy.value));

  const rows = await tx.config.findMany({
    where: { key: { not: legacyConfigKey } },
    orderBy: { key: 'asc' },
  });

  for (const { key, value } of rows) {
    let plaintext;

    try {
      plaintext = oldCipher.decrypt(value);
    } catch {
      throw new Error(`Cannot migrate unreadable config override: ${key}`);
    }

    await tx.config.update({
      where: { key },
      data: { value: newCipher.encrypt(plaintext) },
    });
  }

  await tx.config.delete({ where: { key: legacyConfigKey } });

}, { timeout: 60000 });
