// The page's own acts over a connection sealed by a secrets stand-in that keeps ciphertext in memory: a test that wants the whole of what the pinning page does at a service, from its wire to its answers, builds
// this. The browser asks the page nothing of a keep or a release any more, so a test drives the acts itself to put a folder at the service and read it.
import { createPinningConnection } from '../../../pinning/pinning-connection.js'
import type { CipherStore, PinningConnection, SecretsApi } from '../../../pinning/pinning-connection.js'
import { createPinningService } from '../../../pinning/pinning-service.js'
import type { PinningActs, ReleaseOutcome } from '../../../pinning/pinning-service.js'
import { createPinningSetup } from '../../../pinning/pinning-setup.js'

/** A keyring that seals by XOR, so the ciphertext shows none of the plaintext, and can be taken away. */
export function memorySecrets (available = true): SecretsApi {
  const flip = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
  return { available: async () => available, encrypt: async (plain) => flip(plain), decrypt: async (sealed) => flip(sealed) }
}

export function memoryStore (): CipherStore & { value: () => string | null } {
  let kept: string | null = null
  return { get: () => kept, set: (next) => { kept = next }, clear: () => { kept = null }, value: () => kept }
}

/** The page's acts, with `release` of one folder and of several as a test names them. */
export type RigService = Pick<PinningActs, 'name' | 'keep' | 'states'> & {
  readonly release: (cid: string) => Promise<ReleaseOutcome>
  readonly releaseMany: PinningActs['release']
}

export interface Rig {
  readonly connection: PinningConnection
  readonly store: ReturnType<typeof memoryStore>
  readonly service: RigService
  readonly setup: ReturnType<typeof createPinningSetup>
}

export function rigOver (options: { readonly cacheMs?: number, readonly secrets?: SecretsApi, readonly fetchFor?: (url: string) => typeof fetch } = {}): Rig {
  const store = memoryStore()
  const connection = createPinningConnection({ secrets: options.secrets ?? memorySecrets(), store })
  const fetchFor = options.fetchFor ?? ((): typeof fetch => fetch)
  const acts = createPinningService({ connection, fetchFor, now: Date.now, ...(options.cacheMs !== undefined && { cacheMs: options.cacheMs }) })
  const setup = createPinningSetup({ connection, fetchFor })
  return { connection, store, service: { name: acts.name, keep: acts.keep, states: acts.states, release: async (cid) => await acts.release([cid]), releaseMany: acts.release }, setup }
}
