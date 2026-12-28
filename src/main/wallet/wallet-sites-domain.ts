// What the wallet page may ask about the addresses sites are given: the lists and the table of addresses, the default list, the
// address groups, the connected sites and the signing log. A request is data from a document, so every field is checked and the
// page is trusted with no decision. A site is named by its origin and a code by its word, and main checks that the site holds
// that grant; a list is taken only if the Account that would answer can derive it; switching a site off ends its grant here and
// leaves the mark that keeps a Level 4 site from connecting again by itself. Nothing is allocated by looking: a table of addresses
// takes no index and makes no group. Pure over the services it is handed (`wallet-domain-runner.ts` builds them).
import { parsePrincipal } from '../../broker/policy/principal.js'
import { renameGroup, MAIN_GROUP_ID } from '../../wallet/address-groups.js'
import { isWalletConnectCode } from '../../wallet/policy/connect-policy.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { ROWS_IN_TOTAL, WALLET_CODES, addressRows, cryptoName, cryptoPanels } from './address-table.js'
import type { CryptoPanel } from './address-table.js'
import { connectedSites, connectionRows } from './connection-rows.js'
import type { ConnectionsDeps } from './connection-rows.js'
import type { Connections, UnreadReading } from './connections.js'
import { readLog, callerWords } from './log-rows.js'
import type { LogDeps } from './log-rows.js'
import { groupLabel, applyChoices } from './site-choice.js'
import type { AddressPick } from './site-choice.js'
import type { SigningLog } from './signing-log.js'
import type { TriageStore } from './triage-store.js'
import type { WalletService } from './wallet-service.js'

export type SiteRefusal = 'unavailable' | 'invalid-request' | 'invalid-label' | 'not-connected' | 'unknown-list' | 'unknown-group' | 'cancelled' | 'busy' | 'not-saved' | 'not-ended' | 'nothing-kept' | 'copy-failed' | 'failed' | 'list-unreadable'
type Refusal = { readonly ok: false, readonly reason: SiteRefusal }

export interface SiteHost {
  /** The wallet service, once the wallet codes are installed. */
  readonly service: () => WalletService | undefined
  readonly triage: Pick<TriageStore, 'state' | 'edit'>
  readonly connections: Pick<Connections, 'get' | 'switchOff' | 'unread' | 'setAside' | 'copies'>
  readonly signingLog: Pick<SigningLog, 'page' | 'principals'>
  /** Who holds a grant of `code` (the broker's ledger). */
  readonly holders: (code: string) => readonly string[]
  /** Every group the page of `code` has, held or not: Connected is a switch for the whole site, so a switch-off marks them all. */
  readonly groupsOf: (code: string) => readonly string[]
  /** Ends the grant of `code` for the site, every group of it. An open handle of the site then fails its next check. */
  readonly revoke: (origin: string, code: string) => void
  /** Makes the list the default of its code in the registry; false when the registry would not, `list-unreadable` when a file of the registry that this build cannot use would have to record it. */
  readonly setDefault: (code: string, listId: string) => boolean | 'list-unreadable'
  /** Whether `setDefault` would be refused for a file of the registry that this build cannot use, without making the change: asked before the question, so the person is not asked for what cannot be done. */
  readonly defaultRefused: (code: string, listId: string) => boolean
  readonly favicon: (origin: string) => string | null
  readonly display: (origin: string) => string
}

export type AskFn = (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult | { readonly ok: false, readonly reason: string }>

export interface SiteRequest {
  readonly type?: unknown
  readonly code?: unknown
  readonly listId?: unknown
  readonly from?: unknown
  readonly id?: unknown
  readonly label?: unknown
  readonly origin?: unknown
  readonly separate?: unknown
  readonly before?: unknown
  readonly site?: unknown
}

export const SITE_REQUESTS: ReadonlySet<string> = new Set([
  'addresses.list', 'addresses.more', 'lists.setDefault', 'groups.rename',
  'connections.list', 'connections.turnOff', 'connections.setSeparate', 'connections.setList', 'connections.setAside', 'log.read'
])

const MAX_NAME = 512
const USE_IT = 1
const SET_ASIDE = 1
const refuse = (reason: SiteRefusal): Refusal => ({ ok: false, reason })
const text = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_NAME

/** The question before a copy of the connections file is made and what it holds that is not used leaves it. Says what the person gives up. */
function setAsideQuestion (unread: UnreadReading): QuestionSpec {
  const what = unread.kind === 'file'
    ? 'Then it starts a new file from what you switched off since Orivon started. Everything the old file said about switch-offs is no longer used'
    : `Then it takes ${String(unread.count)} ${unread.count === 1 ? 'item' : 'items'} out of the file. What ${unread.count === 1 ? 'it' : 'they'} said about switch-offs is no longer used, except what Orivon can read of it`
  return {
    kind: 'confirm',
    title: unread.kind === 'file' ? 'Set the connections file aside?' : 'Set these items aside?',
    message: `Orivon copies the file first and keeps the copy beside it. ${what}, so a site you switched off before may be connected again without a question if its Web3 Score is Level 4.`,
    warning: true,
    buttons: ['Cancel', 'Set aside (press twice)'],
    cancelId: 0,
    guarded: [SET_ASIDE],
    doublePress: [SET_ASIDE],
    focus: 'dialog'
  }
}

const RENAME_REFUSALS: Readonly<Record<string, SiteRefusal>> = { 'invalid-label': 'invalid-label', 'unknown-group': 'unknown-group', unwritable: 'not-saved' }

/** A request names a site only by an origin the broker could have granted a code: never an integration, an extension or a window of the browser. */
const isSite = (value: unknown): value is string => text(value) && parsePrincipal(value)?.kind === 'site'

export function siteRequests (host: SiteHost): (request: SiteRequest, caller: InternalCaller, ask: AskFn) => Promise<unknown> {
  const wallet = (): { service: WalletService } | undefined => {
    const service = host.service()
    return service === undefined ? undefined : { service }
  }

  async function addressesList (): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const deps = { service: held.service, triage: host.triage }
    const state = host.triage.state()
    const groups = state.groups.map((group) => {
      const users = [...new Set(state.choices.filter((choice) => choice.groupId === group.id).map((choice) => choice.principal))]
      return { id: group.id, label: group.label, main: group.id === MAIN_GROUP_ID, count: users.length, sites: users.slice(0, 3).map((principal) => callerWords(principal, host.display)) }
    })
    return { ok: true, cryptos: await cryptoPanels(deps), groups }
  }

  async function addressesMore (request: SiteRequest): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const { code, listId, from } = request
    if (typeof code !== 'string' || !isWalletConnectCode(code) || !text(listId) || typeof from !== 'number' || !Number.isInteger(from) || from < 0 || from >= ROWS_IN_TOTAL) return refuse('invalid-request')
    const found = await addressRows({ service: held.service, triage: host.triage }, code, listId, from)
    return found === undefined ? refuse('unknown-list') : { ok: true, ...found }
  }

  /** The panel the code has and the list in it, or why not: a list is taken only if the Account that answers can derive it. */
  async function usableList (service: WalletService, code: string, listId: string): Promise<CryptoPanel['lists'][number] | undefined> {
    const lists = await service.usableLists(code)
    const at = lists.findIndex((list) => list.id === listId)
    const list = lists[at]
    return list === undefined ? undefined : { id: list.id, label: list.label, isDefault: at === 0 }
  }

  async function setDefault (request: SiteRequest, caller: InternalCaller, ask: AskFn): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const { code, listId } = request
    if (typeof code !== 'string' || !isWalletConnectCode(code) || !text(listId)) return refuse('invalid-request')
    const list = await usableList(held.service, code, listId)
    if (list === undefined) return refuse('unknown-list')
    if (list.isDefault) return { ok: true }
    if (host.defaultRefused(code, listId)) return refuse('list-unreadable')
    const state = host.triage.state()
    const following = host.holders(code).filter((principal) => parsePrincipal(principal)?.kind === 'site' && state.choices.find((choice) => choice.principal === principal && choice.code === code)?.listId === undefined).length
    const answer = await ask(caller, {
      kind: 'confirm',
      title: `Use ${list.label} for new addresses?`,
      message: `Sites that were not given a path of their own get their ${cryptoName(code)} address from this path from now on.`,
      detail: following === 0 ? 'No connected site follows the default now.' : `${String(following)} connected ${following === 1 ? 'site follows' : 'sites follow'} the default and will see a new address.`,
      buttons: ['Cancel', 'Use this path'],
      cancelId: 0,
      guarded: [USE_IT],
      focus: 'dialog'
    })
    if ('ok' in answer) return refuse(answer.reason === 'busy' ? 'busy' : 'failed')
    if (answer.clicked !== true || answer.response !== USE_IT) return refuse('cancelled')
    const done = host.setDefault(code, listId)
    return done === true ? { ok: true } : refuse(done === 'list-unreadable' ? 'list-unreadable' : 'failed')
  }

  function groupsRename (request: SiteRequest): unknown {
    if (!text(request.id) || !text(request.label)) return refuse('invalid-request')
    const { id, label } = request
    const done = host.triage.edit((state) => renameGroup(state, id, label))
    return done.ok ? { ok: true } : refuse(RENAME_REFUSALS[done.reason] ?? 'failed')
  }

  const connectionDeps = (service: WalletService): ConnectionsDeps => ({ service, triage: host.triage, connections: host.connections, holders: host.holders, favicon: host.favicon, display: host.display })

  async function connectionsList (): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const unread = host.connections.unread()
    const copies = host.connections.copies()
    return { ok: true, ...await connectionRows(connectionDeps(held.service)), ...(unread === undefined ? {} : { unread }), ...(copies.length === 0 ? {} : { copies }) }
  }

  /** Copies the file and takes the kept items out of it, on the person's second press. Nothing changes on any refusal. */
  async function setAside (caller: InternalCaller, ask: AskFn): Promise<unknown> {
    const unread = host.connections.unread()
    if (unread === undefined || unread.kind === 'unsaved') return refuse('nothing-kept')
    const answer = await ask(caller, setAsideQuestion(unread))
    if ('ok' in answer) return refuse(answer.reason === 'busy' ? 'busy' : 'failed')
    if (answer.clicked !== true || answer.response !== SET_ASIDE) return refuse('cancelled')
    const done = host.connections.setAside()
    if (done.ok) return { ok: true, copy: done.copy, items: done.items }
    return refuse(done.reason === 'nothing' ? 'nothing-kept' : done.reason === 'copy-failed' ? 'copy-failed' : 'not-saved')
  }

  /** The codes the site holds, or undefined for a request that names no connected site. */
  function codesOf (origin: unknown): { origin: string, codes: readonly string[] } | undefined {
    if (!isSite(origin)) return undefined
    const codes = connectedSites(host.holders).get(origin)
    return codes === undefined ? undefined : { origin, codes }
  }

  function turnOff (request: SiteRequest): unknown {
    const site = codesOf(request.origin)
    if (site === undefined) return refuse('not-connected')
    // The mark first: should ending a grant fail, the site still cannot connect again unasked. Never `forget`: that is Delete's, and it would take the mark away.
    let failed = false
    for (const code of WALLET_CODES) for (const group of host.groupsOf(code)) host.connections.switchOff(site.origin, code, group)
    for (const code of site.codes) {
      try {
        host.revoke(site.origin, code)
      } catch (error) {
        failed = true
        console.error(`[wallet] ending a grant failed for a wallet code: ${String(error)}`)
      }
    }
    return failed ? refuse('not-ended') : { ok: true }
  }

  async function setSeparate (request: SiteRequest): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const site = codesOf(request.origin)
    if (site === undefined) return refuse('not-connected')
    if (typeof request.separate !== 'boolean') return refuse('invalid-request')
    const mode = request.separate ? 'separate' : 'main'
    const picks = new Map<string, AddressPick>(site.codes.map((code) => [code, { mode }]))
    const label = groupLabel(host.display(site.origin))
    return await applyChoices({ service: held.service, triage: host.triage }, site.origin, picks, label) === 'ok' ? { ok: true } : refuse('not-saved')
  }

  async function setList (request: SiteRequest): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const { origin, code, listId } = request
    if (!isSite(origin) || typeof code !== 'string' || !isWalletConnectCode(code) || !text(listId)) return refuse('invalid-request')
    if (!host.holders(code).includes(origin)) return refuse('not-connected')
    const label = groupLabel(host.display(origin))
    return await applyChoices({ service: held.service, triage: host.triage }, origin, new Map([[code, { listId }]]), label) === 'ok' ? { ok: true } : refuse('unknown-list')
  }

  async function logRead (request: SiteRequest): Promise<unknown> {
    const held = wallet()
    if (held === undefined) return refuse('unavailable')
    const { before, site } = request
    if (before !== undefined && (typeof before !== 'number' || !Number.isInteger(before) || before < 0)) return refuse('invalid-request')
    if (site !== undefined && !text(site)) return refuse('invalid-request')
    const deps: LogDeps = { log: host.signingLog, service: held.service, display: host.display }
    return { ok: true, ...await readLog(deps, { ...(before === undefined ? {} : { before }), ...(site === undefined ? {} : { principal: site }) }) }
  }

  return async (request, caller, ask) => {
    switch (request.type) {
      case 'addresses.list': return await addressesList()
      case 'addresses.more': return await addressesMore(request)
      case 'lists.setDefault': return await setDefault(request, caller, ask)
      case 'groups.rename': return groupsRename(request)
      case 'connections.list': return await connectionsList()
      case 'connections.turnOff': return turnOff(request)
      case 'connections.setAside': return await setAside(caller, ask)
      case 'connections.setSeparate': return await setSeparate(request)
      case 'connections.setList': return await setList(request)
      case 'log.read': return await logRead(request)
      default: return undefined
    }
  }
}
