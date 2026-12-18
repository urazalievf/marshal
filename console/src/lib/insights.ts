import { usePoll, zone } from '@/lib/api';

// What /api/insights gives the map and the graphs. A part is missing when it is not shared with this person.
export type DayRow = { day: string } & Record<string, number | null>;
export type Point = { day: string; value: number | null };
export type NodeState = 'running' | 'idle' | 'off' | 'parked' | 'warn';
export type OrgNode = {
  id: string; label: string; sub?: string; model?: string | null; state: NodeState; href?: string;
  last?: string | null; next?: string | null; week?: number; flags?: string[];
  running?: { kind: string; model: string; minutes: number; what: string }[];
  prs?: { review: number; fix: number; merge: number; red: number };
};
export type FlowItem = { project: string; number?: number; title: string; url: string | null; red?: boolean; reason?: string | null };
export type FlowStep = { id: string; label: string; count: number; red?: number; items: FlowItem[] };
export type ProjectStat = { id: string; name: string; perWeek: number[]; merged30: number; hoursToMerge: number | null; rounds: number | null;
  ci: { github: number; here: number; none: number }; open: number };
export type Insights = {
  org?: { you: string; chief: OrgNode; branches: { id: string; label: string; nodes: OrgNode[] }[] };
  flow?: FlowStep[];
  projects?: ProjectStat[];
  budget?: { runs: DayRow[]; tokens: DayRow[]; ci: Point[]; ciFree: number;
    // Other companies' models: tokens per day (input and output, in thousands), and cost where the provider reports it.
    providers?: { tokens: DayRow[]; cost: Record<string, number>; calls: Record<string, number> } };
  life?: DayRow[];
  money?: { netWorth: Point[]; spent: Point[] };
};

export const useInsights = () => usePoll<Insights>('/api/insights', 30_000);

// "2026-12-17" as "Dec 17".
export const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone() }).format(d);
const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: zone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const twelve = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

// A slot ("2026-12-17 17:30", his time) or an instant, said the way he would: "today 5:30 PM", "tomorrow 6:30 AM",
// "Mon 9:00 AM", "Dec 24 9:00 AM".
export function whenLabel(s?: string | null): string | null {
  if (!s) return null;
  let d: string;
  let t: string;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) [d, t] = s.split(' ');
  else {
    const at = new Date(s);
    if (Number.isNaN(+at)) return null;
    [d, t] = [ymd(at), hm(at)];
  }
  const today = ymd(new Date());
  const diff = Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  const name = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday'
    : Math.abs(diff) < 7 ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) : dayLabel(d);
  return `${name} ${twelve(t)}`;
}
