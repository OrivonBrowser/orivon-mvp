// The card a pressed `<orivon-mark>` opens: the browser's own Orivon HTML under the address pill, where a page cannot draw. It
// names the subject the page chose, who judged it, and the origin that placed the mark. The page's rectangle is never the
// anchor, and only a person's press reaches it (./install-marks.ts).
import { readMarkCard } from '../../trust/mark-card.js'
import { CLOSE_LIKE_POPUP } from '../overlays/overlay-types.js'
import type { OverlayDef } from '../overlays/overlay-types.js'
import { openWeb3ScoreHelp } from '../web3-score/web3-score-help.js'

export const MARK_CARD_OVERLAY = 'mark-card'

const WIDTH = 360

export const markCardOverlay: OverlayDef = {
  name: MARK_CARD_OVERLAY,
  placement: { kind: 'anchor', width: WIDTH, align: 'left' },
  surface: 'panel',
  focus: 'take',
  layer: 'popup',
  closeOn: CLOSE_LIKE_POPUP,
  keep: 'fresh',
  height: { initial: 300, max: 520 },
  attach: ({ window, close }) => ({
    show: (payload) => ({ card: readMarkCard(payload) }),
    request: (command) => {
      const type = typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
      if (type === 'provider') {
        close()
        window.tabs.openInternal('settings', '/web3')
      } else if (type === 'learn') {
        close()
        openWeb3ScoreHelp(window.tabs)
      }
      return undefined
    }
  })
}
