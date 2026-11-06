// Spec: docs/specs/antigravity-upgrade.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { join, dirname } = require('node:path');
const { serveStatic } = require('../src/static');

// Spec: docs/specs/antigravity-upgrade.md
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Spec: docs/specs/antigravity-upgrade.md
 test('fixed dependency lock and actual served Mermaid prebundle have fixed embedded sanitizers', async (t) => {
  const lock = require('../package-lock.json').packages;
  assert.equal(require('../package.json').dependencies.mermaid, '12.3.0');
  assert.equal(lock['node_modules/mermaid'].version, '12.3.0');
  assert.equal(lock['node_modules/dompurify'].version, '3.4.17');
  assert.match(lock['node_modules/katex'].version, /^0\.18\.(?:[2-9]|[1-9]\d+)$/);
  const bytes = readFileSync(join(dirname(require.resolve('mermaid/package.json')), 'dist/mermaid.min.js'));
  const bundle = bytes.toString();
  assert.match(bundle, /DOMPurify.*?version="3\.4\.17"/);
  // KaTeX embedded in the published Mermaid artifact is independent of npm's module resolution.
  assert.match(bundle, /version:\(\)=>[A-Za-z0-9_$]+/);
  assert.ok(bundle.includes('="0.18.11"'), 'published bundle must contain the verified fixed KaTeX 0.18.11');
  assert.ok(!/version="3\.4\.(?:0|12)"/.test(bundle), 'old embedded sanitizer must not survive');
  const server = createServer(serveStatic);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/vendor/mermaid.js`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /javascript/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(sha256(Buffer.from(await response.arrayBuffer())), sha256(bytes));
});
