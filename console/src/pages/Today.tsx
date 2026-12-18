import * as React from 'react';
import { ArrowUpRight, CalendarDays, GitMerge, Inbox, MessageSquare, Play, X } from 'lucide-react';
import { api, needsCount, usePoll, zone, type AgendaEvent, type Life, type State, type Waiting } from '@/lib/api';
import { useInsights } from '@/lib/insights';
import { navigate } from '@/lib/router';
import { canAct, canSee, isOwner, useMe } from '@/lib/me';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { act, AREA_DOT, AREA_LABEL, AREA_ORDER, AreaFilter, Count, Empty, KindBadge, PageHeader, Table } from '@/components/common';
import { Instruments } from '@/components/instruments';
import { ProjectMark } from '@/components/marks';
import { cn } from '@/lib/utils';
import { MergeAll, MergeItem, NeedsItem, RANK } from '@/components/needs';

const today = () => new Date().toLocaleDateString('en-US', { timeZone: zone(), weekday: 'long', month: 'long', day: 'numeric' });
const hour = () => Number(new Date().toLocaleString('en-US', { timeZone: zone(), hour: 'numeric', hour12: false }));
const greeting = () => (hour() < 12 ? 'Good morning' : hour() < 17 ? 'Good afternoon' : 'Good evening');

function Heading({ area, title, count, action }: { area?: string; title?: string; count?: number; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex min-h-8 items-center gap-2">
      {area && <span className={cn('size-2 rounded-full', AREA_DOT[area] || AREA_DOT.system)} />}
      <h2 className="text-[14px] font-semibold tracking-[-0.01em]">{title ?? AREA_LABEL[area || ''] ?? area}</h2>
      {count !== undefined && <Count n={count} />}
      <span className="flex-1" />
      {action}
    </div>
  );
}

const sentence = (parts: string[]) => {
  const s = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '';
  return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : '';
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: zone(), hour: 'numeric', minute: '2-digit' });
// The server's own way of saying when ("Dec 17, 12:54 PM CT"), as a time to sort by. The year is this one, or last
// year's for a December date seen in January.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHOWN = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2}) (AM|PM)/;
function shownAt(s: string) {
  const m = SHOWN.exec(s);
  if (!m) return 0;
  const now = new Date();
  const month = MONTHS.indexOf(m[1]);
  const year = now.getFullYear() - (month > now.getMonth() + 1 ? 1 : 0);
  return new Date(year, month, Number(m[2]), (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0), Number(m[4])).getTime();
}
const clockOf = (s: string) => { const m = SHOWN.exec(s); return m ? `${m[3]}:${m[4]} ${m[5]}` : s; };
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: zone() });

function SideHead({ icon, title, to, label }: { icon: React.ReactNode; title: string; to?: string; label?: string }) {
  return (
    <div className="flex items-center gap-2 px-4 pt-3.5 pb-2">
      <span className="text-muted-foreground [&_svg]:size-3.5">{icon}</span>
      <h3 className="flex-1 text-[13px] font-semibold">{title}</h3>
      {to && (
        <a href={to} onClick={(e) => { e.preventDefault(); navigate(to); }} className="inline-flex items-center gap-0.5 text-[12px] text-muted-foreground hover:text-foreground">
          {label}<ArrowUpRight className="size-3" />
        </a>
      )}
    </div>
  );
}

// What is happening beside the list: the agents at work, the next things on the calendar, what merged lately.
function Side({ state }: { state: State }) {
  const me = useMe();
  const calendar = canSee(me, 'calendar');
  const { data: life } = usePoll<Life>(calendar ? '/api/life' : null, 30_000);
  const work = canSee(me, 'work');
  const name = (id: string) => state.projects.find((p) => p.id === id)?.name || id;
  const now = Date.now();
  const soon: AgendaEvent[] = (life?.agenda ?? []).filter((e) => new Date(e.end).getTime() > now).slice(0, 5);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: zone() });
  const merged = state.pipelines.filter((p) => p.stage === 'merged' && p.mergedAt)
    .map((p) => ({ p, at: shownAt(p.mergedAt!) })).filter((x) => now - x.at < 36 * 3_600_000)
    .sort((a, b) => b.at - a.at).slice(0, 4);
  return (
    <aside className="surface divide-y self-start overflow-hidden">
      {work && (
        <div className="pb-2">
          <SideHead icon={<span className="block size-2 rounded-full bg-run" />} title="Working now" to="/agents" label="Agents" />
          {state.agents.running.length ? state.agents.running.map((a) => (
            <div key={a.id} className="flex items-center gap-2.5 px-4 py-1.5">
              <ProjectMark id={a.project} name={name(a.project)} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium">{name(a.project)}</div>
                <div className="truncate text-[11.5px] text-muted-foreground" title={a.instruction}>{a.instruction}</div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <KindBadge kind={a.kind} model={a.model} />
                <span className={cn('text-[11px] tabular-nums', a.stuck ? 'text-warn' : 'text-muted-foreground')}>{a.minutes} min</span>
              </div>
            </div>
          )) : <p className="px-4 pb-1.5 text-[12.5px] text-muted-foreground">Nothing running. Start today's plan or message the chief.</p>}
        </div>
      )}
      {calendar && (
        <div className="pb-2">
          <SideHead icon={<CalendarDays />} title="Next on the calendar" to="/life" label="Life" />
          {soon.length ? soon.map((e) => (
            <div key={e.id + e.start} className="flex gap-3 px-4 py-1.5 text-[12.5px]">
              <span className="w-[62px] shrink-0 text-muted-foreground tabular-nums">
                {e.allDay ? 'All day' : time(e.start)}
                {dayOf(e.start) !== today && <span className="block text-[11px]">{new Date(e.start).toLocaleDateString('en-US', { timeZone: zone(), weekday: 'short' })}</span>}
              </span>
              <span className="private min-w-0 flex-1">
                <span className="block truncate font-medium">{e.title}</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">{e.calendar}</span>
              </span>
            </div>
          )) : <p className="px-4 pb-1.5 text-[12.5px] text-muted-foreground">{life ? 'Nothing else on the calendar today or tomorrow.' : 'Reading the calendar…'}</p>}
        </div>
      )}
      {work && (
        <div className="pb-2">
          <SideHead icon={<GitMerge />} title="Merged lately" to="/work" label="Plan and PRs" />
          {merged.length ? merged.map(({ p }) => (
            <a key={p.pr} href={p.pr} target="_blank" rel="noreferrer" title={`${name(p.project)} #${p.number}, merged ${p.mergedAt}`} className="flex items-center gap-2.5 px-4 py-1.5 hover:bg-accent/40">
              <ProjectMark id={p.project} name={name(p.project)} size={20} />
              <span className="min-w-0 flex-1 truncate text-[12.5px]">{p.title}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{clockOf(p.mergedAt!)}</span>
            </a>
          )) : <p className="px-4 pb-1.5 text-[12.5px] text-muted-foreground">Nothing merged in the last day and a half.</p>}
        </div>
      )}
    </aside>
  );
}

// The front page: everything that needs someone today, grouped by area, with the plan and the merges first.
export function TodayPage({ state, refresh }: { state: State; refresh: () => void }) {
  const me = useMe();
  const [area, setArea] = React.useState<string | null>(null);
  const [later, setLater] = React.useState(false);
  const show = (a: string) => !area || area === a;
  const merges = state.waiting.filter((w) => w.key.startsWith('merge:'));
  // Merge all never takes a PR that is red on GitHub; that one has its own Merge anyway.
  const green = merges.filter((w) => !w.redCi);
  const rest = state.waiting.filter((w) => !/^(plan|merge):/.test(w.key));
  const now = rest.filter((w) => !w.batch || w.kind === 'question').sort((a, b) => RANK(a) - RANK(b));
  const after = rest.filter((w) => w.batch && w.kind !== 'question');
  const proposed = state.plan?.tasks.filter((t) => t.status === 'proposed') ?? [];
  const work = canAct(me, 'work');
  const locked = (w: Waiting) => Boolean(state.projects.find((p) => p.id === w.project)?.locked);

  const counts: Record<string, number> = {};
  for (const w of now) counts[w.area] = (counts[w.area] || 0) + 1;
  counts.work = (counts.work || 0) + (proposed.length ? 1 : 0) + merges.length;
  const groups = AREA_ORDER.map((a) => ({ a, list: now.filter((w) => w.area === a) })).filter((g) => g.list.length && show(g.a));
  const total = needsCount(state);
  // The planner's questions this person may answer: two or more get one button for all the recommended answers.
  const picks = now.filter((w) => w.key.startsWith('ask:') && canAct(me, w.area));

  const shownLater = after.filter((w) => show(w.area));
  const brief = sentence([
    proposed.length ? `today's plan, ${proposed.length} task${proposed.length === 1 ? '' : 's'}` : '',
    merges.length ? `${merges.length} reviewed PR${merges.length === 1 ? '' : 's'} to merge` : '',
    now.length ? `${now.length} to answer or finish` : '',
  ].filter(Boolean));
  const first = me?.name?.split(' ')[0];
  const insights = useInsights().data;
  const seeWork = canSee(me, 'work');

  return (
    <>
      <PageHeader title="Today" sub={today()}>
        {isOwner(me) && <Button size="sm" variant="secondary" onClick={() => navigate('/chief')}><MessageSquare /> Talk to the chief</Button>}
      </PageHeader>
      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1320px] space-y-6 px-4 pt-6 pb-12 md:px-8 md:pt-8">
          <div>
            <p className="text-[13px] text-muted-foreground">{greeting()}{first ? `, ${first}` : ''}. {today()}.</p>
            <h2 className="mt-1 text-[26px] leading-[1.15] font-semibold tracking-[-0.025em] md:text-[32px]">
              {total ? `${total} ${total === 1 ? 'thing needs' : 'things need'} you` : 'All clear'}
            </h2>
            <p className="mt-1.5 max-w-[64ch] text-[14px] text-muted-foreground">{total ? brief : 'Marshal checks every 5 minutes. New items show up here, grouped by area.'}</p>
          </div>

          <Instruments state={state} insights={insights ?? null} counts={counts} total={total} work={seeWork} />

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-7">

          {(Object.keys(counts).length > 1 || picks.length > 1) && (
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="min-w-0 flex-1"><AreaFilter counts={counts} value={area} onChange={setArea} /></div>
              {picks.length > 1 && (
                <Tip label="Answer each of the planner's questions with the option it recommends">
                  <Button size="sm" variant="secondary" className="self-start" onClick={() => act(api.post('/api/life/picks'), 'Took the recommended answers', refresh)}>Take {picks.length} recommended answers</Button>
                </Tip>
              )}
            </div>
          )}

          {total === 0 && after.length === 0 && (
            <Empty icon={<Inbox />} title="Nothing needs you">When an agent asks something or a PR is ready, it shows up here.</Empty>
          )}

          {proposed.length > 0 && show('work') && (
            <section>
              <Heading area="work" title="Today's plan" count={proposed.length} action={work && (
                <span className="flex gap-1.5">
                  <Button size="xs" variant="ghost" onClick={() => navigate('/work')}>Edit</Button>
                  <Button size="xs" onClick={() => act(api.post('/api/plan/approve', { nums: 'all' }), `Started ${proposed.length}`, refresh)}><Play /> Go</Button>
                </span>
              )} />
              <Table className="divide-y">
                {proposed.map((t) => (
                  <div key={t.n} className="group flex items-start gap-3 px-4 py-3 text-[13.5px] leading-[1.5] md:py-2.5 md:text-[13px]" title={t.why}>
                    <span className="w-4 shrink-0 text-right text-muted-foreground">{t.n}</span>
                    <span className="min-w-0 flex-1"><span className="font-medium">{t.name}</span><span className="text-muted-foreground">, </span>{t.title}</span>
                    {work && (
                      <Tip label="Skip">
                        <button aria-label={`Skip task ${t.n}`} onClick={() => act(api.post('/api/plan/skip', { nums: [t.n] }), 'Skipped', refresh)}
                          className="-m-1 h-fit rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"><X className="size-3.5" /></button>
                      </Tip>
                    )}
                  </div>
                ))}
              </Table>
            </section>
          )}

          {merges.length > 0 && show('work') && (
            <section>
              <Heading area="work" title="Reviewed, ready to merge" count={merges.length}
                action={isOwner(me) && green.length > 1 ? <MergeAll n={green.length} refresh={refresh} /> : undefined} />
              <Table className="divide-y">{merges.map((w) => <MergeItem key={w.key} w={w} refresh={refresh} locked={locked(w)} />)}</Table>
            </section>
          )}

          {groups.map(({ a, list }) => (
            <section key={a}>
              <Heading area={a} count={list.length} />
              <Table className="divide-y">{list.map((w) => <NeedsItem key={w.key} w={w} refresh={refresh} tag={false} />)}</Table>
            </section>
          ))}

          {shownLater.length > 0 && (
            <section>
              <button onClick={() => setLater(!later)} aria-expanded={later} className="flex min-h-8 items-center text-[13px] text-muted-foreground hover:text-foreground">
                {later ? 'Hide' : 'Show'} {shownLater.length} that can wait
              </button>
              {later && <Table className="mt-2 divide-y">{shownLater.map((w) => <NeedsItem key={w.key} w={w} refresh={refresh} />)}</Table>}
            </section>
          )}
          </div>
          <Side state={state} />
          </div>
        </div>
      </div>
    </>
  );
}
