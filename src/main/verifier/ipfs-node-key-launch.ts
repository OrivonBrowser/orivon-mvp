// What the IPFS node's keys need from Electron: the system's secret store the secret is sealed with, and the profile folder. A private session
// seals nothing (its storage keeps nothing), so the node's keys there live for the run, like the rest of the session.

import { join } from 'node:path'
import { app } from 'electron'
import { IPFS_NODE_IDENTITY } from '../../protocols/ipfs-node/protocol.js'
import { SESSION_ONLY_STORAGE } from '../keyring/seed-store.js'
import { noteSecret } from '../diagnostics/secret-scrub.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { createCredentialVault } from '../standards/model-providers/credential-vault.js'
import { configureIpfsNodeKey } from './ipfs-node-subsystem.js'
import { systemStorage } from './swarm-node-key-launch.js'

/** Seals the node's key secret in `ipfs-node-key.json` of the profile folder. */
export function installIpfsNodeKey (privateSession: boolean): void {
  const folder = app.getPath('userData')
  configureIpfsNodeKey({
    vault: createCredentialVault({ path: join(folder, 'ipfs-node-key.json'), storage: privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? systemStorage }),
    dataDir: () => join(folder, IPFS_NODE_IDENTITY.name),
    note: (secret) => { noteSecret(secret) }
  })
}
