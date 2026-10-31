// The two things the wallet asks of the shell's windows: the web contents behind a call, and what the person's Web3 Score
// says of the site that asks. The only file of the wallet's calls that touches `electron`, so the rest runs under plain vitest.
import { webContents } from 'electron'
import type { WebContents } from 'electron'
import { callerKeyFromSenderFrame } from '../../broker/policy/origin.js'
import { isScoreLevel } from '../../trust/website-level.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import type { PlaceDeps, SiteScore } from './asking-place.js'

export interface ShellPlaces {
  readonly places: PlaceDeps
  readonly siteScore: (contents: unknown, origin: string) => Promise<SiteScore>
}

export function shellPlaces (windows: Pick<WindowRegistry, 'findTab'>): ShellPlaces {
  return {
    places: {
      contentsById: (id) => webContents.fromId(id),
      stillOnContents: (contents, key) => {
        const live = contents as WebContents
        return !live.isDestroyed() && callerKeyFromSenderFrame(live.mainFrame) === key
      }
    },
    async siteScore (contents, origin) {
      const place = windows.findTab(contents as WebContents)
      const url = place?.window.tabs.getState().tabs.find((tab) => tab.id === place.tabId)?.url
      const trust = url === undefined ? null : await place?.window.siteTrustFor?.(url)
      if (trust === null || trust === undefined || new URL(url ?? origin).origin !== origin) return { level: null }
      const level = trust.level.level
      return { level: isScoreLevel(level) ? level : null, ...(trust.judged.status === 'judged' ? { provider: trust.judged.provider.name } : {}) }
    }
  }
}
