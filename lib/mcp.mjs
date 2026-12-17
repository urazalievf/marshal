import { createInterface } from 'node:readline';
import { saveMoney } from './money.mjs';
import { get } from './settings.mjs';

// `marshal mcp`: a local connector the Claude app on this Mac starts. The Marshal Money page in Claude reads your banks through
// Personal Finance (only Claude can) and hands Marshal one snapshot of numbers through this connector. It can only save that
// snapshot: it reads nothing and starts nothing.

const VERSION = '2025-06-18';
const TOOLS = [{
  name: 'save_money_snapshot',
  description: 'Save a snapshot of the household accounts for the Marshal Money page: balances, net worth, this month\'s spending, upcoming bills and card credits. Numbers only.',
  inputSchema: { type: 'object', required: ['snapshot'], properties: { snapshot: { type: 'object', description: 'asOf, netWorth, accounts[], month{}, upcoming[], credits[]' } } },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}];

export function handle(msg) {
  const { id, method, params } = msg || {};
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null; // a notification
  switch (method) {
    case 'initialize': return ok({ protocolVersion: params?.protocolVersion || VERSION, capabilities: { tools: {} }, serverInfo: { name: 'marshal', version: '1' } });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      if (params?.name !== 'save_money_snapshot') return fail(-32602, 'Unknown tool');
      try {
        if (!get('privacy.money')) throw new Error('Money is off in Marshal Settings');
        const s = saveMoney(params.arguments?.snapshot, 'claude');
        return ok({ content: [{ type: 'text', text: `Saved: ${s.accounts.length} accounts, as of ${s.asOf || 'today'}.` }] });
      } catch (e) {
        return ok({ isError: true, content: [{ type: 'text', text: String(e.message || e).slice(0, 200) }] });
      }
    }
    default: return fail(-32601, 'Method not found');
  }
}

export function serveMcp(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`); }
    const r = handle(msg);
    if (r) output.write(`${JSON.stringify(r)}\n`);
  });
  return rl;
}
