import type { PlatformCrx } from './types.js'

/** The address filters of `webNavigation`, as Chrome's `events.UrlFilter` reads them. All matching happens in the page. */
export function urlFiltersWorld (): void {
  const crx = (globalThis as unknown as { __crx: PlatformCrx }).__crx
  type Test = (url: URL) => boolean
  // Taken now: filters are compiled and matched after the page may have closed off its globals.
  const { Array, Error, Number, Object, RegExp, String, TypeError, URL, parseInt } = globalThis

  const dotted = (value: string): string => value.startsWith('.') ? value : '.' + value
  const withQuestion = (value: string): string => value === '' || value.startsWith('?') ? value : '?' + value
  const bare = (url: URL): string => url.href.split('#')[0] as string

  /** The bytes of an address in the URL parser's own form; undefined for a name. */
  const bytes = (host: string): number[] | undefined => {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').map(Number)
    if (!host.startsWith('[')) return undefined
    const halves = host.slice(1, -1).split('::')
    const groups = (part: string | undefined): number[] => part ? part.split(':').map((group) => parseInt(group, 16)) : []
    const head = groups(halves[0])
    const tail = groups(halves[1])
    const zeros = halves.length > 1 ? new Array<number>(8 - head.length - tail.length).fill(0) : []
    return [...head, ...zeros, ...tail].flatMap((group) => [group >> 8, group & 255])
  }

  const cidr = (block: unknown): ((address: number[]) => boolean) => {
    const invalid = new Error(`Invalid CIDR block '${String(block)}'`)
    const match = typeof block === 'string' ? /^([0-9a-fA-F:.]+)\/(\d+)$/.exec(block) : null
    if (match === null) throw invalid
    const text = match[1] as string
    let network: number[] | undefined
    try {
      network = bytes(new URL(`http://${text.includes(':') ? `[${text}]` : text}/`).hostname)
    } catch {
      throw invalid
    }
    const bits = Number(match[2])
    if (network === undefined || bits > network.length * 8) throw invalid
    const from = network
    return (address) => {
      if (address.length !== from.length) return false
      for (let bit = 0; bit < bits; bit++) {
        const mask = 128 >> (bit % 8)
        if (((address[bit >> 3] as number) & mask) !== ((from[bit >> 3] as number) & mask)) return false
      }
      return true
    }
  }

  const condition = (key: string, value: any): Test => {
    const invalid = (): never => { throw new TypeError(`Invalid value for url filter '${key}'`) }
    const text = (): string => typeof value === 'string' ? value : invalid()
    const list = (): any[] => Array.isArray(value) ? value : invalid()
    const compare = (op: string, subject: (url: URL) => string, wanted: string): Test => {
      if (op === 'Contains') return (url) => subject(url).includes(wanted)
      if (op === 'Equals') return (url) => subject(url) === wanted
      if (op === 'Prefix') return (url) => subject(url).startsWith(wanted)
      return (url) => subject(url).endsWith(wanted)
    }
    const match = /^(host|path|query|url)(Contains|Equals|Prefix|Suffix)$/.exec(key)
    if (match !== null) {
      const [, part, op] = match as unknown as [string, string, string]
      if (part === 'host') {
        const wanted = op === 'Equals' || op === 'Prefix' ? dotted(text()) : text()
        return compare(op, (url) => '.' + url.hostname, wanted)
      }
      if (part === 'path') return compare(op, (url) => url.pathname, text())
      if (part === 'query') return compare(op, (url) => url.search, op === 'Equals' || op === 'Prefix' ? withQuestion(text()) : text())
      return compare(op, bare, text())
    }
    if (key === 'urlMatches' || key === 'originAndPathMatches') {
      const pattern = new RegExp(text())
      return key === 'urlMatches'
        ? (url) => pattern.test(bare(url))
        : (url) => pattern.test(bare(url).split('?')[0] as string)
    }
    if (key === 'schemes') {
      const schemes = list()
      return (url) => schemes.includes(url.protocol.slice(0, -1))
    }
    if (key === 'ports') {
      const ports = list()
      const defaults: Record<string, number> = { 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443, 'ftp:': 21 }
      return (url) => {
        const port = url.port === '' ? defaults[url.protocol] : Number(url.port)
        if (port === undefined) return false
        return ports.some((range) => Array.isArray(range) ? port >= range[0] && port <= range[1] : port === range)
      }
    }
    if (key === 'cidrBlocks') {
      const blocks = list().map(cidr)
      return (url) => {
        const address = bytes(url.hostname)
        return address !== undefined && blocks.some((inside) => inside(address))
      }
    }
    throw new Error(`Unsupported url filter '${key}'`)
  }

  crx.urlFilter = (filters: any) => {
    const listed = filters?.url
    if (listed === undefined || listed === null) return () => true
    if (!Array.isArray(listed)) throw new TypeError('filters.url should be an array.')
    const any: Test[][] = listed.map((filter: unknown) => {
      if (typeof filter !== 'object' || filter === null) throw new TypeError('Each url filter should be an object.')
      return Object.entries(filter).filter(([, value]) => value !== undefined).map(([key, value]) => condition(key, value))
    })
    if (any.length === 0) return () => true
    return (address) => {
      let url: URL
      try {
        url = new URL(String(address))
      } catch {
        return false
      }
      return any.some((every) => every.every((test) => test(url)))
    }
  }
}
