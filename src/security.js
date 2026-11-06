// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
const { isIP } = require('net');

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function validateTrustedOrigin(origin, bindHost) {
  if (origin === undefined) return;
  try {
    const parsed = new URL(origin);
    if (typeof origin === 'string' && parsed.origin === origin
      && parsed.protocol === 'https:' && !isLoopbackHost(parsed.hostname)
      && isLoopbackHost(bindHost)) return;
  } catch {}
  throw new Error('trusted-origin must be a canonical public HTTPS origin on a loopback listener.');
}

// Spec: docs/specs/antigravity-upgrade.md#trusted-public-route
function isAllowedWebSocketOrigin(origin, host, bindHost, trustedOrigin, remoteAddress) {
  if (typeof host !== 'string' || !host) return false;
  try {
    const authority = new URL(`http://${host}`);
    if (authority.host !== host.toLowerCase()) return false;
    const publicRoute = trustedOrigin !== undefined
      && isLoopbackHost(bindHost) && isLoopbackAddress(remoteAddress)
      && host.toLowerCase() === new URL(trustedOrigin).host;
    if (isLoopbackHost(bindHost) && !isLoopbackHost(authority.hostname) && !publicRoute) return false;
    if (origin === undefined) return true; // Originless native CLI; Host is still checked.
    if (typeof origin !== 'string') return false;
    const parsed = new URL(origin);
    return parsed.origin === origin
      && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.host === host.toLowerCase()
      && (!publicRoute || origin === trustedOrigin);
  } catch {
    return false;
  }
}

function isLoopbackHost(host) {
  const value = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (value === 'localhost' || value === '::1') return true;
  return isIP(value) === 4 && value.startsWith('127.');
}

function isLoopbackAddress(address) {
  const value = String(address || '').trim().toLowerCase();
  return value === '::1' || value === '127.0.0.1'
    || value.startsWith('127.') || value.startsWith('::ffff:127.');
}

module.exports = { isAllowedWebSocketOrigin, isLoopbackAddress, isLoopbackHost, validateTrustedOrigin };
