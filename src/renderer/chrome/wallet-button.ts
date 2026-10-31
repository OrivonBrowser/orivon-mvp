import type { ChromeModule } from './context.js'
import { must } from './context.js'

/** The wallet button in the cluster. A press opens the wallet popover under it, and a press while it is open closes it:
 * main stamps the press so the click that follows reads as the same gesture. */
export function createWalletButton (): ChromeModule {
  return {
    name: 'wallet',
    init: (ctx) => {
      const button = must(document.querySelector<HTMLButtonElement>('#identity'), '#identity missing')
      button.addEventListener('pointerdown', (event) => { if (event.button === 0) ctx.shell.press('wallet') })
      button.addEventListener('click', () => { ctx.shell.openWallet(ctx.anchorFor(button)) })
    }
  }
}
