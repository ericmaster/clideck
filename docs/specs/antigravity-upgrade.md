# Customized Antigravity upgrade

The customized branch adopts upstream CliDeck 2.6.0 without retaining obsolete v1
engine modules. `src/antigravity-provider.js` already supplies `agy`, shares Claude's
screen parser, uses activity-based status, and does not inject Claude hooks, agent
guides or unsupported resume flags. `public/js/ui/hotkeys.js` already supplies
Shift+Enter multiline input for Antigravity without changing other providers.

The Antigravity display mark must retain the customized branch's official Google
artwork (`public/img/antigravity.svg`), including in the picker and session headers.
Use the existing SVG static route and shared provider mark rather than duplicate
provider or transcript implementations. No default models or provider settings change.

## Linux native terminal compatibility

The PTY wrapper must not require macOS's `spawn-helper` on Linux: the pinned
Linux node-pty prebuild contains only its native library and uses direct fork.
Keep the executable-bit repair macOS-only. Pin project-local install-script
approval to `node-pty@1.2.0-beta.15` so npm 11 builds are reproducible without
changing global npm policy. A real Linux shell must emit output through the wrapper.

## Acceptance

- `node --test tests/antigravity-upgrade.test.js` checks launch isolation, shared
  parser/menu behavior, official artwork and legacy Antigravity session import.
- `npm test` passes against the upstream engine. `npm pack` produces a local
  deployable archive containing the provider mark and artwork.
- Migration rehearsal runs only against a private copy of v1 storage. Its v1
  source bytes remain unchanged; all historical session IDs and transcript bytes
  survive, existing v2 entries/settings win on collisions, and imported sessions
  remain stopped. Never point v2 at `~/.clideck`.

## Browser diagram security

Pin Mermaid 12.3.0, whose distributed `dist/mermaid.min.js` embeds DOMPurify
3.4.17. The lockfile must resolve DOMPurify 3.4.17 and KaTeX 0.18.2 or compatible
fixed versions (current lock: KaTeX 0.18.10; published Mermaid prebundle: KaTeX
0.18.11). A clean audit must have no vulnerabilities. A lockfile-only
sanitizer override is insufficient: `/vendor/mermaid.js` serves the upstream
prebundle, not the installed DOMPurify module. Regression checks must identify
and hash that exact served artifact, verify its embedded sanitizer version, and
exercise the real content renderer in a leased browser with ordinary flowchart,
sequence, class and math diagrams plus malicious labels, links, directives and
CSS. Untrusted diagrams must not execute scripts, event handlers or JavaScript
URLs; strict configuration cannot be weakened by input. Malformed input retains
the readable source without a page failure. These bounded checks do not prove
absence of every possible upstream vulnerability. Run the dependency/HTTP and
Trim Clip regressions with `node --test tests/*.test.js`. The real-browser check
is `EVIDENCE_DIR=<private-directory-outside-git> sh
/home/ericmaster/tools/headless-chromium/scripts/browser-pool run --owner
clideck-security-review -- node tests/browser-security.cjs`; it uses an existing
Playwright installation and no global installs, identity browser or new exposure.

## Legacy plugin capability gate

Inspect only plugin enablement/install flags and non-secret shortcut settings;
never dump the config or credentials. V1 manifest defaults apply when saved
settings are absent. File preservation is not capability preservation.

- Trim Clip is enabled by default with F8 and has no install requirement. Preserve
  its exact per-line trailing-whitespace and outer-blank-line trimming through a
  native F8 shortcut and terminal **Trim & Copy** menu action. Ordinary Copy and
  Ctrl+C stay unchanged. Clipboard denial must be visible, not an unhandled error.
- Voice Input defaults off. Do not silently enable or import its credentials.
  Upstream Dictation (`smart-dictation`) is an opt-in English-only native runtime,
  not a drop-in replacement for multilingual remote Whisper; enabling it or
  downloading its model requires a separate decision and actual microphone proof.
- Autopilot defaults enabled, but requires a successful npm install; absence of
  its install flag and node_modules means its v1 loader does not run it. Upstream
  removes Autopilot; native agent subagents/`ask` are not equivalent automatic
  cross-agent routing. Eric explicitly accepts retirement of this unused enabled
  intent; no routing port is required. The update is sufficient: do not restore
  or add integrations. The literal `agua` remark does not authorize any integration
  or provider/model change. Its enabled intent is not migrated.

No legacy directories or settings are removed. Recheck these states immediately
before an authorized deployment; changed active workflows reopen the gate.

## Promotion and recovery

Independent review is required before committing, pushing, changing the installed
launcher, migrating live storage or restarting `clideck.service`. The retained v1
rollback launcher resolves to the customized v1 source checkout; global npm changes
are not required. After approval, stop v1 and verify that its process and listener
are quiescent, then take a fresh private checkpoint of both data roots, configuration,
launcher and user unit. Checkpoint absence explicitly when the v2 root does not yet
exist. Migrate from a checkpoint copy, never by pointing v2 at the v1 root; preserve
IDs/transcript bytes, leave imported sessions stopped, and keep existing v2 entries
and settings on collisions. Deploy the reviewed candidate through the existing
loopback-only unit. Follow [upstream migration](../../UPGRADING.md).

Rollback stops v2, restores the previous unit/launcher, and restarts v1 against its
untouched `~/.clideck`. Preserve v2 data separately; do not copy its registry back
into v1. See [recovery limits](../../SESSION-BACKUP.md). Browser proof through the
existing authenticated Cloudflare route is a separate post-promotion acceptance;
a private rehearsal does not certify live delivery. The native v2 origin guard
currently rejects the existing public hostname's WebSocket Origin/Host (HTTP 401),
although the loopback UI works. Keep production on the retained v1 until a scoped,
independently reviewed compatibility change passes the authenticated public route.
Do not disable origin checks or Cloudflare Access to make promotion pass.
