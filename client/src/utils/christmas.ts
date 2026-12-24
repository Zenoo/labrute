const preview = import.meta.env.DEV && import.meta.env.VITE_CHRISTMAS_PREVIEW === '1';

export const isChristmas = (date = new Date()) => preview
  || (date.getUTCMonth() === 11 && date.getUTCDate() === 25);
