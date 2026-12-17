import * as React from 'react';
import * as T from '@radix-ui/react-tooltip';

export const TooltipProvider = T.Provider;

export function Tip({ label, children }: { label: React.ReactNode; children: React.ReactElement }) {
  return (
    <T.Root delayDuration={250}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          sideOffset={6}
          className="z-50 max-w-xs rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0"
        >
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
