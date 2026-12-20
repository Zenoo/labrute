export const entries = <K extends string, V>(obj: Partial<Record<K, V>>): [K, V][] => {
  const keys = Object.keys(obj) as K[];
  const result: [K, V][] = [];

  for (const key of keys) {
    const value = obj[key];

    if (value !== undefined) {
      result.push([key, value]);
    }
  }

  return result;
};

export const keys = <K extends string, V>(
  obj: Partial<Record<K, V>>,
): K[] => Object.keys(obj) as K[];

export const pickFields = <T, K extends keyof T>(source: T, fields: readonly K[]): Pick<T, K> => (
  Object.fromEntries(fields.map((field) => [field, source[field]])) as Pick<T, K>
);
