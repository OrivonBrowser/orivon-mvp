// The log of Orivon's own pages: the console warnings and errors of the window UI, the overlays, the new tab and the
// `orivon://` pages, and a preload that threw. Never a website's or an app's, whose messages are theirs and can carry
// what the person browses (an app's own failures are app-tab-watch.ts's). Whether a page is Orivon's own is decided from
// its address when the event fires, so a tab that goes to `orivon://settings` and back is covered only while it shows it.
// Each page is bound to a few lines a minute (minute-cap.ts), so one looping page cannot push the rest of the ring out.
import type { WebContents } from 'electron'
import { MinuteCap } from './minute-cap.js'
import type { MinuteCapOptions } from './minute-cap.js'
import { preloadLine, rendererLine, shellPageName } from './shell-console.js'

/** The lines one page of Orivon's own may write in a minute. */
export const PAGE_LINES_PER_MINUTE = 20

export type PageLogSink = (level: 'warn' | 'error', text: string) => void

/** Starts the log of one web contents. `devOrigin` is the renderer dev server's origin when one is running; `clock` is for tests. */
export function attachShellPageLog (contents: WebContents, sink: PageLogSink, devOrigin: () => string | undefined, clock: Pick<MinuteCapOptions, 'now' | 'setTimer'> = {}): void {
  let cap: MinuteCap | undefined
  let lastPage = ''
  const pageNow = (): string | undefined => shellPageName(contents.isDestroyed() ? '' : contents.getURL(), devOrigin())
  const write = (page: string, level: 'warn' | 'error', text: string): void => {
    lastPage = page
    cap ??= new MinuteCap({ ...clock, limit: PAGE_LINES_PER_MINUTE, leftOut: (count) => { sink('warn', `[renderer:${lastPage}] ${String(count)} more messages in the last minute were left out`) } })
    if (cap.admit()) sink(level, text)
  }
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    // Before anything is looked up: a website can log thousands of lines a second, and only warnings and errors are kept.
    if (level !== 'warning' && level !== 'error') return
    const page = pageNow()
    if (page === undefined) return
    const line = rendererLine(level, page, message, sourceId, lineNumber)
    if (line !== undefined) write(page, line.level, line.text)
  })
  contents.on('preload-error', (_event, preloadPath, error) => {
    const page = pageNow()
    if (page !== undefined) write(page, 'error', preloadLine(page, preloadPath, error))
  })
}
