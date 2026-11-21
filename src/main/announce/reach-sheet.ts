// The sheet that says plainly that visitors cannot open a site announced from this computer, why, and what the person can do, in the order that
// costs them least: the router's own port opening first, a relay they name and a pinning service last. A computer that punches a hole listens
// nowhere, so the by-hand steps that need a listening port are left out for the two reasons the hole can fail, until the node listens on its port
// again: then the same two reasons offer them, after the relay. Pure over the reason and the port, so it is unit tested with no window.

import type { Unreachable } from '../../protocols/ipfs-node/reach.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

export const UNREACHABLE_TITLE = 'Visitors cannot open this site now'
export const GOT_IT = 'OK'

/** Why, in the words the sheet opens with. */
export const WHY: Readonly<Record<Unreachable, string>> = {
  'no-port-mapping': 'Your router does not offer automatic port opening, so nobody outside your network can dial this computer.',
  'router-not-public': "Your router's own address is private: another router or your provider sits in front of it, so a port opened on it reaches nobody.",
  blocked: 'Your router opened a port, and visitors still cannot dial it: a firewall on this computer or on your network, or your provider, is blocking it.',
  tunnel: "All of Orivon's traffic goes through the tunnel, which cannot open a port for this computer.",
  'symmetric-nat': 'Your router gives each computer it talks to a different port, so the hole punched in it for one visitor does not work for the next.',
  'no-public-relay': 'No public relay answered, so no hole could be punched in your router for visitors to come through.'
}

const UPNP = 'Switch on UPnP or NAT-PMP in your router, then publish again'
const IPV6 = 'Use IPv6, when your provider and router give this computer a public IPv6 address'
const RELAY = 'Name a relay in Settings under Web3: it sees this computer\'s address and every visit, so it must not limit the connections it carries'
const PINNING = 'Keep a copy at a pinning service, set up on the IPFS package page in Integrations, so the site stays reachable without this computer'

/** The step that forwards the port by hand: it needs a port the node listens on. */
const forward = (port: number | undefined): string => port === undefined ? 'Forward the TCP port this computer listens on to it, by hand, in your router' : `Forward TCP port ${String(port)} to this computer, by hand, in your router`

/**
 * What the person can do, one line each. `port` is the TCP port the node listens on, when it has one. `listening`: the node listens on it, as one does that
 * was sent back from punching a hole; only then do the two reasons of a hole that could not be punched offer the steps that need a listening port.
 */
export function optionsFor (reason: Unreachable, port: number | undefined, listening = false): readonly string[] {
  if (reason === 'tunnel') return ['Stop sending the nodes\' traffic through the tunnel, in Settings under Network', RELAY, PINNING]
  if (reason === 'symmetric-nat' || reason === 'no-public-relay') return listening ? [UPNP, RELAY, forward(port), IPV6, PINNING] : [UPNP, RELAY, PINNING]
  return [UPNP, forward(port), IPV6, RELAY, PINNING]
}

export function unreachableSheet (reason: Unreachable, port: number | undefined, origin?: string, listening = false): QuestionSpec {
  const options = optionsFor(reason, port, listening)
  return {
    kind: 'notice',
    warning: true,
    title: UNREACHABLE_TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: WHY[reason],
    detail: `What you can do, in this order:\n${options.map((line, index) => `${String(index + 1)}. ${line}`).join('\n')}\n\nServed from this computer directly, the site shows visitors and the network its public internet address.`,
    buttons: [GOT_IT],
    cancelId: 0,
    focus: 0
  }
}
