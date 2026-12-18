import { api, type Chief, type ChiefMessage } from '@/lib/api';

// What the Chief page gets beyond the shared types: steps with their tool, the permission mode, the messages still waiting,
// slash commands and attached files.

export type PermissionMode = 'manual' | 'acceptEdits' | 'plan' | 'auto';
export type ModeChoice = { value: PermissionMode; label: string; help: string };
export type ModeInfo = { current: string | null; saved: PermissionMode; offered: ModeChoice[] };
export type ToolInfo = { name: string; label: string; summary: string; status: 'running' | 'done' | 'error'; diff?: { add: number; del: number } };
export type Step = ChiefMessage & { tool?: ToolInfo };
export type Queued = { id: string; text: string; at: string | null };
export type ChiefPlus = Omit<Chief, 'messages' | 'status'> & {
  status: Chief['status'] & { mode?: string | null };
  messages: Step[];
  mode?: ModeInfo;
  queue?: Queued[];
};
export type StepDetail = { input: string; output: string; error: boolean; edits: { file: string; old: string; new: string }[] };
export type Command = { name: string; description: string; group: string };
export type Uploaded = { path: string; name: string; size: number };
export type ModeResult = { mode: string; live: boolean; saved?: boolean; needsRestart?: boolean; wanted?: string; restarted?: string };

export const MAX_FILE = 20 * 1024 * 1024;
export const MAX_FILES = 10;

// The JSON routes go through the shared client; a file goes as it is, with its name in a header.
export const chiefApi = {
  commands: () => api.get<{ list: Command[] }>('/api/chief/commands'),
  step: (id: string) => api.get<StepDetail>(`/api/chief/step?id=${encodeURIComponent(id)}`),
  mode: (mode: PermissionMode, restart = false) => api.post<ModeResult>('/api/chief/mode', { mode, restart }),
  stop: () => api.post<{ stopped: boolean; reason?: string }>('/api/chief/stop'),
  unqueue: (id: string) => api.post('/api/chief/unqueue', { id }),
  send: (text: string, files: string[]) => api.post<{ delivered: boolean; id: string; text: string }>('/api/chief/send', { text, files }),
  async upload(file: File): Promise<Uploaded> {
    const res = await fetch('/api/chief/upload', {
      method: 'POST',
      headers: { 'X-Marshal': '1', 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name || 'file') },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
    return data as Uploaded;
  },
};

// "Attached: <path>" lines at the end of his message are shown as file chips, not as text.
export function splitAttached(text: string): { body: string; files: string[] } {
  const lines = text.split('\n');
  const files: string[] = [];
  while (lines.length && /^Attached: \S/.test(lines[lines.length - 1])) files.unshift(lines.pop()!.slice(10));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return { body: lines.join('\n'), files };
}

export const fileName = (path: string) => path.split('/').pop() || path;
export const isImage = (name: string) => /\.(png|jpe?g|gif|webp|heic|avif|bmp|svg)$/i.test(name);
export const bytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
