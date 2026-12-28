// The sheet over a tab whose page failed to load: what went wrong, the address, Try again, and Report this problem
// when the failure may be Orivon's. The page sends one fixed word; the tab is the one main named when it showed the
// sheet, and the problem is the one main noted then.
import { BoundedNotes, noteProblem, problemReportPath } from '../diagnostics/problem-hook.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { slotClosed } from '../overlays/tab-slots.js'
import { ADDRESS_LIMIT } from './sad-tab-text.js'
import { foundDomainOfUrl, isErrorName, isLoadRefusal, loadErrorText } from './load-error-text.js'
import { isBridgeSheetWord } from '../route/bridge/bridge-sheet.js'
import type { BridgeSheetWord } from '../route/bridge/bridge-sheet.js'
import type { LoadRefusal } from '../route/load-refusals.js'
import { loadErrorProblem, mayBeOrivonsFailure } from './load-error-report.js'
import type { RefusalWord } from '../route/name-relay/relay-failures.js'
import { currentNameRelayStatus, isRefusalWord, providerName } from '../route/name-relay/relay-status.js'
import { LOAD_ERROR_OVERLAY } from './load-error-watch.js'

export interface LoadErrorView {
  readonly title: string
  readonly body: string
  readonly address: string
  /** That the page is loaded again by itself, where it is; else empty. */
  readonly note: string
  /** Chromium's short name for the error, or empty. */
  readonly name: string
  /** Offers "Report this problem": the failure may be Orivon's and is noted, so a report can be about it. */
  readonly canReport: boolean
}

function asPayload (payload: unknown): { code: number, name: string, refusal: LoadRefusal | undefined, url: string, relay: RefusalWord | undefined, bridge: BridgeSheetWord | undefined, again: boolean } | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { code, name, refusal, url, relay, bridge, again } = payload as { code?: unknown, name?: unknown, refusal?: unknown, url?: unknown, relay?: unknown, bridge?: unknown, again?: unknown }
  if (typeof code !== 'number' || !Number.isInteger(code) || code >= 0 || (name !== '' && !isErrorName(name))) return undefined
  return { code, name, refusal: isLoadRefusal(refusal) ? refusal : undefined, url: typeof url === 'string' ? url : '', relay: isRefusalWord(relay) ? relay : undefined, bridge: isBridgeSheetWord(bridge) ? bridge : undefined, again: again === true }
}

/** The one command the sheet takes besides Try again. */
const isCommand = (command: unknown, type: 'retry' | 'report'): boolean =>
  typeof command === 'object' && command !== null && (command as { type?: unknown }).type === type && Object.keys(command).length === 1

const TRIES_AGAIN = 'Orivon tries again by itself.'

export const loadErrorOverlay: OverlayDef = {
  name: LOAD_ERROR_OVERLAY,
  placement: { kind: 'area', at: 'center', width: 420 },
  surface: 'panel',
  focus: 'take',
  layer: 'bar',
  // The failed page is what the tab's address now says, so the address changing is not the person leaving it: the
  // watcher takes the sheet away when the tab starts a navigation of its own.
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'fresh',
  height: { min: 160, max: 320 },
  attach: ({ window, services, close }: OverlayWindow): OverlayHandler => {
    let tabId: string | null = null
    /** The note of the failure the sheet on screen is about, when it offers a report. */
    let problem: string | undefined
    /** The note made for each tab's failure: the sheet is shown again each time its tab comes back to the front, and that is not another failure. */
    const noted = new BoundedNotes()
    return {
      show: (payload): LoadErrorView | undefined => {
        const asked = asPayload(payload)
        const state = window.tabs.getState()
        tabId = asked === undefined ? null : state.activeTabId
        problem = undefined
        if (asked === undefined) return undefined
        const address = state.tabs.find((tab) => tab.id === tabId)?.displayUrl ?? ''
        const relay = asked.relay === undefined ? undefined : { word: asked.relay, provider: providerName(currentNameRelayStatus().provider) }
        const text = loadErrorText(asked.code, asked.refusal, relay, asked.bridge, foundDomainOfUrl(asked.url))
        // A kiosk opens no page of Orivon's own, so no report is offered there.
        if (!services.kiosk && mayBeOrivonsFailure(asked)) problem = noted.once(`${tabId ?? ''} ${String(asked.code)} ${asked.url}`, () => noteProblem(loadErrorProblem(text, asked, services.isPrivate)))
        return { ...text, address: address.slice(0, ADDRESS_LIMIT), note: asked.again ? TRIES_AGAIN : '', name: asked.name, canReport: problem !== undefined }
      },
      request: (command) => {
        const id = tabId
        if (id === null || window.tabs.getState().activeTabId !== id) return undefined
        if (isCommand(command, 'retry')) {
          close()
          window.tabs.reload(id)
        } else if (isCommand(command, 'report') && problem !== undefined) {
          // The report page opens in a tab of its own: the sheet leaves with the switch and comes back with this tab.
          window.tabs.openInternal('report', problemReportPath(problem))
        }
        return undefined
      },
      closed: (reason) => {
        tabId = null
        problem = undefined
        slotClosed(window, LOAD_ERROR_OVERLAY, reason)
      }
    }
  }
}
