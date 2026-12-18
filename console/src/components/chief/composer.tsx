import * as React from 'react';
import { ArrowUp, FileText, ImageIcon, LoaderCircle, Paperclip, Plus, Slash, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { bytes, chiefApi, isImage, MAX_FILE, MAX_FILES, type Command, type ModeInfo } from '@/lib/chief';
import { cn } from '@/lib/utils';
import { Tip } from '@/components/ui/tooltip';
import { CommandList, CommandPicker, filterCommands, useCommands } from './commands';
import { ModeList, ModePicker, useModeSwitch } from './mode';
import { MenuItem, Popover } from './popover';

export type Attachment = { key: string; name: string; size: number; preview?: string; state: 'uploading' | 'ready' | 'failed'; path?: string; error?: string };

// Files go up as soon as he picks, drops or pastes them, so Send has only the message left to do.
export function useAttachments() {
  const [files, setFiles] = React.useState<Attachment[]>([]);
  const count = React.useRef(0);
  count.current = files.length;
  const patch = (key: string, p: Partial<Attachment>) => setFiles((l) => l.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const add = React.useCallback((list: FileList | File[]) => {
    let arr = Array.from(list);
    const room = MAX_FILES - count.current;
    if (arr.length > room) {
      toast.error(`At most ${MAX_FILES} files in one message`);
      arr = arr.slice(0, Math.max(0, room));
    }
    for (const f of arr) {
      if (f.size > MAX_FILE) { toast.error(`${f.name || 'That file'} is over 20 MB`); continue; }
      if (!f.size) { toast.error(`${f.name || 'That file'} is empty`); continue; }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const name = f.name || 'pasted.png';
      count.current++;
      setFiles((l) => [...l, { key, name, size: f.size, state: 'uploading' }]);
      // A picture shows as itself. The page may show data: pictures only, so it is read here rather than linked.
      if (f.type.startsWith('image/') && f.size <= 8 * 1024 * 1024) {
        const r = new FileReader();
        r.onload = () => typeof r.result === 'string' && patch(key, { preview: r.result });
        r.readAsDataURL(f);
      }
      chiefApi.upload(f).then((u) => patch(key, { state: 'ready', path: u.path }), (e: Error) => patch(key, { state: 'failed', error: e.message }));
    }
  }, []);
  const remove = (key: string) => setFiles((l) => l.filter((x) => x.key !== key));
  const clear = () => setFiles([]);
  return { files, add, remove, clear, uploading: files.some((f) => f.state === 'uploading'), ready: files.filter((f) => f.state === 'ready') };
}
export type Attachments = ReturnType<typeof useAttachments>;

function Chip({ a, onRemove }: { a: Attachment; onRemove: () => void }) {
  return (
    <div title={a.error || a.name}
      className={cn('group relative flex h-11 max-w-[220px] items-center gap-2 rounded-lg border bg-raised py-1 pr-7 pl-1', a.state === 'failed' && 'border-destructive/40 bg-destructive/8')}>
      {a.preview ? <img src={a.preview} alt="" className="size-9 shrink-0 rounded-md object-cover" />
        : <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          {isImage(a.name) ? <ImageIcon className="size-4" /> : <FileText className="size-4" />}
        </span>}
      <span className="min-w-0">
        <span className="block truncate text-[12px] font-medium">{a.name}</span>
        <span className={cn('block text-[11px] text-muted-foreground', a.state === 'failed' && 'text-destructive')}>
          {a.state === 'uploading' ? 'Uploading…' : a.state === 'failed' ? (a.error || 'Not uploaded') : bytes(a.size)}
        </span>
      </span>
      {a.state === 'uploading' && <LoaderCircle className="absolute top-1.5 right-1.5 size-3.5 animate-spin text-muted-foreground" />}
      {a.state !== 'uploading' && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${a.name}`}
          className="absolute top-1 right-1 grid size-5 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

const SLASH = /^\/([^\s]*)$/;
// The count shows near the server's limit of 8000 characters.
const MAX_MESSAGE_HINT = 7000;

export function Composer({ value, setValue, onSend, onStop, working, files, mode, refresh, history }: {
  value: string; setValue: (v: string) => void; onSend: () => void; onStop: () => void; working: boolean;
  files: Attachments; mode?: ModeInfo; refresh: () => void; history: string[];
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const [menu, setMenu] = React.useState<'commands' | 'more' | 'more-commands' | null>(null);
  const [dismissed, setDismissed] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const back = React.useRef(-1);
  const sw = useModeSwitch(refresh);

  // The "/" menu: open while the box holds only "/" and a name being typed.
  const slash = SLASH.exec(value);
  const { list } = useCommands(Boolean(slash) || menu === 'commands' || menu === 'more-commands');
  const items = slash && list ? filterCommands(list, slash[1]).slice(0, 60) : [];
  const slashOpen = Boolean(slash) && !dismissed && menu === null;
  React.useEffect(() => { setActive(0); if (!SLASH.test(value)) setDismissed(false); }, [value]);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [value]);
  React.useEffect(() => { if (window.matchMedia('(pointer: fine)').matches) ref.current?.focus(); }, []);

  const insert = (c: Command) => {
    setValue(`/${c.name} `);
    setMenu(null);
    setDismissed(true);
    requestAnimationFrame(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  };
  const recall = (dir: 1 | -1) => {
    if (!history.length) return false;
    const next = back.current < 0 ? (dir === 1 ? history.length - 1 : -1) : back.current - dir;
    if (next < 0 || next >= history.length) { back.current = -1; if (dir === -1) setValue(''); return true; }
    back.current = next;
    setValue(history[next]);
    return true;
  };

  const empty = !value.trim() && !files.files.length;
  const canSend = !empty && !files.uploading && !files.files.some((f) => f.state === 'failed');
  const showStop = working && empty;
  const long = value.length > MAX_MESSAGE_HINT;
  const close = React.useCallback(() => setMenu(null), []);

  return (
    <div className="relative">
      {slashOpen && (
        <div className="absolute inset-x-0 bottom-full z-30 mb-2 overflow-hidden rounded-xl border bg-popover shadow-[var(--shadow-pop)]">
          <CommandList items={items} active={active} onPick={insert} onHover={setActive} grouped={!slash![1]}
            empty={list ? 'No skill or command by that name. Send it and the chief reads it as text.' : 'Loading…'} />
          <div className="flex gap-3 border-t px-3 py-1.5 text-[11px] text-muted-foreground"><span>↑↓ choose</span><span>⏎ or Tab insert</span><span>Esc close</span></div>
        </div>
      )}
      <div className="rounded-2xl border bg-card shadow-[var(--shadow-card)] transition-shadow focus-within:border-ring/50 focus-within:ring-[3px] focus-within:ring-ring/15">
        {files.files.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {files.files.map((a) => <Chip key={a.key} a={a} onRemove={() => files.remove(a.key)} />)}
          </div>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={value}
          aria-label="Message the chief"
          onChange={(e) => { back.current = -1; setValue(e.target.value); }}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.files);
            if (pasted.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); files.add(pasted); }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (slashOpen && items.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); return setActive((a) => (a + 1) % items.length); }
              if (e.key === 'ArrowUp') { e.preventDefault(); return setActive((a) => (a - 1 + items.length) % items.length); }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return insert(items[active]); }
            }
            if (slashOpen && e.key === 'Escape') { e.preventDefault(); return setDismissed(true); }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (canSend) { back.current = -1; onSend(); }
              return;
            }
            // ⌘↑ (Ctrl+↑) brings back what he sent last, and again for the one before; ↑ does it too in an empty box.
            const mod = e.metaKey || e.ctrlKey;
            if (e.key === 'ArrowUp' && (mod || !value) && recall(1)) e.preventDefault();
            else if (e.key === 'ArrowDown' && mod && back.current >= 0 && recall(-1)) e.preventDefault();
          }}
          placeholder={working ? 'Queue a message for the chief…' : 'Message the chief.  / for skills and commands'}
          className="block max-h-[240px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-[14px] leading-[1.55] outline-none placeholder:text-muted-foreground/80 md:text-[13.5px]"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          {/* Wide: each tool on the bar. Phone: one "+" with all of them. */}
          <div className="hidden items-center gap-0.5 sm:flex">
            <ModePicker info={mode} refresh={refresh} />
            <div className="relative">
              <Tip label="Skills and commands">
                <button type="button" onClick={() => setMenu(menu === 'commands' ? null : 'commands')} aria-label="Skills and commands"
                  className={cn('grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground', menu === 'commands' && 'bg-accent text-foreground')}>
                  <Slash className="size-3.5" />
                </button>
              </Tip>
              <Popover open={menu === 'commands'} onClose={close}><CommandPicker onPick={insert} /></Popover>
            </div>
            <Tip label="Attach files (or drop or paste them)">
              <button type="button" onClick={() => picker.current?.click()} aria-label="Attach files"
                className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
                <Paperclip className="size-3.5" />
              </button>
            </Tip>
          </div>
          <div className="flex items-center gap-1 sm:hidden">
            <div className="relative">
            <button type="button" onClick={() => setMenu(menu ? null : 'more')} aria-label="More" aria-expanded={menu !== null}
              className={cn('grid size-9 place-items-center rounded-full border bg-raised text-muted-foreground', menu && 'bg-accent text-foreground')}>
              <Plus className={cn('size-4 transition-transform', menu && 'rotate-45')} />
            </button>
            <Popover open={menu === 'more'} onClose={close} className="max-w-[calc(100vw-24px)]">
              <MenuItem icon={<Paperclip />} label="Attach files" help="Photos, screenshots, documents: up to 10, 20 MB each" onClick={() => { setMenu(null); picker.current?.click(); }} />
              <MenuItem icon={<Slash />} label="Skills and commands" help="Or type / at the start" onClick={() => setMenu('more-commands')} />
              <div className="border-t" />
              <ModeList info={mode} sw={sw} onDone={close} />
            </Popover>
            <Popover open={menu === 'more-commands'} onClose={close}><CommandPicker onPick={insert} /></Popover>
            </div>
            <ModePicker info={mode} refresh={refresh} compact />
          </div>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) files.add(e.target.files); e.target.value = ''; }} />
          <span className="flex-1" />
          {long && <span className={cn('mr-1 text-[11px] tabular-nums', value.length > 8000 ? 'text-destructive' : 'text-muted-foreground')}>{value.length}/8000</span>}
          <span className="mr-1.5 hidden text-[11px] text-muted-foreground/80 lg:inline">⏎ send · ⇧⏎ new line · ⌘↑ last message</span>
          {showStop ? (
            <Tip label="Stop the chief (Escape)">
              <button type="button" onClick={onStop} aria-label="Stop"
                className="grid size-8 place-items-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 md:size-7">
                <Square className="size-3 fill-current" />
              </button>
            </Tip>
          ) : (
            <button type="button" onClick={onSend} disabled={!canSend} aria-label={working ? 'Queue' : 'Send'}
              className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-35 md:size-7">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
