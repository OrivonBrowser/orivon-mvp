// The wash over the page while a confirmation is up: no content, no button. It tells main it is drawn, because the
// confirmation answers nothing until the page under it is dimmed and inert.
import type { OverlayPage } from '../kit.js'
import './confirm-cover.css'

export const confirmCoverPage: OverlayPage = {
  mount (_content, overlay) {
    // A right-click on the wash is not a menu for the page under it.
    document.addEventListener('contextmenu', (event) => { event.preventDefault() })
    return {
      shown () { void overlay.request({ type: 'drawn' }).catch(() => {}) }
    }
  }
}
