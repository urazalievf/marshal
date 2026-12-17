import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/textarea';

export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'h-8 max-w-full rounded-md border border-input bg-card px-2 pr-7 text-[13px] shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

// A text, number or time box that saves when you leave it or press Enter, and goes back on Escape.
export function CommitInput({ value, onCommit, className, ...props }: Omit<React.ComponentProps<'input'>, 'value' | 'onChange'> & {
  value: string; onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  // An emptied number is not zero: put the old one back.
  const commit = () => { if (props.type === 'number' && !draft.trim()) return setDraft(value); if (draft !== value) onCommit(draft); };
  return (
    <Input
      className={className}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(value); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); }
      }}
      {...props}
    />
  );
}

export function ChipList({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = React.useState('');
  const add = () => {
    const t = draft.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setDraft('');
  };
  return (
    <div className="flex w-[320px] flex-wrap items-center justify-end gap-1.5">
      {value.map((v) => (
        <span key={v} className="inline-flex items-center gap-1 rounded-md border bg-muted/60 py-0.5 pr-1 pl-2 text-xs">
          {v}
          <button aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Input className="h-7 w-[180px] text-xs" value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)}
        onBlur={add} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
    </div>
  );
}
