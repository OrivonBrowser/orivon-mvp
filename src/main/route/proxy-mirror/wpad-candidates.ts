// Where a proxy script is looked for when the computer finds its own: the address DHCP gave (Windows only, as Chromium asks DHCP on
// Windows alone), then `http://wpad.<domain>/wpad.dat` for the DNS domain the computer is in, which Chromium reaches by resolving
// the one label `wpad` and letting the operating system add its search domains. Pure.

/** Most addresses one search tries: each is a fetch, in order, until one gives a script. */
export const MOST_CANDIDATES = 8

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const MOST_ADDRESS_LENGTH = 2_048

/** `domain` as lower-case labels without the dots at its ends, or undefined where it is not a host name. */
function normalised (domain: string): string[] | undefined {
  const labels = domain.toLowerCase().replace(/\.+$/, '').split('.')
  return domain.length <= 248 && labels.every((label) => LABEL.test(label)) ? labels : undefined
}

/** The domain and each parent that keeps two labels, as the Windows DNS client devolves its primary suffix; the domain alone where it has one label. Nothing for a text that is no domain. */
export function devolved (domain: string): string[] {
  const labels = normalised(domain)
  if (labels === undefined) return []
  const suffixes: string[] = []
  for (let from = 0; from < Math.max(labels.length - 1, 1); from += 1) suffixes.push(labels.slice(from).join('.'))
  return suffixes
}

/** The address DHCP gave as a fetch may use it: `http:` with a host and no credential, written as a URL parser writes it. */
function dhcpAddress (text: string): string | undefined {
  if (text.length > MOST_ADDRESS_LENGTH) return undefined
  try {
    const url = new URL(text)
    return url.protocol === 'http:' && url.hostname !== '' && url.username === '' && url.password === '' ? url.href : undefined
  } catch {
    return undefined
  }
}

export interface WpadFacts {
  /** The addresses DHCP gave (option 252), in the order of the interfaces. */
  readonly dhcp: readonly string[]
  /** The DNS domains the computer is in, in the order the operating system tries them. */
  readonly domains: readonly string[]
  /** Whether the operating system also tries each parent of a domain that keeps two labels (Windows does, macOS and Linux try the list as it stands). */
  readonly devolve: boolean
}

/** The addresses to fetch, in the order they are tried, each once, at most `MOST_CANDIDATES`. */
export function wpadCandidates (facts: WpadFacts): string[] {
  const found = new Set<string>()
  for (const text of facts.dhcp) {
    const address = dhcpAddress(text)
    if (address !== undefined) found.add(address)
  }
  for (const domain of facts.domains) {
    for (const suffix of facts.devolve ? devolved(domain) : devolved(domain).slice(0, 1)) found.add(`http://wpad.${suffix}/wpad.dat`)
  }
  return [...found].slice(0, MOST_CANDIDATES)
}
