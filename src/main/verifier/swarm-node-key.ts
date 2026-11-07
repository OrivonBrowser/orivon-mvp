// The password of a local node's key, kept by the system's secret store: the Swarm node's keystore (protocols/swarm-node/node-key.ts) and the key
// file of the IPFS node (ipfs-node-key-launch.ts). What opens a key is a generated secret that only the secret store holds, sealed by the credential
// vault, and handed to the node at each start over its parent port. Where no real secret store is behind the vault the secret lives in memory for this
// run and what it protects dies with it (`kept: false`). Never an address or a key: this file knows neither.

import { readFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { CredentialVault } from '../standards/model-providers/credential-vault.js'
import type { NodeSecret } from '../../protocols/local-node/protocol.js'
import { KEYS_DIR, KEYSTORE_FILE, SESSION_DIR, keystoreAddress, plainKeyLeft } from '../../protocols/swarm-node/node-key.js'

/** The vault's name for the Swarm node's password. */
export const KEY_PASSWORD_ID = 'swarm-node-key'
/** A password file in plain text beside the Swarm node's key, which a data directory can still hold: its value is moved into the vault and the file deleted. */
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
  /** The vault's name for this node's secret; the Swarm node's by default. */
  readonly id?: string
  /** The plain password file of an earlier version in the data directory, or null for a node that never kept one; the Swarm node's by default. */
  readonly plainFile?: string | null
  /** What a value must look like to be this node's secret: a vault entry that does not is replaced. The default is any hex of 16 characters or more. */
  readonly shape?: RegExp
  /** Whether a key an earlier version left in plain is still on this computer; by default the Swarm node's plain key files are looked for in the data directory. */
  readonly plainLeft?: () => boolean
  /** The node's name in the one line this writes when a secret cannot be sealed; the Swarm node's by default. */
  readonly name?: string
  /** A new password; the default is 24 random bytes in hex. */
  readonly generate?: () => string
  /** Told every password this hands out, so a log line or a report that came to hold it is scrubbed of it. */
  readonly note?: (password: string) => void
}

async function plainPassword (file: string, shape: RegExp): Promise<string | undefined> {
  try {
    const text = (await readFile(file, 'utf8')).trim()
    return shape.test(text) ? text : undefined
  } catch {
    return undefined
  }
}

export function createNodeKeySeal (deps: NodeKeySealDeps): NodeKeySeal {
  const { vault } = deps
  const id = deps.id ?? KEY_PASSWORD_ID
  const plainFile = deps.plainFile === undefined ? PLAIN_PASSWORD_FILE : deps.plainFile
  const shape = deps.shape ?? GENERATED
  const name = deps.name ?? 'swarm-node'
  const generate = deps.generate ?? ((): string => randomBytes(24).toString('hex'))
  let storage: KeyStorage = 'unused'
  /** A password that could not be sealed or read back, held for this run so every start of it agrees. */
  let runOnly: string | undefined

  const forThisRun = (): NodeSecret => {
    runOnly ??= generate()
    storage = 'session'
    return { value: runOnly, kept: false }
  }

  /** The plain password file's path, or none for a node that never kept one. */
  const plainPath = (): string | undefined => plainFile === null ? undefined : join(deps.dataDir(), plainFile)

  async function sealed (): Promise<NodeSecret | undefined> {
    const file = plainPath()
    const had = vault.has(id)
    let value = await vault.get(id)
    // A password the store holds but cannot give back (a locked keyring) is not replaced: the sealed one is the key's.
    if (value === undefined && had) return undefined
    if (value === undefined || !shape.test(value)) {
      value = (file === undefined ? undefined : await plainPassword(file, shape)) ?? generate()
      if (!(await vault.put(id, value))) return undefined
    }
    if (await vault.get(id) !== value) return undefined
    if (file !== undefined) await rm(file, { force: true })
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
      const file = plainPath()
      if (file !== undefined) await rm(file, { force: true })
    } catch (error) {
      console.error(`[${name}] the key password could not be sealed, so the node's key lives for this run only:`, error instanceof Error ? error.message : error)
    }
    return forThisRun()
  }

  return {
    storage: () => storage,
    plainLeft: deps.plainLeft ?? (() => {
      try {
        return plainKeyLeft(deps.dataDir())
      } catch {
        return false
      }
    }),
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
