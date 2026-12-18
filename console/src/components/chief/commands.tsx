import * as React from 'react';
import { Search, Slash } from 'lucide-react';
import { chiefApi, type Command } from '@/lib/chief';
import { cn } from '@/lib/utils';

// The chief's slash commands, fetched once when first wanted.
let cached: Command[] | null = null;
export function useCommands(want: boolean) {
  const [list, setList] = React.useState<Command[] | null>(cached);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    if (!want || cached) return;
    let live = true;
    chiefApi.commands().then((r) => { cached = r.list; if (live) setList(r.list); }, (e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [want]);
  return { list, error };
}

// Names that start with what he typed first, then names that hold it, then descriptions that do.
export function filterCommands(list: Command[], q: string) {
  const t = q.toLowerCase();
  if (!t) return list;
  const rank = (c: Command) => {
    const n = c.name.toLowerCase();
    const short = n.includes(':') ? n.slice(n.indexOf(':') + 1) : n;
    if (n.startsWith(t) || short.startsWith(t)) return 0;
    if (n.includes(t)) return 1;
    if (c.description.toLowerCase().includes(t)) return 2;
    return 9;
  };
  return list.map((c) => [rank(c), c] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

// The list itself: grouped while unfiltered, one row per command with its line, the highlighted one kept in view.
export function CommandList({ items, active, onPick, onHover, grouped, empty }: {
  items: Command[]; active: number; onPick: (c: Command) => void; onHover: (i: number) => void; grouped: boolean; empty: React.ReactNode;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    box.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  if (!items.length) return <div className="px-3 py-3 text-[12.5px] text-muted-foreground">{empty}</div>;
  let group = '';
  return (
    <div ref={box} role="listbox" className="scrollbar-thin max-h-[min(320px,45dvh)] overflow-y-auto py-1">
      {items.map((c, i) => {
        const head = grouped && c.group !== group ? (group = c.group) : null;
        return (
          <React.Fragment key={c.name}>
            {head && <div className="px-3 pt-2 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{head}</div>}
            <button type="button" role="option" aria-selected={i === active} data-i={i}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)} onMouseMove={() => onHover(i)}
              className={cn('flex w-full items-baseline gap-3 px-3 py-1.5 text-left', i === active ? 'bg-accent' : '')}>
              <span className="shrink-0 font-mono text-[12.5px] text-foreground">/{c.name}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{c.description}</span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

// The toolbar's list: a search box over the same rows.
export function CommandPicker({ onPick }: { onPick: (c: Command) => void }) {
  const { list, error } = useCommands(true);
  const [q, setQ] = React.useState('');
  const [active, setActive] = React.useState(0);
  const items = filterCommands(list || [], q.replace(/^\//, ''));
  React.useEffect(() => setActive(0), [q]);
  return (
    <div className="w-[min(420px,calc(100vw-24px))]">
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-3.5 text-muted-foreground" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Skills and commands"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            if (e.key === 'Enter' && items[active]) { e.preventDefault(); onPick(items[active]); }
          }}
          className="h-9 w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground" />
      </div>
      <CommandList items={items} active={active} onPick={onPick} onHover={setActive} grouped={!q}
        empty={error || (list ? 'Nothing by that name' : 'Loading…')} />
      <div className="flex items-center gap-1.5 border-t px-3 py-2 text-[11px] text-muted-foreground">
        <Slash className="size-3" /> Type / at the start of a message for the same list
      </div>
    </div>
  );
}
