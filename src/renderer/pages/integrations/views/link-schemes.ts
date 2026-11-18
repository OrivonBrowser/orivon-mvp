// The Link schemes page: the schemes at the left, each with what opens its links and the choice they have now, and the chosen scheme at the right: what
// it opens and the three choices for its links (Ask each time, Open through Orivon, Don't open through Orivon) as a radio group. The scheme is in the
// address (`/type/link-scheme?scheme=magnet`), so one can be linked and Back returns to it; with none, the first listed is chosen. The PATH strip over
// both reads the chosen scheme's choice. A choice sends `setLinkChoice` and the page draws what main holds when it answers, so a refused one goes back.
// The integrations that open a scheme keep their own pages: the one that opens it is a link to its page, with a pick among them when several can.
import { h, replaceChildren } from '../../shared/dom.js'
import { chevronRightIcon } from '../../shared/icons.js'
import { showMark } from '../../shared/integration-mark-view.js'
import { linkIcon } from '../../shared/integration-icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { CHOICE_NAMES, chosenLine, footWords, groupLabel, lineLabel, nextChoice, openerFor, openersOf, optionLabel, optionsOf, schemeLines, schemeWords } from '../link-schemes-model.js'
import type { ChoiceOption, LinkChoiceId, SchemeLine } from '../link-schemes-model.js'
import { healthWords, turnedOffWords } from '../model.js'
import { pathOfGroup } from '../path-model.js'
import { pathFor } from '../router.js'
import type { Place } from '../router.js'
import type { IntegrationRow, PageContext, Snapshot, TypeInfo, TypeView } from '../types.js'
import { addFromSite } from './add-from-site.js'
import type { AddFromSite } from './add-from-site.js'
import { command } from './command.js'
import { askIcon, plugIcon, systemIcon } from './link-choice-icons.js'
import { pathStrip } from './path-strip.js'

const DETAIL_ID = 'scheme-detail'
const DETAIL_TITLE_ID = 'scheme-title'
const CHOICES_TITLE_ID = 'scheme-choices'
/** The width at which the schemes stand above the chosen one instead of beside it (`link-schemes.css`). */
const STACKED = '(max-width: 980px)'

/** The keys under which a redraw gives the keyboard back to a scheme's line, a choice and the pick among the integrations that open it. */
export const schemeKey = (scheme: string): string => `scheme:${scheme}`
export const choiceKey = (scheme: string, id: LinkChoiceId): string => `choice:${scheme}:${id}`
export const openerKey = (scheme: string): string => `opener:${scheme}`

/** The mark slot of the integration that opens the chosen scheme, by the row it draws (`id`, a line feed, `key`): a verdict that lands is drawn there where it stands. */
let markSlot: { readonly at: string, readonly slot: HTMLElement } | null = null

/** 'Add from a site...' of the choice that has no integration yet: made once, at the first draw that needs it, so what is typed in it survives a redraw. */
let addInline: AddFromSite | null = null

const rowAt = (row: IntegrationRow): string => `${row.id}\n${row.key}`

/** A square tile with a glyph, or with the mark of the integration the tile stands for. */
function tile (className: string, inner: HTMLElement | SVGSVGElement): HTMLElement {
  return h('span', { className }, inner)
}

/** The tile of a choice: its own glyph, and for Open through Orivon the mark of the integration that opens the links, or a plug when none does. */
function choiceTile (id: LinkChoiceId, opener: IntegrationRow | undefined, className: string): HTMLElement {
  if (id === 'ask') return tile(className, askIcon())
  if (id === 'system') return tile(className, systemIcon())
  return tile(className, opener === undefined ? plugIcon() : serviceIcon(opener.icon, opener.name, 'ls-mk', 'span', opener.iconUrl))
}

/** Brings the chosen scheme into view when the page is one column and it stands below the list the person pressed in. */
function showDetail (): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || !window.matchMedia(STACKED).matches) return
  document.getElementById(DETAIL_ID)?.scrollIntoView({ block: 'start' })
}

function lineView (line: SchemeLine, chosen: boolean, snapshot: Snapshot, ctx: PageContext): HTMLElement {
  const href = pathFor({ view: 'type', type: line.group.type, scheme: line.scheme })
  const link = h('a', {
    className: 'ls-line',
    href,
    onclick: (event: MouseEvent) => {
      event.preventDefault()
      ctx.navigate(href, true)
      ctx.announce(lineLabel(line))
      showDetail()
    }
  },
  choiceTile(line.choice, line.choice === 'orivon' ? openerFor(snapshot, line.group) : undefined, 'ls-tile'),
  h('span', { className: 'ls-text' },
    h('b', { className: 'ls-name mono', textContent: line.label }),
    h('small', { textContent: CHOICE_NAMES[line.choice] })),
  chevronRightIcon())
  link.setAttribute('aria-label', lineLabel(line))
  link.setAttribute('aria-controls', DETAIL_ID)
  if (chosen) link.setAttribute('aria-current', 'true')
  link.dataset['focus'] = schemeKey(line.scheme)
  return link
}

/** The list of schemes: one line each. */
function schemeList (lines: readonly SchemeLine[], chosen: SchemeLine, snapshot: Snapshot, ctx: PageContext): HTMLElement {
  const nav = h('nav', { className: 'ls-list' },
    h('h3', { className: 'ls-list-title cond' }, linkIcon(), 'Schemes'),
    h('ul', { className: 'ls-lines' }, ...lines.map((line) => h('li', {}, lineView(line, line.scheme === chosen.scheme, snapshot, ctx)))))
  nav.setAttribute('aria-label', 'Schemes')
  return nav
}

/** Sends the choice. `opener` names the integration for Open through Orivon; the page reads the registry again when main answers. */
function choose (ctx: PageContext, line: SchemeLine, id: LinkChoiceId, opener?: IntegrationRow): void {
  command(ctx, 'setLinkChoice', { scheme: line.scheme, choice: id, ...(id === 'orivon' && opener !== undefined ? { id: opener.id } : {}) }, (reply) => {
    if (reply.ok) ctx.announce(`${CHOICE_NAMES[id]} for ${line.label} links`)
  })
}

/** What an integration that opens the links is shown with, other than its name: why Orivon turned it off, or what is wrong with it. Nothing for one that works. */
function openerNote (row: IntegrationRow): string | null {
  if (row.turnedOff !== undefined) return turnedOffWords(row.turnedOff)
  return row.health.status === 'working' || row.health.status === 'off' ? null : healthWords(row.health)
}

/** The line under the choice Open through Orivon: the integration that opens the links, as a link to its own page, and a pick among them when several can. */
function openerLine (snapshot: Snapshot, line: SchemeLine, opener: IntegrationRow, ctx: PageContext): HTMLElement {
  const openers = openersOf(snapshot, line.group)
  const href = pathFor({ view: 'entry', id: opener.id })
  const name = h('a', {
    className: 'ls-ix-name',
    href,
    textContent: opener.name,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  })
  name.dataset['focus'] = `${schemeKey(line.scheme)}:opener-page`
  const marks = h('span', { className: 'row-marks' })
  showMark(marks, opener.mark)
  markSlot = { at: rowAt(opener), slot: marks }
  const note = openerNote(opener)
  const pick = openers.length < 2
    ? null
    : h('select', { className: 'ls-pick' }, ...openers.map((row) => h('option', { value: row.id, textContent: row.name, selected: row.id === opener.id })))
  if (pick !== null) {
    pick.setAttribute('aria-label', `Integration that opens ${line.label} links`)
    pick.dataset['focus'] = openerKey(line.scheme)
    pick.addEventListener('change', () => {
      const next = openers.find((row) => row.id === pick.value)
      if (next !== undefined && next.id !== opener.id) choose(ctx, line, 'orivon', next)
    })
  }
  return h('div', { className: 'ls-ix' },
    tile('ls-tile small', serviceIcon(opener.icon, opener.name, 'ls-mk', 'span', opener.iconUrl)),
    name,
    marks,
    note === null ? null : h('span', { className: 'ls-ix-note', textContent: note }),
    pick)
}

/** One choice, drawn: the radio, which an arrow key from another choice focuses, and the card that holds it and what carries the choice out. */
interface DrawnOption {
  readonly radio: HTMLElement
  readonly card: HTMLElement
}

/** One choice: a radio that sends it on a press, its words, "Default" on the one a scheme starts with, and what carries it out. `focusAt` gives the keyboard to the radio of another choice. */
function optionView (snapshot: Snapshot, line: SchemeLine, options: readonly ChoiceOption[], at: number, tabbable: number, ctx: PageContext, focusAt: (to: number) => void): DrawnOption {
  const option = options[at] as ChoiceOption
  const opener = openerFor(snapshot, line.group)
  const wordsId = `scheme-choice-${option.id}`
  const radio = h('button', { className: 'ls-opt', type: 'button' },
    h('span', { className: 'ls-rd' }, h('i')),
    choiceTile(option.id, option.id === 'orivon' && !option.disabled ? opener : undefined, 'ls-tile'),
    h('span', { className: 'ls-ox' }, h('b', { textContent: option.name }), h('small', { id: wordsId, textContent: option.words })),
    option.isDefault ? h('span', { className: 'ls-chip', textContent: 'Default' }) : null)
  radio.setAttribute('role', 'radio')
  radio.setAttribute('aria-checked', String(option.checked))
  // A choice nothing can carry out is a disabled button, which a click cannot reach, and its words say why.
  radio.disabled = option.disabled
  radio.setAttribute('aria-label', optionLabel(line.label, option))
  radio.setAttribute('aria-describedby', wordsId)
  radio.tabIndex = at === tabbable ? 0 : -1
  radio.dataset['focus'] = choiceKey(line.scheme, option.id)
  radio.addEventListener('click', () => {
    if (option.disabled || option.checked) return
    choose(ctx, line, option.id, opener)
  })
  radio.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key
    const delta = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 0
    if (delta === 0) return
    event.preventDefault()
    const to = nextChoice(options, at, delta)
    const next = options[to]
    if (next === undefined || to === at) return
    focusAt(to)
    if (!next.checked) choose(ctx, line, next.id, opener)
  })
  const card = h('div', { className: `ls-opt-wrap${option.checked ? ' on' : ''}${option.disabled ? ' dis' : ''}` }, radio)
  if (option.id === 'orivon' && !option.disabled && opener !== undefined) card.append(openerLine(snapshot, line, opener, ctx))
  if (option.id === 'orivon' && option.disabled) {
    addInline ??= addFromSite()
    addInline.update(ctx)
    card.append(h('div', { className: 'ls-add' }, addInline.element))
  }
  return { radio, card }
}

/** The chosen scheme: its name, what it opens, the note of a scheme a protocol serves as an address, and the three choices with what happens now. */
function detailView (snapshot: Snapshot, line: SchemeLine, ctx: PageContext): HTMLElement {
  const options = optionsOf(snapshot, line)
  // One radio is in the tab order: the chosen one, or the first that can be picked when the chosen one cannot be.
  const checked = options.findIndex((option) => option.checked && !option.disabled)
  const tabbable = checked !== -1 ? checked : Math.max(0, options.findIndex((option) => !option.disabled))
  const opener = openerFor(snapshot, line.group)
  const usable = line.choice !== 'orivon' || (opener !== undefined && opener.turnedOff === undefined)
  const drawn: DrawnOption[] = []
  const focusAt = (to: number): void => { drawn[to]?.radio.focus() }
  drawn.push(...options.map((_, at) => optionView(snapshot, line, options, at, tabbable, ctx, focusAt)))
  const radios = h('div', { className: 'ls-choices' }, ...drawn.map((each) => each.card))
  radios.setAttribute('role', 'radiogroup')
  radios.setAttribute('aria-labelledby', CHOICES_TITLE_ID)
  const section = h('section', { className: 'ls-detail', id: DETAIL_ID },
    h('h3', { className: 'ls-scheme mono', id: DETAIL_TITLE_ID, textContent: line.label }),
    h('p', { className: 'ls-serves' }, h('span', { className: 'ls-serves-label cond', textContent: 'What it opens' }), h('span', { textContent: schemeWords(line.scheme) })),
    line.group.note === undefined ? null : h('p', { className: 'group-note ls-note', textContent: line.group.note }),
    h('div', { className: 'ls-sub' }, h('h4', { className: 'cond', id: CHOICES_TITLE_ID, textContent: groupLabel(line.label) })),
    radios,
    h('p', { className: 'ls-foot', textContent: usable ? footWords(line.choice) : 'No integration can open these links now. Choose how they should open.' }))
  section.setAttribute('aria-labelledby', DETAIL_TITLE_ID)
  return section
}

export const linkSchemesView: TypeView = {
  render: (root: HTMLElement, _info: TypeInfo, ctx: PageContext, place: Place) => {
    markSlot = null
    const lines = schemeLines(ctx.snapshot)
    const chosen = chosenLine(lines, place.view === 'type' ? place.scheme : undefined)
    if (chosen === undefined) {
      replaceChildren(root, h('div', { className: 'empty-state compact' }, h('strong', { textContent: 'Nothing here yet' })))
      return
    }
    const path = pathOfGroup(ctx.snapshot, chosen.group)
    replaceChildren(root,
      h('div', { className: 'link-schemes' },
        path === null ? null : pathStrip(path),
        h('div', { className: 'ls-split' }, schemeList(lines, chosen, ctx.snapshot, ctx), detailView(ctx.snapshot, chosen, ctx))))
  },
  leave: () => { markSlot = null },
  remark: (snapshot: Snapshot) => {
    if (markSlot === null) return true
    const [id, key] = markSlot.at.split('\n')
    const row = snapshot.rows.find((each) => each.id === id && each.key === key)
    if (row === undefined) return false
    showMark(markSlot.slot, row.mark)
    return true
  }
}
