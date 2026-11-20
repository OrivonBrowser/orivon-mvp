// An integration's own page: a hero (who it is, who offered it, the package it is part of), then the cards features add through the registry, in two
// columns: the wide one (what it is, may do and uses) and the narrow one beside it (how it is doing, who uses it, what can be done to it). The rows are
// the ones the integration has, one for each code, namespace or scheme it answers; everything else is the detail main sends for it. The detail is asked
// for again whenever the registry changes, and the last one stays drawn meanwhile.
import { h, replaceChildren } from '../../shared/dom.js'
import { typeFacts } from '../index-model.js'
import { drawnCardOf, kindPlace, packageOf } from '../entry-page-model.js'
import { pathFor } from '../router.js'
import type { EntryDetail, EntrySection, IndexItem, IntegrationRow, PageContext, PageView, Reply, Snapshot } from '../types.js'
import { entryHero, kindLink } from './entry-hero.js'

type Answer = Reply | { readonly ok: true, readonly entry: EntryDetail }

/** The marks the integration's rows wear, as one string: the page shows only these of what the Web3 Score providers say. */
const marksOf = (rows: readonly IntegrationRow[]): string => JSON.stringify(rows.map((row) => row.mark))

export function entryView (sections: readonly EntrySection[], items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  const types = typeFacts(items)
  let latest = 0
  /** The detail last drawn, and the snapshot it was asked against: the same snapshot needs no new ask. */
  let held: { readonly id: string, readonly snapshot: Snapshot, readonly entry: EntryDetail | null } | null = null
  /** The integration the page is drawn for, the context it was drawn with, the marks its rows wore then and the card of its package it drew. */
  let drawn: { readonly id: string, readonly ctx: PageContext, readonly marks: string, readonly card: string } | null = null

  /** Asks main for the detail again; the page is drawn again only when the answer is not the one it shows. */
  function load (id: string, ctx: PageContext): void {
    const turn = ++latest
    const asked = ctx.snapshot
    // The package that holds the integration is read with the packages the index draws, and the page is drawn again only when the card it drew
    // changed: as the browser starts, verdicts land one after another, each changing the Web3 mark of some card, which this page does not show.
    void ctx.packages.refresh().then((changed) => { if (changed && turn === latest && drawnCardOf(ctx.packages.cards, id) !== drawn?.card) ctx.repaint() })
    void ctx.request<Answer | undefined>('entry', { id }).then((answer) => {
      if (turn !== latest) return
      const entry = answer !== undefined && answer.ok && 'entry' in answer ? answer.entry : null
      const same = held !== null && held.id === id && JSON.stringify(held.entry) === JSON.stringify(entry)
      held = { id, snapshot: asked, entry }
      if (!same) ctx.repaint()
    })
  }

  /** The cards of one column, in the registry's order, leaving out each that has nothing to say. */
  const column = (which: EntrySection['column'], rows: readonly IntegrationRow[], ctx: PageContext, detail: EntryDetail): HTMLElement[] =>
    sections.filter((section) => section.column === which).flatMap((section) => section.render(rows, ctx, detail) ?? [])

  function body (rows: readonly IntegrationRow[], ctx: PageContext, detail: EntryDetail): HTMLElement {
    const main = column('main', rows, ctx, detail)
    const side = column('side', rows, ctx, detail)
    return h('div', { className: 'pwe-cols' },
      main.length === 0 ? null : h('div', { className: 'pwe-main' }, h('div', { className: 'pwe-grid' }, ...main)),
      side.length === 0 ? null : h('aside', { className: 'pwe-side' }, ...side))
  }

  return {
    render: (root, place, ctx) => {
      const rows = place.view === 'entry' ? ctx.snapshot.rows.filter((row) => row.id === place.id) : []
      const first = rows[0]
      if (first === undefined || place.view !== 'entry') {
        drawn = null
        replaceChildren(root,
          h('h2', { className: 'type-title', textContent: 'Integration not found' }),
          h('p', { className: 'muted', textContent: 'It may have been removed.' }))
        return
      }
      const current = held !== null && held.id === place.id ? held : null
      if (current === null || current.snapshot !== ctx.snapshot) load(place.id, ctx)
      const detail = current?.entry ?? null
      drawn = { id: place.id, ctx, marks: marksOf(rows), card: drawnCardOf(ctx.packages.cards, place.id) }
      const card = packageOf(ctx.packages.cards, place.id)
      replaceChildren(root, h('div', { className: 'pwe-page' },
        entryHero(first, detail, card, ctx),
        detail?.turnedOffByOrivon === undefined ? null
          : h('div', { className: 'banner entry-turned-off', role: 'status', textContent: `Turned off by Orivon: ${detail.turnedOffByOrivon}` }),
        detail === null ? null : body(rows, ctx, detail)))
    },
    // A verdict for another integration changes nothing here. One for this integration is drawn again, which also asks for its detail again.
    // Nothing else in the registry changed either, but main's detail can have (a site's score, a grant), so it is asked for and drawn only if it did;
    // so is whatever a section follows outside the registry and the detail (`EntrySection.remark`).
    remark: (snapshot) => {
      const page = drawn
      if (page === null) return false
      const rows = snapshot.rows.filter((row) => row.id === page.id)
      if (marksOf(rows) !== page.marks) return false
      load(page.id, page.ctx)
      for (const section of sections) section.remark?.(rows, page.ctx)
      return true
    },
    crumb: (place, ctx) => {
      const type = place.view === 'entry' ? ctx.snapshot.rows.find((row) => row.id === place.id)?.type : undefined
      const kind = type === undefined ? undefined : kindPlace(type, types)
      return kindLink(kind === undefined ? undefined : pathFor(kind), type === undefined ? undefined : types.get(type)?.icon(), ctx)
    },
    leave: () => { held = null; drawn = null; latest += 1 }
  }
}
