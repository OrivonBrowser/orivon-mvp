// The secrets of one integration: the browser's end of `orivonIntegration.secrets` in its host and of `orivonPanel.secrets` in its Account's panel.
// A request arrives on the web contents of that host or panel and is answered for the principal the browser fixed when it made the door, which no
// message can change and no frame names: the broker's own `secrets` answers it, so a grant, a limit, a key and a private session's rules are the
// broker's, never this file's. Only the document's main frame is answered. No Electron: the web contents are given as functions, so the rules run
// under plain vitest.
import type { Broker } from '../../broker/broker-contracts.js'
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { admitControlCall } from '../../broker/transport/control-limiter.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import { dispatchSecrets } from '../../broker/transport/dispatch/secrets.js'
import type { SecretsControlMethod } from '../../broker/transport/dispatch/secrets.js'
import { envelopeId, isRequestEnvelope } from '../../broker/transport/ipc-validation.js'
import type { ControlEvent, PortDeliveryFrame } from '../../broker/transport/relay/port-transport.js'
import { toFailureResponse } from '../../broker/transport/response-envelope.js'
import { withTimeout } from '../../broker/transport/with-timeout.js'
import type { ResponseEnvelope } from '../../contracts/index.js'

/** What a document may ask for: the three calls of a page's `orivon.secrets`. */
const METHODS: ReadonlySet<string> = new Set<SecretsControlMethod>(['secrets.available', 'secrets.encrypt', 'secrets.decrypt'])

/** The calls of `secrets` for one principal, which is fixed in the door and never an argument. */
export type SecretsDoor = (method: string, payload: unknown) => Promise<unknown>

/**
 * The door of `principal`'s secrets, counted against `limiter` as any control call of the principal is. `broker` is read at each call: the
 * subsystems that make a door start before the broker is published. `runs` is read at each call too: an integration that is switched off, or whose
 * rows are gone, opens nothing here whatever grants the broker holds for it, and whether or not its host has left. `route` is the tunnel an instance of the integration runs on:
 * the instance seals and opens under a key of its route's own, so a ciphertext of the declaration's own host opens in no instance and the key links no two routes.
 */
export function secretsDoor (principal: Principal, broker: () => Pick<Broker, 'secrets'> | undefined, limiter: ControlLimiter | undefined, runs: () => boolean, route?: string): SecretsDoor {
  return async (method, payload) => {
    if (!METHODS.has(method)) throw fail('invalid', `unknown secrets method: ${method}`)
    if (!runs()) throw fail('denied', 'this integration is off')
    if (!(await admitControlCall(limiter, principal, method, payload))) throw fail('limit', 'this integration is calling too frequently; wait and retry')
    const live = broker()
    if (live === undefined) throw fail('internal', 'the broker is not published yet')
    return await dispatchSecrets(live, principal, method as SecretsControlMethod, payload, route)
  }
}

export interface HostSecretsDeps {
  /** The host's main frame now, or null once the document is gone. The only frame a request is taken from. */
  readonly mainFrame: () => PortDeliveryFrame | null
  /** The door of the integration this host runs for, made with the principal the pool bound to the host. */
  readonly door: SecretsDoor
}

export interface HostSecrets {
  /** Answers one request that arrived on the host's web contents. Never rejects. */
  handle: (event: ControlEvent, envelope: unknown) => Promise<ResponseEnvelope<unknown>>
}

export function createHostSecrets (deps: HostSecretsDeps): HostSecrets {
  return {
    handle: async (event, envelope) => {
      if (!isRequestEnvelope(envelope)) return { id: envelopeId(envelope), ok: false, code: 'invalid', message: 'malformed request envelope' }
      // The frame is the host's own main frame, or the request is not this host's: a subframe or a navigated document is nobody.
      if (event.senderFrame === null || event.senderFrame !== deps.mainFrame()) return { id: envelope.id, ok: false, code: 'denied', message: 'no authenticated host for this frame' }
      const { method } = envelope
      if (!METHODS.has(method)) return { id: envelope.id, ok: false, code: 'invalid', message: `unknown control method: ${method}` }
      try {
        return { id: envelope.id, ok: true, result: await withTimeout(async () => await deps.door(method, envelope.payload), envelope.timeoutMs) }
      } catch (error) {
        return toFailureResponse(envelope.id, error)
      }
    }
  }
}
