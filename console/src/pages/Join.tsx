import * as React from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';

// A phone or a laptop he shared Marshal with: the link he made signs it in once, then it stays signed in.
export function JoinPage({ onIn }: { onIn: () => void }) {
  const token = typeof window !== 'undefined' ? window.location.hash.slice(1) : '';
  const [state, setState] = React.useState<'idle' | 'busy' | 'failed'>(token ? 'busy' : 'idle');
  const [error, setError] = React.useState('');
  const tried = React.useRef(false);
  React.useEffect(() => {
    if (!token || tried.current) return;
    tried.current = true;
    const device = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone or iPad' : /Android/.test(navigator.userAgent) ? 'Android' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Browser';
    api.post('/api/join', { token, device })
      .then(() => { history.replaceState(null, '', '/'); onIn(); })
      .catch((e) => { setState('failed'); setError(e instanceof Error ? e.message : String(e)); history.replaceState(null, '', '/join'); });
  }, [token, onIn]);
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-6">
      <div className="w-full max-w-sm rounded-xl border bg-card p-6 text-center">
        <div className="mx-auto mb-3 grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"><KeyRound className="size-5" /></div>
        <h1 className="text-[16px] font-semibold">Marshal</h1>
        <p className="mt-2 text-[13px] leading-[1.6] text-muted-foreground">
          {state === 'busy' ? 'Signing you in…'
            : state === 'failed' ? error
            : 'This device is not signed in. Open the link you were sent; it works once, for a day.'}
        </p>
        {state === 'failed' && <p className="mt-2 text-[12px] text-muted-foreground">Ask for a new link from Settings &gt; Sharing.</p>}
        {state !== 'busy' && <Button className="mt-4" size="sm" variant="secondary" onClick={() => window.location.reload()}>Try again</Button>}
      </div>
    </div>
  );
}
