// One package's Info page: a hero with its mark or picture, its title, its name, the Web3 mark of the package when all of it is Web3 (the card's), where it comes from and, when its site has one, its Web3 Score; then what it
// is (the manifest's own words, as text), what its integrations may do (the grants of all of them, read-only: each integration's own page is where they
// change), its integrations by type, each with the Web3 mark of its own beside its name, the browser extensions its site carries with Add for each the browser does not hold, and at the side its details. The package comes from the `package` request and each integration's grants from its
// `entry`, asked together; the last answer stays drawn while a change of the registry is read again.
import { h, replaceChildren } from '../../shared/dom.js'
import { grantRow, stateBadge } from '../../shared/grant-rows.js'
import { chevronRightIcon, playIcon } from '../../shared/icons.js'
import { showMark } from '../../shared/integration-mark-view.js'
import { typeFacts } from '../index-model.js'
import type { TypeFacts } from '../index-model.js'
import { vettedIcon } from '../../shared/service-icon.js'
import { groupsOf, grantsOf, integrationCountWords, levelWords, linesOf, MAX_DETAILED, NOT_INSTALLED, orvintLinkOf, plainLink, providedOf, UNAVAILABLE_WORDS } from '../package-info-model.js'
import type { InfoGroup, InfoMember } from '../package-info-model.js'
import { guiAddressOf, isUnpackedCard, markOf, originWords, tintOf, withoutMarks } from '../package-model.js'
import { isCard, vettedIcons } from '../packages-feed.js'
import type { CarriedMember } from '../package-types.js'
import type { EntryDetail, IndexItem, IntegrationType, LevelFact, PackageAnswer, PackageDetail, PageContext, PageView, Reply, Snapshot } from '../types.js'
import { markView } from './mark-view.js'
import { guiLink, link, markSlot, pictureField, verifiedMark } from './package-card.js'

type EntryAnswer = Reply | { readonly ok: true, readonly entry: EntryDetail }

/** What the page read: the package with what main said of its site, each integration's page that could be read, and how many could not or were left out. */
type Outcome =
  | { readonly kind: 'found', readonly detail: PackageDetail, readonly level: LevelFact | undefined, readonly icons: Readonly<Record<string, string>>, readonly entries: ReadonlyMap<string, EntryDetail>, readonly unread: number, readonly left: number }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unavailable' }

/** An outcome as one string, its integrations' pages in order: a read that finds what the page shows draws nothing again. */
const outcomeKey = (outcome: Outcome): string => JSON.stringify(outcome.kind === 'found' ? { ...outcome, entries: [...outcome.entries] } : outcome)

/** An outcome as one string with every Web3 mark it carries left out: two outcomes that differ in no more than that are told apart from a change of the page's words. */
const layoutKey = (outcome: Outcome): string => JSON.stringify(outcome.kind === 'found' ? { ...outcome, detail: withoutMarks(outcome.detail), entries: [...outcome.entries] } : outcome)

/** The slots the page drew the Web3 marks in: the package's, in the hero, and each integration's by registry id. A verdict that lands changes the chip in a slot and replaces no node. */
interface MarkSlots {
  hero: HTMLElement | null
  readonly members: Map<string, HTMLElement>
}

const WORDS = {
  reading: 'Reading the package...',
  about: 'About this package',
  noAbout: 'This package gives no description of itself.',
  mayDo: 'What it may do',
  mayDoIntro: 'Read-only here. Each integration\'s own page is where these change.',
  noGrants: 'It holds no grants.',
  members: 'Integrations in this package',
  details: 'Details',
  alwaysOn: 'Always on',
  extensions: 'Browser extensions',
  extensionsIntro: 'The browser extensions this package carries. Add asks the extension install question.',
  extension: 'Browser extension',
  programs: 'To add',
  programsIntro: 'This package runs a program on this computer, so Orivon never adds it by itself. Add asks the install question.',
  program: 'Runs a program on this computer',
  added: 'Added',
  add: 'Add',
  adding: 'Adding...',
  notAdded: 'Orivon could not add it.'
}

/** What the package's extensions rows share between draws: the ones being added now, and the words of each refusal, both by package and declaration. */
interface ExtensionState {
  readonly adding: Set<string>
  readonly refused: Map<string, string>
}

/** A declaration id is unique inside its package alone. */
const carriedKey = (name: string, id: string): string => `${name}\n${id}`

/** The key under which a redraw gives the keyboard back to a link of the page. */
export const infoKey = (part: string): string => `info:${part}`

async function readEntries (ids: readonly string[], ctx: PageContext): Promise<Array<EntryDetail | undefined>> {
  return await Promise.all(ids.map(async (id) => {
    try {
      const answer = await ctx.request<EntryAnswer | undefined>('entry', { id })
      return answer !== undefined && answer.ok && 'entry' in answer ? answer.entry : undefined
    } catch {
      return undefined
    }
  }))
}

async function read (name: string, ctx: PageContext): Promise<Outcome> {
  let answer: PackageAnswer | undefined
  try {
    answer = await ctx.request<PackageAnswer | undefined>('package', { name })
  } catch {
    return { kind: 'unavailable' }
  }
  if (answer === undefined) return { kind: 'unavailable' }
  if (!answer.ok) return answer.reason === 'not-installed' ? { kind: 'missing' } : { kind: 'unavailable' }
  if (!isCard(answer.package)) return { kind: 'unavailable' }
  const all = [...new Set(answer.package.members.flatMap((member) => member.entry ?? []))]
  const asked = all.slice(0, MAX_DETAILED)
  const read = await readEntries(asked, ctx)
  const entries = new Map(read.flatMap((entry, at): Array<[string, EntryDetail]> => entry === undefined ? [] : [[asked[at] as string, entry]]))
  return { kind: 'found', detail: answer.package, level: answer.level, icons: vettedIcons(answer.icons), entries, unread: asked.length - entries.size, left: all.length - asked.length }
}

/** "Built in", or "From" and the site (a link to it when it is a plain https address), and the verified mark when the name is the site's own. */
function originView (detail: PackageDetail): HTMLElement {
  const origin = h('span', { className: 'pwo-origin' })
  const site = detail.builtIn ? undefined : plainLink(detail.origin)
  if (detail.builtIn || isUnpackedCard(detail) || (site === undefined && detail.site === undefined && detail.origin === undefined)) origin.append(originWords(detail))
  else origin.append('From ', site === undefined ? detail.site ?? detail.origin ?? '' : h('a', { className: 'origin-link', href: site.href, textContent: detail.site ?? site.host }))
  if (detail.verified) origin.append(' ', verifiedMark(true))
  return origin
}

function hero (detail: PackageDetail, level: LevelFact | undefined, icons: Readonly<Record<string, string>>, ctx: PageContext, slots: MarkSlots): HTMLElement {
  const mark = markOf(detail, icons)
  const picture = vettedIcon(detail.picture)
  const score = level === undefined ? null : levelWords(level)
  slots.hero = markSlot(detail.levelMark)
  const meta = h('div', { className: 'pwo-hmeta' },
    slots.hero,
    h('code', { className: 'mono', textContent: detail.name }),
    originView(detail),
    score === null ? null : h('span', { className: 'pwo-level', title: 'The Web3 Score of the site that offers this package', textContent: `${score.level} \u00b7 ${score.by}` }))
  const play = detail.hasGui ? guiLink('pwo-play', detail.name, guiAddressOf(detail.name), infoKey('gui'), ctx, playIcon(), 'Open GUI') : null
  play?.setAttribute('aria-label', `Open GUI of ${detail.title}`)
  const section = h('section', { className: 'pwo-hero' },
    pictureField(picture),
    picture === undefined ? h('div', { className: 'pwo-ghost' }, markView(mark, 'pwo-ghost-mark')) : null,
    h('div', { className: 'pwo-scrim' }),
    h('div', { className: 'pwo-hcover' },
      h('div', { className: 'pwo-htile' }, markView(mark, 'pwo-mark')),
      h('div', { className: 'pwo-htext' }, h('span', { className: 'pwo-kick cond', textContent: 'Package' }), h('h2', { className: 'pwo-htitle cond', textContent: detail.title }), meta),
      play))
  section.setAttribute('aria-label', detail.title)
  section.style.setProperty('--tint', tintOf(detail.name))
  section.querySelector('.pwo-ghost')?.setAttribute('aria-hidden', 'true')
  return section
}

const card = (title: string, ...children: Array<Node | string | null>): HTMLElement =>
  h('section', { className: 'pwo-card' }, h('h3', { className: 'pwo-sh cond', textContent: title }), ...children)

function aboutCard (detail: PackageDetail): HTMLElement {
  const lead = detail.summary === undefined ? null : h('p', { className: 'pwo-lead', textContent: detail.summary })
  const lines = linesOf(detail.description).map((line) => h('p', { className: 'pwo-txt', textContent: line }))
  return card(WORDS.about, lead, ...lines, lead === null && lines.length === 0 ? h('p', { className: 'muted', textContent: WORDS.noAbout }) : null)
}

function grantsCard (entries: ReadonlyMap<string, EntryDetail>, unread: number, left: number): HTMLElement {
  const grants = grantsOf([...entries.values()])
  const rows = grants.map((grant) => grantRow(grant.icon, grant.words, false, stateBadge(grant.state), grant.detail))
  const unreadWords = unread === 0 ? null : `${integrationCountWords(unread)} could not be read, so their grants are not listed.`
  const leftWords = left === 0 ? null : `Only the first ${String(MAX_DETAILED)} integrations are read for their grants.`
  return card(WORDS.mayDo,
    h('p', { className: 'muted pwo-intro', textContent: WORDS.mayDoIntro }),
    grants.length === 0 ? h('p', { className: 'muted', textContent: WORDS.noGrants }) : h('ul', { className: 'row-list' }, ...rows),
    unreadWords === null ? null : h('p', { className: 'muted pwo-intro', textContent: unreadWords }),
    leftWords === null ? null : h('p', { className: 'muted pwo-intro', textContent: leftWords }))
}

/** The place of an integration's own Web3 mark beside its name; hidden while the integration wears none. */
function memberMarkSlot (value: unknown): HTMLElement {
  const slot = h('span', { className: 'pwo-mm' })
  showMark(slot, value)
  return slot
}

function memberRow (member: InfoMember, ctx: PageContext, slots: MarkSlots): HTMLElement {
  const detail = member.alwaysOn ? WORDS.alwaysOn : member.detail
  const chip = member.alwaysOn || member.entry === undefined ? null : memberMarkSlot(member.levelMark)
  if (chip !== null && member.entry !== undefined) slots.members.set(member.entry, chip)
  const text = h('div', { className: 'pwo-it' }, h('div', { className: 'pwo-itn' }, h('b', { textContent: member.name }), chip), detail === undefined ? null : h('span', { className: member.alwaysOn ? '' : 'mono', textContent: detail }))
  const body: Node[] = [h('span', { className: 'pwo-imk' }, markView(member.mark, 'pwo-imi')), text]
  const path = member.entryPath
  if (path === undefined) return h('div', { className: 'pwo-irow' }, ...body)
  const row = h('a', { className: 'pwo-irow linked', href: path }, ...body, chevronRightIcon())
  row.lastElementChild?.classList.add('pwo-chev')
  row.dataset['focus'] = infoKey(`member:${path}`)
  row.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(path) })
  return row
}

function groupView (group: InfoGroup, types: ReadonlyMap<IntegrationType, TypeFacts>, ctx: PageContext, slots: MarkSlots): HTMLElement {
  const place = group.place
  const more = place === undefined ? null : link('pwo-glink', place, infoKey(`type:${group.type}`), group.linkWords ?? '', chevronRightIcon())
  more?.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(place as string) })
  return h('div', { className: 'pwo-grp' },
    h('div', { className: 'pwo-gh' },
      h('span', { className: 'pwo-tg' }, types.get(group.type)?.icon()),
      h('span', { className: 'pwo-gl cond' }, group.label, h('span', { className: 'pwo-bdg', textContent: String(group.members.length) })),
      more),
    ...group.members.map((member) => memberRow(member, ctx, slots)))
}

/** Presses Add for the extension `id` of the package `name`: the install question is asked in this tab, and a refusal is worded under the rows. Declining it changes nothing. */
function addExtension (name: string, id: string, ctx: PageContext, state: ExtensionState): void {
  const key = carriedKey(name, id)
  state.adding.add(key)
  state.refused.delete(key)
  ctx.repaint()
  void ctx.request<Reply | undefined>('addCarried', { name, id })
    .then((answer) => { if (answer !== undefined && !answer.ok) state.refused.set(key, answer.detail ?? WORDS.notAdded) })
    .catch(() => { state.refused.set(key, WORDS.notAdded) })
    .finally(() => { state.adding.delete(key); ctx.refresh() })
}

function addButton (name: string, id: string, pressed: boolean, ctx: PageContext, state: ExtensionState): HTMLElement {
  const button = h('button', { className: 'btn small', type: 'button', textContent: pressed ? WORDS.adding : WORDS.add, disabled: pressed, onclick: () => { addExtension(name, id, ctx, state) } })
  button.dataset['focus'] = infoKey(`add:${id}`)
  return button
}

/** What the package carries of one kind, each with Add until the browser holds it; none when it carries none. */
function carriedCard (title: string, intro: string, kind: string, carried: readonly CarriedMember[], name: string, ctx: PageContext, state: ExtensionState): HTMLElement | null {
  if (carried.length === 0) return null
  const rows = carried.map((each) => {
    const pressed = state.adding.has(carriedKey(name, each.id))
    const action = each.added ? h('span', { className: 'muted', textContent: WORDS.added }) : addButton(name, each.id, pressed, ctx, state)
    return h('div', { className: 'pwo-irow' }, h('div', { className: 'pwo-it' }, h('b', { textContent: each.name }), h('span', { textContent: kind })), action)
  })
  return card(title,
    h('p', { className: 'muted pwo-intro', textContent: intro }),
    ...rows,
    ...carried.flatMap((each) => {
      const words = state.refused.get(carriedKey(name, each.id))
      return words === undefined ? [] : [h('p', { className: 'muted pwo-intro', role: 'status', textContent: words })]
    }))
}

/** The programs' integrations first, then the extensions. */
function carriedCards (detail: PackageDetail, ctx: PageContext, state: ExtensionState): Array<HTMLElement | null> {
  const carried = detail.carries ?? []
  return [
    carriedCard(WORDS.programs, WORDS.programsIntro, WORDS.program, carried.filter((each) => each.program === true), detail.name, ctx, state),
    carriedCard(WORDS.extensions, WORDS.extensionsIntro, WORDS.extension, carried.filter((each) => each.program !== true), detail.name, ctx, state)
  ]
}

function sideCard (detail: PackageDetail, entries: ReadonlyMap<string, EntryDetail>): HTMLElement {
  const stat = (strong: string, small?: string): HTMLElement => h('div', { className: 'pwo-st' }, h('b', { textContent: strong }), small === undefined ? null : h('small', { textContent: small }))
  const homepage = plainLink(detail.homepage)
  const term = (name: string, ...children: Array<Node | string>): HTMLElement => h('div', null, h('dt', { textContent: name }), h('dd', null, ...children))
  const provided = providedOf([...entries.values()]).map((line) => term(line.label,
    ...line.values.map((value) => h('span', { className: 'pwo-cd mono', textContent: value })), line.more === 0 ? '' : h('span', { className: 'pwo-more', textContent: `+${String(line.more)} more` })))
  return h('aside', { className: 'pwo-colR' }, h('div', { className: 'pwo-card' },
    h('div', { className: 'pwo-stats' },
      stat(integrationCountWords(detail.members.length)),
      stat(detail.builtIn ? 'Built in' : 'Installed', detail.builtIn ? undefined : detail.site),
      detail.builtIn ? null : stat(detail.verified ? 'Verified name' : 'Name not verified', detail.verified ? 'the site\'s own' : 'not the site\'s own')),
    h('h3', { className: 'pwo-sh cond', textContent: WORDS.details }),
    h('dl', { className: 'pwo-dl' },
      term('Package name', h('span', { className: 'mono', textContent: detail.name })),
      term('Source', detail.builtIn || isUnpackedCard(detail) ? originWords(detail) : detail.origin ?? detail.site ?? 'a site'),
      homepage === undefined ? null : term('Homepage', h('a', { className: 'origin-link', href: homepage.href, textContent: homepage.host })),
      ...provided,
      detail.hasGui ? term('Link to it', h('span', { className: 'mono', textContent: orvintLinkOf(detail.name) })) : null)))
}

function found (outcome: Extract<Outcome, { kind: 'found' }>, types: ReadonlyMap<IntegrationType, TypeFacts>, ctx: PageContext, slots: MarkSlots, extensions: ExtensionState): HTMLElement {
  const { detail, entries } = outcome
  const groups = groupsOf(detail, outcome.icons, types, entries)
  return h('div', { className: 'pwo-pkg' },
    hero(detail, outcome.level, outcome.icons, ctx, slots),
    h('div', { className: 'pwo-cols' },
      h('div', { className: 'pwo-colL' },
        h('div', { className: 'pwo-duo' }, aboutCard(detail), grantsCard(entries, outcome.unread, outcome.left)),
        // A package that holds no integration (a carried one whose integrations were removed) has no list to draw; what it carries is below.
        groups.length === 0 ? null : card(WORDS.members, ...groups.map((group) => groupView(group, types, ctx, slots))),
        ...carriedCards(detail, ctx, extensions)),
      sideCard(detail, entries)))
}

function missing (name: string, ctx: PageContext): HTMLElement {
  const look = guiLink('pwo-glink', name, guiAddressOf(name), infoKey('catalogue'), ctx, NOT_INSTALLED.lookFor, chevronRightIcon())
  return h('div', { className: 'pwo-pkg' }, card(NOT_INSTALLED.title, h('p', { className: 'muted', textContent: NOT_INSTALLED.words(name) }), look))
}

export function packageInfoView (items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  const types = typeFacts(items)
  let latest = 0
  /** The outcome last read, and the snapshot it was read against: the same snapshot needs no new read. */
  let held: { readonly name: string, readonly snapshot: Snapshot, readonly outcome: Outcome } | null = null
  /** The package the page is drawn for and the context it was drawn with. */
  let shown: { readonly name: string, readonly ctx: PageContext } | null = null
  /** The slots of the Web3 marks in what is drawn. */
  let slots: MarkSlots = { hero: null, members: new Map() }
  /** The extensions being added and the refusals: kept across the draws a press causes. */
  const extensions: ExtensionState = { adding: new Set(), refused: new Map() }

  /** Puts the marks `detail` carries in the slots that stand, as a verdict that lands has changed them and nothing else. */
  function showMarks (detail: PackageDetail): void {
    if (slots.hero !== null) showMark(slots.hero, detail.levelMark)
    for (const member of detail.members) {
      const slot = member.entry === undefined ? undefined : slots.members.get(member.entry)
      if (slot !== undefined) showMark(slot, member.levelMark)
    }
  }

  function load (name: string, ctx: PageContext): void {
    const turn = ++latest
    const asked = ctx.snapshot
    void read(name, ctx).then((outcome) => {
      if (turn !== latest) return
      const before = held !== null && held.name === name ? held.outcome : undefined
      const same = before !== undefined && outcomeKey(before) === outcomeKey(outcome)
      const marksOnly = !same && before !== undefined && layoutKey(before) === layoutKey(outcome)
      held = { name, snapshot: asked, outcome }
      if (same) return
      if (marksOnly && outcome.kind === 'found') showMarks(outcome.detail)
      else ctx.repaint()
    })
  }

  return {
    render: (root, place, ctx) => {
      if (place.view !== 'package') return
      shown = { name: place.name, ctx }
      const current = held !== null && held.name === place.name ? held : null
      if (current === null || current.snapshot !== ctx.snapshot) load(place.name, ctx)
      const outcome = current?.outcome
      if (outcome === undefined) replaceChildren(root, h('p', { className: 'muted', textContent: WORDS.reading }))
      else if (outcome.kind === 'found') { slots = { hero: null, members: new Map() }; replaceChildren(root, found(outcome, types, ctx, slots, extensions)) }
      else if (outcome.kind === 'missing') replaceChildren(root, missing(place.name, ctx))
      else replaceChildren(root, h('p', { className: 'muted', textContent: UNAVAILABLE_WORDS }))
    },
    // A verdict that lands changes the mark of a row and nothing else in the registry. It can change the package's Web3 mark and an integration's, so the
    // package is read again, and the page is drawn again only when its words changed: verdicts land one after another as the browser starts, and a press
    // on the page is never cut by a node replaced for a chip. A read that differs only in marks changes the chips where they stand.
    remark: () => {
      if (shown === null) return false
      load(shown.name, shown.ctx)
      return true
    },
    leave: () => { held = null; shown = null; latest += 1; slots = { hero: null, members: new Map() }; extensions.refused.clear() }
  }
}
