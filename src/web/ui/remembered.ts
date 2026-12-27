import { useState } from 'react';

/** A small preference kept in this browser. */
export function useRemembered<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(`hic:${key}`);
      return saved === null ? initial : (JSON.parse(saved) as T);
    } catch {
      return initial;
    }
  });
  return [
    value,
    (v) => {
      setValue(v);
      try {
        localStorage.setItem(`hic:${key}`, JSON.stringify(v));
      } catch {
        // Private browsing can refuse storage; the choice then lasts until the page closes.
      }
    },
  ];
}
