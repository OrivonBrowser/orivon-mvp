// What the Swarm node's key needs from Electron: the system's secret store the password is sealed with, and the profile folder. A private session
// seals nothing (its storage keeps nothing), so the node's key there lives for the run, like the rest of the session.

import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { SWARM_NODE_IDENTITY } from '../../protocols/swarm-node/protocol.js'
import { SESSION_ONLY_STORAGE } from '../keyring/seed-store.js'
import type { SafeStorageLike } from '../keyring/seed-store.js'
import { noteSecret } from '../diagnostics/secret-scrub.js'
import { setSwarmNodeReader } from '../diagnostics/swarm-node-hook.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { createCredentialVault } from '../standards/model-providers/credential-vault.js'
import { configureSwarmNodeKey, swarmNodeReading } from './swarm-node-subsystem.js'

/** Electron's `safeStorage`, read when a start asks for the password and not before, so installing the seal touches nothing of Electron's. */
export const systemStorage: SafeStorageLike = {
  isAsyncEncryptionAvailable: async () => await safeStorage.isAsyncEncryptionAvailable(),
  encryptStringAsync: async (plainText) => await safeStorage.encryptStringAsync(plainText),
  decryptStringAsync: async (encrypted) => await safeStorage.decryptStringAsync(encrypted),
  getSelectedStorageBackend: () => safeStorage.getSelectedStorageBackend()
}

/** Seals the node's key password in `swarm-node-key.json` of the profile folder, and lets a report read where the key stands. */
export function installSwarmNodeKey (privateSession: boolean): void {
  const folder = app.getPath('userData')
  configureSwarmNodeKey({
    vault: createCredentialVault({ path: join(folder, 'swarm-node-key.json'), storage: privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? systemStorage }),
    dataDir: () => join(folder, SWARM_NODE_IDENTITY.name),
    note: (password) => { noteSecret(password) }
  })
  setSwarmNodeReader(swarmNodeReading)
}
