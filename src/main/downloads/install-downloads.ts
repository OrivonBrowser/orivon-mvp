// Puts the downloads service on every session a tab can use. A session's `will-download` decides nothing
// until a handler sets the file's path, so this has to reach a session before its first download: the
// default session at once, and each other one the first time a tab is created in it.
import { isHeldPage } from '../shell/page-window/held-pages.js'
import type { App, DownloadItem, Event, Session, WebContents } from 'electron'
import type { WindowRegistry } from '../shell/window-registry.js'
import type { DownloadService } from './download-service.js'
import { quitHeld } from '../shell/closing/quit-gate.js'

export interface InstallHost {
  readonly windows: Pick<WindowRegistry, 'findTab'>
  readonly downloads: Pick<DownloadService, 'track' | 'discardHeldFiles'>
  readonly defaultSession: Session
  /** A private session keeps no list, so the files a hold left are deleted as it ends. */
  readonly discardHeldAtQuit?: boolean
}

export function installDownloads (app: Pick<App, 'on'>, host: InstallHost): void {
  const attached = new WeakSet<Session>()
  const attach = (target: Session): void => {
    if (attached.has(target)) return
    attached.add(target)
    target.on('will-download', (event: Event, item: DownloadItem, contents: WebContents | null | undefined) => {
      // A page held for a window it has not been allowed yet saves nothing (../shell/page-window/held-guard.ts).
      if (isHeldPage(contents)) { event.preventDefault(); return }
      try {
        // A download no page started (Retry, `session.downloadURL`) comes with `null`, whatever the typings say: past
        // here, no page is `undefined`, which is what every check downstream looks for.
        host.downloads.track(item, contents ?? undefined, event, target)
      } catch (error) {
        // A download with no path set would wait for ever, so one the service could not take is refused.
        console.error('[orivon] a download could not be started:', error)
        event.preventDefault()
      }
    })
  }
  attach(host.defaultSession)
  if (host.discardHeldAtQuit === true) app.on('before-quit', () => { if (!quitHeld()) host.downloads.discardHeldFiles() })
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    // A tab is registered just after its contents exist, so whether it is one is asked a moment later.
    // The embed, child and web-context sessions hold no tab and keep their own refusal of downloads.
    setImmediate(() => {
      const found = contents.isDestroyed() ? null : host.windows.findTab(contents)
      if (found !== null) attach(contents.session)
    })
  })
}
