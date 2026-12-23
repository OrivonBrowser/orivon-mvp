/**
 * What a bad-network row does to the network, and whether it took (./eth-canary-network.mjs): pure.
 */
import { capNotApplied, capRules, capSets } from './eth-canary-cap.mjs'
import { NAT64_PREFIX } from './eth-canary-ipv6.mjs'
import { verdict } from './eth-canary-network-table.mjs'
import { portsNotApplied, webPortRules } from './eth-canary-ports.mjs'
import { CONTROL_HOST } from './eth-canary-probe.mjs'
import { DIRECT_SET, proxyNotApplied, proxyRules } from './eth-canary-proxy.mjs'

export const OUTER = 'veth-eth'
export const TABLE = 'ethnet'

/**
 * netem arguments for what leaves the namespace (`up`) and what arrives (`down`): the delay is added one way.
 * @param {{ delayMs?: number, lossPct?: number, rateKbit?: number }} netem
 */
export function netemArgs ({ delayMs, lossPct, rateKbit }) {
  const shape = [...(lossPct === undefined ? [] : ['loss', `${lossPct}%`]), ...(rateKbit === undefined ? [] : ['rate', `${rateKbit}kbit`])]
  const limit = rateKbit === undefined ? '10000' : '100'
  const up = [...(delayMs === undefined ? [] : ['delay', `${delayMs}ms`]), ...shape]
  return { up: up.length === 0 ? [] : [...up, 'limit', limit], down: shape.length === 0 ? [] : [...shape, 'limit', limit] }
}

const fromInside = `iifname "${OUTER}"`
const intoIt = `oifname "${OUTER}"`

/**
 * The nftables ruleset of a row, on the forwarding hook, so a block is silent as a firewall's is and only the
 * namespace's traffic meets it. `drop` and `reject` are IPv4 addresses; `resolver` is the one DNS server UDP may reach;
 * `webPortsOnly` lets out only DNS and TCP 80 and 443 (eth-canary-ports.mjs), and `proxy` records every connection
 * and refuses them all where the system's proxy is the only way out (eth-canary-proxy.mjs); `cap` freezes connections
 * that have carried 16 kB in (eth-canary-cap.mjs).
 * @param {{ drop?: string[], reject?: string[], udp?: boolean, resolver: string, webPortsOnly?: 'drop' | 'reject', proxy?: { direct?: boolean }, cap?: string[] | 'all' }} blocks
 */
export function ruleset ({ drop = [], reject = [], udp = false, resolver, webPortsOnly, proxy, cap }) {
  const rules = []
  if (drop.length > 0) rules.push(`${fromInside} ip daddr { ${drop.join(', ')} } counter drop`)
  if (reject.length > 0) {
    rules.push(`${fromInside} ip daddr { ${reject.join(', ')} } meta l4proto tcp counter reject with tcp reset`)
    rules.push(`${fromInside} ip daddr { ${reject.join(', ')} } counter reject with icmpx admin-prohibited`)
  }
  if (udp) rules.push(`${fromInside} ip daddr ${resolver} udp dport 53 accept`, `${fromInside} meta l4proto udp counter drop`)
  if (webPortsOnly !== undefined) rules.push(...webPortRules(fromInside, webPortsOnly))
  if (proxy !== undefined) rules.push(...proxyRules(fromInside, proxy.direct === true))
  if (cap !== undefined) rules.push(...capRules(intoIt, cap, resolver))
  return `table inet ${TABLE} {\n${proxy === undefined ? '' : DIRECT_SET}${cap === undefined ? '' : capSets(cap)}  chain forward {\n    type filter hook forward priority -10; policy accept;\n${rules.map((rule) => `    ${rule}\n`).join('')}  }\n}\n`
}

export const goneRules = () => [`${fromInside} counter drop`, `${intoIt} counter drop`]

/** What a row's blocks did, from the probe run inside the namespace; `undefined` says they took. */
export function notApplied (row, probe) {
  if (row.proxy !== undefined) return proxyNotApplied(row, probe)
  if (probe.control !== 'connected') return `${CONTROL_HOST} could not be reached from inside either (${probe.control})`
  if (row.ipv6 === true && (probe.v4Literal !== 'ENETUNREACH' || !String(probe.synthesized).startsWith(NAT64_PREFIX))) return `not IPv6 only: an IPv4 address ${probe.v4Literal}, ipv4only.arpa ${probe.synthesized}`
  const through = (probe.blocked ?? []).filter(({ got, refused }) => got === 'connected' || (refused === true && got !== 'ECONNREFUSED'))
  if (through.length > 0) return `not blocked as asked: ${through.map(({ address, got }) => `${address} ${got}`).join(', ')}`
  if (row.block?.udp === true && (probe.udpOther !== 'no answer' || probe.udpResolver !== 'answered')) return `UDP: another server ${probe.udpOther}, the resolver ${probe.udpResolver}`
  const expected = row.filtered === undefined ? undefined : Object.values(row.filtered)[0] ?? 'ENOTFOUND'
  if (expected !== undefined && probe.filtered !== expected) return `the DNS filter did not answer: ${probe.filtered}`
  if (row.inspect !== undefined && probe.inspected !== 'inspected') return `the connections were not inspected: ${probe.inspected}`
  const ports = row.block?.webPortsOnly === undefined ? undefined : portsNotApplied(row.block.webPortsOnly, probe.closedPort)
  if (ports !== undefined) return ports
  const uncapped = row.cap === undefined ? undefined : capNotApplied(probe.capped)
  if (uncapped !== undefined) return uncapped
  const delay = row.netem?.delayMs
  if (delay !== undefined && probe.controlMs < delay * 0.8) return `a connection took ${probe.controlMs} ms, under the ${delay} ms added`
  return undefined
}

/** A job is red for a row that should open and did not, and for a row that could not be tried as asked. */
export function rowRed (row, outcome) {
  const got = verdict(outcome)
  return got === 'not applied' || got === 'broken' || outcome.proxy?.leak !== undefined || (got === 'failed' && row.known === undefined)
}
