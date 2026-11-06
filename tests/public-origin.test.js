// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const WebSocket = require('ws');
const { HeadlessServer, parseArgs } = require('../src/server');
const { isAllowedWebSocketOrigin } = require('../src/security');
const PUBLIC = 'https://clideck.nimblersoft.com';
const HOST = 'clideck.nimblersoft.com';

// Synthetic authenticated loopback proxy; not a Cloudflare Access emulator or live proof.
// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
async function fixture(t, trustedOrigin) {
  const dataDir = mkdtempSync(join(tmpdir(), 'clideck-public-origin-'));
  const engine = new HeadlessServer({ port: 0, dataDir, trustedOrigin });
  const address = await engine.listen();
  const cookie = `test-session=${randomBytes(24).toString('hex')}`;
  const proxy = http.createServer((req, res) => {
    if (req.headers.cookie !== cookie) { res.writeHead(401).end(); return; }
    const upstream = http.request(`${address.httpUrl}${req.url}`, {
      method: req.method, headers: req.headers,
    }, (reply) => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  proxy.on('upgrade', (req, socket, head) => {
    if (req.headers.cookie !== cookie) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return;
    }
    const upstream = http.request(address.httpUrl, { headers: req.headers });
    upstream.on('upgrade', (reply, peer, upstreamHead) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(reply.headers).map(([key, value]) => `${key}: ${value}\r\n`).join('')}\r\n`);
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) peer.write(head);
      socket.pipe(peer).pipe(socket);
      socket.on('error', () => peer.destroy());
      peer.on('error', () => socket.destroy());
    });
    upstream.on('response', (reply) => socket.end(`HTTP/1.1 ${reply.statusCode} Rejected\r\nConnection: close\r\n\r\n`));
    upstream.on('error', () => socket.destroy());
    upstream.end();
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await engine.close();
    await new Promise(resolve => proxy.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { engine, address, cookie, proxyUrl: `http://127.0.0.1:${proxy.address().port}` };
}

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function upgrade(url, headers) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url.replace(/^http/, 'ws'), { headers });
    socket.on('error', reject);
    socket.once('unexpected-response', (_req, res) => { res.resume(); resolve(res.statusCode); });
    socket.once('open', () => { socket.close(); resolve(101); });
  });
}

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function request(url, headers, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { headers: { 'Content-Type': 'application/json', ...headers }, method }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });
}

test('opt-in authenticated public-route WebSocket upgrades to 101', async t => {
  const f = await fixture(t, PUBLIC);
  const headers = { Host: HOST, Origin: PUBLIC, Cookie: f.cookie };
  assert.equal(await upgrade(f.proxyUrl, { ...headers, Cookie: '' }), 401);
  assert.equal(await upgrade(f.proxyUrl, headers), 101);
  assert.equal((await request(`${f.proxyUrl}/`, headers)).status, 200);
  assert.equal((await request(`${f.proxyUrl}/api/plugins`, headers)).status, 200);
  assert.equal((await request(`${f.proxyUrl}/api/session/backup`, headers, 'POST')).status, 200);
  const pluginMutation = await request(`${f.proxyUrl}/api/plugins/install`, headers, 'POST');
  assert.equal(pluginMutation.status, 400);
  assert.equal(JSON.parse(pluginMutation.body).error, 'invalid_request');
});

test('default rejects public-route WS; trusted route preserves localhost', async t => {
  const f = await fixture(t);
  assert.equal(await upgrade(f.proxyUrl, { Host: HOST, Origin: PUBLIC, Cookie: f.cookie }), 401);
  assert.equal(await upgrade(f.address.httpUrl, { Origin: f.address.httpUrl }), 101);
});

test('public and local route rejection matrix reaches real WS and HTTP guards', async t => {
  const f = await fixture(t, PUBLIC);
  const localHost = new URL(f.address.httpUrl).host;
  const attacks = [
    { Host: HOST, Origin: 'https://evil.example' },
    { Host: 'evil.example', Origin: 'https://evil.example' },
    { Host: localHost, Origin: PUBLIC },
    { Host: HOST, Origin: f.address.httpUrl },
    { Host: HOST, Origin: 'null' },
    { Host: HOST, Origin: '' },
    { Host: HOST, Origin: 'not a URL' },
    { Host: HOST, Origin: `${PUBLIC}/path` },
    { Host: HOST, Origin: `${PUBLIC}/` },
    { Host: HOST, Origin: 'https://user@clideck.nimblersoft.com' },
    { Host: HOST, Origin: 'http://clideck.nimblersoft.com' },
    { Host: HOST, Origin: `${PUBLIC}:444` },
    { Host: 'evil.example', 'X-Forwarded-Host': HOST, Origin: PUBLIC },
    { Host: 'evil.example', Forwarded: `host=${HOST};proto=https`, Origin: PUBLIC },
    { Host: HOST, Origin: `${PUBLIC}.evil.example` },
    { Host: HOST, Origin: `${PUBLIC}?query=1` },
    { Host: HOST, Origin: `${PUBLIC}#fragment` },
    { Host: 'evil.example' },
    { Host: HOST, Origin: PUBLIC, 'Sec-Fetch-Site': 'cross-site' },
  ];
  for (const attack of attacks) {
    const headers = { ...attack, Cookie: f.cookie };
    assert.equal(await upgrade(f.proxyUrl, headers), 401, JSON.stringify(attack));
    for (const path of ['/', '/api/session/backup', '/api/plugins/install']) {
      assert.equal((await request(`${f.proxyUrl}${path}`, headers, path === '/' ? 'GET' : 'POST')).status, 403, `${path} ${JSON.stringify(attack)}`);
    }
  }
  assert.equal((await request(`${f.proxyUrl}/`, { Host: HOST, Cookie: f.cookie })).status, 200);
  assert.equal(await upgrade(f.address.httpUrl, {}), 101);
});

test('explicit configuration and public exception are fail-closed', () => {
  assert.equal(parseArgs(['--trusted-origin', PUBLIC], {}).trustedOrigin, PUBLIC);
  assert.equal(parseArgs([], {}).trustedOrigin, undefined);
  for (const invalid of ['*', 'null', '', 'http://clideck.nimblersoft.com', `${PUBLIC}/`, `${PUBLIC}/path`, 'https://user@clideck.nimblersoft.com', 'https://127.0.0.1', `${PUBLIC},https://evil.example`]) {
    assert.throws(() => new HeadlessServer({ trustedOrigin: invalid }), /trusted.origin/i, invalid);
  }
  assert.throws(() => new HeadlessServer({ host: '0.0.0.0', trustedOrigin: PUBLIC }), /loopback/i);
  assert.equal(isAllowedWebSocketOrigin(PUBLIC, HOST, '127.0.0.1', PUBLIC, '192.0.2.1'), false);
  assert.equal(isAllowedWebSocketOrigin(PUBLIC, HOST, '127.0.0.1', PUBLIC, '127.0.0.1'), true);
  assert.equal(isAllowedWebSocketOrigin(PUBLIC, HOST, '127.0.0.1', PUBLIC, '::ffff:127.0.0.1'), true);
  assert.equal(isAllowedWebSocketOrigin(undefined, 'evil.example', '127.0.0.1'), false);
});
