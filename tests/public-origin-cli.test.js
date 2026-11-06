// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const http = require('node:http');
const PUBLIC = 'https://clideck.nimblersoft.com';
const CLI = resolve(__dirname, '../bin/clideck.js');

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function fixture(t, existingData = false) {
  const home = fs.mkdtempSync(join(tmpdir(), 'clideck-origin-cli-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(join(home, '.clideck'), { mode: 0o700 });
  fs.writeFileSync(join(home, '.clideck/config.json'), '{"projects":[]}', { mode: 0o600 });
  fs.writeFileSync(join(home, '.clideck/sessions.json'), '[]', { mode: 0o600 });
  const data = join(home, 'explicit-data');
  if (existingData) {
    fs.mkdirSync(data, { mode: 0o750 });
    fs.writeFileSync(join(data, 'sentinel'), 'untouched', { mode: 0o600 });
  }
  // No inherited service/provider settings, compile caches, or real user configuration.
  const env = { HOME: home, PATH: process.env.PATH, TMPDIR: tmpdir(), NO_COLOR: '1' };
  return { home, data, env };
}

// Include directory timestamps/modes to catch even a created-then-released lock.
// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function snapshot(root) {
  const result = {};
  function visit(path, relative) { // via snapshot
    const stat = fs.lstatSync(path, { bigint: true });
    result[relative] = { mode: String(stat.mode), mtime: String(stat.mtimeNs),
      ctime: String(stat.ctimeNs), bytes: stat.isFile() ? fs.readFileSync(path).toString('hex') : null };
    if (stat.isDirectory()) for (const name of fs.readdirSync(path).sort()) visit(join(path, name), `${relative}/${name}`);
  }
  visit(root, '.');
  return result;
}

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function rejected(t, args, error, target = 'default') {
  const f = fixture(t, target === 'existing');
  const argv = typeof args === 'function' ? args(f) : args;
  if (target !== 'default') argv.push('--data-dir', f.data);
  const before = snapshot(f.home);
  const child = spawnSync(process.execPath, [CLI, ...argv], {
    cwd: f.home, env: f.env, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 1, child.stdout + child.stderr);
  assert.match(child.stderr, error);
  assert.equal(child.stdout, '', 'invalid configuration must not migrate or start');
  assert.deepEqual(snapshot(f.home), before, 'no storage, lock, migration, provisioning or directory changes');
}

test('actual CLI rejects invalid trusted origins before legacy migration or explicit storage', t => {
  for (const target of ['default', 'absent', 'existing']) {
    for (const invalid of ['http://clideck.nimblersoft.com', '*', 'null', `${PUBLIC}/`, `${PUBLIC}/path`, `${PUBLIC}?q=1`, `${PUBLIC}#x`, 'https://user@clideck.nimblersoft.com', 'https://127.0.0.1', `${PUBLIC}:443`]) {
      rejected(t, ['--port', '0', '--trusted-origin', invalid], /trusted-origin/, target);
    }
  }
});

test('actual CLI handles first-option errors, missing/empty values and invalid binds without writes', t => {
  for (const args of [
    ['--trusted-origin'], ['--trusted-origin='],
    ['--trusted-origin', '--port', '0'],
    ['--port', '0', '--trusted-origin'],
    ['--trusted-origin', PUBLIC, '--trusted-origin'],
  ]) rejected(t, args, /--trusted-origin requires a value/);
  rejected(t, ['--trusted-origin', 'http://clideck.nimblersoft.com'], /trusted-origin must/);
  rejected(t, ['--trusted-origin', PUBLIC, '--host', '0.0.0.0'], /loopback/);
  rejected(t, ['--host', '0.0.0.0', '--trusted-origin', PUBLIC], /loopback/);
  rejected(t, ['--trusted-origin', PUBLIC, '--port', 'bad'], /Port must/);
  // Native parser policy is last value wins, not a new duplicate rejection rule.
  rejected(t, ['--trusted-origin', PUBLIC, '--trusted-origin', 'http://clideck.nimblersoft.com'], /trusted-origin must/);
});

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
async function starts(t, args) {
  const f = fixture(t);
  const child = spawn(process.execPath, [CLI, ...args, '--data-dir', f.data], { cwd: f.home, env: f.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let errors = '';
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.stderr.on('data', chunk => { errors += chunk; });
  const killTimer = setTimeout(() => child.kill('SIGKILL'), 7000);
  try {
    const url = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.once('exit', () => reject(new Error(`CLI exited before startup: ${output} ${errors}`)));
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) resolve(match[0]);
      });
    });
    assert.notEqual(new URL(url).port, '0');
    assert.equal(await new Promise((resolve, reject) => {
      const req = http.get(url, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.setTimeout(2000, () => req.destroy(new Error('HTTP timeout')));
    }), 200);
    child.kill('SIGTERM');
    assert.deepEqual(await exited, { code: 0, signal: null }, errors);
    assert.equal(fs.existsSync(join(f.data, 'server.lock')), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    clearTimeout(killTimer);
  }
}

test('actual CLI starts with trusted-origin first, inline, reordered and native last-wins duplicates', async t => {
  for (const args of [
    ['--trusted-origin', PUBLIC, '--port', '0'],
    [`--trusted-origin=${PUBLIC}`, '--port=0'],
    ['--port', '0', '--trusted-origin', PUBLIC],
    ['--trusted-origin', 'http://invalid.example', '--port', '0', '--trusted-origin', PUBLIC],
  ]) await starts(t, args);
});
