import * as React from 'react';
import {
  ArrowLeftRight, Banknote, CarFront, CircleDashed, Clapperboard, Coffee, GraduationCap, Gift, HeartPulse, House, Landmark, Plane, Receipt,
  Repeat, ShoppingBag, ShoppingBasket, Sparkles, TrainFront, UtensilsCrossed, Zap, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { MoneyCategory, MoneyKind } from '@/lib/api';

// Shared by the Money tabs: how money is written, each category's icon and color, and an account's mark.

export const usd = (n: number | null | undefined, cents = false) => (n === null || n === undefined || !Number.isFinite(n) ? 'n/a'
  : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 }));

// A transaction: money out as a plain amount, money in with a plus, in green, as banking apps write it.
export function TxnAmount({ amount, className }: { amount: number; className?: string }) {
  const inflow = amount > 0;
  return <span className={cn('amount tabular-nums', inflow ? 'text-ok' : 'text-foreground', className)}>{inflow ? '+' : ''}{usd(Math.abs(amount), true)}</span>;
}

export const dayLabel = (d: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) =>
  (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts }) : '');
export const monthLabel = (m: string, opts: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
};
export const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
export function ago(iso: string | null | undefined) {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86_400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

const META: Record<string, { icon: LucideIcon; hue: number }> = {
  groceries: { icon: ShoppingBasket, hue: 128 }, restaurants: { icon: UtensilsCrossed, hue: 22 }, coffee: { icon: Coffee, hue: 32 },
  shopping: { icon: ShoppingBag, hue: 300 }, travel: { icon: Plane, hue: 198 }, transport: { icon: TrainFront, hue: 222 }, car: { icon: CarFront, hue: 240 },
  housing: { icon: House, hue: 262 }, utilities: { icon: Zap, hue: 46 }, subscriptions: { icon: Repeat, hue: 282 },
  entertainment: { icon: Clapperboard, hue: 338 }, health: { icon: HeartPulse, hue: 0 }, personal: { icon: Sparkles, hue: 318 },
  education: { icon: GraduationCap, hue: 188 }, gifts: { icon: Gift, hue: 350 }, fees: { icon: Receipt, hue: 12 }, taxes: { icon: Landmark, hue: 228 },
  other: { icon: CircleDashed, hue: 215 }, income: { icon: Banknote, hue: 150 }, transfer: { icon: ArrowLeftRight, hue: 210 },
};
export const categoryHue = (id: string) => META[id]?.hue ?? 215;

export function CategoryIcon({ id, size = 30, className }: { id: string; size?: number; className?: string }) {
  const m = META[id] ?? META.other;
  const Icon = m.icon;
  return (
    <span aria-hidden="true" className={cn('pmark inline-grid shrink-0 place-items-center rounded-full', className)}
      style={{ ['--h' as string]: m.hue, width: size, height: size }}>
      <Icon style={{ width: Math.round(size * 0.5), height: Math.round(size * 0.5) }} strokeWidth={2} />
    </span>
  );
}

export const labelOf = (cats: MoneyCategory[] | undefined, id: string) => cats?.find((c) => c.id === id)?.label ?? (id ? id[0].toUpperCase() + id.slice(1) : 'Other');

export const KIND_LABEL: Record<MoneyKind, string> = { cash: 'Checking and savings', credit: 'Credit cards', investment: 'Investments', loan: 'Loans', other: 'Other' };
export const KIND_ORDER: MoneyKind[] = ['cash', 'credit', 'investment', 'loan', 'other'];

// Where a number came from, named the way the person knows it.
export const SOURCE_LABEL: Record<string, string> = {
  claude: 'Claude app', copilot: 'Copilot', csv: 'File', 'file:monarch': 'Monarch file', 'file:ynab': 'YNAB file', 'file:mint': 'Mint file',
  'file:copilot': 'Copilot file', 'file:chase': 'Chase file', 'file:capitalone': 'Capital One file', 'file:amex': 'Amex file', 'file:ofx': 'OFX file',
  'file:balances': 'Balances file', 'file:csv': 'Spreadsheet',
};
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? (s.startsWith('file') ? 'File' : s);
export const isFile = (s: string) => s.startsWith('file:');

// An account's mark: the institution's initials on a tint of its own.
export function InstitutionMark({ name, size = 30 }: { name: string; size?: number }) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const text = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span aria-hidden="true" className="pmark inline-grid shrink-0 place-items-center rounded-[8px] font-semibold"
      style={{ ['--h' as string]: [212, 160, 262, 28, 340, 190, 45, 128][h % 8], width: size, height: size, fontSize: Math.round(size * 0.38) }}>
      {text.toUpperCase()}
    </span>
  );
}

// A thin bar against a whole, with an optional marker where the pace says spending should be by today.
export function Meter({ value, of, marker, tone = 'primary', className }: { value: number; of: number; marker?: number | null; tone?: 'primary' | 'warn' | 'bad' | 'ok' | 'muted'; className?: string }) {
  const pct = of > 0 ? Math.min(100, (value / of) * 100) : 0;
  const color = { primary: 'bg-primary', warn: 'bg-signal', bad: 'bg-destructive', ok: 'bg-ok', muted: 'bg-muted-foreground/30' }[tone];
  return (
    <div className={cn('relative h-2 overflow-hidden rounded-full bg-muted', className)}>
      <div className={cn('h-full rounded-full transition-[width] duration-500', color)} style={{ width: `${pct}%` }} />
      {marker != null && of > 0 && <span className="absolute inset-y-0 w-0.5 rounded-full bg-foreground/50" style={{ left: `${Math.min(100, (marker / of) * 100)}%` }} />}
    </div>
  );
}

export function StatCard({ label, value, note, className, children }: { label: string; value: React.ReactNode; note?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <section className={cn('surface px-5 py-4', className)}>
      <div className="text-[12px] font-medium text-muted-foreground">{label}</div>
      <div className="amount mt-1 text-[28px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      {note && <div className="mt-1 text-[12px] text-muted-foreground">{note}</div>}
      {children}
    </section>
  );
}
