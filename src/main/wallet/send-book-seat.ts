// Where the book of sends built by installWalletCodes is kept for the wallet page's send domain, which holds an entry while its payment is signed. Electron-free.
import type { SendBook } from './send-book.js'

let seated: SendBook | undefined

export function seatSendBook (book: SendBook): void {
  seated = book
}

/** The book once the wallet codes are installed; undefined before, and in a process that did not install them. */
export const seatedSendBook = (): SendBook | undefined => seated
