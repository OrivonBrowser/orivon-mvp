// The top-level names and the address schemes no protocol and no installed integration may claim. Plain data (the IANA
// snapshot is a JSON file beside it, and the link-scheme files are validated data) with no code imported, so the shell, the protocol
// descriptors and the registry of integrations (which adds the ICANN names and the schemes of the built-in protocols to it) read one list.

import { LINK_SCHEMES } from '../standards/link-schemes/index.js'
import iana from './iana-uri-schemes.json'
import rootZone from './iana-root-zone.json'

/**
 * The names home and office networks use for their own machines (RFC 6762 appendix G, and the names ICANN set aside as
 * too widely used inside networks to delegate), as the suffixes a host ends in, with no leading dot. No public certificate
 * covers a host under one and a name resolver must never take one from the network it belongs to, so the reserved names,
 * the "secure connections" upgrade and the check that a server could be on the internet all read this one list.
 */
export const HOME_NETWORK_SUFFIXES: readonly string[] = ['local', 'localdomain', 'lan', 'internal', 'home.arpa', 'home', 'corp', 'intranet', 'private']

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

/**
 * The top-level domains the internet's root zone holds, as a pinned snapshot in `iana-root-zone.json` (the label of each, lower-case,
 * an internationalised one in punycode). Refresh the file from the registry's list, as its `source` says, and keep the version line it names.
 */
export const IANA_ROOT_ZONE: ReadonlySet<string> = new Set(rootZone.tlds)

/**
 * True when the internet's DNS serves the top-level domain `domain` (`com`, or `.com` as a namespace is written; any case): the root
 * zone holds it. A domain it does not hold is answered by no DNS, so a name under it can be answered only by a name resolver or by what
 * the route's far end resolves for itself. The special-use names (`localhost`, `alt`) are not in the root zone either.
 */
export function rootZoneHolds (domain: string): boolean {
  return typeof domain === 'string' && IANA_ROOT_ZONE.has((domain.startsWith('.') ? domain.slice(1) : domain).toLowerCase())
}

/** Schemes the browser already means something by. A protocol descriptor may not serve one either. */
export const RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  'about', 'blob', 'chrome', 'data', 'devtools', 'file', 'filesystem', 'ftp', 'http', 'https',
  'javascript', 'mailto', 'view-source', 'ws', 'wss'
])

/** The scheme a web page may use for its one link into a package's page of the browser (`orvint://GUI/<package.name>`, read by `src/protocols/links/orvint.ts`). Kept apart from `orivon` so that nothing a page sends can name one of the browser's own pages. */
export const ORVINT_SCHEME = 'orvint'

/** Every scheme starting with one of these is Orivon's own (`orivon`, `orvint`) or Chromium's (`chrome-extension`, `chrome-search`). */
export const RESERVED_SCHEME_PREFIXES: readonly string[] = ['orivon', ORVINT_SCHEME, 'chrome-']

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

/** The link schemes the browser reads with a grammar of its own, those whose link-scheme file (`src/standards/link-schemes/`) has a path or query rule: none is hierarchical, so none can serve pages. */
export const OWN_GRAMMAR_SCHEMES: readonly string[] = LINK_SCHEMES.filter((file) => file.path !== undefined || file.query !== undefined).map((file) => file.scheme)

/**
 * The schemes IANA lists as permanent, as a pinned snapshot in `iana-uri-schemes.json`: what means something outside the browser is checked
 * against it as namespaces are against the ICANN top-level domains. Refresh the file from the registry's CSV, as its `source` says, keeping
 * the rows whose status is Permanent. A provisional scheme is registered by the program that handles it and stays open to an integration:
 * the person is asked before a row takes the links an app opens now, which is what keeps that app's links from moving unseen.
 */
export const IANA_PERMANENT_SCHEMES: ReadonlySet<string> = new Set(iana.permanent)

/**
 * The schemes Orivon registers with Electron for its own pages (`registerInternalScheme` in `src/main/pages/internal-session.ts`, which a unit test
 * holds to this list and to the prefixes above): the ones no prefix covers.
 */
export const REGISTERED_BY_ORIVON_SCHEMES: readonly string[] = ['crx']

const FIXED_RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  ...RESERVED_SCHEMES, 'chrome', 'devtools', 'view-source', ...NEVER_EXTERNAL_SCHEMES, ...OWN_GRAMMAR_SCHEMES, ...REGISTERED_BY_ORIVON_SCHEMES,
  ...IANA_PERMANENT_SCHEMES
])

/** Whether `scheme` is, or starts with, one of the names Orivon and Chromium keep for their own schemes (`RESERVED_SCHEME_PREFIXES`), in any case. */
export function hasReservedSchemePrefix (scheme: string): boolean {
  const name = scheme.toLowerCase()
  return RESERVED_SCHEME_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/** Whether `scheme` is one of the fixed lists above or starts with a reserved prefix. The schemes a built-in descriptor serves are not in it: `isReservedScheme` in `src/integrations/reserved.ts` adds them. */
export function isFixedReservedScheme (scheme: string): boolean {
  return FIXED_RESERVED_SCHEMES.has(scheme.toLowerCase()) || hasReservedSchemePrefix(scheme)
}
