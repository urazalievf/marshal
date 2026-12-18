import * as React from 'react';
import { Check, ChevronDown, FilePen, Hand, ListChecks, RotateCcw, ShieldAlert, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { chiefApi, type ModeChoice, type ModeInfo, type PermissionMode } from '@/lib/chief';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { MenuItem, Popover } from './popover';

export const MODE_ICON: Record<string, React.ComponentType<{ className?: string }>> = { manual: Hand, acceptEdits: FilePen, plan: ListChecks, auto: Zap };
const LABEL: Record<string, string> = { manual: 'Ask before edits', acceptEdits: 'Edit automatically', plan: 'Plan mode', auto: 'Auto',
  bypassPermissions: 'Bypass permissions', dontAsk: 'Don\'t ask' };
export const modeLabel = (m: string | null | undefined) => (m ? LABEL[m] || m : 'Mode');

// What the picker does with a choice; shared by the toolbar button and the phone's "+" menu.
export function useModeSwitch(refresh: () => void) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [restartFor, setRestartFor] = React.useState<PermissionMode | null>(null);
  const choose = async (m: PermissionMode, restart = false): Promise<boolean> => {
    setBusy(m);
    try {
      const r = await chiefApi.mode(m, restart);
      if (r.needsRestart) { setRestartFor(m); return false; }
      setRestartFor(null);
      toast.success(r.live ? `Now: ${modeLabel(r.mode)}` : r.restarted ? `Chief ${r.restarted} in ${modeLabel(r.mode).toLowerCase()}` : `The chief starts in ${modeLabel(r.mode).toLowerCase()}`);
      refresh();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, restartFor, setRestartFor, choose };
}

// The modes as menu rows, the one in force checked, and what a restart would mean when a mode needs one.
export function ModeList({ info, sw, onDone }: { info?: ModeInfo; sw: ReturnType<typeof useModeSwitch>; onDone?: () => void }) {
  const current = info?.current || info?.saved || null;
  const offered: ModeChoice[] = info?.offered || [];
  if (sw.restartFor) {
    return (
      <div className="w-72 p-3">
        <div className="text-[13px] font-medium">Restart the chief in {modeLabel(sw.restartFor).toLowerCase()}?</div>
        <p className="mt-1 text-[12px] leading-[1.5] text-muted-foreground">
          The running chief cannot switch to it with Shift+Tab, so it starts again in that mode. That begins a new conversation; this one stays in its history.
        </p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={Boolean(sw.busy)} onClick={async () => { if (await sw.choose(sw.restartFor!, true)) onDone?.(); }}>
            <RotateCcw /> Restart in {modeLabel(sw.restartFor).toLowerCase()}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => sw.setRestartFor(null)}>Cancel</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="w-72">
      <div className="px-3 pt-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">Permission mode</div>
      {offered.map((m) => {
        const Icon = MODE_ICON[m.value] || Hand;
        return (
          <MenuItem key={m.value} icon={<Icon />} label={m.label} help={m.help} active={current === m.value} disabled={Boolean(sw.busy)}
            right={sw.busy === m.value ? <span className="mt-1 size-3 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
              : current === m.value ? <Check className="mt-1 size-3.5 text-primary" /> : null}
            onClick={async () => { if (current === m.value) return onDone?.(); if (await sw.choose(m.value)) onDone?.(); }} />
        );
      })}
      <p className="border-t px-3 py-2.5 text-[11.5px] leading-[1.5] text-muted-foreground">
        Switches the running chief the way Shift+Tab does. Bypass permissions stays a Terminal choice: Marshal opens on your phone, so it never turns every check off.
      </p>
    </div>
  );
}

// The toolbar button: the mode in force, and the list under it.
export function ModePicker({ info, refresh, compact }: { info?: ModeInfo; refresh: () => void; compact?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const sw = useModeSwitch(refresh);
  const current = info?.current || info?.saved || null;
  const unsafe = current === 'bypassPermissions' || current === 'dontAsk';
  const Icon = unsafe ? ShieldAlert : MODE_ICON[current || ''] || Hand;
  const { setRestartFor } = sw;
  const close = React.useCallback(() => { setOpen(false); setRestartFor(null); }, [setRestartFor]);
  return (
    <div className="relative">
      <button type="button" onClick={() => (open ? close() : setOpen(true))} aria-haspopup="menu" aria-expanded={open}
        title={info?.current ? `Permission mode: ${modeLabel(current)}` : `Starts in ${modeLabel(current)}`}
        className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
          open && 'bg-accent text-foreground', current && current !== 'manual' && 'text-primary', unsafe && 'text-warn')}>
        <Icon className="size-3.5" />
        {!compact && <span>{modeLabel(current)}</span>}
        <ChevronDown className="size-3 opacity-60" />
      </button>
      <Popover open={open} onClose={close}>
        <ModeList info={info} sw={sw} onDone={close} />
      </Popover>
    </div>
  );
}
