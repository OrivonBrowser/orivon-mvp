/**
 * A network with only IPv6 for the eth canary (eth-canary-network.mjs), as a mobile operator gives: the namespace has
 * no IPv4 address or route, its DNS server answers every name with an address made from the IPv4 one (DNS64,
 * unbound) and a translator outside carries the connections on (NAT64, tayga). The runner has no IPv6 of its own, so
 * a name's real AAAA record is set aside and a real IPv6 address cannot be reached: a server that a person on such a
 * network would reach directly is reached through the translator or not at all.
 */
import { spawnSync } from 'node:child_process'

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

export function setUpIpv6 ({ ns, outer, inner, upstream, sudo }) {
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
  sudo(['tee', UNBOUND_CONF], { input: unboundConf(upstream) })
  sudo(['unbound', '-c', UNBOUND_CONF])
}

export function tearDownIpv6 ({ sudo }) {
  sudo(['sh', '-c', `for f in ${TAYGA_PID} ${UNBOUND_PID}; do [ -f $f ] && kill $(cat $f); rm -f $f; done; ip link del ${TUN} 2>/dev/null; true`], { optional: true })
}

/** What a connect trace says was dialled and could not be: an IPv4 address beyond this computer, or an IPv6 one with no way there. */
export function deadDials (trace) {
  const counts = new Map()
  for (const line of trace.split('\n')) {
    const v4 = /sa_family=AF_INET, sin_port=htons\((\d+)\), sin_addr=inet_addr\("([\d.]+)"\)/.exec(line)
    const v6 = /sa_family=AF_INET6, sin6_port=htons\((\d+)\).*?inet_pton\(AF_INET6, "([0-9a-f:.]+)"/.exec(line)
    const found = v4 ?? (/ENETUNREACH|EHOSTUNREACH/.test(line) ? v6 : null)
    if (found === null || /^(127\.|0\.0\.0\.0)|^::1?$/.test(found[2])) continue
    const address = `${v4 === null ? `[${found[2]}]` : found[2]}:${found[1]}`
    counts.set(address, (counts.get(address) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}
