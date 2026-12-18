import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { isHttp } from '@/lib/api';
import { shortUrl } from '@/components/common';
import { cn } from '@/lib/utils';

// The clipboard API needs a secure page; on a phone over the home Wi-Fi the page is plain http, so a hidden field does it.
export async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const el = document.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.opacity = '0';
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  el.remove();
}

export function CopyButton({ text, className, label = 'Copy' }: { text: string; className?: string; label?: string }) {
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button type="button" aria-label={label} onClick={() => copyText(text).then(() => setDone(true), () => {})}
      className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground', className)}>
      {done ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
      {done ? 'Copied' : label}
    </button>
  );
}

function CodeBlock({ lang, text }: { lang?: string; text: string }) {
  return (
    <div className="my-2 overflow-hidden rounded-lg border bg-raised">
      <div className="flex h-7 items-center justify-between border-b bg-muted/50 pr-1 pl-3">
        <span className="font-mono text-[10.5px] tracking-wide text-muted-foreground uppercase">{lang || 'text'}</span>
        <CopyButton text={text} />
      </div>
      <div className="scrollbar-thin overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre">{text}</div>
    </div>
  );
}

type CodeProps = { className?: string; children?: React.ReactNode };

// The chief's reply: markdown, links that open outside, and code blocks with their language and a copy button.
export function ChiefMarkdown({ text }: { text: string }) {
  return (
    <div className="prose-chief text-[13.5px] leading-[1.65]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            isHttp(href) ? (
              <a href={href} target="_blank" rel="noreferrer" title={href}>{String(children) === href ? shortUrl(href) : children}</a>
            ) : <span>{children}</span>,
          img: () => null,
          pre: ({ children }) => {
            const child = React.Children.toArray(children)[0] as React.ReactElement<CodeProps> | undefined;
            const lang = /language-([\w+#.-]+)/.exec(child?.props?.className || '')?.[1];
            const raw = child?.props?.children;
            const code = (Array.isArray(raw) ? raw.join('') : String(raw ?? '')).replace(/\n$/, '');
            return <CodeBlock lang={lang} text={code} />;
          },
          table: ({ children }) => <div className="scrollbar-thin my-2 overflow-x-auto"><table>{children}</table></div>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
