import * as React from 'react';
import { cn } from '@/lib/utils';

// A small menu anchored to the element around it (which needs `relative`): opens above by default, closes on Escape or a
// click anywhere else.
export function Popover({ open, onClose, side = 'top', align = 'start', className, children }: {
  open: boolean; onClose: () => void; side?: 'top' | 'bottom'; align?: 'start' | 'end'; className?: string; children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent | TouchEvent) => {
      const el = ref.current;
      // A click on the button that opened it is the button's to handle.
      if (el && !el.contains(e.target as Node) && !el.parentElement?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('touchstart', down);
      document.removeEventListener('keydown', key);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div ref={ref} role="menu"
      className={cn('absolute z-40 min-w-56 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-[var(--shadow-pop)]',
        'animate-in fade-in-0 zoom-in-95 duration-100',
        side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2', align === 'start' ? 'left-0' : 'right-0', className)}>
      {children}
    </div>
  );
}

// One row in a menu: an icon, a label and a line under it, a check when chosen.
export function MenuItem({ icon, label, help, active, onClick, disabled, right }: {
  icon?: React.ReactNode; label: React.ReactNode; help?: React.ReactNode; active?: boolean; onClick: () => void; disabled?: boolean; right?: React.ReactNode;
}) {
  return (
    <button type="button" role="menuitemradio" aria-checked={Boolean(active)} disabled={disabled} onClick={onClick}
      className={cn('flex w-full items-start gap-2.5 px-3 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-50',
        active && 'bg-primary/8')}>
      {icon && <span className="mt-0.5 grid size-4 shrink-0 place-items-center text-muted-foreground [&_svg]:size-3.5">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium leading-5">{label}</span>
        {help && <span className="block text-[11.5px] leading-4 text-muted-foreground">{help}</span>}
      </span>
      {right}
    </button>
  );
}
