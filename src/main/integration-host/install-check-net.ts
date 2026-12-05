// The net of a host an install is testing. The test host holds no row, and the broker keys its grants by principal, so a grant an earlier
// install's failed take-back left for the same principal would answer a socket the test host opens before the person is asked. A host
// under test is therefore given a net that refuses every call that opens a socket or asks the network a question, and the broker is never
// reached. The page still starts: it holds `net` from its start argument, not from this. No Electron.
import { fail } from '../../broker/errors.js'
import type { HostNetDeps } from './net-bridge.js'
import type { HostSpec } from './host-pool.js'

const refuse = async (): Promise<never> => { throw fail('denied', 'a page an install is testing opens no socket and asks the network nothing') }

/** What a host under test is given in place of the broker's net: each member the bridge calls to open a socket or ask the network a question refuses. */
export const refusedNet: HostNetDeps['net'] = {
  connect: refuse,
  connectSecure: refuse,
  lookup: refuse,
  udpBind: refuse,
  listen: refuse,
  listenSecure: refuse
}

/** The net a host of this kind is answered by: a host an install is testing never reaches the broker's; every other host is answered by `live`. */
export function netForHost (kind: HostSpec['kind'], live: HostNetDeps['net']): HostNetDeps['net'] {
  return kind === 'install-check' ? refusedNet : live
}
