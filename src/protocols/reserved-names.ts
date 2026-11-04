// The top-level names no protocol and no installed resolver may claim. Plain data with no import, so the shell, the
// protocol descriptors and the registry of integrations (which adds the ICANN names to it) read one list.

/**
 * The names home and office networks use for their own machines (RFC 6762 appendix G, and the names ICANN set aside as
 * too widely used inside networks to delegate), as the suffixes a host ends in, with no leading dot. No public certificate
 * covers a host under one and a name resolver must never take one from the network it belongs to, so the reserved names,
 * the "secure connections" upgrade and the check that a server could be on the internet all read this one list.
 */
export const HOME_NETWORK_SUFFIXES: readonly string[] = ['local', 'localdomain', 'lan', 'internal', 'home.arpa', 'home', 'corp', 'intranet', 'private']

/**
 * Special-use names (RFC 6761, 6762, 7686, 8375) that Chromium or the network already routes elsewhere, the names of
 * `HOME_NETWORK_SUFFIXES` (`mail`, which networks use as well, is not a suffix a host is upgraded under), and the address suffix
 * `orivon` that every address scheme is served under (`ADDRESS_SUFFIX` in `protocol.ts`).
 */
export const RESERVED_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([
  'alt', 'arpa', 'example', 'invalid', 'localhost', 'mail', 'onion', 'orivon', 'test',
  ...HOME_NETWORK_SUFFIXES.filter((suffix) => !suffix.includes('.'))
])
