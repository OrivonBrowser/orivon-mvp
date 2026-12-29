// A page whose load the verifier host's going away refused or cut is loaded again, once the host that replaces it can
// answer: the tab's own error page is Chromium's, which nothing reloads. A reload adds no history entry, and a request
// that was not a GET is never sent again. Bounded twice: once for each time the host goes away, and a few in a row for a
// tab until one of its pages loads, so a host that keeps crashing ends at the ordinary error. The rule is pure;
// `watchCutLoads` ties it to Electron's web contents.

import type { App, WebContents } from 'electron'

/** Chromium's codes for a connection refused, closed or cut before the page was whole. */
const CUT_CODES: ReadonlySet<number> = new Set([-100, -101, -102, -103, -107, -324, -354, -355])
/** How many reloads in a row a tab gets before the failure is left standing. */
export const MAX_RELOADS = 3
/** The failure can reach the shell before the host's exit does, so it is judged this long after. */
export const JUDGE_AFTER_MS = 1_000

export interface CutLoadDeps {
  /** How many times the host has gone away. */
  readonly hostsLost: () => number
  /** Whether a host is on its way up. */
  readonly hostComing: () => boolean
  readonly later?: (run: () => void, ms: number) => void
}

/** The part of a tab's web contents this reads. */
export interface CutContents {
  readonly id: number
  readonly isDestroyed: () => boolean
  readonly getURL: () => string
  readonly isLoading: () => boolean
  readonly reload: () => void
}

interface Load {
  readonly url: string
  readonly method: string
  readonly lostBefore: number
  reloads: number
  reloadedFor: number | undefined
}

/** An address without its fragment: the request for a page never carries one, the failed or shown address may. */
const documentOf = (url: string): string => url.split('#', 1)[0] ?? url

export class CutLoads {
  private readonly loads = new Map<number, Load>()

  constructor (private readonly deps: CutLoadDeps) {}

  /** A page was asked of the host. */
  requested (page: { readonly url: string, readonly method: string, readonly webContentsId?: number | undefined }): void {
    const { webContentsId: id, url, method } = page
    if (id === undefined) return
    const before = this.loads.get(id)
    const same = before !== undefined && documentOf(before.url) === documentOf(url) ? before : undefined
    this.loads.set(id, { url, method, lostBefore: this.deps.hostsLost(), reloads: same?.reloads ?? 0, reloadedFor: same?.reloadedFor })
  }

  /** A page committed: the run of reloads is over. */
  committed (id: number): void { this.loads.delete(id) }

  failed (contents: CutContents, code: number, url: string): void {
    const load = this.loads.get(contents.id)
    if (load === undefined || documentOf(load.url) !== documentOf(url) || load.method !== 'GET' || !CUT_CODES.has(code)) return
    const later = this.deps.later ?? ((run, ms) => { setTimeout(run, ms).unref() })
    later(() => { this.judge(contents, load) }, JUDGE_AFTER_MS)
  }

  private judge (contents: CutContents, load: Load): void {
    // The person has moved on: another load was asked for, or the tab shows something else.
    if (contents.isDestroyed() || this.loads.get(contents.id) !== load || contents.isLoading() || documentOf(contents.getURL()) !== documentOf(load.url)) return
    const lost = this.deps.hostsLost()
    // Not by the host: the same one stood through the load and stands now.
    if (lost === load.lostBefore && !this.deps.hostComing()) return
    if (load.reloadedFor === lost || load.reloads >= MAX_RELOADS) return
    load.reloadedFor = lost
    load.reloads++
    contents.reload()
  }
}

export function watchCutLoads (app: Pick<App, 'on'>, loads: CutLoads): void {
  app.on('web-contents-created', (_event, contents: WebContents) => {
    const { id } = contents
    contents.on('did-fail-load', (_failure, code: number, _description: string, url: string, isMainFrame: boolean) => {
      if (isMainFrame) loads.failed(contents, code, url)
    })
    // Never emitted for Chromium's own error page. One of Orivon's own (a status of 400 and up) is not a page that loaded:
    // it reloads by itself (`serve/reload-schedule.ts`), and a host lost between those must still count toward the bound.
    contents.on('did-navigate', (_navigation, _url: string, status: number) => { if (status < 400) loads.committed(id) })
    contents.once('destroyed', () => { loads.committed(id) })
  })
}
