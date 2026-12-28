// The DNS search domains of a computer, as the places other than the registry print them: `resolv.conf`, the `LOCALDOMAIN` variable and `scutil --dns`.
// The operating system's resolver applies them to the one-label name `wpad`. Only the domains are read. Pure.

/** The resolver reads at most this many search domains. */
const MOST_DOMAINS = 6

/** The search domains of the `LOCALDOMAIN` variable, whose whitespace-separated names the resolver of the C library takes in place of everything `resolv.conf` says. */
export function parseLocalDomain (value: string | undefined): string[] {
  return (value ?? '').split(/\s+/).filter((word) => word !== '' && word !== '.').slice(0, MOST_DOMAINS)
}

/** The search domains of `resolv.conf`: the entries of the last `search` or `domain` line, which override each other, as the resolver takes them. */
export function parseResolvConf (text: string): string[] {
  let domains: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.startsWith('#') || line.startsWith(';')) continue
    const words = line.split(/[ \t]+/).filter((word) => word !== '')
    if (/^(?:search|domain)(?:[ \t]|$)/.test(line)) domains = (words[0] === 'domain' ? words.slice(1, 2) : words.slice(1)).filter((word) => word !== '.')
  }
  return domains.slice(0, MOST_DOMAINS)
}

const SEARCH_DOMAIN = /^search domain\[(\d+)\]\s*:\s*(\S+)$/
const SECTION_SCOPED = 'DNS configuration (for scoped queries)'
/** Domains macOS keeps for multicast name resolution, which no site's `wpad` is under. */
const MULTICAST = /(?:^|\.)(?:local|arpa)$/

interface Resolver {
  readonly scoped: boolean
  /** Whether the resolver names a domain it answers alone. */
  readonly named: boolean
  readonly search: ReadonlyArray<readonly [number, string]>
}

function resolversOf (output: string): Resolver[] {
  const resolvers: Resolver[] = []
  let scoped = false
  let current: { named: boolean, search: Array<readonly [number, string]> } | undefined
  const close = (): void => {
    if (current !== undefined) resolvers.push({ scoped, ...current })
    current = undefined
  }
  for (const raw of output.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line === SECTION_SCOPED) {
      close()
      scoped = true
    } else if (/^resolver #\d+$/.test(line)) {
      close()
      current = { named: false, search: [] }
    } else if (current !== undefined) {
      const entry = line.trim()
      const found = SEARCH_DOMAIN.exec(entry)
      if (found !== null) current.search.push([Number(found[1]), found[2] as string])
      else if (/^domain\s*:/.test(entry)) current.named = true
    }
  }
  close()
  return resolvers
}

/**
 * The search domains the default resolver of `scutil --dns` has, in the order of their index: the first resolver that names no domain of its own and has a search
 * domain, in the section for ordinary queries, else in the one for scoped queries. A resolver that names a domain answers that domain alone, and macOS applies the
 * default resolver's list to a name of one label.
 */
export function parseScutilDns (output: string): string[] {
  const defaults = resolversOf(output).filter((resolver) => !resolver.named && resolver.search.length > 0)
  const chosen = defaults.find((resolver) => !resolver.scoped) ?? defaults[0]
  if (chosen === undefined) return []
  return [...chosen.search].sort((a, b) => a[0] - b[0]).map(([, domain]) => domain).filter((domain) => !MULTICAST.test(domain.toLowerCase())).slice(0, MOST_DOMAINS)
}
