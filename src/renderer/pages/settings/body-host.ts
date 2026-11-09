// Keeps the body of a section (model.ts SectionBody) alive across the page's
// redraws: it is drawn once per visit, left alone while it is on the page, and
// undone when the person leaves the section.
import { h } from '../shared/dom.js'
import type { Section, SectionNav } from './model.js'
import { pathFor, restOf } from './router.js'

/** Where the page writes an address, so the host needs no browser. */
export interface BodyAddress {
  readonly push: (path: string) => void
  readonly replace: (path: string) => void
}

interface Visit {
  readonly section: Section
  readonly element: HTMLElement
  readonly listeners: Set<(rest: string) => void>
  needsAttention: boolean
  unmount: () => void
}

export const PAGE_TITLE = 'Settings'

/** A body section names the tab while it is on show; a search in its place shows Settings. */
export function pageTitle (section: Section, searching: boolean): string {
  return section.body !== undefined && !searching ? section.title : PAGE_TITLE
}

export class BodyHost {
  private visit: Visit | null = null
  private rest = ''
  /** What each section that watches itself (`Section.watchAttention`) said last, by section id. */
  private readonly watched = new Map<string, boolean>()

  /** `onAttention` runs when a body or a section's watch says whether something in the section needs the person, and that is not what it said last. */
  constructor (private readonly content: HTMLElement, private readonly address: BodyAddress, private readonly onAttention: () => void = () => {}, private readonly onShowSection: (section: string, rest: string) => void = () => {}) {}

  /** Whether something in `section` needs the person: what its body says while the body is on show, else what the section's own watch said last, or its body when it was left (false for a section with none). */
  needsAttention (section: Section): boolean {
    return this.visit?.section === section ? this.visit.needsAttention : this.watched.get(section.id) === true
  }

  /** Whether the body of `section` is on show: it reports for itself then, and the section's watch reads nothing. */
  shows (section: Section): boolean {
    return this.visit?.section === section
  }

  /** The watch of `section` says whether something in it needs the person. The sidebar is drawn again when that changes what it shows. */
  watch (section: Section, needs: boolean): void {
    if ((this.watched.get(section.id) === true) === needs) return
    this.watched.set(section.id, needs)
    if (this.visit?.section !== section) this.onAttention()
  }

  /** The address now names `rest` in `section`. A mounted body hears of it, unless it was the one that moved. */
  arrive (section: Section, rest: string): void {
    const next = section.body === undefined ? '' : restOf(rest)
    const moved = next !== this.rest
    this.rest = next
    if (moved && this.visit?.section === section) for (const listener of [...this.visit.listeners]) listener(next)
  }

  /** Puts the body of `section` on the page, drawing it when its visit starts, and false for a section with none.
   * A body already on the page is not touched: moving it would drop its focus. One a search covered stays drawn, off the page. */
  show (section: Section): boolean {
    if (this.visit !== null && this.visit.section !== section) this.leave()
    if (section.body === undefined) return false
    const visit = this.visit ?? this.enter(section, section.body)
    if (this.content.firstChild !== visit.element || this.content.lastChild !== visit.element) this.content.replaceChildren(visit.element)
    return true
  }

  private leave (): void {
    const visit = this.visit
    this.visit = null
    // The watch read nothing while the body was on show, so the line carries on from what the body last said.
    if (visit?.section.watchAttention !== undefined) this.watched.set(visit.section.id, visit.needsAttention)
    visit?.unmount()
  }

  private enter (section: Section, mount: NonNullable<Section['body']>): Visit {
    const visit: Visit = { section, element: h('section', { className: 'section section-body' }), listeners: new Set(), needsAttention: this.watched.get(section.id) === true, unmount: () => {} }
    this.visit = visit
    // A body that outlives its visit (a timer, an answer that arrives late) must not move the address of a section the person left.
    const alive = (): boolean => this.visit === visit
    const move = (rest: string, write: (path: string) => void): void => {
      const next = restOf(rest)
      if (!alive() || next === this.rest) return
      this.rest = next
      write(pathFor(section, next))
    }
    const nav: SectionNav = {
      rest: () => this.rest,
      onRest: (listener) => {
        visit.listeners.add(listener)
        return () => { visit.listeners.delete(listener) }
      },
      go: (rest) => { move(rest, this.address.push) },
      replace: (rest) => { move(rest, this.address.replace) },
      scrollToTop: () => {
        if (!alive()) return
        // The column scrolls in a wide window and the frame holds it in a narrow one; the other is already at 0.
        this.content.scrollTop = 0
        const frame = this.content.parentElement
        if (frame !== null) frame.scrollTop = 0
      },
      showSection: (target, rest = '') => { if (alive()) this.onShowSection(target, rest) },
      attention: (needs) => {
        if (!alive() || visit.needsAttention === needs) return
        visit.needsAttention = needs
        this.onAttention()
      }
    }
    // Attached before it is drawn, so a first draw can focus, scroll to a hash and measure.
    this.content.replaceChildren(visit.element)
    try {
      visit.unmount = mount(visit.element, nav)
    } catch (error) {
      this.visit = null
      this.content.replaceChildren()
      throw error
    }
    return visit
  }
}
