// The wash over the whole tab area while a confirmation is up: it dims the page and takes the pointer, the wheel and
// the keys, so nothing the person does while deciding reaches the page that is asking, or the page beside it in a
// split window. It is a cover that blocks input (`blocksInput`), which the overlay host stacks above every other
// cover. The page behind it keeps loading and running; it just hears nothing.
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../../overlays/overlay-types.js'
import { slotClosed } from '../../overlays/tab-slots.js'
import { blockTabInput } from './input-block.js'

export const CONFIRM_COVER_OVERLAY = 'confirm-cover'

/** Windows whose cover page has drawn: the sheet answers nothing before its cover is up. */
const drawn = new WeakSet<object>()

/** Whether the cover over this window's tabs has drawn, so the page under it is dimmed and inert. */
export function coverIsUp (window: object): boolean {
  return drawn.has(window)
}

export const confirmCoverOverlay: OverlayDef = {
  name: CONFIRM_COVER_OVERLAY,
  placement: { kind: 'pane', scope: 'tab-area' },
  surface: 'clear',
  // It never takes the keyboard from the sheet over it.
  focus: 'never',
  layer: 'cover',
  blocksInput: true,
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'warm',
  attach: ({ window }: OverlayWindow): OverlayHandler => {
    let release: Array<() => void> = []
    const unblock = (): void => {
      for (const stop of release) stop()
      release = []
    }
    return {
      // Every tab of the window, not only the one asking: a split window's other pane is under the wash as well.
      show: () => {
        unblock()
        for (const id of window.tabs.ids()) {
          const contents = window.tabs.liveWebContents(id)
          if (contents !== undefined) release.push(blockTabInput(contents))
        }
        return undefined
      },
      request: (command) => {
        if (typeof command === 'object' && command !== null && (command as { type?: unknown }).type === 'drawn') drawn.add(window)
        return undefined
      },
      closed: (reason) => {
        unblock()
        drawn.delete(window)
        slotClosed(window, CONFIRM_COVER_OVERLAY, reason)
      },
      disposed: unblock
    }
  }
}
