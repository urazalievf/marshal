// Local-day helpers in the owner's time zone: MARSHAL_TZ, then Settings > General, then this Mac's own zone.
import { paths } from './paths.mjs';
import { readJson } from './store.mjs';

export const DAY = 86_400_000;
export const tz = () => process.env.MARSHAL_TZ || readJson(paths().config, {}).timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
// The zone's short name the way people say it: CT, ET, PT and MT for the US zones, else what Intl gives (GMT+1, CET).
export const zoneLabel = (d = new Date()) => {
  const n = new Intl.DateTimeFormat('en-US', { timeZone: tz(), timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value || '';
  return /^[ECMP][SD]T$/.test(n) ? `${n[0]}T` : n;
};
export const day = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(d);
export const clock = (d = new Date()) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
export const weekday = (d = new Date()) =>
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: tz(), weekday: 'short' }).format(d));
export const pretty = (d) => new Intl.DateTimeFormat('en-US', { timeZone: tz(), weekday: 'short', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit' }).format(new Date(d));
export const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// A real calendar date (2026-02-30 is not one), or null.
export function realDay(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v ? v : null;
}

// The instant a local wall-clock time happens, across daylight saving changes.
export function instant(ymd, hm) {
  const want = Date.parse(`${ymd}T${hm}:00Z`);
  let t = want;
  for (let i = 0; i < 3; i += 1) {
    const d = new Date(t);
    t += want - Date.parse(`${day(d)}T${clock(d)}:00Z`);
  }
  return new Date(t);
}
export const isoSeconds = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');
