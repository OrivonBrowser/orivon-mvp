// Whether a tab shows the wallet's own page: the one fact the payment gate and the shell's places read to let a send made there through. Electron-free: it reads the address main
// committed to the top frame, structurally, and nothing the page said.
import { parseInternalUrl } from '../pages/internal-pages.js'

export function showsWalletPage (live: { readonly mainFrame: { readonly url: string } }): boolean {
  try {
    return parseInternalUrl(live.mainFrame.url)?.page === 'wallet'
  } catch {
    return false
  }
}
