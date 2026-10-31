// What the wallet popover reads that the codes install builds: the service that says which Accounts serve a code, and the one balance
// reader of the process. Published once by `installWalletCodes`, read by each window when its popover is asked for.
import type { WalletBalances } from './balances.js'
import type { WalletService } from './wallet-service.js'

export interface WalletReaders {
  readonly service: WalletService
  readonly balances: WalletBalances
}

let published: WalletReaders | undefined

export function publishWalletReaders (readers: WalletReaders | undefined): void {
  published = readers
}

export const walletReaders = (): WalletReaders | undefined => published
