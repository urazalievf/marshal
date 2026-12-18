import * as React from 'react';
import { Bot, ChevronRight, FilePen, FilePlus, FileText, FolderSearch, Globe, ListTodo, LoaderCircle, Plug, Search, Sparkles, Terminal, Wrench } from 'lucide-react';
import { chiefApi, type Step, type StepDetail } from '@/lib/chief';
import { cn } from '@/lib/utils';
import { CopyButton } from './markdown';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Bash: Terminal, Read: FileText, Edit: FilePen, MultiEdit: FilePen, NotebookEdit: FilePen, Write: FilePlus, Grep: Search, Glob: FolderSearch,
  WebFetch: Globe, WebSearch: Globe, Agent: Bot, Task: Bot, TodoWrite: ListTodo, Skill: Sparkles,
};
const iconOf = (name: string) => ICONS[name] || (name.startsWith('mcp__') ? Plug : Wrench);

// A file path shows its name first and its folder after it, the way the editor panel does.
function Summary({ name, text }: { name: string; text: string }) {
  if (/^(Read|Edit|MultiEdit|Write|NotebookEdit)$/.test(name) && text.includes('/')) {
    const i = text.lastIndexOf('/');
    return (
      <span className="min-w-0 truncate font-mono text-[11.5px]" title={text}>
        <span className="text-foreground/85">{text.slice(i + 1)}</span>
        <span className="ml-1.5 text-muted-foreground/80">{text.slice(0, i)}</span>
      </span>
    );
  }
  return <span className={cn('min-w-0 truncate text-[12px] text-muted-foreground', name === 'Bash' || name === 'Grep' || name === 'Glob' ? 'font-mono text-[11.5px]' : '')} title={text}>{text}</span>;
}

// Old and new text, with only the changed lines and two lines around them.
function Diff({ before, after }: { before: string; after: string }) {
  const a = before ? before.split('\n') : [];
  const b = after ? after.split('\n') : [];
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let end = 0;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const ctx = 2;
  const rows: { sign: ' ' | '-' | '+'; text: string }[] = [
    ...a.slice(Math.max(0, top - ctx), top).map((text) => ({ sign: ' ' as const, text })),
    ...a.slice(top, a.length - end).map((text) => ({ sign: '-' as const, text })),
    ...b.slice(top, b.length - end).map((text) => ({ sign: '+' as const, text })),
    ...a.slice(a.length - end, Math.min(a.length, a.length - end + ctx)).map((text) => ({ sign: ' ' as const, text })),
  ];
  return (
    <div className="scrollbar-thin max-h-80 overflow-auto font-mono text-[11.5px] leading-[1.55]">
      {rows.map((r, i) => (
        <div key={i} className={cn('flex whitespace-pre', r.sign === '-' && 'bg-destructive/10 text-destructive', r.sign === '+' && 'bg-ok/10 text-ok')}>
          <span className="w-5 shrink-0 text-center opacity-60 select-none">{r.sign}</span>
          <span className="pr-3">{r.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}

function Block({ title, text, tone }: { title: string; text: string; tone?: 'bad' }) {
  return (
    <div className="border-t first:border-t-0">
      <div className="flex h-7 items-center justify-between pr-1 pl-3">
        <span className={cn('text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase', tone === 'bad' && 'text-destructive')}>{title}</span>
        <CopyButton text={text} />
      </div>
      <div className="scrollbar-thin max-h-72 overflow-auto px-3 pb-2.5 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap break-words">{text}</div>
    </div>
  );
}

function Detail({ id, status }: { id: string; status: string }) {
  const [d, setD] = React.useState<StepDetail | null>(null);
  const [err, setErr] = React.useState('');
  // Fetched again once a running step finishes, so its output shows.
  React.useEffect(() => {
    let live = true;
    chiefApi.step(id).then((x) => live && setD(x), (e: Error) => live && setErr(e.message));
    return () => { live = false; };
  }, [id, status]);
  if (err) return <div className="px-3 py-2 text-[12px] text-muted-foreground">{err}</div>;
  if (!d) return <div className="flex items-center gap-2 px-3 py-2 text-[12px] text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" /> Loading</div>;
  return (
    <>
      {d.edits.map((e, i) => (
        <div key={i} className="border-t first:border-t-0">
          <div className="flex h-7 items-center pl-3 font-mono text-[11px] text-muted-foreground">{e.file}</div>
          <Diff before={e.old} after={e.new} />
        </div>
      ))}
      {!d.edits.length && d.input && d.input !== '{}' && <Block title="Input" text={d.input} />}
      {d.output ? <Block title={d.error ? 'Error' : 'Output'} text={d.output} tone={d.error ? 'bad' : undefined} />
        : status === 'running' && <div className="border-t px-3 py-2 text-[12px] text-muted-foreground">Running…</div>}
    </>
  );
}

// One tool call: a dot for how it went, the tool, a short summary. Click to see what went in and what came back.
export function StepRow({ step }: { step: Step }) {
  const [open, setOpen] = React.useState(false);
  const t = step.tool;
  const name = t?.name || 'Tool';
  const Icon = iconOf(name);
  const status = t?.status || 'done';
  return (
    <div className={cn('rounded-lg', open && 'border bg-card shadow-[var(--shadow-card)]')}>
      <button type="button" onClick={() => t && setOpen((o) => !o)} aria-expanded={open}
        className={cn('group flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-[5px] text-left transition-colors hover:bg-accent/70', open && 'rounded-b-none hover:bg-transparent')}>
        <span className={cn('size-1.5 shrink-0 rounded-full', status === 'error' ? 'bg-destructive' : status === 'running' ? 'animate-pulse bg-run' : 'bg-ok')} />
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-[12.5px] font-medium text-foreground/90">{t ? t.label : step.text}</span>
        {t?.summary ? <Summary name={name} text={t.summary} /> : null}
        {t?.diff && (t.diff.add || t.diff.del) ? (
          <span className="shrink-0 font-mono text-[11px] tabular-nums">
            {t.diff.add ? <span className="text-ok">+{t.diff.add}</span> : null}
            {t.diff.del ? <span className="ml-1 text-destructive">−{t.diff.del}</span> : null}
          </span>
        ) : null}
        <span className="flex-1" />
        {t && <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground/60 opacity-0 transition group-hover:opacity-100', open && 'rotate-90 opacity-100')} />}
      </button>
      {open && <div className="overflow-hidden rounded-b-lg border-t bg-raised"><Detail id={step.id} status={status} /></div>}
    </div>
  );
}

// A run of steps between two replies. A long run shows its last few; the rest open with one click.
export function Steps({ list }: { list: Step[] }) {
  const [all, setAll] = React.useState(false);
  const shown = all ? list : list.slice(-4);
  return (
    <div className="space-y-px">
      {list.length > 4 && !all && (
        <button type="button" onClick={() => setAll(true)}
          className="flex items-center gap-2 rounded-lg px-2 py-1 text-[12px] text-muted-foreground hover:bg-accent/70 hover:text-foreground">
          <ChevronRight className="size-3.5" /> {list.length - 4} earlier step{list.length - 4 === 1 ? '' : 's'}
        </button>
      )}
      {shown.map((s) => <StepRow key={s.id} step={s} />)}
    </div>
  );
}
