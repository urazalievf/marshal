import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { isHttp } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { modelColor, modelId, modelLabel } from '@/lib/models';

export type Tone = 'neutral' | 'primary' | 'ok' | 'warn' | 'run' | 'bad';

export function Dot({ tone = 'neutral', pulse = false, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  const color = {
    neutral: 'bg-muted-foreground/50', primary: 'bg-primary', ok: 'bg-ok', warn: 'bg-warn', run: 'bg-run', bad: 'bg-destructive',
  }[tone];
  return (
    <span className={cn('relative inline-flex size-2 shrink-0', className)}>
      {pulse && <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-60', color)} />}
      <span className={cn('relative inline-flex size-2 rounded-full', color)} />
    </span>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b bg-background/80 px-4 backdrop-blur-xl md:h-[60px] md:px-7">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="text-[16px] font-semibold tracking-[-0.015em] md:text-[17px]">{title}</h1>
        {sub && <span className="hidden truncate text-[12.5px] text-muted-foreground sm:inline">{sub}</span>}
      </div>
      <div className="scrollbar-thin flex min-w-0 shrink items-center gap-1.5 overflow-x-auto md:gap-2">{children}</div>
    </header>
  );
}

// A count beside a heading, as a small chip.
export function Count({ n, tone }: { n: number; tone?: 'signal' }) {
  return (
    <span className={cn('inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
      tone === 'signal' && n ? 'bg-signal/15 text-warn' : 'bg-muted text-muted-foreground')}>{n}</span>
  );
}

export function Section({ title, count, action, children, className }: {
  title: string; count?: number; action?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={cn('mb-8', className)}>
      <div className="mb-2.5 flex min-h-7 items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold">
          {title}
          {count !== undefined && <Count n={count} />}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ icon, title, children }: { icon?: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-card/50 px-6 py-10 text-center">
      {icon && <div className="mb-3 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-[18px]">{icon}</div>}
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-sm text-xs text-muted-foreground">{children}</div>}
    </div>
  );
}

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('overflow-hidden surface', className)}>{children}</div>;
}

export function Row({ children, className, onClick }: { children: React.ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={cn('flex min-h-11 items-center gap-3 border-b px-4 py-2 last:border-b-0', onClick && 'cursor-pointer hover:bg-accent/50', className)}
    >
      {children}
    </div>
  );
}

export function ExtLink({ href, children, className }: { href: string | null | undefined; children: React.ReactNode; className?: string }) {
  if (!isHttp(href)) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
      className={cn('hover:text-primary hover:underline underline-offset-2', className)}>
      {children}
    </a>
  );
}

// Short names for the links Marshal shows most: repo#12 for PRs and issues.
export function shortUrl(u: string) {
  const g = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/.exec(u);
  if (g) return `${g[1]}#${g[2]}`;
  const r = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/actions\/runs\//.exec(u);
  if (r) return `${r[1]} CI run`;
  if (/^http:\/\/localhost:4100/.test(u)) return 'console';
  const repo = /^https:\/\/github\.com\/[^/]+\/([^/?#]+)\/?$/.exec(u);
  if (repo) return repo[1];
  const plain = u.replace(/^https?:\/\//, '');
  return plain.length > 48 ? `${plain.slice(0, 47)}…` : plain;
}

// Plain text with its URLs and [words](links) made clickable (reports, waiting items).
export function Linkify({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]\n]*\]\(https?:\/\/[^\s()]+\)|https?:\/\/[^\s)]+)/g);
  const named = (p: string) => /^\[([^\]]*)\]\((https?:[^)]+)\)$/.exec(p);
  return (
    <>
      {parts.map((p, i) =>
        named(p) ? (
          <ExtLink key={i} href={named(p)![2]}>{named(p)![1]}</ExtLink>
        ) : /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer" title={p} className="font-medium whitespace-nowrap text-primary underline-offset-2 hover:underline">
            {shortUrl(p)}
          </a>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-chief">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            isHttp(href) ? (
              <a href={href} target="_blank" rel="noreferrer" title={href}>{String(children) === href ? shortUrl(href) : children}</a>
            ) : <span>{children}</span>,
          img: () => null,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

// The kind of work and the model that does it: a dot in the model's own color, so a row reads at a glance.
export function KindBadge({ kind, model }: { kind: string; model?: string }) {
  return (
    <Badge tone="neutral" className="gap-1.5 bg-card" title={modelId(model) || undefined}>
      {model ? <span className="size-1.5 rounded-full" style={{ background: modelColor(model) }} /> : null}
      {kind}
      {model ? <span className="font-normal opacity-75">{modelLabel(model)}</span> : null}
    </Badge>
  );
}

export async function act<T>(p: Promise<T>, ok?: string | ((r: T) => string), after?: () => void): Promise<T | null> {
  try {
    const r = await p;
    if (ok) toast.success(typeof ok === 'function' ? ok(r) : ok);
    after?.();
    return r;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : String(e));
    after?.();
    return null;
  }
}

export const prLabel = (url: string) => url.replace(/^https:\/\/github\.com\/[^/]+\//, '').replace('/pull/', ' #');

// ---------- areas ----------

// One color per area, the same everywhere: the dot on an item, its group heading, the filter chip.
export const AREA_DOT: Record<string, string> = {
  work: 'bg-sky-500', home: 'bg-emerald-500', money: 'bg-amber-500', calendar: 'bg-violet-500', mail: 'bg-slate-400',
  career: 'bg-cyan-500', health: 'bg-rose-500', coach: 'bg-orange-500', system: 'bg-muted-foreground/50',
};
export const AREA_LABEL: Record<string, string> = {
  work: 'Projects', home: 'Home', money: 'Money', calendar: 'Calendar', mail: 'Mail', career: 'Career', health: 'Health', coach: 'Coach', system: 'Marshal',
};
export const AREA_ORDER = ['work', 'home', 'money', 'calendar', 'mail', 'career', 'health', 'coach', 'system'];

export function Tag({ area, className }: { area: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-[18px] shrink-0 items-center gap-1.5 text-[11.5px] leading-none text-muted-foreground', className)}>
      <span className={cn('size-1.5 rounded-full', AREA_DOT[area] || AREA_DOT.system)} />
      {AREA_LABEL[area] || area}
    </span>
  );
}

// "All", then one chip per area that has something, with its count. Clicking one shows only that area.
export function AreaFilter({ counts, value, onChange }: { counts: Record<string, number>; value: string | null; onChange: (a: string | null) => void }) {
  const areas = AREA_ORDER.filter((a) => counts[a]);
  if (areas.length < 2) return null;
  const total = areas.reduce((n, a) => n + counts[a], 0);
  const chip = (id: string | null, label: string, n: number) => (
    <button key={id ?? 'all'} onClick={() => onChange(id)} aria-pressed={value === id}
      className={cn('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors md:h-7 md:px-2.5',
        value === id ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-muted-foreground hover:text-foreground')}>
      {id && <span className={cn('size-1.5 rounded-full', AREA_DOT[id] || AREA_DOT.system)} />}
      {label}<span className="opacity-70">{n}</span>
    </button>
  );
  return (
    <div className="scrollbar-thin -mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
      {chip(null, 'All', total)}{areas.map((a) => chip(a, AREA_LABEL[a] || a, counts[a]))}
    </div>
  );
}
