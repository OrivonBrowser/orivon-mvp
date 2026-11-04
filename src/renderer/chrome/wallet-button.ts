import type { ChromeModule } from './context.js'
import { must } from './context.js'

/** What the button says while payments are in progress. */
export const paymentsWords = (count: number): string => count === 1 ? '1 payment in progress' : `${String(count)} payments in progress`

/** The wallet button in the cluster. A press opens the wallet popover under it, and a press while it is open closes it:
 * main stamps the press so the click that follows reads as the same gesture. */
export function createWalletButton (): ChromeModule {
  return {
    name: 'wallet',
    init: (ctx) => {
      const button = must(document.querySelector<HTMLButtonElement>('#identity'), '#identity missing')
      button.addEventListener('pointerdown', (event) => { if (event.button === 0) ctx.shell.press('wallet') })
      button.addEventListener('click', () => { ctx.shell.openWallet(ctx.anchorFor(button)) })
    },
    render: (state) => {
      const button = document.querySelector<HTMLButtonElement>('#identity')
      if (button === null) return
      const count = state.paymentsInProgress ?? 0
      if (count > 0) button.dataset['payments'] = String(count)
      else delete button.dataset['payments']
      button.setAttribute('aria-label', count > 0 ? `Wallet, ${paymentsWords(count)}` : 'Wallet')
      button.title = count > 0 ? `Wallet: ${paymentsWords(count)}` : 'Wallet'
    }
  }
}
