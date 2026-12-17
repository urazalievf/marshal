import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-harmless-'));
const { harmless, CHIEF_COMMANDS } = await import('../lib/harmless.mjs');
const { permit } = await import('../lib/permit.mjs');

test("this morning's stall: marshal read commands piped into sed -n and grep need no OK", () => {
  assert.equal(harmless("marshal life 2>&1 | sed -n '/Questions waiting/,/^$/p'; marshal status 2>&1 | grep -i asked"), true);
});

test('chains and pipes of what the chief may run alone, into filters that read only their input, are harmless', () => {
  for (const c of ['marshal status', 'marshal runs --all | head -n 20', 'marshal runs | tail -20', 'marshal life | grep -c bill', 'marshal status && marshal plan',
    'marshal status || marshal chief', 'gh pr view 12 --json title,state | head -3', 'gh issue view 4 | grep -E "^title"', 'marshal status | wc -l',
    'marshal runs | sort -r | uniq -c', 'marshal runs | cut -d " " -f1', "marshal life | sed -n '1,5p'", "marshal runs | sed -n 's/PR/pull request/gp'",
    'marshal status 2>/dev/null | grep -A3 -i merge', 'marshal send shop "fix the login color; then the footer"', "marshal life | grep -e bill -e due"]) {
    assert.equal(harmless(c), true, c);
  }
});

test('anything that writes, reads other files, runs more, or needs his OK is not harmless', () => {
  for (const c of ['marshal merge all', 'marshal status; marshal merge all', 'marshal automerge shop on', 'marshal auth opus api', 'marshal', 'marshal life > /tmp/x',
    'marshal life >> notes.md', 'marshal life | tee /tmp/x', 'marshal life $(rm -rf ~)', 'marshal life `id`', 'marshal life "$HOME"', 'marshal life | grep x /etc/passwd',
    'grep x secret.md | marshal life', 'marshal life & rm x', 'marshal life | sh', 'marshal status && curl https://example.com', "marshal status | sed -n 'e rm x'",
    "marshal status | sed -n '1w /tmp/x'", "marshal status | sed -n 's/a/b/w /tmp/x'", "marshal status | sed -i '' 's/a/b/'", 'marshal status | sort -o /tmp/x',
    'marshal status | uniq - /tmp/x', 'marshal life | grep -f patterns.txt', 'marshal life | grep -r x', 'marshal life | grep -e x notes.md', 'marshal life | awk 1',
    'marshal life | tail -f', 'marshal life\nrm x', 'marshal life | head ~/x', 'marshal life *', 'FOO=1 marshal life', 'marshal life |', '| marshal life', 'marshal life;; marshal status',
    'gh pr merge 12', 'gh pr view 12 && gh pr merge 12', 'marshal life < /etc/passwd', 'marshal life |& cat', "marshal life | sed -n '/a/!p'", "marshal life | sed 'y/a/b/'",
    'marshal life 2>/tmp/err', '(marshal life)', 'marshal life # note', "marshal life 'unclosed", 'marshal life | cut -f1 file.txt', '']) {
    assert.equal(harmless(c), false, JSON.stringify(c));
  }
});

test('the list matches what the chief may run alone, and never merge, automerge, auth, local or install', () => {
  for (const c of ['status', 'life', 'send', 'reply', 'plan']) assert.ok(CHIEF_COMMANDS.includes(c));
  for (const c of ['merge', 'automerge', 'auth', 'local', 'install', 'uninstall', 'serve', 'cleanup', 'permit']) assert.ok(!CHIEF_COMMANDS.includes(c));
});

test('permit answers allow at once for a harmless line, and puts nothing in the console', async () => {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'marshal life | head -5', description: 'look' } });
  const out = JSON.parse(await permit(input, { every: 5, max: 50 }));
  assert.equal(out.hookSpecificOutput.decision.behavior, 'allow');
  const other = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'marshal merge all' } });
  assert.equal(await permit(other, { every: 5, max: 20 }), '');
  const notBash = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/tmp/x', content: 'marshal status' } });
  assert.equal(await permit(notBash, { every: 5, max: 20 }), '');
});
