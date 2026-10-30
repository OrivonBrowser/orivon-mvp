// The top-level names no protocol and no installed resolver may claim. Plain data with no import, so the shell, the
// protocol descriptors and the registry of integrations (which adds the ICANN names to it) read one list.

/**
 * Special-use names (RFC 6761, 6762, 7686, 8375) that Chromium or the network already routes elsewhere, the names home and
 * office networks use for their own machines (`lan`, `home`, `corp`, `mail`, `intranet`, `private`: RFC 6762 appendix G, and
 * the names ICANN set aside as too widely used inside networks to delegate), and the address suffix `orivon` that every
 * address scheme is served under (`ADDRESS_SUFFIX` in `protocol.ts`).
 */
export const RESERVED_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([
  'alt', 'arpa', 'corp', 'example', 'home', 'internal', 'intranet', 'invalid', 'lan', 'local', 'localhost', 'mail', 'onion', 'orivon', 'private', 'test'
])
