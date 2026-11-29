// The wallet's parts that the consent question and the site-info popover reach, read when they are used. Both are wired before the
// wallet service exists (`install-wallet-codes.ts` runs once the shell is up), so they are handed these and find the real ones at
// each use. With none published, a question is the plain one, nothing is answered unasked and a popover shows no address.
import type { WalletSite, WalletUseRow } from './site-wallet.js'
import type { WalletConnect } from './wallet-connect.js'

let connect: WalletConnect | undefined
let site: WalletSite | undefined

/** Set by `install-wallet-codes.ts`; the one wallet of this process. */
export function publishWallet (published: { readonly connect: WalletConnect, readonly site: WalletSite } | undefined): void {
  connect = published?.connect
  site = published?.site
}

export const walletConnect: WalletConnect = {
  // A question follows the wallet whose offer it was drawn from, which is the published one when it starts to follow; with none published there is nothing to follow.
  onAccountsChange: (listener) => connect?.onAccountsChange?.(listener) ?? (() => {}),
  offer: async (...asked) => await connect?.offer(...asked),
  // No wallet to ask is no wallet that knows: nothing is remembered on a guess.
  marksUnknown: (principal) => connect?.marksUnknown(principal) ?? true
}

export const walletSite: WalletSite = {
  rows: async (...asked): Promise<readonly WalletUseRow[]> => await site?.rows(...asked) ?? [],
  choose: async (...chosen) => await site?.choose(...chosen) ?? 'refused',
  switched: (...switched) => { site?.switched(...switched) }
}
