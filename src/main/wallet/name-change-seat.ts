// Where the book of name changes built by installWalletCodes is kept for the ENS resolver, which tells the wallet what a change is while the wallet asks
// the person to confirm it. Electron-free.
import type { NameChangeBook } from './name-change-book.js'

let seated: NameChangeBook | undefined

export function seatNameChanges (book: NameChangeBook): void {
  seated = book
}

/** The book once the wallet codes are installed; undefined before, and in a process that did not install them. */
export const seatedNameChanges = (): NameChangeBook | undefined => seated
