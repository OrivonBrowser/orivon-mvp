// An integration's own page: who it is and who offered it, then the sections features add through the registry. The rows
// are the ones the integration has, one for each code, namespace or scheme it answers; everything else is the detail main
// sends for it. The detail is asked for again whenever the registry changes, and the last one stays drawn meanwhile.
import { h, replaceChildren } from '../../shared/dom.js'
import { markChips } from '../../shared/integration-mark-view.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { scoreWords } from '../entry-words.js'
import { healthWords } from '../model.js'
import { pathFor } from '../router.js'
import type { EntryDetail, EntrySection, IntegrationRow, PageContext, PageView, Reply, Snapshot } from '../types.js'

type Answer = Reply | { readonly ok: true, readonly entry: EntryDetail }

/** The marks the integration's rows wear, as one string: the page shows only these of what the Web3 Score providers say. */
const marksOf = (rows: readonly IntegrationRow[]): string => JSON.stringify(rows.map((row) => row.mark))

function chips (detail: EntryDetail): HTMLElement {
  return h('div', { className: 'entry-chips' },
    ...detail.chips.map((chip) => h('span', { className: 'badge', textContent: chip })),
    detail.score === undefined ? null : h('span', { className: 'badge', textContent: scoreWords(detail.score) }),
    detail.verification?.verified === true ? h('span', { className: 'badge ok verified-chip', textContent: 'Verified implementation' }) : null)
}

function origin (first: IntegrationRow, detail: EntryDetail | null): HTMLElement {
  if (first.builtIn) return h('p', { className: 'muted entry-origin', textContent: 'Built in' })
  const host = detail?.site ?? first.site ?? 'a site'
  const address = detail?.origin
  return h('p', { className: 'muted entry-origin' }, 'From ',
    address === undefined ? host : h('a', { className: 'origin-link', href: address, textContent: host }))
}

function header (first: IntegrationRow, detail: EntryDetail | null, ctx: PageContext): HTMLElement {
  const back = pathFor({ view: 'type', type: first.type })
  return h('header', { className: 'entry-head' },
    h('a', {
      className: 'link-btn back',
      href: back,
      textContent: 'All integrations of this kind',
      onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(back) }
    }),
    h('div', { className: 'entry-title' },
      serviceIcon(first.icon, first.name, 'row-tile', 'div', first.iconUrl),
      h('div', { className: 'entry-name' },
        // What the Web3 Score providers say of the integration, beside its name; the offering site's own score is a chip below.
        h('div', { className: 'entry-name-line' }, h('h2', { className: 'type-title', textContent: first.name }), ...markChips(first.mark)),
        origin(first, detail),
        detail === null ? h('p', { className: 'muted', textContent: healthWords(first.health) }) : chips(detail))),
    detail?.turnedOffByOrivon === undefined ? null
      : h('div', { className: 'banner entry-turned-off', role: 'status', textContent: `Turned off by Orivon: ${detail.turnedOffByOrivon}` }))
}

export function entryView (sections: readonly EntrySection[]): PageView {
  let latest = 0
  /** The detail last drawn, and the snapshot it was asked against: the same snapshot needs no new ask. */
  let held: { readonly id: string, readonly snapshot: Snapshot, readonly entry: EntryDetail | null } | null = null
  /** The integration the page is drawn for, the context it was drawn with and the marks its rows wore then. */
  let drawn: { readonly id: string, readonly ctx: PageContext, readonly marks: string } | null = null

  /** Asks main for the detail again; the page is drawn again only when the answer is not the one it shows. */
  function load (id: string, ctx: PageContext): void {
    const turn = ++latest
    const asked = ctx.snapshot
    void ctx.request<Answer | undefined>('entry', { id }).then((answer) => {
      if (turn !== latest) return
      const entry = answer !== undefined && answer.ok && 'entry' in answer ? answer.entry : null
      const same = held !== null && held.id === id && JSON.stringify(held.entry) === JSON.stringify(entry)
      held = { id, snapshot: asked, entry }
      if (!same) ctx.repaint()
    })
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
      drawn = { id: place.id, ctx, marks: marksOf(rows) }
      replaceChildren(root, header(first, detail, ctx),
        ...(detail === null ? [] : sections.map((section) => section.render(rows, ctx, detail))))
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
    leave: () => { held = null; drawn = null; latest += 1 }
  }
}
