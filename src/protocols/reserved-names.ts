// The top-level names and the address schemes no protocol and no installed integration may claim. Plain data with no
// import, so the shell, the protocol descriptors and the registry of integrations (which adds the ICANN names and the
// schemes of the built-in protocols to it) read one list.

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
 * Every scheme IANA lists as permanent (the URI Schemes registry), as a pinned snapshot: what means something outside the browser is
 * checked against it as namespaces are against the ICANN top-level domains. Refresh it from the registry's CSV, keeping the rows whose
 * status is Permanent. A scheme with a dot, a plus or a hyphen (`coap+tcp`, `z39.50r`) cannot be an address scheme here, so none is listed.
 */
export const IANA_PERMANENT_SCHEMES: ReadonlySet<string> = new Set([
  'aaa', 'aaas', 'about', 'acap', 'acct', 'cap', 'cid', 'coap', 'coaps', 'crid', 'data', 'dav', 'dict', 'dns', 'doi',
  'dtn', 'example', 'file', 'ftp', 'geo', 'go', 'gopher', 'h323', 'http', 'https', 'iax', 'icap', 'im', 'imap',
  'info', 'ipn', 'ipp', 'ipps', 'iris', 'jabber', 'ldap', 'leaptofrogans', 'mailto', 'mid', 'msrp', 'msrps', 'mt',
  'mtqp', 'mupdate', 'news', 'nfs', 'ni', 'nih', 'nntp', 'opaquelocktoken', 'pkcs11', 'pop', 'pres', 'reload',
  'rtsp', 'rtsps', 'rtspu', 'service', 'session', 'shttp', 'sieve', 'sip', 'sips', 'sms', 'snmp', 'stun', 'stuns',
  'tag', 'tel', 'telnet', 'tftp', 'thismessage', 'tip', 'tn3270', 'turn', 'turns', 'tv', 'urn', 'vemmi', 'vnc', 'ws',
  'wss', 'xcon', 'xmpp'
])

const FIXED_RESERVED_SCHEMES: ReadonlySet<string> = new Set([
  ...RESERVED_SCHEMES, 'chrome', 'devtools', 'view-source', ...NEVER_EXTERNAL_SCHEMES, ...OWN_GRAMMAR_SCHEMES, ...IANA_PERMANENT_SCHEMES
])

/** Whether `scheme` is one of the fixed lists above or starts with a reserved prefix. The schemes a built-in descriptor serves are not in it: `isReservedScheme` in `src/integrations/reserved.ts` adds them. */
export function isFixedReservedScheme (scheme: string): boolean {
  const name = scheme.toLowerCase()
  return FIXED_RESERVED_SCHEMES.has(name) || RESERVED_SCHEME_PREFIXES.some((prefix) => name.startsWith(prefix))
}
