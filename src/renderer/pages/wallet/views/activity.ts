// What the wallet signed: the signing log, newest first, with the site that asked, the account that signed, what the person
// confirmed and how it came out. A confirmation that belongs to no tab is asked over this address. The log keeps no payload, so
// there is none to show. Read a page at a time; the filter keeps one site.
import { h, replaceChildren } from '../../shared/dom.js'
import type { LogRow, PageContext, WalletView } from '../types.js'
import { refusalWords } from '../words.js'
import { privateNotice } from './private-notice.js'

interface Site {
  readonly principal: string
  readonly label: string
}

interface Log {
  rows: LogRow[]
  older: number | null
  sites: readonly Site[]
  filter: string
  started: boolean
  /** The page's change count at the last read, so a later count reads again. */
  seenAt: number
  loading: boolean
  failed: boolean
}

const fresh = (filter = '', sites: readonly Site[] = []): Log => ({ rows: [], older: null, sites, filter, started: false, seenAt: 0, loading: false, failed: false })
let log = fresh()

type Reply = { ok?: boolean, rows?: LogRow[], older?: number | null, sites?: Site[] }

/** Reads the first page (a `refresh` keeps the older pages held), or the page before the oldest line held. A reply for a filter that has since changed is dropped. */
async function read (ctx: PageContext, first: boolean, refresh = false): Promise<void> {
  const mine = log
  if (mine.loading || (!first && mine.older === null)) return
  mine.loading = true
  mine.started = true
  mine.seenAt = ctx.version
  mine.failed = false
  const body = { ...(first || mine.older === null ? {} : { before: mine.older }), ...(mine.filter === '' ? {} : { site: mine.filter }) }
  const reply = await ctx.request<Reply>('log.read', body)
  mine.loading = false
  if (log !== mine) return
  if (reply.ok === true && Array.isArray(reply.rows)) {
    const top = mine.rows[0]?.seq
    if (!first) {
      mine.rows = [...mine.rows, ...reply.rows]
      mine.older = typeof reply.older === 'number' ? reply.older : null
    } else if (refresh && top !== undefined && reply.rows.some((row) => row.seq <= top)) {
      // Older pages already loaded stay: only the lines newer than the top one held are added. A burst longer than a page leaves no overlap, and then the page starts over.
      mine.rows = [...reply.rows.filter((row) => row.seq > top), ...mine.rows]
    } else {
      mine.rows = reply.rows
      mine.older = typeof reply.older === 'number' ? reply.older : null
    }
    if (Array.isArray(reply.sites)) mine.sites = reply.sites
  } else {
    mine.failed = true
    const failure = refusalWords(reply)
    if (failure !== null && failure !== '') ctx.say(failure)
  }
  ctx.repaint()
}

const when = (at: number): string => new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function filterPick (ctx: PageContext): HTMLElement {
  const select = h('select', { className: 'select' },
    h('option', { value: '', selected: log.filter === '', textContent: 'All sites' }),
    ...log.sites.map((site) => h('option', { value: site.principal, selected: site.principal === log.filter, textContent: site.label })))
  select.setAttribute('aria-label', 'Site')
  select.dataset['focus'] = 'activity-site'
  select.addEventListener('change', () => { log = fresh(select.value, log.sites); void read(ctx, true); ctx.repaint() })
  return h('label', { className: 'path-pick' }, h('span', { textContent: 'Show' }), select)
}

function table (): HTMLElement {
  const body = log.rows.map((row) => h('tr', null,
    h('td', { className: 'when', textContent: when(row.at) }),
    h('td', { textContent: row.site }),
    h('td', { textContent: row.account }),
    h('td', { textContent: row.what }),
    h('td', { className: 'result-cell' }, h('span', { className: `result ${row.result.toLowerCase()}`, textContent: row.result }))))
  const grid = h('table', { className: 'atable log' },
    h('thead', null, h('tr', null, ...['Time', 'Site', 'Account', 'What', 'Result'].map((name) => h('th', { scope: 'col', textContent: name })))),
    h('tbody', null, ...body))
  grid.setAttribute('aria-label', 'Signing log')
  return h('div', { className: 'table-wrap' }, grid)
}

export const activityView: WalletView = {
  render (content, _place, ctx) {
    if (ctx.isPrivate) {
      replaceChildren(content, privateNotice('Activity'))
      return
    }
    if (!log.started) void read(ctx, true)
    else if (log.seenAt !== ctx.version && !log.loading) void read(ctx, true, true)
    const older = log.older === null ? null : h('button', { className: 'btn', type: 'button', textContent: 'Load older', disabled: log.loading, onclick: () => { void read(ctx, false) } })
    older?.setAttribute('data-focus', 'activity-older')
    replaceChildren(content,
      h('div', { className: 'view-head' }, h('h2', { textContent: 'Activity' }), log.sites.length > 1 || log.filter !== '' ? filterPick(ctx) : null),
      h('p', { className: 'muted', textContent: 'Each time a key signed or a message was encrypted or decrypted for a site. What was signed is not kept.' }),
      log.rows.length > 0 ? table() : null,
      log.rows.length === 0 && log.started && !log.loading && !log.failed ? h('p', { className: 'empty', textContent: log.filter === '' ? 'Nothing has been signed yet.' : 'Nothing was signed for that site.' }) : null,
      log.failed ? h('p', { className: 'form-error', textContent: 'The activity could not be read. Open the page again to try once more.' }) : null,
      older)
  },
  leave () {
    log = fresh()
  }
}
