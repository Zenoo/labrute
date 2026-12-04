/**
 * Case-insensitive literal equality
 * @param value value to search
 * @returns Prisma filter object
 */
export const ilike = (value?: string) => ({
  equals: value?.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive',
} as const);
