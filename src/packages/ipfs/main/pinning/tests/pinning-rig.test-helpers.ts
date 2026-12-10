// The browser's side of the pinning service wired to the page's functions with nothing between them but the call: the client over `createPinningProvided`, the connection sealed by a
// secrets stand-in that keeps ciphertext in memory. A test that wants the whole of what core asks, from the service's wire to the report's counts, builds this. The service also carries
// the page's own `keep` and `states`, which the browser never asks and a test uses to put a folder at the service and read it.
import type { IntegrationCallContext } from '../../../../../contracts/index.js'
import type { PinningService } from '../../../../../main/announce/pin-port.js'
import { createPinningConnection } from '../../../pinning/pinning-connection.js'
import type { CipherStore, PinningConnection, SecretsApi } from '../../../pinning/pinning-connection.js'
import { createPinningService } from '../../../pinning/pinning-service.js'
import type { PinningActs } from '../../../pinning/pinning-service.js'
import { createPinningSetup } from '../../../pinning/pinning-setup.js'
import { createPinningProvided } from '../../../pinning/provided.js'
import { createPinningClient } from '../pinning-client.js'
import type { AskPinning } from '../pinning-client.js'
import type { PinningStats } from '../pinning-stats.js'

/** A keyring that seals by XOR, so the ciphertext shows none of the plaintext, and can be taken away. */
export function memorySecrets (available = true): SecretsApi {
  const flip = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
  return { available: async () => available, encrypt: async (plain) => flip(plain), decrypt: async (sealed) => flip(sealed) }
}

export function memoryStore (): CipherStore & { value: () => string | null } {
  let kept: string | null = null
  return { get: () => kept, set: (next) => { kept = next }, clear: () => { kept = null }, value: () => kept }
}

/** The browser's service for the pinning service, with the page's acts a test drives it by. */
export type RigService = PinningService & Pick<PinningActs, 'keep' | 'states'>

export interface Rig {
  readonly connection: PinningConnection
  readonly store: ReturnType<typeof memoryStore>
  readonly service: RigService
  readonly asked: Array<{ readonly fn: string, readonly args: readonly unknown[] }>
}

export function rigOver (options: { readonly stats: PinningStats, readonly cacheMs?: number, readonly secrets?: SecretsApi, readonly fetchFor?: (url: string) => typeof fetch }): Rig {
  const store = memoryStore()
  const connection = createPinningConnection({ secrets: options.secrets ?? memorySecrets(), store })
  const fetchFor = options.fetchFor ?? ((): typeof fetch => fetch)
  const acts = createPinningService({ connection, fetchFor, now: Date.now, ...(options.cacheMs !== undefined && { cacheMs: options.cacheMs }) })
  const pageSetup = createPinningSetup({ connection, fetchFor })
  const provided = createPinningProvided({ acts, setup: pageSetup, refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }) })
  const asked: Array<{ fn: string, args: readonly unknown[] }> = []
  const ask: AskPinning = async (fn, args, signal) => {
    asked.push({ fn, args })
    const call = provided[fn]
    if (call === undefined) throw new Error(`no function ${fn}`)
    return await call({ signal: signal ?? new AbortController().signal } as IntegrationCallContext, ...args)
  }
  const { service } = createPinningClient({ ask, stats: options.stats, standing: () => undefined })
  return { connection, store, service: { ...service, keep: acts.keep, states: acts.states }, asked }
}
