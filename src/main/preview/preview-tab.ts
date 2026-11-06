// The wiring of a preview's tab: what a tab needs to be one (its title, loading, crash and close, the page's own dialogs), and nothing that
// would make it a website's. Not `wireView` (`../shell/tab-view.ts`): that one files a page in history, repartitions the tab into the session
// of an app it navigates to, remembers it for the next start and captures its icon, none of which a preview may have.

import type { TabRecord } from '../shell/tab-types.js'
import { watchPageDialogs } from '../shell/page-dialogs.js'
import { wireTabSignals } from '../shell/tab-signals.js'
import { watchLoadFailure } from '../shell/load-failure.js'

/** A tab's marks that say it shows a preview: what the frame draws in place of a site's name. */
export interface PreviewMark {
  readonly cid: string
  readonly short: string
}

export function wirePreviewTab (id: string, record: TabRecord): void {
  const view = record.view
  const wc = view.webContents
  const shown = (): boolean => record.view === view
  const changed = (): void => { record.host.emitState() }
  wc.on('page-title-updated', changed)
  wc.on('did-navigate', changed)
  wc.on('did-navigate-in-page', changed)
  wc.on('did-start-loading', changed)
  wc.on('did-stop-loading', changed)
  watchLoadFailure(wc, changed, () => record.host.services?.isPrivate === true)
  // A press in a pane is the person choosing it, in a split.
  wc.on('input-event', (_event, input) => { if (input.type === 'mouseDown') record.host.paneClicked(id) })
  wc.on('enter-html-full-screen', () => { record.host.htmlFullscreenChanged(id, true) })
  wc.on('leave-html-full-screen', () => { record.host.htmlFullscreenChanged(id, false) })
  // With no listener Electron keeps a page that asks to stay, and the tab could not be closed.
  wc.on('will-prevent-unload', (event) => { event.preventDefault() })
  // A renderer that dies takes the webContents with it; the collection must hear of it before it asks the page for its address.
  wc.on('destroyed', () => { if (shown()) record.host.forgetTab(id) })
  watchPageDialogs(wc, shown)
  wireTabSignals(id, record)
}
