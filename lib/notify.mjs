import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expandHome, readConfig } from './paths.mjs';
import { chunks, fit, link, size, toHtml, toPlain } from './short.mjs';

// Where the Telegram bot keeps its token and owner: config.json "telegramDir", else the Telegram channel's own folder.
const tgDir = () => expandHome(readConfig().telegramDir) || join(homedir(), '.claude', 'channels', 'telegram');

// Reads the Telegram bot token and the owner's chat id where the bot keeps them; never copies them.
export function telegramTarget() {
  try {
    const env = readFileSync(join(tgDir(), '.env'), 'utf8');
    const token = /^TELEGRAM_BOT_TOKEN=(.+)$/m.exec(env)?.[1]?.trim();
    const chatId = JSON.parse(readFileSync(join(tgDir(), 'access.json'), 'utf8')).allowFrom?.[0];
    return token && chatId ? { token, chatId } : null;
  } catch {
    return null;
  }
}

// One line each, five at most; the words are the link.
export const entryLine = (i, n = 100) => {
  const t = fit(i.text, size(n));
  return link(t, /^https:/.test(i.url || '') ? i.url : null);
};
export function formatMessage(items, boardUrl) {
  if (items.length === 1) return `Marshal: ${entryLine(items[0], 160)}`;
  const more = items.length - 5;
  return [`Marshal: ${items.length} things need you`, ...items.slice(0, 5).map((i) => `• ${entryLine(i)}`),
    ...(more > 0 ? [`and ${link(`${more} more`, boardUrl)}`] : [])].join('\n');
}

async function postTelegram(tg, body) {
  const r = await fetch(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: tg.chatId, disable_web_page_preview: true, ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  return r.ok;
}

// In parts if it is long, since Telegram refuses a message over 4096 characters. A part it cannot read as HTML goes out plain.
export async function sendTelegram(text, post) {
  for (const part of chunks(text, 3000)) {
    if (!(toHtml(part).length <= 4096 && await post({ text: toHtml(part), parse_mode: 'HTML' })) && !(await post({ text: toPlain(part) }))) return false;
  }
  return true;
}

// Reached him: the phone if Telegram is set up and on, else this Mac.
export const reached = (sent, cfg = {}) => (cfg.notify?.telegram !== false && telegramTarget() ? sent.includes('telegram') : sent.length > 0);

export async function notify(text, cfg = {}) {
  const sent = [];
  if (cfg.notify?.macos !== false) {
    const first = toPlain(text).split('\n').slice(0, 2).join(' ').slice(0, 200);
    spawnSync('osascript', ['-e', `display notification ${JSON.stringify(first)} with title "Marshal"`]);
    sent.push('macos');
  }
  const tg = cfg.notify?.telegram !== false && telegramTarget();
  if (tg) {
    try {
      if (await sendTelegram(text, (body) => postTelegram(tg, body))) sent.push('telegram');
    } catch {
      /* phone ping is best effort; the board still shows it */
    }
  }
  return sent;
}
