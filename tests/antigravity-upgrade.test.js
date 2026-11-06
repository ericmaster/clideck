// Spec: docs/specs/antigravity-upgrade.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { runInNewContext } = require('node:vm');
const { getProvider } = require('../src/providers');
const { migrateLegacy } = require('../src/legacy-migration');

// Spec: docs/specs/antigravity-upgrade.md
 test('Antigravity shares Claude parsing but not hooks, guide injection or resume flags', () => {
  const agy = getProvider('antigravity');
  assert.equal(agy.screen, getProvider('claude-code').screen);
  assert.equal(agy.statusFromActivity, true);
  assert.equal(agy.finalizeOnActivityIdle, true);
  assert.equal(agy.turnFromInput, true);
  assert.deepEqual(agy.createLaunch({ resumeHandle: 'old-id', agentGuide: 'do not inject' }), { command: 'agy', args: [] });
  assert.deepEqual(agy.createLaunch({ command: 'agy --model keep-model' }), { command: 'agy --model keep-model', args: [] });
  const menu = agy.screen.detectMenuDetails(['Allow this action?', '❯ 1. Yes', '  2. No', 'Enter to select · ↑/↓ to navigate · Esc to cancel']);
  assert.equal(menu.choices.length, 2);
  assert.equal(menu.choices[0].selected, true);
});

// Spec: docs/specs/antigravity-upgrade.md
 test('Linux PTY wrapper launches a real shell without a macOS spawn-helper', { skip: process.platform !== 'linux', timeout: 5000 }, async (t) => {
  const child = require('../src/pty').spawn('/bin/sh', ['-c', 'printf CLIDECK_PTY_READY'], {
    name: 'xterm-256color', cols: 80, rows: 24, cwd: __dirname, env: process.env,
  });
  t.after(() => { try { child.kill(); } catch {} });
  let output = '';
  child.onData((data) => { output += data; });
  await new Promise((resolve) => child.onExit(resolve));
  assert.match(output, /CLIDECK_PTY_READY/);
});

// Spec: docs/specs/antigravity-upgrade.md
 test('the shared Antigravity display mark keeps the official SVG and static MIME support', () => {
  const source = readFileSync(join(__dirname, '../public/js/providers-ui.js'), 'utf8')
    .replace(/^import .*$/m, '').replace(/export /g, '');
  const context = { store: { commands: [] }, document: { createElementNS: () => ({ setAttribute() {} }) } };
  const mark = runInNewContext(`${source}\nproviderOf('antigravity').mark()`, context);
  assert.match(mark.innerHTML, /<image href="\/img\/antigravity.svg" width="24" height="24"\/>/);
  assert.match(readFileSync(join(__dirname, '../public/img/antigravity.svg'), 'utf8'), /<svg/);
  assert.match(readFileSync(join(__dirname, '../src/static.js'), 'utf8'), /image\/svg\+xml/);
  assert.match(readFileSync(join(__dirname, '../public/js/ui/hotkeys.js'), 'utf8'), /MULTILINE_PROVIDERS = new Set\(\["claude-code", "antigravity"\]\)/);
});

// Spec: docs/specs/antigravity-upgrade.md
 test('v1 Antigravity migration preserves custom models, environment and transcript bytes once', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'clideck-agy-upgrade-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const legacyDir = join(home, '.clideck'), dataDir = join(home, '.clideck-next');
  mkdirSync(join(legacyDir, 'transcripts'), { recursive: true });
  mkdirSync(dataDir);
  const config = { commands: [{ id: 'agy-custom', label: 'My Antigravity', presetId: 'antigravity', command: 'agy --model keep-model', enabled: true, isAgent: true, canResume: false, env: { CUSTOM_SETTING: 'keep-setting' } }] };
  const sessions = [{ id: 'historical-agy', name: 'Historical', cwd: home, commandId: 'agy-custom', presetId: 'antigravity', sessionToken: 'native-reference' }];
  const transcript = '{"role":"agent","text":"Historical reply","ts":123}\n';
  writeFileSync(join(legacyDir, 'config.json'), JSON.stringify(config));
  writeFileSync(join(legacyDir, 'sessions.json'), JSON.stringify(sessions));
  writeFileSync(join(legacyDir, 'transcripts/historical-agy.jsonl'), transcript);
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ defaultCwd: '/keep-existing' }));
  const before = readFileSync(join(legacyDir, 'sessions.json'));
  assert.equal(migrateLegacy({ home, legacyDir, dataDir }).sessions, 1);
  const current = JSON.parse(readFileSync(join(dataDir, 'config.json')));
  assert.equal(current.defaultCwd, '/keep-existing');
  assert.equal(current.commands[0].providerId, 'antigravity');
  assert.equal(current.commands[0].command, config.commands[0].command);
  assert.deepEqual(current.commands[0].env, config.commands[0].env);
  const imported = JSON.parse(readFileSync(join(dataDir, 'sessions.json')))[0];
  assert.equal(imported.id, sessions[0].id);
  assert.equal(imported.provider, 'antigravity');
  assert.equal(imported.resumeHandle, 'native-reference');
  assert.equal(readFileSync(join(dataDir, 'transcripts/historical-agy.jsonl'), 'utf8'), transcript);
  assert.deepEqual(readFileSync(join(legacyDir, 'sessions.json')), before);
  assert.equal(migrateLegacy({ home, legacyDir, dataDir }), null);
});
