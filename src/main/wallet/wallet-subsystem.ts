// Starts the built-in wallet: opens the keystore of this profile, makes the first Account when it is the first start,
// and tells the registry's health how the Account is doing. Nothing here waits for the keyring, so a start is never held
// by an unlock prompt.
import { safeStorage } from 'electron'
import { join } from 'node:path'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import type { SafeStorageLike } from '../keyring/seed-store.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createFirstLaunch } from './first-launch-account.js'
import { Keystore } from './keystore.js'
import { exposeWalletForTests, testWalletPhrase } from './test-wallet-seam.js'
import { walletHealth } from './wallet-health.js'

let started: Keystore | undefined

/** The keystore this process opened, once the wallet subsystem has started. */
export const walletKeystore = (): Keystore | undefined => started

export interface WalletSubsystemOptions {
  readonly storage?: () => SafeStorageLike
  readonly testPhrase?: () => string | undefined
}

export function createWalletSubsystem (options: WalletSubsystemOptions = {}): Subsystem {
  return {
    name: 'wallet',
    afterReady: (ctx: SubsystemContext) => {
      const keystore = new Keystore({
        dir: join(ctx.app.getPath('userData'), 'wallet'),
        storage: options.storage?.() ?? devPasswordStorage() ?? safeStorage,
        privateSession: ctx.privateSession
      })
      started = keystore
      const first = createFirstLaunch({ keystore, privateSession: ctx.privateSession, testPhrase: options.testPhrase ?? testWalletPhrase })
      walletHealth.publish(() => ({ outcome: first.outcome(), accounts: keystore.list() }))
      keystore.onChange(walletHealth.changed)
      exposeWalletForTests(keystore, first.outcome)
      first.run()
        .then(walletHealth.changed)
        .catch((error: unknown) => { console.error('[wallet] the first start failed:', error) })
    }
  }
}

export const walletSubsystem: Subsystem = createWalletSubsystem()
