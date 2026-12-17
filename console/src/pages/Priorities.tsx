import * as React from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { act, PageHeader } from '@/components/common';

export function PrioritiesPage() {
  const [text, setText] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState('');
  React.useEffect(() => {
    api.get<{ text: string }>('/api/brief').then((r) => { setText(r.text); setSaved(r.text); }).catch(() => setText(''));
  }, []);
  const dirty = text !== null && text !== saved;
  return (
    <>
      <PageHeader title="Priorities" sub="The chief plans each morning from this note (Projects/Marshal/brief.md in your vault)">
        {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        <Button size="sm" disabled={!dirty} onClick={() => act(api.put('/api/brief', { text }), 'Saved', () => setSaved(text || ''))}>Save</Button>
      </PageHeader>
      <div className="flex min-h-0 flex-1 justify-center px-4 py-5 md:px-6 md:py-6">
        <textarea
          value={text ?? 'Loading…'}
          disabled={text === null}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
              e.preventDefault();
              if (dirty) act(api.put('/api/brief', { text }), 'Saved', () => setSaved(text || ''));
            }
          }}
          spellCheck
          className="scrollbar-thin h-full w-full max-w-[820px] resize-none rounded-lg border bg-card px-5 py-4 font-mono text-[13px] leading-[1.7] outline-none focus-visible:border-ring/60 focus-visible:ring-2 focus-visible:ring-ring/25"
        />
      </div>
    </>
  );
}
