// What the package page knows: the package its address names, as main reads it now, and what is going on at the page's own surface (an install pressed, the package's page drawn under the header).
// Main decides every fact: whether the name is a package name, what holds it, which catalogue entries offer it, whether the page can be drawn.
import type { OrivonInternal } from '../shared/bridge.js'
import { coalesce } from '../shared/coalesce.js'
import type { FindPackageAnswer, PackageCandidate, PackageCard } from '../integrations/types.js'
import { vettedIcons } from '../integrations/packages-feed.js'

export type Phase =
  | { readonly kind: 'loading' }
  /** `icons` are the vetted icons of the installed integrations the card names, by registry id: the mark of a package whose manifest names no picture. */
  | { readonly kind: 'installed', readonly card: PackageCard, readonly icons: Readonly<Record<string, string>> }
  | { readonly kind: 'missing', readonly candidates: readonly PackageCandidate[] }
  | { readonly kind: 'unavailable' }

/** Where the page the package draws goes, in this page's own pixels. */
export interface Place {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** `view` names the tab's page, which a `packageGui.stopped` event names too. */
type PlaceReply = { readonly ok: true, readonly view: number } | { readonly ok: false, readonly reason: string, readonly detail?: string }
type InstallReply =
  | { readonly ok: true, readonly installed?: string }
  | { readonly ok: false, readonly reason: string, readonly detail?: string }

/** The words of why the package's page is not drawn, by main's reason. */
const NOT_DRAWN: Readonly<Record<string, string>> = {
  'no-page': 'This package names a page the browser cannot draw.',
  'no-host': 'Nothing this package adds runs a page of its own here, so its page cannot be drawn.',
  failed: 'The page of this package did not open.',
  stopped: 'The page of this package stopped.',
  'in-its-own-tab': 'The page of this package is open in a tab of its own.',
  off: 'Turn on the integration that draws this page in Integrations to open it.',
  'not-installed': 'This package is not installed.',
  'no-gui': 'This package has no GUI.',
  unavailable: 'The page of this package cannot be drawn right now.'
}

/** The name `/GUI/<name>` carries, as the address wrote it; empty when the address carries none. */
export function nameAt (pathname: string): string {
  const match = /^\/gui\/([^/]+)\/?$/i.exec(pathname)
  if (match?.[1] === undefined) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

export class PackageGuiState {
  readonly name: string
  phase: Phase = { kind: 'loading' }
  /** The address of the candidate whose install question is open, which holds every Install while it is. */
  installing: string | undefined
  /** What went wrong with the last install, by the address of the candidate it was pressed on. */
  problem: { readonly address: string, readonly words: string } | undefined
  /** One line when the site named its package otherwise than the catalogue did. */
  note: string | undefined
  /** Why the package's page is not drawn; absent while it is, or before it was asked for. */
  notDrawn: string | undefined
  private readonly listeners = new Set<() => void>()
  private viewId: number | undefined
  private placed: string | undefined
  private readonly refreshSoon: () => void

  constructor (private readonly bridge: OrivonInternal, pathname: string) {
    this.name = nameAt(pathname)
    this.refreshSoon = coalesce(() => { void this.refresh() }, 100)
  }

  async start (): Promise<void> {
    this.bridge.onEvent((topic, payload) => {
      if (topic === 'integrations.changed') this.refreshSoon()
      if (topic === 'packageGui.stopped' && this.viewId !== undefined && (payload as { view?: unknown } | undefined)?.view === this.viewId) {
        this.notDrawn = NOT_DRAWN['stopped']
        this.notify()
      }
    })
    await this.refresh()
  }

  /** Asks main what the name stands for now, and draws what it says. */
  async refresh (): Promise<void> {
    const answer = await this.bridge.request('packageGui', { type: 'find', name: this.name }) as FindPackageAnswer | undefined
    const before = this.phase
    if (answer === undefined || !answer.ok) this.phase = { kind: 'unavailable' }
    else if (answer.state === 'installed') {
      this.phase = { kind: 'installed', card: answer.package, icons: vettedIcons(answer.icons) }
    } else this.phase = { kind: 'missing', candidates: answer.candidates }
    // A package that is no longer drawn here leaves nothing of its page behind.
    if (before.kind === 'installed' && before.card.hasGui && !(this.phase.kind === 'installed' && this.phase.card.hasGui)) void this.hide()
    this.notify()
  }

  /** Presses Install on a candidate: main asks the one install question, and says what the site is now held as. */
  async install (candidate: PackageCandidate): Promise<void> {
    if (this.installing !== undefined) return
    this.installing = candidate.address
    this.problem = undefined
    this.notify()
    try {
      const reply = await this.bridge.request('packageGui', { type: 'install', name: this.name, address: candidate.address }) as InstallReply | undefined
      if (reply?.ok === true) {
        // A catalogue's word is a claim: the name is the one the site's manifest gave.
        this.note = reply.installed !== undefined && reply.installed !== this.name ? `${candidate.address} named its package ${reply.installed}, not ${this.name}: it is installed under that name.` : undefined
      } else {
        this.problem = { address: candidate.address, words: reply?.detail ?? 'Orivon could not add it.' }
      }
    } catch {
      this.problem = { address: candidate.address, words: 'Orivon could not add it.' }
    } finally {
      this.installing = undefined
    }
    await this.refresh()
  }

  /** Tells main where the package's page goes now; a place told before is not told again. */
  async place (place: Place): Promise<void> {
    const key = `${String(place.x)},${String(place.y)},${String(place.width)},${String(place.height)}`
    if (key === this.placed) return
    this.placed = key
    const reply = await this.bridge.request('packageGui', { type: 'place', rect: place }) as PlaceReply | undefined
    if (reply?.ok === true) {
      this.viewId = reply.view
      if (this.notDrawn !== undefined) { this.notDrawn = undefined; this.notify() }
      return
    }
    // A refused place is asked for again the next time the page moves.
    this.placed = undefined
    const words = reply?.ok === false && reply.reason === 'off' && typeof reply.detail === 'string' ? `Turn on ${reply.detail} in Integrations to open this page.` : NOT_DRAWN[reply?.ok === false ? reply.reason : 'unavailable'] ?? NOT_DRAWN['failed']
    if (words !== this.notDrawn) { this.notDrawn = words; this.notify() }
  }

  async hide (): Promise<void> {
    this.placed = undefined
    this.viewId = undefined
    await this.bridge.request('packageGui', { type: 'hide' })
  }

  async open (page: string, path: string): Promise<void> {
    await this.bridge.request('pages', { type: 'open', page, path })
  }

  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify (): void {
    for (const listener of this.listeners) listener()
  }
}
