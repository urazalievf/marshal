import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { navigate, usePath } from '@/lib/router';
import { Count } from '@/components/common';

// A page's tabs, like a browser's: each is its own page with its own address (/money, /money/budgets), so a link or
// the back button lands on the same tab. The first tab is the page's own address.
export type TabDef = { id: string; label: string; icon?: LucideIcon; count?: number; signal?: boolean };

export function useTab(base: string, tabs: TabDef[]) {
  const path = usePath();
  const rest = path.startsWith(base) ? path.slice(base.length).replace(/^\//, '').split('/')[0] : '';
  return tabs.find((t) => t.id === rest)?.id ?? tabs[0]?.id ?? '';
}

// The strip is a shade off the page; the open tab is the page's own color and flows into it, with curved feet.
const STRIP = 'bg-[color-mix(in_oklab,var(--background),black_6%)] dark:bg-[color-mix(in_oklab,var(--background),white_6%)]';
const FOOT = 'pointer-events-none absolute bottom-0 size-2.5';

export function PageTabs({ base, tabs, active, title, width = 'max-w-[1200px]' }: { base: string; tabs: TabDef[]; active: string; title?: string; width?: string }) {
  const at = tabs.findIndex((t) => t.id === active);
  const open = React.useRef<HTMLAnchorElement>(null);
  React.useEffect(() => { open.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  React.useEffect(() => {
    const t = tabs[at];
    document.title = [at > 0 ? t?.label : null, title, 'Marshal'].filter(Boolean).join(' · ');
    return () => { document.title = 'Marshal'; };
  }, [at, title]);
  return (
    <div className={cn('shrink-0', STRIP)}>
      <nav role="tablist" aria-label={title ? `${title} pages` : 'Pages'} className={cn('mx-auto [scrollbar-width:none] flex items-end overflow-x-auto px-3 pt-2 md:px-6', width)}>
        {tabs.map((t, i) => {
          const on = i === at;
          const href = i === 0 ? base : `${base}/${t.id}`;
          const Icon = t.icon;
          // A thin line between two closed tabs, as in a browser; none beside the open one.
          const line = i < tabs.length - 1 && !on && i + 1 !== at;
          return (
            <a key={t.id} ref={on ? open : undefined} href={href} role="tab" aria-selected={on}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(href); }}
              className={cn('group relative flex h-9 shrink-0 items-center gap-2 rounded-t-[10px] px-3.5 text-[13px] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset md:min-w-[118px]',
                on ? 'z-10 bg-background font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground')}>
              {on ? (
                <>
                  <span aria-hidden="true" className={cn(FOOT, '-left-2.5 bg-[radial-gradient(circle_at_0_0,transparent_10px,var(--background)_10.5px)]')} />
                  <span aria-hidden="true" className={cn(FOOT, '-right-2.5 bg-[radial-gradient(circle_at_100%_0,transparent_10px,var(--background)_10.5px)]')} />
                </>
              ) : <span aria-hidden="true" className="absolute inset-x-1 top-0.5 bottom-1 rounded-[8px] transition-colors group-hover:bg-foreground/[0.06]" />}
              {line && <span aria-hidden="true" className="absolute top-2.5 right-0 bottom-3 w-px bg-foreground/15" />}
              {Icon && <Icon className={cn('relative size-[15px] shrink-0', on ? 'text-primary' : 'opacity-80')} />}
              <span className="relative">{t.label}</span>
              {t.count ? <span className="relative"><Count n={t.count} tone={t.signal ? 'signal' : undefined} /></span> : null}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

// Each tab's page, kept once opened: going back to a tab finds it as you left it (scroll, filters, search), like a
// browser tab. Pages are drawn only after their first visit.
export function TabPages({ active, pages, width = 'max-w-[1200px]' }: { active: string; pages: Record<string, (() => React.ReactNode) | null | undefined>; width?: string }) {
  const [seen, setSeen] = React.useState<string[]>([active]);
  if (!seen.includes(active)) setSeen([...seen, active]);
  return (
    <>
      {seen.filter((id) => pages[id]).map((id) => (
        <div key={id} role="tabpanel" hidden={id !== active} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
          <div className={cn('mx-auto px-4 pt-5 pb-12 md:px-8 md:pt-6', width)}>{pages[id]!()}</div>
        </div>
      ))}
    </>
  );
}
