import { cn } from '@/lib/utils';

// A project's mark: its initials on a tint of its own, picked from its id, so the same project always looks the same.
const hue = (id: string) => {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [212, 28, 160, 262, 340, 190, 45, 128, 300, 8][h % 10];
};
const initials = (name: string) => {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (/^\d+$/.test(words[0])) return words[0].slice(0, 3);
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
};

export function ProjectMark({ id, name, size = 22, className }: { id: string; name: string; size?: number; className?: string }) {
  const text = initials(name);
  return (
    <span aria-hidden="true" className={cn('pmark inline-grid shrink-0 place-items-center rounded-[6px] font-semibold tracking-[-0.02em]', className)}
      style={{ ['--h' as string]: hue(id || name), width: size, height: size, fontSize: Math.round(size * (text.length > 2 ? 0.36 : 0.44)) }}>
      {text}
    </span>
  );
}
