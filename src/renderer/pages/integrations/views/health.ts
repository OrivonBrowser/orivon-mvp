// 'Health': a card for each integration that is not working, with what the person can do about it. An integration that
// works has no card; with none, the page says everything is working. What a card offers is worked out in `model.ts`
// (`healthCard`); this file only draws it.
import { h, replaceChildren } from '../../shared/dom.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { sinceWords } from '../entry-words.js'
import { healthCard, problemRows } from '../model.js'
import type { HealthCard } from '../model.js'
import { pathFor } from '../router.js'
import type { BlockedFileInfo, PageContext, PageView, SetAsideInfo } from '../types.js'
import { command } from './command.js'
import { removeKey } from './row.js'
import { isArmed, press } from './two-press.js'

const DOT_BY_STATUS = { working: 'ok', starting: 'idle', 'needs-setup': 'warn', 'needs-ok': 'warn', failing: 'danger', off: 'idle' } as const
const backKey = (id: string): string => `health-back:${id}`

function stateLine (card: HealthCard): HTMLElement {
  const { row } = card
  const dot = row.turnedOff === undefined ? DOT_BY_STATUS[row.health.status] : 'idle'
  return h('p', { className: 'card-state' },
    h('span', { className: `dot ${dot}` }),
    h('span', { className: 'card-words', textContent: card.words }),
    card.since === undefined ? null : h('span', { className: 'muted card-since', textContent: ` · ${sinceWords(card.since)}` }))
}

function button (card: HealthCard, name: string, className: string, label: string, onclick: () => void): HTMLElement {
  const made = h('button', { className, type: 'button', textContent: label, onclick })
  made.setAttribute('aria-label', `${label}: ${card.row.name}`)
  made.dataset['focus'] = `${card.row.id}:${name}`
  return made
}

function details (card: HealthCard, ctx: PageContext): HTMLElement {
  return button(card, 'details', 'btn small', 'Details', () => { ctx.navigate(pathFor({ view: 'entry', id: card.row.id })) })
}

/** 'Use the built-in instead' puts back what the browser ships for every group the integration is in; the second press does it. */
function useBuiltIn (card: HealthCard, ctx: PageContext): HTMLElement {
  const asks = card.goBack[0]?.backWords === 'Ask each time'
  const armed = isArmed(backKey(card.row.id))
  return button(card, 'use-built-in', armed ? 'btn small armed' : 'btn small',
    armed ? (asks ? 'Press again to ask each time' : 'Press again to use the built-in') : (asks ? 'Ask each time instead' : 'Use the built-in instead'),
    () => { press(backKey(card.row.id), () => { for (const group of card.goBack) command(ctx, 'backToBuiltIn', { kind: group.type, key: group.key }) }) })
}

function findOne (card: HealthCard, code: string, ctx: PageContext): HTMLElement {
  return button(card, 'find-one', 'btn small', 'Find one', () => { command(ctx, 'findOne', { code }) })
}

/** 'Report this problem' opens the report page at a note main makes of this failure; main finds the row by its id and decides, so a row that has recovered opens nothing. */
function reportProblem (card: HealthCard, ctx: PageContext): HTMLElement {
  return button(card, 'report', 'btn small', 'Report this problem', () => { command(ctx, 'reportProblem', { id: card.row.id }) })
}

function remove (card: HealthCard, ctx: PageContext): HTMLElement {
  const armed = isArmed(removeKey(card.row))
  return button(card, 'remove', armed ? 'btn danger small armed' : 'btn danger small', armed ? 'Press again to remove' : 'Remove',
    () => { press(removeKey(card.row), () => { command(ctx, 'remove', { id: card.row.id }) }) })
}

function cardItem (card: HealthCard, ctx: PageContext): HTMLElement {
  const { row } = card
  const origin = row.builtIn ? 'Built in' : (row.site ?? '')
  const item = h('li', { className: row.turnedOff === undefined ? 'health-card' : 'health-card revoked' },
    serviceIcon(row.icon, row.name, 'row-tile', 'div', row.iconUrl),
    h('div', { className: 'card-main' },
      h('div', { className: 'card-title' },
        h('span', { className: 'card-name', textContent: row.name }),
        h('span', { className: 'muted card-type', textContent: origin === '' ? card.typeWords : `${card.typeWords} · ${origin}` })),
      stateLine(card),
      h('div', { className: 'card-actions' },
        details(card, ctx),
        card.goBack.length > 0 ? useBuiltIn(card, ctx) : null,
        card.findCode === null ? null : findOne(card, card.findCode, ctx),
        card.report ? reportProblem(card, ctx) : null,
        card.remove ? remove(card, ctx) : null)))
  item.dataset['id'] = row.id
  return item
}

const BLOCKED_TITLE = 'Your integrations are kept as they are'

/** The file whose confirmation is open: the first press of "Start with a new list" shows what it costs, the second does it. Kept here so a redraw that lands meanwhile keeps it open. */
let confirming: string | null = null

function fileButton (file: BlockedFileInfo, name: string, className: string, label: string, onclick: () => void): HTMLElement {
  const made = h('button', { className, type: 'button', textContent: label, onclick })
  made.setAttribute('aria-label', `${label}: ${file.path}`)
  made.dataset['focus'] = `blocked:${file.file}:${name}`
  return made
}

/**
 * One blocked file: where it is, what it holds, and the ways out the page can take: showing it, and starting with a new list on a second press, which main
 * will not act on without the first. A file Orivon has no copy of is moved by hand, so it offers no new list.
 */
function blockedFileItem (file: BlockedFileInfo, ctx: PageContext): HTMLElement {
  const show = file.canShow ? fileButton(file, 'show', 'btn small', 'Show the file', () => { command(ctx, 'showBlockedFile', { file: file.file }) }) : null
  const lines: Array<HTMLElement | null> = [h('p', { className: 'blocked-file-line' }, h('code', { textContent: file.path }), h('span', { className: 'muted', textContent: ` · ${file.what}` }))]
  if (file.moved !== undefined) {
    lines.push(h('p', { className: 'blocked-file-moved', textContent: file.moved }), h('div', { className: 'card-actions' }, show))
  } else if (file.byHand !== undefined || file.confirm === undefined) {
    lines.push(h('p', { className: 'blocked-file-by-hand', textContent: file.byHand ?? '' }), h('div', { className: 'card-actions' }, show))
  } else if (confirming === file.file) {
    lines.push(
      h('p', { className: 'blocked-file-confirm', role: 'alert', textContent: file.confirm }),
      h('div', { className: 'card-actions' },
        fileButton(file, 'confirm', 'btn danger small armed', 'Start with a new list', () => { confirming = null; command(ctx, 'startNewList', { file: file.file }) }),
        fileButton(file, 'cancel', 'btn small', 'Cancel', () => { confirming = null; command(ctx, 'cancelNewList', {}); ctx.repaint() }),
        show))
  } else {
    lines.push(h('div', { className: 'card-actions' },
      fileButton(file, 'new-list', 'btn small', 'Start with a new list…', () => { command(ctx, 'armNewList', { file: file.file }, (reply) => { if (reply.ok) { confirming = file.file; ctx.repaint() } }) }),
      show))
  }
  const item = h('li', { className: 'blocked-file' }, ...lines)
  item.dataset['file'] = file.file
  return item
}

/** The card of a file of the registry that cannot be used: main's words say which file and the way out, each file has its buttons, and the report is about main's own note of it. */
function blockedCard (words: string, files: readonly BlockedFileInfo[], ctx: PageContext): HTMLElement {
  const report = h('button', { className: 'btn small', type: 'button', textContent: 'Report this problem', onclick: () => { command(ctx, 'reportBlocked', {}) } })
  report.dataset['focus'] = 'blocked:report'
  const item = h('li', { className: 'health-card kept' },
    serviceIcon(undefined, BLOCKED_TITLE, 'row-tile', 'div'),
    h('div', { className: 'card-main' },
      h('div', { className: 'card-title' }, h('span', { className: 'card-name', textContent: BLOCKED_TITLE })),
      h('p', { className: 'card-state' }, h('span', { className: 'dot warn' }), h('span', { className: 'card-words', textContent: words })),
      files.length === 0 ? null : h('ul', { className: 'blocked-files', role: 'list' }, ...files.map((file) => blockedFileItem(file, ctx))),
      ctx.canReportProblem ? h('div', { className: 'card-actions' }, report) : null))
  item.dataset['id'] = 'blocked'
  return item
}

/** One file that a new list set aside, with the copy beside it: kept, so the version of Orivon that can read it can use it again once it is named back. */
function setAsideItem (file: SetAsideInfo, ctx: PageContext): HTMLElement {
  const show = file.canShow ? h('button', { className: 'btn small', type: 'button', textContent: 'Show the file', onclick: () => { command(ctx, 'showSetAside', { name: file.name }) } }) : null
  show?.setAttribute('aria-label', `Show the file: integrations/${file.name}`)
  const item = h('li', { className: 'blocked-file' },
    h('p', { className: 'blocked-file-line' }, h('code', { textContent: `integrations/${file.name}` })),
    h('p', { className: 'muted' }, file.copy === undefined ? 'No copy of it stands beside it.' : 'A copy of it stands beside it: ', file.copy === undefined ? null : h('code', { textContent: file.copy })),
    h('div', { className: 'card-actions' }, show))
  item.dataset['setAside'] = file.name
  return item
}

/** The files a new list set aside, listed on every visit to Health after Orivon starts again, as long as they stay in the folder. */
function setAsideSection (files: readonly SetAsideInfo[], ctx: PageContext): HTMLElement | null {
  if (files.length === 0) return null
  return h('section', { className: 'set-aside' },
    h('h3', { className: 'set-aside-title', textContent: 'Lists you started over from' }),
    h('p', { className: 'muted', textContent: 'Orivon kept each of these files when you started with a new list, with a copy beside it. The version of Orivon that can read one can use it again once you name it back. Orivon never deletes them.' }),
    h('ul', { className: 'blocked-files', role: 'list' }, ...files.map((file) => setAsideItem(file, ctx))))
}

export const healthView: PageView = {
  render: (root, _place, ctx) => {
    const cards = problemRows(ctx.snapshot).map((row) => healthCard(row, ctx.snapshot, ctx.isPrivate, ctx.canFindOne, ctx.canReportProblem))
    const blocked = ctx.snapshot.blocked
    replaceChildren(root,
      h('h2', { className: 'type-title', textContent: 'Health' }),
      h('p', { className: 'type-blurb', textContent: 'What is not working, and what you can do about it.' }),
      cards.length === 0 && blocked === undefined
        ? h('p', { className: 'health-ok', textContent: 'Everything is working.' })
        : h('ul', { className: 'health-cards', role: 'list' }, blocked === undefined ? null : blockedCard(blocked, ctx.snapshot.blockedFiles ?? [], ctx), ...cards.map((card) => cardItem(card, ctx))),
      setAsideSection(ctx.snapshot.setAside ?? [], ctx))
  }
}
