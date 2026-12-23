// Which tabs wait for a page the verifier host makes: one that asked for it and is still loading, or was left at the page that says it
// could not be checked now. A question about the network that no page of its own raised (a proxy's sign-in) is asked over one of them,
// and they load again once it is answered. The rule is pure; `watch` ties it to Electron's web contents.

import type { App, WebContents } from 'electron'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'

/** The statuses of the verifier's own pages for a failure that may pass (`error-pages.ts`); any other is an answer. */
const MAY_PASS: ReadonlySet<number> = new Set([502, 503])

/** The part of a tab's web contents this reads. */
export type WaitingContents = Pick<WebContents, 'id' | 'isDestroyed' | 'isLoading' | 'reload'>

export class WaitingPages<Contents extends WaitingContents> {
  private readonly open = new Map<number, Contents>()
  /** Every tab that asked, the newest last, and whether it was left at a page that says so. */
  private readonly asked = new Map<number, { failed: boolean }>()
  private readonly listeners = new Set<(contents: Contents, waits: boolean) => void>()

  created (contents: Contents): void { this.open.set(contents.id, contents) }

  gone (id: number): void {
    this.open.delete(id)
    this.asked.delete(id)
  }

  /** A page of the verifier's was asked for in this tab. */
  requested (id: number | undefined): void {
    if (id === undefined) return
    this.asked.delete(id)
    this.asked.set(id, { failed: false })
  }

  /** The tab shows another page now, `status` being what its server answered. */
  committed (contents: Contents, url: string, status: number): void {
    const page = this.asked.get(contents.id)
    const waits = page !== undefined && MAY_PASS.has(status) && servedByVerifier(url)
    if (waits) page.failed = true
    else this.asked.delete(contents.id)
    for (const listener of this.listeners) listener(contents, waits)
  }

  /** Called when a tab shows another page, and whether it is the verifier's own word that it could not be checked now: the tab then `waits` still. */
  onCommitted (listener: (contents: Contents, waits: boolean) => void): void { this.listeners.add(listener) }

  contents (id: number): Contents | undefined { return this.open.get(id) }

  /** The tabs that wait, the one that asked last first. */
  waiting (): Contents[] {
    return [...this.asked].reverse().flatMap(([id, { failed }]) => {
      const contents = this.open.get(id)
      return contents !== undefined && !contents.isDestroyed() && (failed || contents.isLoading()) ? [contents] : []
    })
  }

  /** Loads each tab again that was left at a page saying it could not be checked now. */
  reloadFailed (): void {
    for (const contents of this.waiting()) if (this.asked.get(contents.id)?.failed === true) contents.reload()
  }
}

export const waitingPages = new WaitingPages<WebContents>()

export function watchWaitingPages (app: Pick<App, 'on'>, pages: WaitingPages<WebContents> = waitingPages): void {
  app.on('web-contents-created', (_event, contents) => {
    const { id } = contents
    pages.created(contents)
    contents.on('did-navigate', (_navigation, url: string, status: number) => { pages.committed(contents, url, status) })
    contents.once('destroyed', () => { pages.gone(id) })
  })
}
