const ALERT_WINDOW_MS = 60_000;

/** Dropping an alert leaves request handling and enforcement unaffected. */
export const createAlertLimiter = (maxPerMinute: number, maxPending: number) => {
  const recent = new Map<string, number>();
  let pending = 0;

  return (key: string) => {
    if (pending >= maxPending) {
      return undefined;
    }

    const now = Date.now();

    for (const [previous, expires] of recent) {
      if (expires > now) {
        break;
      }

      recent.delete(previous);
    }

    if (recent.size >= maxPerMinute || recent.has(key)) {
      return undefined;
    }

    recent.set(key, now + ALERT_WINDOW_MS);
    pending++;

    return () => {
      pending--;
    };
  };
};
