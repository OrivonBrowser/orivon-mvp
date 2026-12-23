/**
 * A network that lets out only DNS and the web's two ports, as a hotel, a campus or an office firewall does: the rows
 * and their nftables rules for eth-canary-network.mjs. UDP to port 443 is refused with the rest.
 */

const DOCS = { site: 'docs.swarm.eth' }

export const WEB_PORTS_ROWS = [
  { id: 'only-web-ports', block: { webPortsOnly: 'drop' } },
  { id: 'only-web-ports-id', site: 'id.orivon.eth', block: { webPortsOnly: 'drop' } },
  { id: 'only-web-ports-swarm', ...DOCS, block: { webPortsOnly: 'drop' }, known: 'the Swarm node is still finding peers when the page gives up: most peers are on other ports' },
  { id: 'only-web-ports-reject', block: { webPortsOnly: 'reject' } }
]

/** The port `probe` dials to see that the rules took: the control host answers there on an open network. */
export const CLOSED_PORT = 22

/**
 * The rules, after a row's blocks of addresses: a `reject` network answers TCP with a reset, and drops the rest.
 * @param {string} from the match of what leaves the namespace
 * @param {'drop' | 'reject'} how
 */
export const webPortRules = (from, how) => [
  `${from} udp dport 53 accept`,
  `${from} tcp dport { 53, 80, 443 } accept`,
  ...(how === 'reject' ? [`${from} meta l4proto tcp counter reject with tcp reset`] : []),
  `${from} counter drop`
]

/** What the probe's dial of `CLOSED_PORT` must say; `undefined` says the rules took. */
export function portsNotApplied (how, got) {
  const wanted = how === 'reject' ? 'ECONNREFUSED' : 'timed out'
  return got === wanted ? undefined : `port ${CLOSED_PORT} ${got}, where the network should answer ${wanted}`
}
