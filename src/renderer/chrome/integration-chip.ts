import { hasSite, must } from './context.js'
import type { ChromeModule } from './context.js'

/**
 * The status chip in the address pill before the Web2 / Web2.5 / Web3 mark: "Asking your Ethereum node..." while the page in front
 * (or the name it is loading) has waited half a second on a standard code. Main decides what it says and when
 * (`state/integration-wait.ts`); this only draws it. The span is a polite live region that stays in the page, so a screen reader
 * hears the words arrive, and the button inside it opens the site info popup on its Uses page when the tab holds a site, and is disabled on a tab that does not yet (a new tab loading a name).
 */
export function createIntegrationChip (): ChromeModule {
  let button: HTMLButtonElement | undefined
  let words: HTMLElement | undefined
  return {
    name: 'integration-chip',
    init: (ctx) => {
      const region = must(document.querySelector<HTMLElement>('#integration-chip'), '#integration-chip missing')
      const el = must(region.querySelector<HTMLButtonElement>('button'), '#integration-chip button missing')
      button = el
      words = must(el.querySelector<HTMLElement>('.integration-chip-text'), '.integration-chip-text missing')
      el.addEventListener('pointerdown', (event) => { if (event.button === 0) ctx.shell.press('uses') })
      el.addEventListener('click', () => {
        const active = ctx.activeTab()
        if (!hasSite(active)) return
        ctx.shell.openSiteInfo(ctx.anchorFor(el), 'uses', active.url)
      })
    },
    render: (state, ctx) => {
      if (button === undefined || words === undefined) return
      const label = state.integrationWait?.text ?? ''
      button.hidden = label === ''
      if (words.textContent !== label) words.textContent = label
      if (button.title !== label) button.title = label
      button.disabled = !hasSite(ctx.activeTab())
    }
  }
}
