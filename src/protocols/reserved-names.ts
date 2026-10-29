// The top-level names no protocol and no installed resolver may claim. Plain data with no import, so the shell, the
// protocol descriptors and the registry of integrations (which adds the ICANN names to it) read one list.

/**
 * Special-use names (RFC 6761, 6762, 7686, 8375) that Chromium or the network already routes elsewhere, and the address
 * suffix `orivon` that every address scheme is served under (`ADDRESS_SUFFIX` in `protocol.ts`).
 */
export const RESERVED_TOP_LEVEL_DOMAINS: ReadonlySet<string> = new Set([
  'alt', 'arpa', 'example', 'internal', 'invalid', 'local', 'localhost', 'onion', 'orivon', 'test'
])
