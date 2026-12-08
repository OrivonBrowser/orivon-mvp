// Setting the connection up and taking it away, as the IPFS package page asks. An address, a token and an optional gateway are each checked for their shape,
// then the service is asked once whether it accepts the token, and only a service that does is kept. Every reply is the view (a host name and whether the
// connection outlives this run) or a reason in words; the token is in no reply and no log line.

import { createPinWire } from './pin-wire.js'
import type { Fetch, FailureKind } from './pin-wire.js'
import { checkGateway, checkServiceAddress, checkToken } from './pinning-connection.js'
import type { PinningConnection, PinningView } from './pinning-connection.js'

export interface ConnectInput {
  readonly url: string
  /** Empty for none. */
  readonly gateway: string
  readonly token: string
}

/** The field a refusal is about, so the page can say where. */
export type SetupField = 'address' | 'gateway' | 'token' | 'service'
/** How a connect or a forget ended, in the fixed words the report counts. */
export type SetupOutcome = 'kept' | 'forgotten' | 'bad-address' | 'bad-token' | 'bad-gateway' | 'not-kept' | FailureKind
export type SetupAnswer = { readonly ok: true, readonly outcome: SetupOutcome, readonly view: PinningView } | { readonly ok: false, readonly outcome: SetupOutcome, readonly field: SetupField, readonly reason: string }

export interface PinningSetup {
  view: () => Promise<PinningView>
  connect: (input: ConnectInput, signal?: AbortSignal) => Promise<SetupAnswer>
  forget: () => Promise<SetupAnswer>
}

export interface PinningSetupDeps {
  readonly connection: PinningConnection
  readonly fetchFor: (url: string) => Fetch
}

const NOT_KEPT = 'the connection could not be kept on this computer'

export function createPinningSetup ({ connection, fetchFor }: PinningSetupDeps): PinningSetup {
  return {
    view: async () => await connection.view(),

    async connect (input, signal) {
      const address = checkServiceAddress(input.url)
      if (!address.ok) { return { ok: false, outcome: 'bad-address', field: 'address', reason: address.reason } }
      const gateway = checkGateway(input.gateway)
      if (!gateway.ok) { return { ok: false, outcome: 'bad-gateway', field: 'gateway', reason: gateway.reason } }
      const token = checkToken(input.token)
      if (!token.ok) { return { ok: false, outcome: 'bad-token', field: 'token', reason: token.reason } }
      const asked = await createPinWire({ fetch: fetchFor(address.url), base: address.url, token: token.token }).check(signal)
      if (!asked.ok) { return { ok: false, outcome: asked.failure.kind, field: asked.failure.kind === 'token' ? 'token' : 'service', reason: asked.failure.words } }
      const kept = await connection.put({ url: address.url, ...(gateway.url !== undefined && { gateway: gateway.url }), token: token.token })
      if (!kept) { return { ok: false, outcome: 'not-kept', field: 'service', reason: NOT_KEPT } }
      return { ok: true, outcome: 'kept', view: await connection.view() }
    },

    async forget () {
      try {
        await connection.forget()
      } catch {
        return { ok: false, outcome: 'not-kept', field: 'service', reason: NOT_KEPT }
      }
      return { ok: true, outcome: 'forgotten', view: await connection.view() }
    }
  }
}
