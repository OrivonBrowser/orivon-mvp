// Where the wallet service built by installWalletCodes is kept for the pages that read it later. Electron-free.
import type { WalletService } from './wallet-service.js'

let seated: WalletService | undefined

export function seatWalletService (service: WalletService): void {
  seated = service
}

/** The service once the wallet codes are installed; undefined before, and in a process that did not install them. */
export const seatedWalletService = (): WalletService | undefined => seated
