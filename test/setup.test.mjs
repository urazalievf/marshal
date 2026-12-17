import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MARSHAL_HOME = mkdtempSync(join(tmpdir(), 'marshal-setup-'));
delete process.env.MARSHAL_VAULT;
const { scanProjects, applySetup } = await import('../lib/setup.mjs');

function folder() {
  const root = mkdtempSync(join(tmpdir(), 'marshal-code-'));
  const repo = (name, remote) => {
    mkdirSync(join(root, name, '.git'), { recursive: true });
    writeFileSync(join(root, name, '.git', 'config'), remote ? `[remote "origin"]\n\turl = ${remote}\n` : '[core]\n');
  };
  repo('shop-site', 'git@github.com:someone/shop-site.git');
  repo('Notes App', 'https://github.com/someone/notes-app.git');
  repo('local-only', null);
  mkdirSync(join(root, 'not-a-repo'));
  mkdirSync(join(root, '.hidden', '.git'), { recursive: true });
  return root;
}

test('setup finds the git projects in a folder, with their GitHub repo when they have one', () => {
  const root = folder();
  const list = scanProjects(root);
  assert.deepEqual(list.map((p) => [p.id, p.name, p.repo]), [
    ['local-only', 'Local Only', null],
    ['notes-app', 'Notes App', 'someone/notes-app'],
    ['shop-site', 'Shop Site', 'someone/shop-site'],
  ]);
  for (const p of list) {
    assert.equal(p.kind, 'code');
    assert.equal(p.active, p.repo !== null);
    assert.equal(p.autopilot, false);
    assert.equal(p.autoMerge, false);
  }
});

test('setup writes the settings and the project list into the data folder, and keeps what is there', () => {
  const root = folder();
  writeFileSync(join(process.env.MARSHAL_HOME, 'config.json'), JSON.stringify({ notify: { macos: false } }));
  const r = applySetup({ name: 'Sam', timezone: 'Europe/Berlin', vault: '~/Notes', projects: scanProjects(root) });
  const cfg = JSON.parse(readFileSync(join(process.env.MARSHAL_HOME, 'config.json'), 'utf8'));
  assert.equal(cfg.name, 'Sam');
  assert.equal(cfg.timezone, 'Europe/Berlin');
  assert.equal(cfg.vault, '~/Notes');
  assert.deepEqual(cfg.notify, { macos: false });
  const projects = JSON.parse(readFileSync(join(process.env.MARSHAL_HOME, 'projects.json'), 'utf8'));
  assert.equal(projects.length, 3);
  assert.equal(r.projects, 3);
  // Run again: projects already listed keep their own settings, new ones are added.
  projects[0].autoMerge = true;
  writeFileSync(join(process.env.MARSHAL_HOME, 'projects.json'), JSON.stringify(projects));
  mkdirSync(join(root, 'new-one', '.git'), { recursive: true });
  writeFileSync(join(root, 'new-one', '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/someone/new-one\n');
  applySetup({ projects: scanProjects(root) });
  const again = JSON.parse(readFileSync(join(process.env.MARSHAL_HOME, 'projects.json'), 'utf8'));
  assert.equal(again.length, 4);
  assert.equal(again.find((p) => p.id === projects[0].id).autoMerge, true);
  assert.equal(JSON.parse(readFileSync(join(process.env.MARSHAL_HOME, 'config.json'), 'utf8')).name, 'Sam');
});

test('setup refuses a time zone that does not exist', () => {
  assert.throws(() => applySetup({ timezone: 'Mars/Olympus' }), /time zone/i);
  assert.ok(existsSync(join(process.env.MARSHAL_HOME, 'config.json')));
});
