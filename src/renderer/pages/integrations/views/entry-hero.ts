// The top of an integration's page: a hero (the package's picture over its tint, or the tint alone) holding the integration's
// mark in a tile, its name in the condensed face with the Web3 mark beside it and a row of chips (where it comes from, its type, its codes, its
// verdict from the install tests, the package it is part of); and the link at the right of the line that holds the link back.
import { h } from '../../shared/dom.js'
import { chevronRightIcon } from '../../shared/icons.js'
import { badgeCheckIcon } from '../../shared/integration-icons.js'
import { markChips } from '../../shared/integration-mark-view.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { healthWords } from '../model.js'
import { heroFacts, heroTint } from '../entry-page-model.js'
import { CAME_WITH_BROWSER_WORDS } from '../wallet-words.js'
import type { HeroFacts } from '../entry-page-model.js'
import type { EntryDetail, IntegrationRow, PackageCard, PageContext } from '../types.js'
import { pictureField, pictureImage } from './package-card.js'

/** The key under which a redraw gives the keyboard back to a link of the page's top. */
export const entryKey = (part: string): string => `entry:${part}`

const chip = (className: string, ...children: Array<Node | string | null>): HTMLElement => h('span', { className: `pwe-chip ${className}`.trim() }, ...children)

function originChip (first: IntegrationRow, detail: EntryDetail | null): HTMLElement {
  if (first.builtIn) return chip('entry-origin', 'Built in')
  const host = detail?.site ?? first.site ?? 'a site'
  const address = detail?.origin
  return chip('entry-origin', 'From ', address === undefined ? host : h('a', { className: 'origin-link', href: address, textContent: host }))
}

function packageChip (facts: HeroFacts, ctx: PageContext): HTMLElement | null {
  const partOf = facts.partOf
  if (partOf === undefined) return null
  const link = h('a', {
    className: 'pwe-chip pwe-package',
    href: partOf.path,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(partOf.path) }
  }, partOf.words, chevronRightIcon())
  link.dataset['focus'] = entryKey('package')
  return link
}

/** The Web3 mark the providers gave the integration, on a plate: the mark is drawn for the page's surface, and the hero is dark in both themes. */
function markPlate (first: IntegrationRow): HTMLElement | null {
  const marks = markChips(first.mark)
  return marks.length === 0 ? null : h('span', { className: 'pwe-mark-plate' }, ...marks)
}

/** The chips of the hero: from, type, codes, the offering site's score, the install verdict, the package; until the detail arrives, how the integration is doing. */
function chips (first: IntegrationRow, detail: EntryDetail | null, card: PackageCard | undefined, ctx: PageContext): HTMLElement {
  if (detail === null) return h('div', { className: 'entry-chips pwe-chips' }, originChip(first, null), chip('', healthWords(first.health)))
  const facts = heroFacts(detail, card)
  return h('div', { className: 'entry-chips pwe-chips' },
    originChip(first, detail),
    facts.kind === undefined ? null : chip('badge', facts.kind),
    ...facts.codes.map((code) => chip('badge mono', code)),
    facts.score === undefined ? null : chip('badge', facts.score),
    facts.verified ? chip('badge ok verified-chip', badgeCheckIcon(), 'Verified implementation') : facts.cameWithBrowser ? chip('badge', CAME_WITH_BROWSER_WORDS) : null,
    packageChip(facts, ctx))
}

/**
 * The hero. The package's picture is asked for once, when the hero is drawn without it; it is put where the field stands when it arrives, so the
 * hero is not drawn again for it.
 */
export function entryHero (first: IntegrationRow, detail: EntryDetail | null, card: PackageCard | undefined, ctx: PageContext): HTMLElement {
  const feed = ctx.packages
  const picture = card === undefined ? undefined : feed.pictureOf(card.name)
  const field = pictureField(picture)
  if (card !== undefined && picture === undefined) {
    void feed.loadPicture(card).then((arrived) => {
      const src = arrived ? feed.pictureOf(card.name) : undefined
      if (src !== undefined && field.isConnected) field.replaceChildren(pictureImage(src))
    })
  }
  const hero = h('header', { className: 'entry-head pwo-hero pwe-hero' },
    field,
    h('div', { className: 'pwo-scrim' }),
    h('div', { className: 'entry-title pwo-hcover' },
      h('div', { className: 'pwo-htile' }, serviceIcon(first.icon, first.name, 'row-tile pwo-mark', 'div', first.iconUrl)),
      h('div', { className: 'entry-name pwo-htext' },
        // What the Web3 Score providers say of the integration, beside its name; the offering site's own score is a chip below.
        h('div', { className: 'entry-name-line' }, h('h2', { className: 'type-title pwo-htitle cond', textContent: first.name }), markPlate(first)),
        chips(first, detail, card, ctx))))
  hero.style.setProperty('--tint', heroTint(first.id, card))
  return hero
}

/** "All integrations of this kind", with the glyph of the type, for the right end of the line of the link back; null when the page lists no such place. */
export function kindLink (path: string | undefined, glyph: SVGSVGElement | undefined, ctx: PageContext): HTMLElement | null {
  if (path === undefined) return null
  const link = h('a', {
    className: 'pwe-kind',
    href: path,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(path) }
  }, glyph, 'All integrations of this kind')
  link.dataset['focus'] = entryKey('kind')
  return link
}
