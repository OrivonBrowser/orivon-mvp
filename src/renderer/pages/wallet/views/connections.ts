// The sites connected to the wallet: for each, its icon and address, the Cryptos it holds with the address and the list each comes
// from, a switch that disconnects it and a switch that gives it an address of its own. The list is main's reading of the broker's
// grants and the wallet's per-site choice; this page keeps nothing of its own. A site the wallet switched off is gone from the list,
// and its next request is asked again. Above the list, when the file that says what was switched off holds what Orivon cannot use, a
// card says so in main's words, lists the items, and offers to set them aside (main asks first, and copies the file before anything leaves it).
import { h, replaceChildren } from '../../shared/dom.js'
import { letterTile } from '../../shared/letter-tile.js'
import type { ConnectionRow, PageContext, UnreadReading, WalletView } from '../types.js'
import { SITE_REASONS, refusalWords, setAsideWords } from '../words.js'
import { loaded } from './loaded.js'
import { privateNotice } from './private-notice.js'

interface Reading {
  readonly rows: readonly ConnectionRow[]
  readonly more: boolean
  readonly unread: UnreadReading | null
  readonly copies: readonly string[]
}

const reading = loaded<Reading>(async (ctx) => {
  const reply = await ctx.request<{ ok?: boolean, unread?: UnreadReading, copies?: unknown } & Partial<Pick<Reading, 'rows' | 'more'>>>('connections.list')
  const copies = Array.isArray(reply.copies) ? reply.copies.filter((name): name is string => typeof name === 'string') : []
  return reply.ok === true && Array.isArray(reply.rows) ? { rows: reply.rows, more: reply.more === true, unread: reply.unread ?? null, copies } : null
})

/** What the last set-aside came to, said until the view is left: the card it answered for goes with the items. */
let setAsideDone: string | null = null

/** Sends one change, then reads again whatever came of it: a refusal is said in words and the row is drawn from what main holds. */
async function change (ctx: PageContext, type: string, body: object, done: string): Promise<void> {
  const failure = refusalWords(await ctx.request<unknown>(type, body), SITE_REASONS)
  if (failure === null) {
    ctx.say(null)
    ctx.announce(done)
  } else {
    ctx.say(failure === '' ? null : failure)
  }
  reading.refresh()
  ctx.repaint()
}

/** 'Set aside' sends one request: main asks with a double press, copies the file, and answers with the copy; a refusal is said in words and nothing is changed. */
function setAsideButton (unread: UnreadReading, ctx: PageContext): HTMLElement {
  const button = h('button', { className: 'btn danger small', type: 'button', textContent: unread.kind === 'file' ? 'Set the file aside...' : 'Set these items aside...' })
  button.dataset['focus'] = 'unread:aside'
  button.addEventListener('click', () => {
    button.disabled = true
    void (async () => {
      const reply = await ctx.request<{ ok?: boolean, copy?: unknown, items?: unknown }>('connections.setAside')
      const failure = refusalWords(reply, SITE_REASONS)
      if (failure === null && reply.ok === true && typeof reply.copy === 'string') {
        setAsideDone = setAsideWords(typeof reply.items === 'number' ? reply.items : 0, reply.copy, unread.kind === 'file')
        ctx.say(null)
        ctx.announce(setAsideDone)
      } else {
        setAsideDone = null
        ctx.say(failure === '' ? null : failure ?? 'Something went wrong. Nothing was changed.')
      }
      reading.refresh()
      ctx.repaint()
    })()
  })
  return button
}

function unreadCard (unread: UnreadReading, ctx: PageContext): HTMLElement {
  const more = unread.count - unread.items.length
  const heading = unread.kind === 'file' ? 'The connections file cannot be read' : unread.kind === 'unsaved' ? 'A change was not saved' : 'Items Orivon does not use'
  const card = h('section', { className: 'unread' },
    h('h3', { textContent: heading }),
    h('p', { className: 'unread-words', textContent: unread.words }),
    unread.items.length === 0 ? null : h('ul', { className: 'unread-items' }, ...unread.items.map((item) => h('li', null, h('span', { className: 'unread-name', textContent: item.names }), h('span', { className: 'muted', textContent: ` ${item.why}` })))),
    more > 0 ? h('p', { className: 'muted', textContent: `And ${String(more)} more.` }) : null,
    unread.kind === 'unsaved' ? null : h('div', { className: 'unread-actions' }, setAsideButton(unread, ctx)))
  card.setAttribute('aria-label', heading)
  return card
}

function toggle (label: string, on: boolean, focus: string, onchange: (on: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: on })
  input.dataset['focus'] = focus
  input.addEventListener('change', () => { input.disabled = true; onchange(input.checked) })
  return h('label', { className: 'site-switch' }, h('span', { className: 'switch' }, input, h('span', { className: 'track' })), h('span', { textContent: label }))
}

function icon (row: ConnectionRow): HTMLElement {
  if (row.favicon === null) return letterTile(row.display.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''), 'site-icon')
  const image = h('img', { className: 'site-icon', src: row.favicon, alt: '' })
  image.setAttribute('aria-hidden', 'true')
  return image
}

function codeLine (row: ConnectionRow, code: ConnectionRow['codes'][number], ctx: PageContext): HTMLElement {
  const select = h('select', { className: 'select' }, ...code.lists.map((list) => h('option', { value: list.id, selected: list.id === code.listId, textContent: list.label })))
  select.setAttribute('aria-label', `${code.title} path for ${row.display}`)
  select.dataset['focus'] = `list:${row.origin}:${code.code}`
  select.disabled = code.lists.length < 2
  select.addEventListener('change', () => { select.disabled = true; void change(ctx, 'connections.setList', { origin: row.origin, code: code.code, listId: select.value }, `${row.display} now takes its ${code.title} address from another path`) })
  const address = h('span', { className: 'addr', textContent: code.address ?? 'No address yet' })
  if (code.full !== null) address.title = code.full
  return h('div', { className: 'site-code' },
    h('span', { className: 'code-title', textContent: code.title }),
    address,
    h('label', { className: 'path-pick' }, h('span', { textContent: 'Addresses from' }), select))
}

function siteCard (row: ConnectionRow, ctx: PageContext): HTMLElement {
  const names = row.codes.map((code) => code.title).join(', ')
  return h('li', { className: 'site' },
    h('div', { className: 'site-head' },
      icon(row),
      h('div', { className: 'site-id' },
        h('span', { className: 'site-name', textContent: row.display, title: row.origin }),
        h('span', { className: 'muted', textContent: row.how === 'level-4' ? `${names}. Connected without a question because its Web3 Score is Level 4.` : names }))),
    h('div', { className: 'site-codes' }, ...row.codes.map((code) => codeLine(row, code, ctx))),
    h('div', { className: 'site-switches' },
      toggle('Connected', true, `connected:${row.origin}`, () => { void change(ctx, 'connections.turnOff', { origin: row.origin }, `${row.display} was disconnected`) }),
      toggle('Separate address for this site', row.separate, `separate:${row.origin}`, (on) => { void change(ctx, 'connections.setSeparate', { origin: row.origin, separate: on }, on ? `${row.display} has an address of its own` : `${row.display} uses the main address again`) })))
}

export const connectionsView: WalletView = {
  render (content, _place, ctx) {
    if (ctx.isPrivate) {
      replaceChildren(content, privateNotice('Connections'))
      return
    }
    const data = reading.read(ctx)
    replaceChildren(content,
      h('div', { className: 'view-head' }, h('h2', { textContent: 'Connections' })),
      setAsideDone === null ? null : h('p', { className: 'unread-done', role: 'status', textContent: setAsideDone }),
      data === null || data.copies.length === 0 ? null : h('p', { className: 'muted unread-copies', textContent: `Copies of the file kept beside it in the wallet folder of your profile: ${data.copies.join(', ')}.` }),
      data?.unread == null ? null : unreadCard(data.unread, ctx),
      data === null ? h('p', { className: 'muted', textContent: 'Reading the connections...' }) : null,
      data !== null && data.rows.length === 0 ? h('p', { className: 'empty', textContent: 'No site is connected to your wallet.' }) : null,
      data !== null && data.rows.length > 0 ? h('ul', { className: 'sites' }, ...data.rows.map((row) => siteCard(row, ctx))) : null,
      data?.more === true ? h('p', { className: 'muted', textContent: 'Only the most recent sites are shown.' }) : null)
  },
  leave () {
    reading.reset()
    setAsideDone = null
  }
}
