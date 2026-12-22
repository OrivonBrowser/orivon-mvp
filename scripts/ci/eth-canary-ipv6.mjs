/**
 * A network with only IPv6 for the eth canary (eth-canary-network.mjs), as a mobile operator gives: the namespace has
 * no IPv4 route (one adapter has an IPv4 address that leads nowhere, as a container bridge does), its DNS server answers every name with an address made from the IPv4 one (DNS64,
 * unbound) and a translator outside carries the connections on (NAT64, tayga).
 *
 * The runner has no IPv6 of its own, and a person on such a network does: the DNS server sets a name's real AAAA
 * record aside, and the servers Orivon is known to ask are still reached at their own IPv6 address, which is turned
 * into their IPv4 one on the way. Any other real IPv6 address, a peer's among them, cannot be reached here.
 */
import { spawnSync } from 'node:child_process'
import { Resolver } from 'node:dns/promises'

export const OUTER_V6 = '2001:db8:e7::1'
const INNER_V6 = '2001:db8:e7::2'
/** The well-known prefix of RFC 6052, which `ipv4only.arpa` reveals to a program that looks (RFC 7050). */
export const NAT64_PREFIX = '64:ff9b::'
const POOL = '192.168.255.0/24'
const TUN = 'nat64'
const TAYGA_CONF = '/etc/tayga-ethnet.conf'
const TAYGA_PID = '/run/tayga-ethnet.pid'
const UNBOUND_CONF = '/etc/unbound/ethnet.conf'
const UNBOUND_PID = '/run/unbound-ethnet.pid'

const MAP = 'ethnet6'

/** Every host named by an https address in `sources`. */
export const hostsIn = (sources) => [...new Set([...sources.join('\n').matchAll(/https:\/\/([a-z0-9][a-z0-9.-]+[a-z0-9])/gi)].map((match) => match[1].toLowerCase()))]

/** The IPv6 addresses of `hosts`, each with an IPv4 address of the same host. A host with no AAAA record gives none. */
export async function dualStack (hosts, upstream) {
  const resolver = new Resolver({ timeout: 3000, tries: 2 })
  resolver.setServers([upstream])
  const found = await Promise.all(hosts.map(async (host) => {
    const [six, four] = await Promise.all([resolver.resolve6(host).catch(() => []), resolver.resolve4(host).catch(() => [])])
    return four.length === 0 ? [] : six.map((address) => [address, four[0]])
  }))
  return [...new Map(found.flat()).entries()]
}

/** The nftables table that carries a known server's own IPv6 address to the translator. */
export const mapRules = (pairs, link) => `table ip6 ${MAP} {
  chain prerouting {
    type nat hook prerouting priority -100; policy accept;
${pairs.map(([six, four]) => `    iifname "${link}" ip6 daddr ${six} dnat to ${NAT64_PREFIX}${four}\n`).join('')}  }
}
`

export const taygaConf = () => `tun-device ${TUN}
ipv4-addr 192.168.255.1
ipv6-addr 2001:db8:e7:ffff::1
prefix ${NAT64_PREFIX}/96
dynamic-pool ${POOL}
`

export const unboundConf = (upstream) => `server:
  interface: ${OUTER_V6}
  access-control: 2001:db8:e7::/64 allow
  module-config: "dns64 iterator"
  dns64-prefix: ${NAT64_PREFIX}/96
  dns64-ignore-aaaa: "."
  pidfile: "${UNBOUND_PID}"
  chroot: ""
  username: ""
  use-syslog: no
  do-not-query-localhost: no
forward-zone:
  name: "."
  forward-addr: ${upstream}
`

const rules = (outer) => [
  ['iptables', ['-t', 'nat'], 'POSTROUTING', ['-s', POOL, '-j', 'MASQUERADE']],
  ['iptables', [], 'FORWARD', ['-i', TUN, '-j', 'ACCEPT']],
  ['iptables', [], 'FORWARD', ['-o', TUN, '-j', 'ACCEPT']],
  ['ip6tables', [], 'FORWARD', ['-i', outer, '-j', 'ACCEPT']],
  ['ip6tables', [], 'FORWARD', ['-o', outer, '-j', 'ACCEPT']]
]

export function setUpIpv6 ({ ns, outer, inner, upstream, pairs, sudo }) {
  if (spawnSync('sh', ['-c', 'command -v tayga && command -v unbound && command -v strace']).status !== 0) {
    sudo(['sh', '-c', 'apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y tayga unbound strace'])
    sudo(['systemctl', 'stop', 'unbound', 'tayga'], { optional: true })
  }
  const inside = (command) => sudo(['ip', 'netns', 'exec', ns, ...command])
  sudo(['ip', 'netns', 'add', ns])
  sudo(['ip', 'link', 'add', outer, 'type', 'veth', 'peer', 'name', inner])
  sudo(['ip', 'link', 'set', inner, 'netns', ns])
  sudo(['ip', '-6', 'addr', 'add', `${OUTER_V6}/64`, 'dev', outer, 'nodad'])
  sudo(['ip', 'link', 'set', outer, 'up'])
  inside(['ip', 'link', 'set', 'lo', 'up'])
  inside(['ip', '-6', 'addr', 'add', `${INNER_V6}/64`, 'dev', inner, 'nodad'])
  inside(['ip', 'link', 'set', inner, 'up'])
  inside(['ip', '-6', 'route', 'add', 'default', 'via', OUTER_V6])
  // A container bridge or a virtual machine's adapter: an IPv4 address that leads nowhere, which many computers have.
  inside(['ip', 'link', 'add', 'docker0', 'type', 'dummy'])
  inside(['ip', 'addr', 'add', '172.17.0.1/16', 'dev', 'docker0'])
  inside(['ip', 'link', 'set', 'docker0', 'up'])
  sudo(['mkdir', '-p', `/etc/netns/${ns}`])
  sudo(['tee', `/etc/netns/${ns}/resolv.conf`], { input: `nameserver ${OUTER_V6}\n` })
  sudo(['sysctl', '-qw', 'net.ipv4.ip_forward=1', 'net.ipv6.conf.all.forwarding=1'])
  sudo(['tee', TAYGA_CONF], { input: taygaConf() })
  sudo(['tayga', '-c', TAYGA_CONF, '--mktun'])
  sudo(['ip', 'link', 'set', TUN, 'up'])
  sudo(['ip', 'route', 'add', POOL, 'dev', TUN])
  sudo(['ip', '-6', 'route', 'add', `${NAT64_PREFIX}/96`, 'dev', TUN])
  sudo(['tayga', '-c', TAYGA_CONF, '-p', TAYGA_PID])
  for (const [tool, table, chain, rule] of rules(outer)) {
    if (spawnSync('sudo', [tool, ...table, '-C', chain, ...rule]).status !== 0) sudo([tool, ...table, '-I', chain, ...rule])
  }
  sudo(['nft', '-f', '-'], { input: mapRules(pairs, outer) })
  sudo(['tee', UNBOUND_CONF], { input: unboundConf(upstream) })
  sudo(['unbound', '-c', UNBOUND_CONF])
}

export function tearDownIpv6 ({ sudo }) {
  sudo(['nft', 'delete', 'table', 'ip6', MAP], { optional: true })
  sudo(['sh', '-c', `for f in ${TAYGA_PID} ${UNBOUND_PID}; do [ -f $f ] && kill $(cat $f); rm -f $f; done; ip link del ${TUN} 2>/dev/null; true`], { optional: true })
}

/**
 * What a connect trace (strace -yy) says was dialled over TCP and could not be: an IPv4 address beyond this computer,
 * or an IPv6 one with no way there. A UDP connect sends nothing and is how addresses are put in order, so it is left out.
 */
export function deadDials (trace) {
  const counts = new Map()
  for (const line of trace.split('\n')) {
    if (!line.includes('<TCP')) continue
    const v4 = /sa_family=AF_INET, sin_port=htons\((\d+)\), sin_addr=inet_addr\("([\d.]+)"\)/.exec(line)
    const v6 = /sa_family=AF_INET6, sin6_port=htons\((\d+)\).*?inet_pton\(AF_INET6, "([0-9a-f:.]+)"/.exec(line)
    const found = v4 ?? (/ENETUNREACH|EHOSTUNREACH/.test(line) ? v6 : null)
    if (found === null || /^(127\.|0\.0\.0\.0)|^::1?$/.test(found[2])) continue
    const address = `${v4 === null ? `[${found[2]}]` : found[2]}:${found[1]}`
    counts.set(address, (counts.get(address) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}
