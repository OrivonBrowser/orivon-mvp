// The road a read of a public page leaves by. While the name relay runs a read is `pinned`: the relay looks the name up once, the fence judges every address, and the
// request is made to the address that was judged, so what the session's proxy would do with a name is not in the road. Otherwise the road is told from the
// answer the session gives for the proxy of its address (`resolveProxy`, a script's list such as `PROXY host:port; DIRECT`). A proxy resolves the name itself
// and connects, so what a read reaches through one is what the proxy can reach: when the proxy sits on this computer or a local network that is the person's
// own network, and nothing of the page's address can be judged from here. This judges the proxy's host with the fence every address of a read passes, and a
// read is refused before any request when one is inside. Electron-free: the answer and the resolver are handed in by the installers (`session-ledger.ts`,
// `../../standards/install-web-fetch.ts`, `../install-hosted-roads.ts`).
import { checkUrl, type FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import { isFoundName, type IsFoundName } from '../found-names.js'

/**
 * `server`: the response comes from the page's own server, whose address is judged. `proxied`: it comes from a proxy on a public host, whose network is
 * not the person's, so only a response from an inside address is refused. `unjudged`: a tunnel's front, or the open road of a test build. `inside-proxy`:
 * refused. `pinned`: the name relay looked the name up, the address was judged, and the request is made to that address and no other.
 */
export type ReadRoad = 'server' | 'proxied' | 'unjudged' | 'inside-proxy' | 'pinned'

export type ProxyResolver = FenceHost['resolveHost']

/** An entry of a proxy answer. `host` is absent for a proxy entry that cannot be read, which is judged as inside. */
export type ProxyEntry = { readonly direct: true } | { readonly direct: false, readonly host: string | undefined }

/** The words the session uses for a proxy of each kind. */
const PROXY_WORDS = new Set(['PROXY', 'HTTP', 'HTTPS', 'SOCKS', 'SOCKS4', 'SOCKS5', 'QUIC'])
const BRACKETED = /^\[([0-9a-f:.]+)\](?::\d{1,5})?$/i
const PLAIN = /^([a-z0-9._-]+)(?::\d{1,5})?$/i

function hostOf (target: string | undefined): string | undefined {
  if (target === undefined) return undefined
  return (BRACKETED.exec(target) ?? PLAIN.exec(target))?.[1]
}

/** The entries of a proxy answer, in the order the session tries them. An empty answer has none. */
export function parseProxyAnswer (answer: string): readonly ProxyEntry[] {
  return answer.split(';').map((entry) => entry.trim()).filter((entry) => entry !== '').map((entry): ProxyEntry => {
    const [word = '', target, ...extra] = entry.split(/\s+/)
    const kind = word.toUpperCase()
    if (kind === 'DIRECT' && target === undefined) return { direct: true }
    return { direct: false, host: PROXY_WORDS.has(kind) && extra.length === 0 ? hostOf(target) : undefined }
  })
}

/**
 * Whether the fence refuses the host of a proxy: this computer, a local network, or a name that resolves to either, to nothing, or not at all. The port is the proxy's own.
 * A host under a domain found for a proxy is refused unasked: only its carrier looks such a name up, and Chromium's launch rules refuse the lookup only for a domain found
 * before the browser started, so the resolver handed in would put the name to DNS for any other.
 */
async function isInside (host: string | undefined, resolveHost: ProxyResolver, found: IsFoundName): Promise<boolean> {
  if (host === undefined || found(host)) return true
  try {
    const check = await checkUrl(`https://${host.includes(':') ? `[${host}]` : host}/`, { resolveHost }, { scheme: 'https', ports: ['443'] })
    return !check.ok
  } catch {
    return true
  }
}

/**
 * The road of a read from the proxy answer for its address: `undefined` when the session could not say. Every proxy of the list is judged, in order, because
 * the session moves to the next entry when one does not answer, so a read that depends on which of them is up is refused when any is inside. A list whose first
 * entry is `DIRECT` is the server's road, the one the session uses unless that connection fails.
 */
export async function roadOf (answer: string | undefined, resolveHost: ProxyResolver, open = false, found: IsFoundName = isFoundName): Promise<ReadRoad> {
  const entries = answer === undefined ? [] : parseProxyAnswer(answer)
  const proxies = entries.filter((entry): entry is Extract<ProxyEntry, { direct: false }> => !entry.direct)
  if (proxies.length === 0) return 'server'
  if (open) return 'unjudged'
  for (const proxy of proxies) {
    if (await isInside(proxy.host, resolveHost, found)) return 'inside-proxy'
  }
  return entries[0]?.direct === true ? 'server' : 'proxied'
}

/** How a request leaves, as `ownRouteFor` says, and whether the name relay runs now. */
export interface ReadWhere {
  readonly route: 'ordinary' | 'tunnel' | 'direct'
  readonly relayRuns: boolean
}

/**
 * The road of one request of a read of a public page, the one place it is chosen. A tunnel's far end resolves the name, so its road is `unjudged`. While the relay runs
 * and the request does not leave by a tunnel the road is `pinned`, and the session's proxy is not asked: the request goes to an address that was judged, so a
 * proxy on this computer or a local network resolves nothing that is used. Otherwise it is `roadOf` the answer for the address; `open` is the open road of a test build.
 */
export async function readRoadOf (where: ReadWhere, proxyAnswer: () => Promise<string | undefined>, resolveHost: ProxyResolver, open = false): Promise<ReadRoad> {
  if (where.route === 'tunnel') return 'unjudged'
  if (where.relayRuns) return 'pinned'
  return await roadOf(await proxyAnswer(), resolveHost, open)
}
