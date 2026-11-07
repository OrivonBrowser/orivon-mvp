// The card the Web3 Score shield opens on a new tab and every Web mark of the address bar opens on a site: what the
// shield shows and what each level means. A mark says which level its site is at, and the card marks that row. The
// page asks for one of two things, the provider setting or the page that explains scores.
import { readLook } from '../../trust/provider-look.js'
import type { ProviderLook } from '../../trust/provider-look.js'
import type { WebContents } from 'electron'
import { markPulse } from '../marks/mark-pulse.js'
import { CLOSE_LIKE_POPUP } from '../overlays/overlay-types.js'
import type { OverlayDef } from '../overlays/overlay-types.js'
import { openWeb3ScoreHelp } from './web3-score-help.js'

/** Also the press button the shield stamps on a new tab (../shell/press-stamps.ts). */
export const WEB3_SCORE_OVERLAY = 'web3-score'

/**
 * The level of the site a mark was clicked on: `unscored` is a Level 2 no provider has judged, the gray Web?; `unprotected` is a
 * Level 1 page that came over plain HTTP, the red Unprotected. `look` is how the provider that judged the site draws its verdict,
 * only for a level it judged: Web?, Unprotected and a level this browser observed are never drawn in a provider's look.
 */
export interface ThisSite { level: 1 | 2 | 3 | 4, unscored: boolean, unprotected: boolean, look: ProviderLook | undefined }

/** The chrome's payload is unvalidated: only a level from 1 to 4 counts, `unscored` only on Level 2, `unprotected` only on Level 1, and a look only once every field of it reads again as what main writes. */
export function thisSiteOf (payload: unknown): ThisSite | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { level, unscored, unprotected, look } = payload as { level?: unknown, unscored?: unknown, unprotected?: unknown, look?: unknown }
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4) return undefined
  const observed = (level === 2 && unscored === true) || (level === 1 && unprotected === true)
  return { level, unscored: level === 2 && unscored === true, unprotected: level === 1 && unprotected === true, look: observed ? undefined : readLook(look) }
}

const WIDTH = 360

export const web3ScoreOverlay: OverlayDef = {
  name: WEB3_SCORE_OVERLAY,
  placement: { kind: 'anchor', width: WIDTH, align: 'left' },
  surface: 'panel',
  focus: 'take',
  layer: 'popup',
  closeOn: CLOSE_LIKE_POPUP,
  keep: 'fresh',
  height: { initial: 420, max: 560 },
  attach: ({ window, close }) => {
    const activeContents = (): WebContents | undefined => {
      const { activeTabId } = window.tabs.getState()
      return activeTabId === null ? undefined : window.tabs.liveWebContents(activeTabId)
    }
    return {
      // `marks`: the tab in front has `<orivon-mark>` elements, so the card offers to pulse them.
      show: (payload) => {
        const contents = activeContents()
        return { site: thisSiteOf(payload), marks: contents !== undefined && markPulse.has(contents) }
      },
      request: (command) => {
        const type = typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
        if (type === 'marks') {
          close()
          const contents = activeContents()
          if (contents !== undefined) markPulse.pulse(contents)
        } else if (type === 'provider') {
          close()
          window.tabs.openInternal('settings', '/web3')
        } else if (type === 'learn') {
          close()
          openWeb3ScoreHelp(window.tabs)
        }
        return undefined
      }
    }
  }
}
