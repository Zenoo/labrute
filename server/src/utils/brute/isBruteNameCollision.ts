import { Prisma } from '@labrute/prisma';

export const isBruteNameCollision = (error: unknown) => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;

  return Array.isArray(target)
    ? target.length === 1 && target[0] === 'nameLower'
    : target === 'Brute_active_nameLower_key';
};
