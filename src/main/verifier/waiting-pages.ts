// Which tabs wait for a page the verifier host makes: one that asked for it and is still loading, or was left at the page that says it
// could not be checked now. A question about the network that no page of its own raised (a proxy's sign-in) is asked over one of them,
// and they load again once it is answered. The rule is pure; `watchWaitingPages` ties it to Electron's web contents.

import type { App, WebContents } from 'electron'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'

/** The statuses of the verifier's own pages for a failure that may pass (`error-pages.ts`); any other is an answer. */
const MAY_PASS: ReadonlySet<number> = new Set([502, 503])

/** The part of a tab's web contents this reads. */
export type WaitingContents = Pick<WebContents, 'isDestroyed' | 'isLoading' | 'reload'>

export class WaitingPages<Contents extends WaitingContents> {
  /** Every tab that asked, the newest last, and whether it was left at a page that says so. */
  private readonly asked = new Map<Contents, { failed: boolean }>()
  private readonly listeners = new Set<(contents: Contents, waits: boolean) => void>()

  /** A page of the verifier's was asked for in this tab. */
  requested (contents: Contents): void {
    // Closed tabs are let go here rather than heard of: every tab has a page's worth of listeners already.
    for (const one of [...this.asked.keys()]) if (one.isDestroyed()) this.asked.delete(one)
    this.asked.delete(contents)
    this.asked.set(contents, { failed: false })
  }

  /** The tab shows another page now, `status` being what its server answered. */
  committed (contents: Contents, url: string, status: number): void {
    const page = this.asked.get(contents)
    const waits = page !== undefined && MAY_PASS.has(status) && servedByVerifier(url)
    if (waits) page.failed = true
    else this.asked.delete(contents)
    for (const listener of this.listeners) listener(contents, waits)
  }

  /** Called when a tab shows another page, and whether it is the verifier's own word that it could not be checked now: the tab then `waits` still. */
  onCommitted (listener: (contents: Contents, waits: boolean) => void): void { this.listeners.add(listener) }

  /** The tabs that wait, the one that asked last first. */
  waiting (): Contents[] {
    return [...this.asked].reverse().flatMap(([contents, { failed }]) => !contents.isDestroyed() && (failed || contents.isLoading()) ? [contents] : [])
  }

  /** Loads each tab again that was left at a page saying it could not be checked now. */
  reloadFailed (): void {
    for (const contents of this.waiting()) if (this.asked.get(contents)?.failed === true) contents.reload()
  }
}

export const waitingPages = new WaitingPages<WebContents>()

export function watchWaitingPages (app: Pick<App, 'on'>, pages: WaitingPages<WebContents> = waitingPages): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('did-navigate', (_navigation, url: string, status: number) => { pages.committed(contents, url, status) })
  })
}
