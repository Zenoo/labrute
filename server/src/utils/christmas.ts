// A preview shares one season across local accounts without consuming December's claims.
const previewYear = -Math.floor(Date.now() / 1000);

export const getChristmasYear = (date: Date, env = process.env) => {
  if (env.NODE_ENV === 'development' && env.VITE_CHRISTMAS_PREVIEW === '1') {
    const database = new URL(env.DATABASE_URL ?? 'file:///');

    if (['postgres:', 'postgresql:'].includes(database.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(database.hostname)) {
      return previewYear;
    }
  }

  return date.getUTCMonth() === 11 && date.getUTCDate() === 25
    ? date.getUTCFullYear()
    : null;
};
