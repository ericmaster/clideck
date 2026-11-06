// Spec: docs/specs/antigravity-upgrade.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');

// Spec: docs/specs/antigravity-upgrade.md
 test('native Trim Clip preserves v1 whitespace semantics and reports denied clipboard access', async () => {
  const notifications = [], copied = [];
  const source = readFileSync(join(__dirname, '../public/js/ui/trim-clip.js'), 'utf8').replace(/^import .*$/gm, '').replace(/export /g, '');
  const context = { toast: (msg) => notifications.push(msg), navigator: { clipboard: { writeText: async (text) => copied.push(text) } } };
  const api = runInNewContext(`${source}\n({ trimClip, copyTrimmedSelection })`, context);
  const original = '\n \t\n  indented\t  \nsecond \t\r\n\n';
  assert.equal(api.trimClip(original), '  indented\nsecond');
  assert.equal(await api.copyTrimmedSelection(original), true);
  assert.deepEqual(copied, ['  indented\nsecond']);
  assert.equal(await api.copyTrimmedSelection(' \n\t'), false);
  assert.equal(notifications.at(-1).type, 'warn');
  context.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  assert.equal(await api.copyTrimmedSelection('text'), false);
  assert.equal(notifications.at(-1).type, 'error');
});

// Spec: docs/specs/antigravity-upgrade.md
 test('F8 copies and trims without reaching PTY; modifiers, composition and ordinary Ctrl+C remain unchanged', async () => {
  let callback;
  const trimmed = [], copied = [];
  const source = readFileSync(join(__dirname, '../public/js/ui/hotkeys.js'), 'utf8').replace(/^import .*$/gm, '').replace(/export /g, '');
  const context = { navigator: { platform: 'Linux', clipboard: { writeText: (text) => copied.push(text) } }, copyTrimmedSelection: (text) => trimmed.push(text), handleTerminalKey: () => true };
  const api = runInNewContext(`${source}\n({ attachToTerminal })`, context);
  api.attachToTerminal({ attachCustomKeyEventHandler: (fn) => callback = fn, getSelection: () => 'text  \n', hasSelection: () => true }, () => 'shell');
  const event = { type: 'keydown', key: 'F8', code: 'F8', preventDefault() {} };
  assert.equal(callback(event), false);
  assert.deepEqual(trimmed, ['text  \n']);
  for (const variation of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) assert.equal(callback({ ...event, ...variation }), true);
  assert.equal(callback({ ...event, key: 'c', code: 'KeyC', ctrlKey: true }), false);
  assert.deepEqual(copied, ['text  \n']);
  assert.equal(trimmed.length, 1);
});
