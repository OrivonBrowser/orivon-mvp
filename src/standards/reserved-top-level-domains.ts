// The top-level names no protocol, no installed integration and no name in a declaration or a feed may take. Plain data with no
// import: the name rule in dns-name.ts reads it, and src/protocols/reserved-names.ts re-exports it with the reserved schemes.

/**
 * The names home and office networks use for their own machines (RFC 6762 appendix G, and the names ICANN set aside as
 * too widely used inside networks to delegate), as the suffixes a host ends in, with no leading dot. No public certificate
 * covers a host under one and a name resolver must never take one from the network it belongs to, so the reserved names,
 * the "secure connections" upgrade and the check that a server could be on the internet all read this one list.
 */
export const HOME_NETWORK_SUFFIXES: readonly string[] = ['local', 'localdomain', 'lan', 'internal', 'home.arpa', 'home', 'corp', 'intranet', 'private']

/**
 * The top-level domains of the names a home or office network answers for its own machines, without dots. No name resolver of every
 * other name is asked about one: the name stays with the built-in engine, as the network's own lookup reads it.
 */
export const LOCAL_NETWORK_TOP_LEVELS: ReadonlySet<string> = new Set([...HOME_NETWORK_SUFFIXES.map((suffix) => suffix.slice(suffix.lastIndexOf('.') + 1)), 'localhost', 'mail'])

/**
 * Special-use names (RFC 6761, 6762, 8375, 9476) that Chromium or the network already routes elsewhere, the names of
 * `HOME_NETWORK_SUFFIXES` (`mail`, which networks use as well, is not a suffix a host is upgraded under), and the address suffix
 * `orivon` that every address scheme is served under (`ADDRESS_SUFFIX` in `protocol.ts`). A domain that only a proxy resolves is not
 * here: a name under it goes where the tab's route sends it, as any name does.
 */
export const RESERVED_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([
  'alt', 'arpa', 'example', 'invalid', 'localhost', 'mail', 'orivon', 'test',
  ...HOME_NETWORK_SUFFIXES.filter((suffix) => !suffix.includes('.'))
])
