import { join } from 'node:path';
import { paths } from './paths.mjs';
import { readJson, updateJson } from './store.mjs';

// The numbers in `marshal status` and `marshal life`. One keeps its number as long as it is on the list, and a freed number is not
// given away until 99 is reached, so "2" typed a minute later still means the thing that was 2.

const file = () => join(paths().home, 'numbers.json');
const LAST = 99;

export function numbered(list, keys) {
  const all = updateJson(file(), {}, (n) => {
    const was = n[list] || { next: 1, keys: {} };
    const kept = Object.fromEntries(keys.filter((k) => was.keys[k]).map((k) => [k, was.keys[k]]));
    const used = new Set(Object.values(kept));
    let { next } = was;
    for (const k of keys) {
      if (kept[k]) continue;
      if (next > LAST) next = 1;
      while (used.has(next)) next += 1;
      kept[k] = next;
      used.add(next);
      next += 1;
    }
    return { ...n, [list]: { next, keys: kept } };
  });
  return all[list].keys;
}

export const byNumber = (list, n) => Object.entries(readJson(file(), {})[list]?.keys || {}).find(([, v]) => v === Number(n))?.[0];
