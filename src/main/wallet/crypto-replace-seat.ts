// Where the Crypto replacement built by installWalletCodes is kept for the pages and the install that ask it later. Electron-free.
import type { CryptoReplace } from './crypto-replace.js'

let seated: CryptoReplace | undefined

export function seatCryptoReplace (replace: CryptoReplace): void {
  seated = replace
}

/** The replacement once the wallet codes are installed; undefined before, and in a process that did not install them. */
export const seatedCryptoReplace = (): CryptoReplace | undefined => seated
