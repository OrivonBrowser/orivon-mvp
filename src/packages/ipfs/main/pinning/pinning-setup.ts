// Setting the connection up and taking it away, as the IPFS package page asks. An address, a token and an optional gateway are each checked for their shape,
// then the service is asked once whether it accepts the token, and only a service that does is kept. Every reply is the view (a host name and whether the
// connection outlives this run) or a reason in words; the token is in no reply and no log line.

import { createPinWire } from './pin-wire.js'
import type { Fetch } from './pin-wire.js'
import { checkGateway, checkServiceAddress, checkToken } from './pinning-connection.js'
import type { PinningConnection, PinningView } from './pinning-connection.js'
import type { PinningStats } from './pinning-stats.js'

export interface ConnectInput {
  readonly url: string
  /** Empty for none. */
  readonly gateway: string
  readonly token: string
}

/** The field a refusal is about, so the page can say where. */
export type SetupField = 'address' | 'gateway' | 'token' | 'service'
export type SetupAnswer = { readonly ok: true, readonly view: PinningView } | { readonly ok: false, readonly field: SetupField, readonly reason: string }

export interface PinningSetup {
  view: () => Promise<PinningView>
  connect: (input: ConnectInput, signal?: AbortSignal) => Promise<SetupAnswer>
  forget: () => Promise<SetupAnswer>
}

export interface PinningSetupDeps {
  readonly connection: PinningConnection
  readonly fetchFor: (url: string, local: boolean) => Fetch
  readonly stats: PinningStats
}

const NOT_KEPT = 'the connection could not be kept on this computer'

export function createPinningSetup ({ connection, fetchFor, stats }: PinningSetupDeps): PinningSetup {
  return {
    view: async () => await connection.view(),

    async connect (input, signal) {
      const address = checkServiceAddress(input.url)
      if (!address.ok) { stats.setUp('bad-address'); return { ok: false, field: 'address', reason: address.reason } }
      const gateway = checkGateway(input.gateway)
      if (!gateway.ok) { stats.setUp('bad-gateway'); return { ok: false, field: 'gateway', reason: gateway.reason } }
      const token = checkToken(input.token)
      if (!token.ok) { stats.setUp('bad-token'); return { ok: false, field: 'token', reason: token.reason } }
      const asked = await createPinWire({ fetch: fetchFor(address.url, address.local), base: address.url, token: token.token }).check(signal)
      if (!asked.ok) { stats.setUp(asked.failure.kind); return { ok: false, field: asked.failure.kind === 'token' ? 'token' : 'service', reason: asked.failure.words } }
      const kept = await connection.put({ url: address.url, local: address.local, ...(gateway.url !== undefined && { gateway: gateway.url }), token: token.token })
      if (!kept) { stats.setUp('not-kept'); return { ok: false, field: 'service', reason: NOT_KEPT } }
      stats.setUp('kept')
      return { ok: true, view: await connection.view() }
    },

    async forget () {
      try {
        await connection.forget()
      } catch {
        stats.setUp('not-kept')
        return { ok: false, field: 'service', reason: NOT_KEPT }
      }
      stats.setUp('forgotten')
      return { ok: true, view: await connection.view() }
    }
  }
}
