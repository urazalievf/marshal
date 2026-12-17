import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CornerDownLeft, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

// ⌘K: jump to any page or run one of the everyday actions without hunting for it. On a phone, "More" opens it.

export type Command = {
  id: string;
  label: string;
  group: string;
  icon?: React.ComponentType<{ className?: string }>;
  hint?: string;
  badge?: number;
  run: () => void;
};

export function useCommandKey(toggle: () => void) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);
}

export function CommandPalette({ open, onOpenChange, commands }: { open: boolean; onOpenChange: (o: boolean) => void; commands: Command[] }) {
  const [q, setQ] = React.useState('');
  const [at, setAt] = React.useState(0);
  const list = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (open) { setQ(''); setAt(0); } }, [open]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter((c) => words.every((w) => `${c.label} ${c.group} ${c.hint || ''}`.toLowerCase().includes(w)));
  const pick = Math.min(at, Math.max(0, shown.length - 1));
  React.useEffect(() => {
    list.current?.querySelector(`[data-i="${pick}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [pick]);
  const run = (c: Command | undefined) => {
    if (!c) return;
    onOpenChange(false);
    c.run();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((pick + 1) % Math.max(1, shown.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((pick - 1 + shown.length) % Math.max(1, shown.length)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[pick]); }
  };
  let last = '';
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#0b1220]/35 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          onKeyDown={onKey}
          onOpenAutoFocus={(e) => { if (!window.matchMedia('(min-width: 768px)').matches) e.preventDefault(); }}
          className="fixed inset-x-3 top-3 z-50 flex max-h-[min(560px,calc(100dvh-24px))] flex-col overflow-hidden rounded-xl border bg-popover shadow-[0_24px_60px_-12px_rgb(11_18_32/0.35)] outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 md:inset-x-auto md:top-[14vh] md:left-1/2 md:w-[560px] md:-translate-x-1/2"
        >
          <Dialog.Title className="sr-only">Go to</Dialog.Title>
          <Dialog.Description className="sr-only">Type to find a page or an action, then press Enter.</Dialog.Description>
          <div className="flex items-center gap-2.5 border-b px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Go to a page or do something"
              aria-label="Go to a page or do something"
              className="h-12 min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-muted-foreground/80" />
            <kbd className="hidden rounded border px-1.5 text-[11px] text-muted-foreground md:inline">esc</kbd>
          </div>
          <div ref={list} className="scrollbar-thin overflow-y-auto p-1.5" role="listbox" aria-label="Results">
            {shown.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">Nothing matches “{q}”.</p>}
            {shown.map((c, i) => {
              const head = c.group !== last ? c.group : null;
              last = c.group;
              const Icon = c.icon;
              return (
                <React.Fragment key={c.id}>
                  {head && <div className="px-2.5 pt-2.5 pb-1 text-[11.5px] font-medium text-muted-foreground">{head}</div>}
                  <button data-i={i} role="option" aria-selected={i === pick} onMouseMove={() => setAt(i)} onClick={() => run(c)}
                    className={cn('flex h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13.5px] md:h-9',
                      i === pick ? 'bg-accent text-foreground' : 'text-foreground/90')}>
                    {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" />}
                    <span className="min-w-0 flex-1 truncate">{c.label}</span>
                    {c.hint && <span className="truncate text-[12px] text-muted-foreground">{c.hint}</span>}
                    {c.badge ? <span className="rounded-full bg-warn/15 px-1.5 text-[11px] font-medium text-warn">{c.badge}</span> : null}
                    {i === pick && <CornerDownLeft className="hidden size-3.5 text-muted-foreground md:block" />}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
