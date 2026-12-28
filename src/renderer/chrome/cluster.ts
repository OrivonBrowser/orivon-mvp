import type { ShellState } from '../../main/shell/tabs.js'
import type { ChromeModule } from './context.js'
import { must } from './context.js'
import { popupButton } from './popup-button.js'

/** The bookmark star, the zoom chip, and the toolbar's right end: the Available networks button, the
 * profile chip and the menu button. */
export function createCluster (): ChromeModule {
  let bookmarkToggle: HTMLButtonElement | undefined
  let zoomChip: HTMLButtonElement | undefined
  let profileChip: HTMLButtonElement | undefined
  let networksDot: HTMLElement | undefined

  function renderProfile (profile: ShellState['profile']): void {
    if (profileChip === undefined) return
    profileChip.hidden = !profile.shown
    profileChip.dataset['color'] = profile.color
    profileChip.textContent = profile.name
    if (profile.tunnel === undefined) delete profileChip.dataset['tunnel']
    else profileChip.dataset['tunnel'] = profile.tunnel
    profileChip.title = profile.tunnel !== undefined
      ? `${profile.name}: a window that goes through that tunnel only. What it keeps, and what it does not`
      : profile.isPrivate ? 'A private window: what it keeps, and what it does not' : `Profile: ${profile.name}`
  }

  return {
    name: 'cluster',
    init: (ctx) => {
      const { shell } = ctx
      const toggle = must(document.querySelector<HTMLButtonElement>('#bookmark-toggle'), '#bookmark-toggle missing')
      const networksBtn = must(document.querySelector<HTMLButtonElement>('#networks-btn'), '#networks-btn missing')
      const chip = must(document.querySelector<HTMLButtonElement>('#zoom-chip'), '#zoom-chip missing')
      const profile = must(document.querySelector<HTMLButtonElement>('#profile-chip'), '#profile-chip missing')
      const menuBtn = must(document.querySelector<HTMLButtonElement>('#menu'), '#menu missing')
      bookmarkToggle = toggle
      zoomChip = chip
      profileChip = profile

      // The Available networks popup: the same list whichever tab is in front.
      popupButton(networksBtn, shell, () => 'networks')
      networksBtn.addEventListener('click', () => { shell.openNetworks(ctx.anchorFor(networksBtn)) })
      chip.addEventListener('click', () => { shell.runCommand('zoom.reset') })
      profile.addEventListener('click', () => { shell.openInternal(ctx.state()?.profile.isPrivate === true ? 'private' : 'profiles') })
      popupButton(menuBtn, shell, () => 'menu')
      menuBtn.addEventListener('click', () => { shell.openMenu(ctx.anchorFor(menuBtn)) })
    },
    render: (state, ctx) => {
      const active = ctx.activeTab()
      const bookmarked = active !== undefined && state.bookmarked
      bookmarkToggle?.classList.toggle('active', bookmarked)
      bookmarkToggle?.setAttribute('aria-pressed', String(bookmarked))

      if (zoomChip !== undefined) {
        zoomChip.hidden = state.zoomPercent === null
        if (state.zoomPercent !== null) zoomChip.textContent = `${String(state.zoomPercent)}%`
      }
      networksDot ??= document.querySelector<HTMLElement>('#networks-btn .networks-dot') ?? undefined
      if (networksDot !== undefined) networksDot.dataset['dot'] = state.networksDot
      document.documentElement.dataset['private'] = String(state.profile.isPrivate)
      renderProfile(state.profile)
    }
  }
}
