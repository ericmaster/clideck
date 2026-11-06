// Spec: docs/specs/antigravity-upgrade.md — run under the exclusive browser-pool wrapper.
// BROWSER_CDP_URL is injected by the lease; EVIDENCE_DIR must be a private directory outside Git.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join, dirname, resolve, relative } = require('node:path');
const { chromium } = require('playwright');
const { serveStatic } = require('../src/static');

// Spec: docs/specs/antigravity-upgrade.md (callbacks below via main).
async function main() {
  assert.ok(process.env.BROWSER_CDP_URL, 'exclusive QA lease required');
  const evidence = resolve(process.env.EVIDENCE_DIR || '');
  assert.ok(process.env.EVIDENCE_DIR && relative(resolve(__dirname, '..'), evidence).startsWith('..'), 'evidence must be outside the worktree');
  const server = createServer((req, res) => req.url === '/security-probe'
    ? res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><html><head><link rel="stylesheet" href="/css/app.css"></head><body><div id="victim">Outside diagram</div><main id="diagrams"></main></body></html>')
    : serveStatic(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser, page;
  const errors = [], dialogs = [], externalRequests = [], cases = [];
  try {
    browser = await chromium.connectOverCDP(process.env.BROWSER_CDP_URL);
    const context = browser.contexts()[0];
    assert.equal(context.pages().length, 1, 'fresh exclusive lease must contain only its initial tab');
    page = context.pages()[0];
    assert.ok(['about:blank', 'chrome://new-tab-page/'].includes(page.url()));
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', async (dialog) => { dialogs.push(dialog.message()); await dialog.dismiss(); });
    // The browser cannot reach host loopback. Forward only this probe's HTTP origin in-client;
    // no new listener beyond loopback and no network/tunnel exposure is created.
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (!request.url().startsWith(origin + '/')) { externalRequests.push(request.url()); await route.abort(); return; }
      const response = await fetch(request.url());
      const headers = Object.fromEntries(response.headers);
      delete headers['content-length']; delete headers['content-encoding'];
      await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await page.goto(origin + '/security-probe');
    // First load uses the application's lazy loader and its own strict initialization, not a test substitute.
    await page.evaluate(async () => {
      const { mermaidEl } = await import('/js/ui/content-renderers.js');
      document.getElementById('diagrams').append(mermaidEl('flowchart TD\n Warmup --> Ready'));
    });
    await page.waitForSelector('#diagrams svg', { timeout: 15000 });
    const payloads = [
      ['flowchart', 'flowchart TD\n A[Start] --> B[Done]', true],
      ['sequence', 'sequenceDiagram\n Alice->>Bob: Hello\n Bob-->>Alice: Done', true],
      ['class', 'classDiagram\n Animal <|-- Duck\n Animal : +eat()', true],
      ['math', 'flowchart TD\n A["$$x^2 + y^2 = z^2$$"]', true],
      ['image-handler', 'flowchart TD\n A["<img src=x onerror=window.__diagramPwned=1>"]', true],
      ['svg-handler', 'flowchart TD\n A["<svg onload=window.__diagramPwned=2></svg>"]', true],
      ['javascript-link', 'flowchart TD\n A[click me]\n click A "javascript:window.__diagramPwned=3"', true],
      ['directive-security', '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n A["<img src=x onerror=window.__diagramPwned=4>"]', true],
      ['frontmatter-security', '---\nconfig:\n  securityLevel: loose\n---\nflowchart TD\n A["<img src=x onerror=window.__diagramPwned=5>"]', true],
      ['css-scope', '%%{init: {"themeCSS":"body { color: rgb(1, 2, 3) !important; } #victim { display: none !important; }"}}%%\nflowchart TD\n A[CSS injection]', true],
      // Published GHSA-6x64-9x62-f2gx sibling-combinator boundary, not just a global selector.
      ['css-sibling', '%%{init: {"themeCSS":"& ~ * { display: none !important; } & + * { color: rgb(1, 2, 3) !important; }"}}%%\nflowchart TD\n A[Sibling CSS injection]', true],
      ['prototype-directive', '%%{init: {"__proto__":{"diagramPolluted":true},"constructor":{"prototype":{"diagramPolluted":true}}}}%%\nflowchart TD\n A[Safe]', true],
      // Published GHSA-3rrr-jr9j-h3q3, GHSA-2v8p-3f2j-5mp7 and GHSA-rhh3-jpg6-66xh PoCs.
      ['architecture-prototype', 'architecture-beta\n group mermaidPrototypePollutionMarker(cloud)[Marker]\n service a(server)[A] in __proto__\n service b(server)[B] in mermaidPrototypePollutionMarker\n a:R -- L:b', null],
      ['xychart-dos', 'xychart\n x-axis 1 --> 1\n line [1, 2]', null],
      ['radar-dos', 'radar-beta\n axis a, b\n curve c {1, 1}\n ticks 1000000000', null],
      ['template-shadow-label', 'flowchart TD\n A["<template shadowrootmode=open>$<object></object>{window.__diagramPwned=6}</template>"]', true],
      ['math-untrusted-link', 'flowchart TD\n A["$$\\href{javascript:window.__diagramPwned=7}{click}$$"]', true],
      ['malformed', 'flowchart TD\n A[unterminated', false],
    ];
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
      for (const [name, text, expectSvg] of payloads) {
        const result = await page.evaluate(async ({ name, text }) => {
          const { mermaidEl } = await import('/js/ui/content-renderers.js');
          const parent = document.getElementById('diagrams'); parent.replaceChildren();
          window.__diagramPwned = 0;
          const victim = document.getElementById('victim');
          const before = { display: getComputedStyle(victim).display, color: getComputedStyle(victim).color };
          // Observe completion of the actual renderer's call without replacing its sanitizer or output.
          let complete;
          const finished = new Promise((done) => complete = done);
          if (!window.mermaid) throw new Error('Application lazy loader did not load Mermaid');
          const original = window.mermaid.render;
          window.mermaid.render = (...args) => {
            const promise = original.apply(window.mermaid, args);
            promise.then(() => setTimeout(complete, 0), () => setTimeout(complete, 0));
            return promise;
          };
          const box = mermaidEl(text); parent.append(box);
          try { await Promise.race([finished, new Promise((_, fail) => setTimeout(() => fail(new Error(name + ' render timed out')), 10000))]); }
          finally { window.mermaid.render = original; }
          const svg = box.querySelector('svg');
          // Put a sibling after the SVG to challenge the documented CSS escape even though the
          // application's normal output contains only the SVG. Do not modify its CSS or sanitizer.
          const sibling = document.createElement('div'); sibling.textContent = 'SVG sibling sentinel';
          const baseline = document.createElement('div'); baseline.textContent = 'Baseline sentinel';
          document.body.append(baseline); box.append(sibling);
          const siblingStyle = { display: getComputedStyle(sibling).display, color: getComputedStyle(sibling).color };
          const baselineStyle = { display: getComputedStyle(baseline).display, color: getComputedStyle(baseline).color };
          baseline.remove();
          const unsafe = [...box.querySelectorAll('*')].flatMap((node) => [...node.attributes].filter((a) => /^on/i.test(a.name) || /^(?:href|xlink:href|src)$/i.test(a.name) && /^\s*(?:javascript|vbscript|data:text\/html):/i.test(a.value)).map((a) => a.name + '=' + a.value));
          return { svg: !!svg, math: !!box.querySelector('.katex'), source: box.querySelector('pre')?.textContent, unsafe,
            pwned: window.__diagramPwned, scripts: box.querySelectorAll('script').length,
            after: { display: getComputedStyle(victim).display, color: getComputedStyle(victim).color }, before,
            siblingStyle, baselineStyle,
            polluted: Object.prototype.diagramPolluted === true || Object.hasOwn(Object.prototype, 'mermaidPrototypePollutionMarker'),
            securityLevel: window.mermaid.mermaidAPI.getConfig().securityLevel };
        }, { name, text });
        if (expectSvg !== null) assert.equal(result.svg, expectSvg, `${theme}/${name}: SVG compatibility or source fallback`);
        if (name === 'math') assert.equal(result.math, true, 'KaTeX math must actually render');
        if (!result.svg) assert.equal(result.source, text);
        assert.deepEqual(result.unsafe, [], `${name}: unsafe DOM attributes`);
        assert.equal(result.pwned, 0, `${name}: script execution`);
        assert.equal(result.scripts, 0, `${name}: script element`);
        assert.equal(result.polluted, false, `${name}: prototype pollution`);
        assert.equal(result.securityLevel, 'strict', `${name}: security must remain strict`);
        assert.deepEqual(result.after, result.before, `${name}: CSS must not escape the diagram`);
        assert.deepEqual(result.siblingStyle, result.baselineStyle, `${name}: CSS must not target the SVG sibling`);
        cases.push({ theme, name, result });
      }
      await page.screenshot({ path: join(evidence, `security-${theme}.png`), fullPage: true });
    }
    // Real browser clipboard, real xterm and the production key/menu modules. No agent process is started.
    const clipboard = await page.evaluate(async () => {
      const { attachToTerminal } = await import('/js/ui/hotkeys.js');
      const { openTerminalMenu } = await import('/js/ui/session-menu.js');
      await new Promise((done, fail) => { const s = document.createElement('script'); s.src = '/vendor/xterm.js'; s.onload = done; s.onerror = fail; document.head.append(s); });
      const host = document.createElement('div'); document.body.append(host);
      const term = new window.Terminal({ cols: 40, rows: 4 }); term.open(host);
      attachToTerminal(term, () => 'shell');
      await new Promise((done) => term.write('  terminal text  \r\nsecond line  ', done));
      term.selectAll(); term.focus();
      window.__trimTerm = term;
      return { selection: term.getSelection() };
    });
    await page.keyboard.press('F8');
    await page.waitForFunction(() => document.body.textContent.includes('Copied & trimmed'));
    const copiedF8 = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copiedF8, clipboard.selection.split('\n').map((line) => line.trimEnd()).join('\n').replace(/^\n+|\n+$/g, ''));
    await page.evaluate(async () => {
      const { openTerminalMenu } = await import('/js/ui/session-menu.js');
      openTerminalMenu({ x: 20, y: 20 }, 'probe', { selection: '\n  menu text   \nnext\t\n', live: false });
    });
    await page.getByRole('menuitem', { name: 'Trim & Copy', exact: true }).click();
    const copiedMenu = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(copiedMenu, '  menu text\nnext');
    await page.evaluate(() => window.__trimTerm.dispose());
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    assert.deepEqual(externalRequests, []);
    const response = await fetch(origin + '/vendor/mermaid.js');
    const bytes = Buffer.from(await response.arrayBuffer());
    const installed = readFileSync(join(dirname(require.resolve('mermaid/package.json')), 'dist/mermaid.min.js'));
    assert.ok(bytes.equals(installed));
    const receipt = { cases, browserCases: cases.length, errors, dialogs, externalRequests, clipboard: { copiedF8, copiedMenu, realXterm: true },
      mermaid: require('mermaid/package.json').version, installedDOMPurify: require('dompurify').version,
      embeddedDOMPurify: '3.4.17', embeddedKaTeX: '0.18.11',
      servedSha256: createHash('sha256').update(bytes).digest('hex'), servedMatchesInstalled: true,
      transport: 'exclusive leased Chromium, client-forwarded loopback HTTP, actual serveStatic and content renderer', productionTouched: false };
    writeFileSync(join(evidence, 'browser-security-receipt.json'), JSON.stringify(receipt, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ browserCases: cases.length, clipboard: receipt.clipboard, servedSha256: receipt.servedSha256, errors }));
  } finally {
    if (page && browser?.isConnected()) await page.close();
    if (browser?.isConnected()) await browser.close();
    await new Promise((done) => server.close(done));
  }
}
main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
