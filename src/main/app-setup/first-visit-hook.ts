// Where a verifier-served app's first visit begins (ADR-0076). A tab's top-level GET to an origin Orivon has never
// held starts the visit in the default session's `onBeforeRequest` and is let go at once: the page loads as an
// ordinary website, with no grant, while the manifest is read and the app cached beside it. Allow reloads the tab.
import type { CallbackResponse, OnBeforeRequestListenerDetails, WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { FirstVisit, SetupHost } from '../install/first-visit.js'
import { holdNavigation } from '../shell/navigation-hold.js'
import { loadedUnderOrigin, uncheckedRowShown } from '../verifier/loaded-under-origin.js'
import { uncheckedSourceNow } from '../verifier/verifier-subsystem.js'
import { tabHost } from './tab-host.js'
import type { TabScreens, TabSetup } from './tab-screens.js'

export interface HookDeps {
  /** Read at the moment of use: the first visit and the screens are published after the hook is registered. */
  readonly firstVisit: () => FirstVisit | undefined
  readonly tabSetup: () => TabSetup | undefined
  readonly contentsById: (id: number) => WebContents | undefined
  readonly windowForSender: (contents: WebContents) => unknown
}

/** The tab as a question sees it: asked about the address being opened, so it still counts while that has not committed. */
function callerFor (contents: WebContents, screens: TabScreens, windowForSender: HookDeps['windowForSender']): DialogCaller {
  return {
    window: () => windowForSender(contents),
    contents: () => contents,
    hold: () => holdNavigation(contents),
    stillOn: () => !screens.moved()
  }
}

/**
 * Where the tab is as the app is entered, while that is still the visit's origin: a page may write its own address while
 * it is asked about. Else `begun`, which is also the answer until a document has committed since this was called: before
 * the one the visit asked for does, the tab's address is still that of the page before it.
 */
function followAddress (contents: WebContents, origin: string, begun: string): { now: () => string, stop: () => void } {
  let committed = false
  const onCommit = (): void => { committed = true }
  contents.once('did-navigate', onCommit)
  return {
    now: () => {
      if (!committed || contents.isDestroyed()) return begun
      const url = contents.getURL()
      return originFromUrl(url) === origin ? url : begun
    },
    stop: () => { contents.removeListener('did-navigate', onCommit) }
  }
}

/** What confirms the grants given on the page `contents` shows at `origin`: nothing unless an integration served it unchecked. */
const uncheckedPageOf = (contents: WebContents, origin: string): NonNullable<SetupHost['uncheckedPage']> => async () => {
  const row = contents.isDestroyed() ? undefined : await uncheckedRowShown(origin, contents.id)
  return row === undefined ? undefined : async (given) => { await uncheckedSourceNow()?.confirmGiven(origin, row, given) }
}

export function firstVisitBeforeRequest (deps: HookDeps): (details: OnBeforeRequestListenerDetails, current: CallbackResponse) => Promise<CallbackResponse> {
  return async (details, current) => {
    if (details.resourceType !== 'mainFrame' || details.method !== 'GET') return current
    const visit = deps.firstVisit()
    const setup = deps.tabSetup()
    const contents = details.webContentsId === undefined ? undefined : deps.contentsById(details.webContentsId)
    const origin = originFromUrl(details.url)
    if (visit === undefined || setup === undefined || contents === undefined || origin === null) return current
    // Called before the request goes on, so that the commit of its document cannot be missed.
    const address = followAddress(contents, origin, details.url)
    // The request is never held: the page loads as an ordinary website while the visit reads the manifest beside it.
    // The screens are built now, so that a tab that leaves while the origin is looked up is seen leaving.
    const screens = setup(contents, details.url)
    void visit.kindOf(origin).then(async (kind) => {
      if (screens === undefined) return
      if (kind !== 'first' || screens.moved()) { screens.end(); return }
      const host: SetupHost = { ...tabHost(screens, address.now), uncheckedPage: uncheckedPageOf(contents, origin), servedUnder: async () => contents.isDestroyed() ? undefined : await loadedUnderOrigin(origin, contents.id) }
      const result = await visit.run(origin, details.url, callerFor(contents, screens, deps.windowForSender), host, screens.signal)
      // A reload or a link inside the origin is the visit already running; the person's dismissal stands for the run.
      if (result.outcome === 'duplicate' || result.outcome === 'later') { host.end(); return }
      // Another visit of this origin finished first and let it in: this tab, loaded as a website, follows it.
      if (result.outcome === 'known' || result.outcome === 'settling') host.enter()
    }).catch((error: unknown) => {
      console.error('[first-visit] the visit failed; the page stays an ordinary website', origin, error)
    }).finally(address.stop)
    return current
  }
}
