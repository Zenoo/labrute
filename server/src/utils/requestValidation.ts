export class BadRequestError extends Error {}

export class RecentSignInRequiredError extends Error {}

export const pageOffset = (value: unknown, pageSize: number, firstPage = 1) => {
  if (typeof value !== 'string' || !value || /\D/.test(value)) {
    return undefined;
  }

  const page = Number(value);
  const offset = (page - firstPage) * pageSize;

  // Keep the offset in the signed 32-bit range used by Prisma.
  return Number.isSafeInteger(page) && page >= firstPage && offset < 2 ** 31 ? offset : undefined;
};
