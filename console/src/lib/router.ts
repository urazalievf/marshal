import { useSyncExternalStore } from 'react';

const EVENT = 'marshal:navigate';
const subscribe = (cb: () => void) => {
  window.addEventListener('popstate', cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener(EVENT, cb);
  };
};

export const usePath = () => useSyncExternalStore(subscribe, () => window.location.pathname);

export function navigate(path: string, { replace = false } = {}) {
  if (path === window.location.pathname) return;
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
  window.dispatchEvent(new Event(EVENT));
}

// Old addresses that moved into a page's tabs.
const MOVED: Record<string, string> = { '/priorities': '/work/priorities' };
export const movedTo = (path: string) => MOVED[path.replace(/\/$/, '')];
