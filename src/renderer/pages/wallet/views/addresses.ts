// The addresses of each Crypto the wallet answers: the lists an address may come from, the addresses of one list by index (five
// more at a press, as many as the page ever derives), and the address groups. Looking only reads: no address is given to a site
// and no index is used up by being shown.
import { h, replaceChildren } from '../../shared/dom.js'
import type { AddressRow, CryptoPanel, PageContext, WalletView } from '../types.js'
import { refusalWords } from '../words.js'
import { copyText } from './copy-text.js'
import { cancelGroupRename, groupsList } from './groups.js'
import type { GroupRow } from './groups.js'
import { loaded } from './loaded.js'
import { privateNotice } from './private-notice.js'

interface Listing {
  readonly cryptos: readonly CryptoPanel[]
  readonly groups: readonly GroupRow[]
}

interface Table {
  readonly key: string
  rows: AddressRow[]
  next: number | null
  loading: boolean
  failed: boolean
}

const ROWS = 5
const listing = loaded<Listing>(async (ctx) => {
  const reply = await ctx.request<{ ok?: boolean } & Partial<Listing>>('addresses.list')
  return reply.ok === true && Array.isArray(reply.cryptos) && Array.isArray(reply.groups) ? { cryptos: reply.cryptos, groups: reply.groups } : null
})
const tables = new Map<string, Table>()
const picked = new Map<string, string>()

function listOf (panel: CryptoPanel): string {
  const wanted = picked.get(panel.code)
  return panel.lists.some((list) => list.id === wanted) ? wanted as string : panel.lists[0]?.id ?? ''
}

async function more (panel: CryptoPanel, listId: string, table: Table, ctx: PageContext): Promise<void> {
  if (table.loading || table.next === null) return
  table.loading = true
  table.failed = false
  const reply = await ctx.request<{ ok?: boolean, rows?: AddressRow[], next?: number | null }>('addresses.more', { code: panel.code, listId, from: table.next })
  table.loading = false
  if (tables.get(panel.code) !== table) return
  if (reply.ok === true && Array.isArray(reply.rows)) {
    table.rows = [...table.rows, ...reply.rows]
    table.next = typeof reply.next === 'number' ? reply.next : null
  } else {
    table.failed = true
  }
  ctx.repaint()
}

/** The table of the list in view, started on its first rows when it is new or when the Account behind it changed. */
function tableFor (panel: CryptoPanel, listId: string, ctx: PageContext): Table {
  const key = `${panel.accountKey}|${listId}`
  let table = tables.get(panel.code)
  if (table?.key !== key) {
    table = { key, rows: [], next: 0, loading: false, failed: false }
    tables.set(panel.code, table)
    void more(panel, listId, table, ctx)
  }
  return table
}

async function makeDefault (panel: CryptoPanel, listId: string, ctx: PageContext): Promise<void> {
  const failure = refusalWords(await ctx.request<unknown>('lists.setDefault', { code: panel.code, listId }))
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  ctx.say(null)
  ctx.announce(`${panel.title} addresses now come from the chosen path for new sites`)
}

function addressCell (row: AddressRow, panel: CryptoPanel, ctx: PageContext): HTMLElement {
  if (row.address === null) return h('td', { className: 'muted', textContent: 'Not available' })
  const text = row.address
  const copy = h('button', { className: 'btn small', type: 'button', textContent: 'Copy' })
  copy.setAttribute('aria-label', `Copy ${panel.title} address ${String(row.index)}`)
  copy.dataset['focus'] = `copy:${panel.code}:${String(row.index)}`
  copy.addEventListener('click', () => {
    void copyText(text).then((done) => {
      copy.textContent = done ? 'Copied' : 'Could not copy'
      ctx.announce(done ? 'Address copied' : 'The address could not be copied')
      setTimeout(() => { copy.textContent = 'Copy' }, 1500)
    })
  })
  return h('td', { className: 'addr-cell' }, h('div', { className: 'addr-line' }, h('span', { className: 'addr', textContent: text }), copy))
}

function tableView (panel: CryptoPanel, listId: string, table: Table, ctx: PageContext): HTMLElement {
  const body = table.rows.map((row) => h('tr', null,
    h('td', { className: 'num', textContent: String(row.index) }),
    addressCell(row, panel, ctx),
    h('td', { className: 'path', textContent: row.path }),
    h('td', { textContent: panel.labels[String(row.index)] ?? '' })))
  const grid = h('table', { className: 'atable' },
    h('thead', null, h('tr', null, ...['Index', 'Address', 'Path', 'Label'].map((name) => h('th', { scope: 'col', textContent: name })))),
    h('tbody', null, ...body))
  grid.setAttribute('aria-label', `${panel.title} addresses`)
  const showMore = table.next === null ? null : h('button', { className: 'btn', type: 'button', textContent: `Show ${String(ROWS)} more`, disabled: table.loading, onclick: () => { void more(panel, listId, table, ctx) } })
  showMore?.setAttribute('data-focus', `more:${panel.code}`)
  return h('div', { className: 'table-wrap' }, grid,
    table.failed ? h('p', { className: 'form-error', textContent: 'These addresses could not be read. Try again.' }) : null,
    table.rows.length === 0 && !table.failed ? h('p', { className: 'muted', textContent: 'Reading the addresses...' }) : null,
    showMore,
    table.next === null && table.rows.length > 0 ? h('p', { className: 'muted', textContent: 'That is as many addresses as this page shows.' }) : null)
}

function cryptoSection (panel: CryptoPanel, ctx: PageContext): HTMLElement {
  const listId = listOf(panel)
  const table = tableFor(panel, listId, ctx)
  const select = h('select', { className: 'select' }, ...panel.lists.map((list) => h('option', { value: list.id, selected: list.id === listId, textContent: list.isDefault ? `${list.label}, default` : list.label })))
  select.setAttribute('aria-label', `${panel.title} path`)
  select.dataset['focus'] = `path:${panel.code}`
  select.addEventListener('change', () => { picked.set(panel.code, select.value); ctx.repaint() })
  const current = panel.lists.find((list) => list.id === listId)
  const isDefault = current?.isDefault === true
  return h('section', { className: 'crypto' },
    h('div', { className: 'crypto-head' },
      h('h3', { textContent: panel.title }),
      h('label', { className: 'path-pick' }, h('span', { textContent: 'Addresses from' }), select),
      isDefault ? null : h('button', { className: 'btn', type: 'button', textContent: 'Use for new sites', onclick: () => { void makeDefault(panel, listId, ctx) } })),
    h('p', { className: 'muted', textContent: `From ${panel.account}. A site that was not given a path of its own gets the default one.` }),
    tableView(panel, listId, table, ctx))
}

export const addressesView: WalletView = {
  render (content, _place, ctx) {
    if (ctx.isPrivate) {
      replaceChildren(content, privateNotice('Addresses'))
      return
    }
    const data = listing.read(ctx)
    replaceChildren(content,
      h('div', { className: 'view-head' }, h('h2', { textContent: 'Addresses' })),
      data === null ? h('p', { className: 'muted', textContent: 'Reading the addresses...' }) : null,
      data !== null && data.cryptos.length === 0 ? h('p', { className: 'empty', textContent: 'No account can give an address yet. Create or import one under Accounts.' }) : null,
      ...(data?.cryptos ?? []).map((panel) => cryptoSection(panel, ctx)),
      data === null ? null : groupsList(data.groups, ctx))
  },
  leave () {
    listing.reset()
    tables.clear()
    picked.clear()
    cancelGroupRename()
  }
}
