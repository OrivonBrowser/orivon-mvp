// The one vault of `model-credentials.json` in a process. The key of the ids a site is shown is kept in it (`../standards/site-models/site-key.ts`), and so are the
// secrets an earlier version kept for model connections, until the package that now holds them takes them: two instances would write back each other's removals.
// Tied to Electron through `safeStorage`.
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { createCredentialVault } from './credential-vault.js'
import type { CredentialVault } from './credential-vault.js'
import { SESSION_ONLY_STORAGE } from './seed-store.js'

export function openModelVault (folder: string, isPrivate: boolean): CredentialVault {
  return createCredentialVault({ path: join(folder, 'model-credentials.json'), storage: isPrivate ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage })
}
