// The top-level names and the address schemes no protocol and no installed integration may claim. Plain data (the IANA
// snapshot is a JSON file beside it) with no code imported, so the shell, the protocol descriptors and the registry of
// integrations (which adds the ICANN names and the schemes of the built-in protocols to it) read one list.

import iana from './iana-uri-schemes.json'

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

/** Schemes the browser already means something by. A protocol descriptor may not serve one either. */
export const RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  'about', 'blob', 'chrome', 'data', 'devtools', 'file', 'filesystem', 'ftp', 'http', 'https',
  'javascript', 'mailto', 'view-source', 'ws', 'wss'
])

/** Every scheme starting with one of these is Orivon's own (`orivon`) or Chromium's (`chrome-extension`, `chrome-search`). */
export const RESERVED_SCHEME_PREFIXES: readonly string[] = ['orivon', 'chrome-']

/**
 * The schemes the external-link gate never hands to the operating system (`NEVER_EXTERNAL` in `src/main/sessions/external-links.ts`, which a
 * unit test holds to this list): the browser's own, the ones that reach local files or run script, and the system handlers that must never be
 * launched from a page.
 */
export const NEVER_EXTERNAL_SCHEMES: readonly string[] = [
  'about', 'blob', 'chrome', 'chrome-extension', 'chrome-search', 'chrome-untrusted', 'data',
  'devtools', 'file', 'filesystem', 'http', 'https', 'javascript', 'view-source', 'ws', 'wss',
  'afp', 'disk', 'disks', 'hcp', 'ie.http', 'livescript', 'mhtml', 'mk', 'ms-help', 'msdaipp',
  'res', 'shell', 'vbscript', 'vnd.ms.radio',
  'ms-msdt', 'search-ms'
]

/** The link schemes the browser reads with a grammar of its own (`ROUTED_SCHEMES` in `src/main/integrations/builtins/link-schemes.ts`, held to this list by a unit test): none is hierarchical, so none can serve pages. */
export const OWN_GRAMMAR_SCHEMES: readonly string[] = ['magnet', 'bitcoin', 'nostr']

/**
 * The schemes of the IANA URI Schemes registry, as a pinned snapshot in `iana-uri-schemes.json`: what means something outside the browser is
 * checked against it as namespaces are against the ICANN top-level domains. Refresh the file from the registry's CSV, as its `source` says,
 * keeping the rows whose status is Permanent or Provisional.
 */
export const IANA_PERMANENT_SCHEMES: ReadonlySet<string> = new Set(iana.permanent)

/** The schemes IANA lists as provisional: registered by the program that handles them, so an app on a person's computer may already take their links. */
export const IANA_PROVISIONAL_SCHEMES: ReadonlySet<string> = new Set(iana.provisional)

/**
 * The schemes Orivon registers with Electron for its own pages (`registerInternalScheme` in `src/main/pages/internal-session.ts`, which a unit test
 * holds to this list and to the prefixes above): the ones no prefix covers.
 */
export const REGISTERED_BY_ORIVON_SCHEMES: readonly string[] = ['crx']

/**
 * The schemes of the rows the browser ships (the shipped declarations, which a unit test holds to this list). IANA lists one of them as
 * provisional and the browser serves it, so it stays open to a row of an integration, which may stand beside the shipped one, idle.
 */
export const SCHEMES_OF_BUILT_IN_ROWS: readonly string[] = ['web3']

/**
 * IANA's provisional registrations of a network an integration is the way to reach (`ar`, the Arweave team's own): no program has taken them
 * for something else, and reserving one would shut out the integration the scheme exists for. Anything else IANA lists is reserved.
 */
export const LEFT_TO_INTEGRATIONS_SCHEMES: readonly string[] = ['ar']

const FIXED_RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  ...RESERVED_SCHEMES, 'chrome', 'devtools', 'view-source', ...NEVER_EXTERNAL_SCHEMES, ...OWN_GRAMMAR_SCHEMES, ...REGISTERED_BY_ORIVON_SCHEMES,
  ...IANA_PERMANENT_SCHEMES, ...[...IANA_PROVISIONAL_SCHEMES].filter((scheme) => !SCHEMES_OF_BUILT_IN_ROWS.includes(scheme) && !LEFT_TO_INTEGRATIONS_SCHEMES.includes(scheme))
])

/** Whether `scheme` is one of the fixed lists above or starts with a reserved prefix. The schemes a built-in descriptor serves are not in it: `isReservedScheme` in `src/integrations/reserved.ts` adds them. */
export function isFixedReservedScheme (scheme: string): boolean {
  const name = scheme.toLowerCase()
  return FIXED_RESERVED_SCHEMES.has(name) || RESERVED_SCHEME_PREFIXES.some((prefix) => name.startsWith(prefix))
}
