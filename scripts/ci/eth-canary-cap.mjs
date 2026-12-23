/**
 * A national network that lets a connection to some hosting networks begin and freezes it: once 16 kB have come in,
 * nothing more does, so a small answer passes and a longer one never ends. The rows, their nftables rules and what
 * they froze, for eth-canary-network.mjs.
 */
import { lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { get } from 'node:https'
import { FILTERED } from './eth-canary-filter.mjs'

/** What a connection carries in before it freezes, its handshake and headers counted. */
export const CAP_BYTES = 16 * 1024

/** Each hosting network's IPv4 ranges, with the day they were read. */
const RANGES = JSON.parse(readFileSync(new URL('eth-canary-ranges.json', import.meta.url), 'utf8'))
const HOSTING = Object.keys(RANGES.networks)

const FIRST_BEACON = 'ethereum-beacon-api.publicnode.com'
const LOOKUPS = 'delegated-ipfs.dev'

const CUT_CONTENT = 'the site\'s blocks come from gateways in the ranges that freeze, and a block over 16 kB never ends'
const CUT_CHAIN = 'the light client\'s first answers are over 16 kB each, and no beacon server gives them in parts'
const BLOCKED = 'with the first beacon server refused the second one\'s block is often too old, and with every DNS-over-HTTPS server dropped the IPFS node\'s name lookups outlast the time its searches have'

/**
 * `cap` names the networks whose connections freeze, or `all` for every connection there is. `strict-` rows are the kinds
 * of blocking a strict country uses at once; `doh` is every DNS-over-HTTPS server the browser could ask, given by the caller.
 * @param {{ drop: string[], ips: string[] }} doh
 */
export const capRows = (doh) => {
  const strict = { known: BLOCKED, filtered: FILTERED, block: { ...doh, reject: [FIRST_BEACON, LOOKUPS] } }
  return [
    { id: 'cap-16k-cloudflare', cap: ['cloudflare'], known: CUT_CONTENT },
    { id: 'cap-16k-hosting', cap: HOSTING, known: CUT_CONTENT },
    { id: 'cap-16k-all', cap: 'all', known: CUT_CHAIN },
    { id: 'strict-dns-first', ...strict },
    { id: 'strict-all', ...strict, cap: HOSTING }
  ]
}

/** The ranges of the networks a row names. */
export const rangesOf = (networks) => networks.flatMap((network) => RANGES.networks[network].v4.flatMap((line) => line.split(' ')))

/** The sets a cap needs in the row's table: whose connections freeze, and each connection that did. */
export function capSets (cap) {
  const capped = cap === 'all' ? '' : `  set capped {\n    type ipv4_addr\n    flags interval\n    elements = { ${rangesOf(cap).join(', ')} }\n  }\n`
  return `${capped}  set frozen {\n    type ipv4_addr . inet_proto . inet_service . inet_service\n    flags dynamic\n    size 65535\n  }\n`
}

/** The rules, on what comes in: what a connection carried is counted by the kernel, so nothing sent before is lost. */
export function capRules (into, cap, resolver) {
  const from = cap === 'all' ? '' : ' ip saddr @capped'
  return [
    ...(cap === 'all' ? [`${into} ip saddr ${resolver} meta l4proto { tcp, udp } th sport 53 accept`] : []),
    `${into}${from} meta l4proto { tcp, udp } ct reply bytes > ${CAP_BYTES} update @frozen { ip saddr . meta l4proto . th sport . th dport } counter drop`
  ]
}

/** What the probe downloads, by network; one that cannot be reached says nothing of the cap. */
const LONG_ANSWERS = {
  cloudflare: 'https://speed.cloudflare.com/__down?bytes=200000',
  hetzner: 'https://fsn1-speed.hetzner.com/100MB.bin',
  ovh: 'https://proof.ovh.net/files/1Mb.dat'
}

/** How much of a long answer comes in before it is quiet for `quietMs`. */
function download (url, quietMs) {
  return new Promise((done) => {
    let arrived = 0
    const request = get(url, { agent: false, family: 4 }, (response) => {
      response.on('data', (chunk) => {
        arrived += chunk.length
        if (arrived > 4 * CAP_BYTES) end('went on')
      })
      response.once('end', () => end('ended'))
      response.once('error', () => end('broke'))
    })
    const end = (got) => { request.destroy(); done({ host: new URL(url).hostname, got, arrived }) }
    request.setTimeout(quietMs, () => end('froze'))
    request.once('error', (error) => end(error.code ?? error.message))
  })
}

/** Run inside the namespace: one long answer from each network a row caps. */
export const probeCap = (cap) => Promise.all((cap === 'all' ? Object.keys(LONG_ANSWERS) : cap).flatMap((network) => LONG_ANSWERS[network] ?? []).map((url) => download(url, 8000)))

/** `undefined` says every long answer that began was cut, and at least one began. */
export function capNotApplied (probed = []) {
  const long = probed.filter(({ got, arrived }) => got === 'went on' || arrived > CAP_BYTES)
  if (long.length > 0) return `not capped: ${long.map(({ host, arrived }) => `${host} sent ${arrived} bytes`).join(', ')}`
  return probed.some(({ got }) => got === 'froze') ? undefined : `no long answer could be tried: ${probed.map(({ host, got }) => `${host} ${got}`).join(', ')}`
}

/** What `nft -j list set` printed of the connections that froze, one address each. */
export const frozenEntries = (json) => JSON.parse(json).nftables.flatMap((item) => item.set?.elem ?? []).map((element) => (element.elem?.val ?? element).concat[0])

/** The connections that froze, by the servers Orivon is known to ask; the rest are counted together. */
export function frozenSaid (addresses, names) {
  const byHost = Map.groupBy(addresses, (address) => names.get(address)?.join(' or ') ?? 'others')
  const listed = [...byHost].sort((a, b) => Number(a[0] === 'others') - Number(b[0] === 'others') || b[1].length - a[1].length)
  return addresses.length === 0 ? 'no connection reached the cap' : `froze ${addresses.length} connections: ${listed.map(([host, all]) => `${host} x${all.length}`).join(', ')}`
}

/** Every address of `hosts` with the hosts that have it. */
export async function namesOf (hosts) {
  const names = new Map()
  await Promise.all(hosts.map(async (host) => {
    for (const { address } of await lookup(host, { all: true, family: 4 }).catch(() => [])) names.set(address, [...names.get(address) ?? [], host].sort())
  }))
  return names
}
