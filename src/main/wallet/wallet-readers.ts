// What the wallet popover reads that the codes install builds: the service that says which Accounts serve a code, and the one holdings
// reader of the process. Published once by `installWalletCodes`, read by each window when its popover is asked for.
import type { CoinAsset, StandardCode } from '../../contracts/index.js'
import type { WalletHoldings } from './holdings.js'
import type { WalletService } from './wallet-service.js'

export interface WalletReaders {
  readonly service: WalletService
  readonly holdings: WalletHoldings
  /** What the active Cryptos declare can be held, and the title of a code. */
  readonly assets: () => readonly CoinAsset[]
  readonly title: (code: StandardCode) => string
}

let published: WalletReaders | undefined
const listeners = new Set<() => void>()

export function publishWalletReaders (readers: WalletReaders | undefined): void {
  published = readers
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      console.warn(`[wallet] a listener of the wallet readers failed: ${String(error)}`)
    }
  }
}

/** Calls the listener each time the readers are published again, so a popover opened before the wallet started can take them. */
export function onWalletReaders (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const walletReaders = (): WalletReaders | undefined => published
