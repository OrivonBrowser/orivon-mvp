// What the tests of the wallet package share: a `secrets` that seals under a fixed byte and can be switched off (no OS keyring, no grant), a book and a provider over an in-memory store, and the
// phrases whose keys are published (`src/packages/coin-lib/keys/key-vectors.json`).
import { createBook } from '../account/book.js'
import { createProvider } from '../account/provider.js'
import { AccountSigner } from '../account/signer.js'
import { memoryStore } from '../account/store.js'

export const HARDHAT = 'test test test test test test test test test test test junk'
export const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
export const NIP06 = 'leader monkey parrot ring guide accident before fence cannon height naive bean'

export interface FakeSecrets {
  available: () => Promise<boolean>
  encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  decrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
  /** Whether `available` says true now. */
  on: boolean
  /** What `encrypt` was handed, in order. */
  readonly sealed: Uint8Array[]
}

/** Seals by xor with a fixed byte behind a marker, and refuses what it did not seal: not a cipher, only enough to see what crosses and what does not. */
export function fakeSecrets (on = true): FakeSecrets {
  const secrets: FakeSecrets = {
    on,
    sealed: [],
    available: async () => await Promise.resolve(secrets.on),
    encrypt: async (plaintext) => {
      if (!secrets.on) throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
      secrets.sealed.push(plaintext.slice())
      return await Promise.resolve(Uint8Array.from([0x53, ...plaintext.map((byte) => byte ^ 0x5a)]))
    },
    decrypt: async (ciphertext) => {
      if (!secrets.on) throw Object.assign(new Error('denied'), { code: 'denied' })
      if (ciphertext[0] !== 0x53) throw Object.assign(new Error('invalid'), { code: 'invalid' })
      return await Promise.resolve(ciphertext.slice(1).map((byte) => byte ^ 0x5a))
    }
  }
  return secrets
}

/** An Account as its host builds it: one store, a book and a provider over it, and a signer that starts empty (a restarted host is another `rig` over the same `store` and `secrets`). */
export function rig (options: { secrets?: FakeSecrets, store?: ReturnType<typeof memoryStore> } = {}) {
  const secrets = options.secrets ?? fakeSecrets()
  const store = options.store ?? memoryStore()
  let clock = 1_000
  let ids = 0
  const now = (): number => (clock += 1)
  const newId = (): string => `acct-${String(ids += 1)}`
  const book = createBook({ store, secrets, now, newId })
  const signer = new AccountSigner()
  const provider = createProvider({ book, store, signer, now, newId: () => `mem-${String(ids += 1)}` })
  const call = async (name: string, ...args: unknown[]): Promise<any> => await (provider.implementation[name] as (...all: unknown[]) => Promise<unknown>)({}, ...args)
  return { secrets, store, book, signer, provider, call }
}
