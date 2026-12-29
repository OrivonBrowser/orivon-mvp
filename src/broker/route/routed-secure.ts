// `connectSecure` over a route: the route carries the bytes, and the TLS
// handshake, certificate verification and SNI are the same ones a direct
// dial runs (../adapters/tls-adapter.ts), against the name the app asked for.

import type { Socket } from 'node:net'
import { connectOptionsFor, dialOneSecure, refuseUnopenableCredentials } from '../adapters/tls-adapter.js'
import { computerTrust } from '../adapters/computer-roots.js'
import type { ComputerRoots } from '../adapters/computer-roots.js'
import type { DialedSecureSocket, SecureDialOptions, SecureDialTarget } from '../broker-contracts.js'
import { fail } from '../errors.js'
import { withDeadline } from './deadline.js'
import { mapRouteError } from './provider.js'
import type { Route } from './provider.js'

export async function dialSecureThroughRoute (
  route: Route,
  target: SecureDialTarget,
  options: SecureDialOptions,
  signal: AbortSignal,
  deadlineMs?: number,
  computerRoots?: ComputerRoots
): Promise<DialedSecureSocket> {
  // Before the route is asked for anything: credentials the runtime takes too long to open are refused as a direct dial refuses them.
  await refuseUnopenableCredentials(options)
  const { ca, context } = await computerTrust(target, options, computerRoots)
  // One deadline over the route's connect and the handshake together, as a direct dial has.
  return await withDeadline(signal, async (attempt) => {
    let carrier: Socket
    try {
      carrier = await route.provider.connect(target.host, target.port, attempt)
    } catch (error) {
      throw attempt.aborted ? fail('revoked', 'the connection was abandoned') : mapRouteError(error)
    }
    try {
      const dialed = await dialOneSecure({ ...connectOptionsFor(target.host, target, options, ca === undefined ? {} : { ca }, context), socket: carrier }, attempt)
      // What the app sees is the far end it named, never the proxy's address.
      return { ...dialed, remoteAddress: target.host, remotePort: target.port, localAddress: '', localPort: 0 }
    } catch (error) {
      carrier.destroy()
      throw error
    }
  }, deadlineMs ?? route.provider.dialBudgetMs)
}
