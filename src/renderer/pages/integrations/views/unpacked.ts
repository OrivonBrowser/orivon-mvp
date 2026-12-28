// 'Unpacked': integrations loaded from a folder on this computer. Above everything the switch that turns the feature on (the setting of Settings, Developer); with it on, the button
// that adds a folder and a card for each folder written down: where it is, the bundle hash and provider ids the SDK prints for the same files, its state, and the buttons that reload,
// remove, show and report it. Main draws no card: the list is asked of `unpacked.list` and drawn from the last answer, and the folders are read again at every new look at the registry.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, PageView, Snapshot } from '../types.js'
import { REMOVE_KEYS_WORDS } from '../wallet-words.js'
import { answerWords, canReport, detailOf, lastWords, readUnpackedList, titleOf } from '../unpacked-model.js'
import type { UnpackedFolder, UnpackedList } from '../unpacked-model.js'
import { ADD_FOLDER, COPIED, COPY_FAILED, EMPTY_AFTER, EMPTY_BEFORE, EMPTY_FILE, HOST_HINT, NOT_IN_THIS_BUILD, NOT_IN_THIS_WINDOW, RELOADING_WORDS, REMOVE_ARMED_WORDS, REMOVE_WORDS, REMOVING_WORDS, UNPACKED_BLURB, UNPACKED_LABEL, UNPACKED_TITLE, stateWords } from '../unpacked-words.js'
import { isArmed, press } from './two-press.js'

const DETAIL_ID = 'unpacked-switch-detail'
const COPIED_MS = 2_000
const DOT_BY_STATE = { loaded: 'ok', changed: 'warn', 'not-found': 'danger', refused: 'danger' } as const

/** What main last said of the folders and the snapshot it was asked against: a new snapshot asks again, and the last answer stays drawn meanwhile. A null snapshot is a view that was left. */
let held: { readonly snapshot: Snapshot | null, readonly list: UnpackedList } | null = null
let latest = 0
/** Whether a folder is being added: the question is open, and a second Add folder would open another. */
let adding = false
/** The folders a reload or a removal is waiting on, and which of the two: that button says it is working, and the card's others wait. */
const busy = new Map<string, 'reload' | 'remove' | 'other'>()
/** The folder whose Copy log reads Copied, and the timer that puts the words back. */
let copied: string | null = null
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function ask (ctx: PageContext): void {
  const turn = ++latest
  const asked = ctx.snapshot
  void ctx.request<unknown>('unpacked.list').then((answer) => {
    const list = readUnpackedList(answer)
    if (turn !== latest || list === undefined) return
    const same = held !== null && JSON.stringify(held.list) === JSON.stringify(list)
    held = { snapshot: asked, list }
    if (!same) ctx.repaint()
  })
}

/** Sends `type` for a folder, says why when main refused it, and reads the registry again. */
function run (ctx: PageContext, folder: UnpackedFolder, type: string, done: (answer: unknown) => void = () => {}): void {
  busy.set(folder.origin, type === 'unpacked.reload' ? 'reload' : type === 'unpacked.remove' ? 'remove' : 'other')
  ctx.say(null)
  ctx.repaint()
  void ctx.request<unknown>(type, { origin: folder.origin }).then((answer) => {
    busy.delete(folder.origin)
    ctx.say(answerWords(answer))
    done(answer)
    ctx.refresh()
  })
}

function copyLog (folder: UnpackedFolder, ctx: PageContext): void {
  void ctx.request<{ readonly ok?: boolean, readonly copy?: unknown } | undefined>('unpacked.log', { origin: folder.origin }).then(async (answer) => {
    if (answer?.ok !== true || typeof answer.copy !== 'string') { ctx.say(answerWords(answer)); return }
    try {
      await navigator.clipboard.writeText(answer.copy)
    } catch {
      ctx.say(COPY_FAILED)
      return
    }
    ctx.say(null)
    copied = folder.origin
    ctx.announce(`${COPIED}: log of ${titleOf(folder)}`)
    ctx.repaint()
    if (copiedTimer !== undefined) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copied = null; ctx.repaint() }, COPIED_MS)
  })
}

/** One of a card's buttons. While the card works, every button waits, and the one that was pressed says what it is doing in its place (`working`). */
function button (folder: UnpackedFolder, name: string, className: string, label: string, onclick: () => void, working?: string): HTMLButtonElement {
  const pressed = busy.get(folder.origin) === name && working !== undefined
  const made = h('button', { className, type: 'button', textContent: pressed ? working : label, onclick, disabled: busy.has(folder.origin) })
  made.setAttribute('aria-label', `${pressed ? working : label}: ${titleOf(folder)}`)
  if (pressed) made.setAttribute('aria-busy', 'true')
  made.dataset['focus'] = `${folder.origin}:${name}`
  made.dataset['action'] = name
  return made
}

function actions (folder: UnpackedFolder, ctx: PageContext): HTMLElement {
  const removeKey = `unpacked-remove:${folder.origin}`
  const armed = isArmed(removeKey)
  const keeps = ctx.snapshot.rows.some((row) => row.keepsKeys === true && folder.declarations.some((each) => row.id === `${folder.origin}#${each.id}`))
  const remove = button(folder, 'remove', armed ? 'btn danger small armed' : 'btn danger small', armed ? (keeps ? REMOVE_KEYS_WORDS : REMOVE_ARMED_WORDS) : REMOVE_WORDS, () => { press(removeKey, () => { run(ctx, folder, 'unpacked.remove') }) }, REMOVING_WORDS)
  return h('div', { className: 'card-actions' },
    button(folder, 'reload', 'btn small', 'Reload', () => { run(ctx, folder, 'unpacked.reload') }, RELOADING_WORDS),
    remove,
    button(folder, 'show', 'btn small', 'Show folder', () => { run(ctx, folder, 'unpacked.showFolder') }),
    button(folder, 'copy', 'btn small', copied === folder.origin ? COPIED : 'Copy log', () => { copyLog(folder, ctx) }),
    canReport(folder) ? button(folder, 'report', 'btn small', 'Report this problem', () => { run(ctx, folder, 'unpacked.report') }) : null)
}

function card (folder: UnpackedFolder, ctx: PageContext): HTMLElement {
  const detail = detailOf(folder)
  const last = lastWords(folder)
  return h('li', { className: 'unpacked-card' },
    h('h3', { className: 'unpacked-name', textContent: titleOf(folder) }),
    h('p', { className: 'unpacked-line unpacked-path', textContent: `${UNPACKED_LABEL} · ${folder.path}` }),
    folder.bundleHash === undefined ? null : h('p', { className: 'unpacked-line unpacked-bundle', textContent: `Bundle ${folder.bundleHash}` }),
    h('p', { className: 'unpacked-line unpacked-host' }, `Host ${folder.host}`, h('span', { className: 'muted unpacked-hint', textContent: ` · ${HOST_HINT}` })),
    h('ul', { className: 'unpacked-ids' }, ...folder.declarations.map((each) => h('li', null, h('code', { textContent: each.providerId ?? each.id })))),
    h('p', { className: 'card-state' }, h('span', { className: `dot ${DOT_BY_STATE[folder.state.kind]}` }), h('span', { className: 'card-words', textContent: stateWords(folder.state) })),
    detail === undefined ? null : h('p', { className: 'muted unpacked-detail', textContent: detail }),
    last === undefined ? null : h('p', { className: 'muted unpacked-last', textContent: last }),
    actions(folder, ctx))
}

function addFolder (ctx: PageContext): HTMLElement {
  const add = h('button', {
    className: 'btn',
    type: 'button',
    textContent: ADD_FOLDER,
    disabled: adding,
    onclick: () => {
      adding = true
      ctx.say(null)
      ctx.repaint()
      void ctx.request<unknown>('unpacked.add').then((answer) => {
        adding = false
        ctx.say(answerWords(answer))
        ctx.refresh()
      })
    }
  })
  add.dataset['focus'] = 'unpacked:add'
  return h('div', { className: 'unpacked-bar' }, add)
}

/** The switch: the setting of Settings, Developer, turned on and off by `unpacked.setOn`. */
function header (on: boolean, ctx: PageContext): HTMLElement {
  const input = h('input', {
    type: 'checkbox',
    checked: on,
    onchange: () => {
      void ctx.request<unknown>('unpacked.setOn', { on: input.checked }).then((answer) => {
        ctx.say(answerWords(answer))
        ctx.refresh()
      })
    }
  })
  input.setAttribute('aria-label', `${UNPACKED_TITLE} are ${on ? 'on' : 'off'}`)
  input.setAttribute('aria-describedby', DETAIL_ID)
  input.dataset['focus'] = 'unpacked:switch'
  return h('div', { id: 'row-unpacked', className: 'scores-header' },
    h('div', { className: 'scores-header-text' },
      h('strong', { className: 'scores-header-title', textContent: UNPACKED_TITLE }),
      h('p', { id: DETAIL_ID, className: 'scores-header-detail', textContent: UNPACKED_BLURB })),
    h('label', { className: 'switch' }, input, h('span', { className: 'track' })))
}

export const unpackedView: PageView = {
  render: (root, _place, ctx) => {
    const title = h('h2', { className: 'type-title', textContent: UNPACKED_LABEL })
    const switchState = ctx.snapshot.unpacked
    if (ctx.isPrivate || switchState === undefined) {
      replaceChildren(root, title, h('p', { className: 'muted unpacked-unavailable', textContent: ctx.isPrivate ? NOT_IN_THIS_WINDOW : NOT_IN_THIS_BUILD }))
      return
    }
    if (!switchState.on) {
      held = null
      replaceChildren(root, title, header(false, ctx))
      return
    }
    if (held === null || held.snapshot !== ctx.snapshot) ask(ctx)
    const folders = held?.list.folders ?? []
    replaceChildren(root, title, header(true, ctx), addFolder(ctx),
      held === null ? null
        : folders.length === 0 ? h('p', { className: 'unpacked-empty' }, EMPTY_BEFORE, h('code', { textContent: EMPTY_FILE }), EMPTY_AFTER)
          : h('ul', { className: 'unpacked-cards' }, ...folders.map((folder) => card(folder, ctx))))
  },
  leave: () => {
    held = held === null ? null : { snapshot: null, list: held.list }
    if (copiedTimer !== undefined) clearTimeout(copiedTimer)
    copied = null
  }
}
