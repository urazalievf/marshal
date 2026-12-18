import * as React from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { act } from '@/components/common';

const EXAMPLE = `This week
- Ship the sign-in fix on Website before Friday.
- Docs can wait.

Always
- Finish what's open before starting something new.`;

// The brief: what matters this week, in your words. The morning planner reads it before it lines up the day's tasks
// and the questions it asks you; it is a note in your notes folder (brief.md), so you can edit it there too.
export function Priorities() {
  const [text, setText] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState('');
  React.useEffect(() => {
    api.get<{ text: string }>('/api/brief').then((r) => { setText(r.text); setSaved(r.text); }).catch(() => setText(''));
  }, []);
  const dirty = text !== null && text !== saved;
  const save = () => act(api.put('/api/brief', { text }), 'Saved. The next plan follows it', () => setSaved(text || ''));
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex min-h-[60vh] flex-col">
        <textarea
          value={text ?? 'Loading…'}
          disabled={text === null}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (dirty) save(); }
          }}
          placeholder={EXAMPLE}
          spellCheck
          aria-label="Priorities"
          className="scrollbar-thin w-full flex-1 resize-none rounded-lg border bg-card px-5 py-4 font-mono text-[13px] leading-[1.7] outline-none placeholder:text-muted-foreground/60 focus-visible:border-ring/60 focus-visible:ring-2 focus-visible:ring-ring/25"
        />
        <div className="mt-3 flex items-center justify-end gap-3">
          {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
          <Button size="sm" disabled={!dirty} onClick={save}>Save</Button>
        </div>
      </div>
      <aside className="space-y-3 text-[12.5px] leading-[1.6] text-muted-foreground lg:pt-1">
        <p className="text-[13px] font-medium text-foreground">What this is for</p>
        <p>Each morning the planner reads this note before it picks the day's tasks for your projects and the few questions it asks you. Write what matters this week and what can wait; it follows that over its own guess.</p>
        <p>Leave it empty and it keeps every active project moving evenly.</p>
        <p>It's the note brief.md in Marshal's notes folder, so you can edit it there too.</p>
      </aside>
    </div>
  );
}
