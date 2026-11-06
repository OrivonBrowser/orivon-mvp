// The password of the Swarm node's key, kept by the system's secret store. The node's key is a keystore on disk (protocols/swarm-node/node-key.ts);
// what opens it is a generated password that only the secret store holds, sealed by the credential vault, and handed to the node's process at each
// start over its parent port. Where no real secret store is behind the vault the password lives in memory for this run and the node's identity dies
// with it (`kept: false`). Never an address or a key: this file knows neither.

import { readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { CredentialVault } from '../standards/model-providers/credential-vault.js'
import type { NodeSecret } from '../../protocols/local-node/protocol.js'
import { KEYS_DIR, KEYSTORE_FILE, SESSION_DIR, keystoreAddress, plainKeyLeft } from '../../protocols/swarm-node/node-key.js'

/** The vault's name for this password. */
export const KEY_PASSWORD_ID = 'swarm-node-key'
/** A password file in plain text beside the key, which a data directory can still hold: its value is moved into the vault and the file deleted. */
export const PLAIN_PASSWORD_FILE = 'swarm-node.password'
const GENERATED = /^[0-9a-f]{16,}$/

/** Where the node's key stands, in fixed words: `kept` is sealed by the secret store, `session` lives for the run, `unused` means no start has asked yet. */
export type KeyStorage = 'kept' | 'session' | 'unused'

export interface NodeKeySeal {
  /** The secret for the next start. Never rejects: a store that cannot answer makes it a run-only one. */
  secret: () => Promise<NodeSecret>
  /** Where the key stood at the last start. */
  storage: () => KeyStorage
  /** Whether a key an earlier version left in plain hex is still in the data directory: it stays until a start with a secret store seals it. */
  plainLeft: () => boolean
  /** The node's wallet address, `0x` and lowercase hex, as the keystore of the last start names it; undefined before a start has made one. */
  address: () => string | undefined
}

export interface NodeKeySealDeps {
  readonly vault: Pick<CredentialVault, 'get' | 'put' | 'has' | 'persistent'>
  /** The node's data directory, where a plain password file may be. */
  readonly dataDir: () => string
  /** A new password; the default is 24 random bytes in hex. */
  readonly generate?: () => string
  /** Told every password this hands out, so a log line or a report that came to hold it is scrubbed of it. */
  readonly note?: (password: string) => void
}

async function plainPassword (file: string): Promise<string | undefined> {
  try {
    const text = (await readFile(file, 'utf8')).trim()
    return GENERATED.test(text) ? text : undefined
  } catch {
    return undefined
  }
}

export function createNodeKeySeal (deps: NodeKeySealDeps): NodeKeySeal {
  const { vault } = deps
  const generate = deps.generate ?? ((): string => randomBytes(24).toString('hex'))
  let storage: KeyStorage = 'unused'
  /** A password that could not be sealed or read back, held for this run so every start of it agrees. */
  let runOnly: string | undefined

  const forThisRun = (): NodeSecret => {
    runOnly ??= generate()
    storage = 'session'
    return { value: runOnly, kept: false }
  }

  async function sealed (): Promise<NodeSecret | undefined> {
    const file = join(deps.dataDir(), PLAIN_PASSWORD_FILE)
    const had = vault.has(KEY_PASSWORD_ID)
    let value = await vault.get(KEY_PASSWORD_ID)
    // A password the store holds but cannot give back (a locked keyring) is not replaced: the sealed one is the key's.
    if (value === undefined && had) return undefined
    if (value === undefined || !GENERATED.test(value)) {
      value = await plainPassword(file) ?? generate()
      if (!(await vault.put(KEY_PASSWORD_ID, value))) return undefined
    }
    if (await vault.get(KEY_PASSWORD_ID) !== value) return undefined
    await rm(file, { force: true })
    return { value, kept: true }
  }

  async function chosen (): Promise<NodeSecret> {
    try {
      if (await vault.persistent()) {
        const kept = await sealed()
        if (kept !== undefined) {
          storage = 'kept'
          return kept
        }
      }
      // Nothing to move it into: the file is no use to a run whose password dies with it, and plain text is what this exists to end.
      await rm(join(deps.dataDir(), PLAIN_PASSWORD_FILE), { force: true })
    } catch (error) {
      console.error('[swarm-node] the key password could not be sealed, so the node\'s key lives for this run only:', error instanceof Error ? error.message : error)
    }
    return forThisRun()
  }

  return {
    storage: () => storage,
    plainLeft: () => {
      try {
        return plainKeyLeft(deps.dataDir())
      } catch {
        return false
      }
    },
    address: () => {
      const file = storage === 'kept' ? join(deps.dataDir(), KEYS_DIR, KEYSTORE_FILE) : storage === 'session' ? join(deps.dataDir(), SESSION_DIR, KEYS_DIR, KEYSTORE_FILE) : undefined
      try {
        return file === undefined ? undefined : keystoreAddress(readFileSync(file, 'utf8'))
      } catch {
        return undefined
      }
    },
    async secret () {
      const given = await chosen()
      deps.note?.(given.value)
      return given
    }
  }
}
