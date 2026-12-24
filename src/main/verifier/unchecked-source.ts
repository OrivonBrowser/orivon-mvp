// The hold on a site that holds a broad grant (../consent/broad-grants.ts) the person has not confirmed for a server's
// files: the stamp marks its requests (partition-stamp.ts), the host fetches nothing from a source it cannot check and
// says so, and this asks the person in a tab showing the site. Knows no Electron: the broker, the tabs and the way a
// question is put in a tab are handed in.
import { isCapabilityKind } from '../../broker/policy/request-grant.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { grantKey, isBroadGrant } from '../consent/broad-grants.js'
import { withOriginTurn } from '../consent/request-grant.js'
import type { DialogCaller, PendingGrantPrompts } from '../consent/request-grant.js'
import { HELD_TRANSPORTS } from '../../protocols/resolution/walk.js'
import type { HeldTransport } from '../../protocols/resolution/walk.js'
import { askAboutUncheckedSource } from '../consent/unchecked-source-prompt.js'
import type { HeldRow, UncheckedSourceFacts } from '../consent/unchecked-source-prompt.js'
import type { SourceHeldNotice } from '../../protocols/verifier-host/protocol.js'
import { servingIntegrationOf } from './claimed-page.js'
import { usedBy } from './held-code-grants.js'
import type { HeldGrantSource } from './held-code-grants.js'
import { heldWordsOf } from './held-words.js'
import type { HeldWords, HeldWordsDeps } from './held-words.js'
import type { LoadChoicesStore } from './load-choices.js'
import type { ProtocolCap } from './protocol-trust.js'

/** A tab, as the question needs it: it can load its page again. */
export interface Reloadable {
  readonly reload: () => void
}

export interface UncheckedSourceDeps<Tab extends Reloadable> {
  readonly broker: Pick<Broker, 'onGrantsChanged' | 'revokePersisted'> & { readonly app: Pick<Broker['app'], 'grants' | 'persistedAppsSync'> }
  readonly choices: Pick<LoadChoicesStore, 'confirmedGrants' | 'confirmGrants' | 'retainConfirmedGrants'>
  /** The tabs showing the site at `origin`, the one the person sees first. */
  readonly tabsOn: (origin: string) => readonly Tab[]
  readonly callerFor: (tab: Tab) => DialogCaller
  /** The kinds of grant, beside the capability grants, that a site is asked about again over a transport (`./held-code-grants.ts`). */
  readonly heldKinds?: readonly HeldGrantSource[]
  /** What the integration of a claimed scheme lowers: a page it serves is held only while the integration is not judged Web3. Without it every page is held as any other. */
  readonly protocolCap?: ProtocolCap
  /** What words a notice that names a source nothing proves are asked in (`./held-words.ts`); without it the notice's own. */
  readonly heldWords?: HeldWordsDeps
}

/** How a question put to a page that is about to use grants ended: `refused` is a Not now or any way out but Load, `withdrawn` a page that left or a request that gave up. */
export type UseOutcome = 'kept' | 'refused' | 'withdrawn'

export interface UseAnswer {
  readonly outcome: UseOutcome
  /** The rows taken back, by a switch left off or by a refusal. */
  readonly dropped: readonly HeldRow[]
}

/** What the person switched on in one question: the capabilities, and the groups of each standard code. */
export interface GivenGrants {
  readonly capabilities: readonly CapabilityKind[]
  readonly codes: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>
}

export interface UncheckedSource {
  /** The transports over which a load of `origin` from a source nothing can check is held: it holds a broad grant that has not been confirmed over that transport. None when it holds no such grant. */
  readonly holds: (origin: string) => readonly HeldTransport[]
  /** Asks the Web3 Score providers how well rated the integration serving `origin` is, when it is a page of a claimed scheme and a hold could depend on the answer, so that `holds` reads what they say. Never throws. */
  readonly settle: (origin: string) => Promise<void>
  /**
   * Whether the integration the handle `row` names, which served a page of `origin`, lowers what that page shows: false once the providers have judged it Web3, true
   * otherwise, after asking them about a rating still being settled. Undefined for a site no claimed scheme serves, and for a browser with no cap to read.
   * A grant given while this is false is recorded as given under a checked load, which the hold then asks about once an integration the cap binds serves the page.
   */
  readonly lowers: (origin: string, row: string) => Promise<boolean | undefined>
  /**
   * Confirms the broad grants among `given`, which the person just gave on a page the integration `row` served unchecked (`uncheckedRowShown`), for loads over https while that
   * integration serves the site. Every other transport, another integration's page and a grant given any other way stay asked about.
   */
  readonly confirmGiven: (origin: string, row: string, given: GivenGrants) => Promise<void>
  /** The host held a load and says so: asks, in a tab showing the site, unless that is being done or the person just said Not now to a file. */
  readonly held: (notice: Omit<SourceHeldNotice, 'type'>) => Promise<void>
  /**
   * The rows `wanted` names that a page whose document came over plain HTTP is asked about before it uses them: the rows the hold asks about over that transport
   * and the person has not confirmed. Synchronous, because a request that asks nothing must not wait.
   */
  readonly heldAtUse: (origin: string, wanted: (key: string) => boolean) => readonly HeldRow[]
  /**
   * Asks about them in `caller`'s tab with the question the load asks, once per site at a time and looked at again when the turn comes. A press of Load
   * takes back what was switched off and keeps the rest as given under plain HTTP; Not now, or any way out of the question, takes back all of it.
   */
  readonly askAtUse: (origin: string, caller: DialogCaller, wanted: (key: string) => boolean, signal: AbortSignal) => Promise<UseAnswer>
}

interface BroadGrant {
  readonly key: string
  readonly capability: CapabilityKind
  readonly patterns: readonly Pattern[]
}

/** The broad grants among `entries`. A kind this build does not know is no grant anyone holds. */
function broadGrantsOf (entries: ReadonlyArray<{ readonly capability: string, readonly patterns: readonly Pattern[] }>): BroadGrant[] {
  return entries.flatMap(({ capability, patterns }) =>
    isCapabilityKind(capability) && isBroadGrant(capability, patterns) ? [{ key: grantKey(capability, patterns), capability, patterns }] : [])
}

/** How long a page load waits for its tab to show the site, and how often it looks. */
const TAB_WAIT_MS = 5_000
const TAB_POLL_MS = 100
/** How long a page load of a claimed scheme waits for the providers to rate its integration, before holding the page as for one nobody rated. */
const RATING_WAIT_MS = 3_000

export function createUncheckedSource<Tab extends Reloadable> (deps: UncheckedSourceDeps<Tab>): UncheckedSource {
  const { broker, choices } = deps
  const kinds = deps.heldKinds ?? []
  const othersOf = (origin: string, transport: HeldTransport): readonly { readonly row: HeldRow, readonly kind: HeldGrantSource }[] => kinds.flatMap((kind) => kind.held(origin, transport).map((row) => ({ row, kind })))
  /** The keys of every row the site is asked about over some transport: what a confirmation is kept for. */
  const keysOfOthers = (origin: string): string[] => HELD_TRANSPORTS.flatMap((transport) => othersOf(origin, transport).map(({ row }) => row.key))
  /** The broad grants each site holds, from the grants on disk and the live ones: the stamp cannot wait on either. The confirmed ones are read fresh, since confirming and forgetting tell no listener. */
  const broad = new Map<string, readonly BroadGrant[]>()
  /** The sites whose question is open, each with what closes it: a page load starting under it. */
  const asking = new Map<string, AbortController>()
  /** Sites the person said Not now to, until a page load of one starts: its files, asked for after, do not ask again. */
  const declined = new Set<string>()
  /** The page load that started while the site's question was open, to be asked about when that one is answered. */
  const renewed = new Map<string, Omit<SourceHeldNotice, 'type'>>()

  const keep = (origin: string, entries: Parameters<typeof broadGrantsOf>[0]): readonly BroadGrant[] => {
    const found = broadGrantsOf(entries)
    if (found.length === 0) broad.delete(origin)
    else broad.set(origin, found)
    return found
  }

  const persistedOf = (origin: string): Parameters<typeof broadGrantsOf>[0] =>
    Object.entries(broker.app.persistedAppsSync().find((app) => app.origin === origin)?.grants ?? {}).map(([capability, grant]) => ({ capability, patterns: grant.patterns }))

  /** What the site holds now: the live grants when there are any, else those on disk, which a site not opened since the start is only known by. A confirmation ends with its grant, so a grant given again is asked about again. */
  async function refresh (origin: string): Promise<void> {
    const live = await broker.app.grants(origin)
    const held = keep(origin, live.length > 0 ? live : persistedOf(origin))
    choices.retainConfirmedGrants(origin, [...held.map(({ key }) => key), ...keysOfOthers(origin)])
  }

  for (const app of broker.app.persistedAppsSync()) keep(app.origin, Object.entries(app.grants).map(([capability, grant]) => ({ capability, patterns: grant.patterns })))
  const retain = (origin: string): void => { choices.retainConfirmedGrants(origin, [...(broad.get(origin) ?? []).map(({ key }) => key), ...keysOfOthers(origin)]) }
  for (const kind of kinds) kind.onChange?.(retain)
  broker.onGrantsChanged((origin, scope) => {
    if (scope === 'code') {
      // A code grant given again, or taken back, ends its confirmation; the capability grants did not change.
      if (kinds.length > 0) retain(origin)
      return
    }
    refresh(origin).catch((error: unknown) => { console.error('[verifier] could not read the grants of a site:', error) })
  }, 'claims')

  /** What the person confirmed for a load of `origin` over `transport` by whoever serves it now: a confirmation held to an integration's row ends when another serves the scheme. */
  const confirmedNow = (origin: string, transport: HeldTransport): readonly string[] => choices.confirmedGrants(origin, transport, servingIntegrationOf(origin)?.row)

  const unconfirmed = (origin: string, transport: HeldTransport): BroadGrant[] => {
    const confirmed = confirmedNow(origin, transport)
    return (broad.get(origin) ?? []).filter(({ key }) => !confirmed.includes(key))
  }

  const unconfirmedOthers = (origin: string, transport: HeldTransport): ReadonlyArray<{ readonly row: HeldRow, readonly kind: HeldGrantSource }> => {
    if (kinds.length === 0) return []
    const confirmed = confirmedNow(origin, transport)
    return othersOf(origin, transport).filter(({ row }) => !confirmed.includes(row.key))
  }

  const heldAtUse = (origin: string, wanted: (key: string) => boolean): readonly HeldRow[] => unconfirmedOthers(origin, 'http').filter(({ row }) => wanted(row.key)).map(({ row }) => row)

  /** The sites a question about a use is open for, one at a time. */
  const usePrompts: PendingGrantPrompts = new Map()

  async function askAtUse (origin: string, caller: DialogCaller, wanted: (key: string) => boolean, signal: AbortSignal): Promise<UseAnswer> {
    const withdrawn: UseAnswer = { outcome: 'withdrawn', dropped: [] }
    return await withOriginTurn(origin, usePrompts, async () => {
      // The turn came: an answer given meanwhile, to this question or the load's, may have settled what is left.
      const asked = unconfirmedOthers(origin, 'http').filter(({ row }) => wanted(row.key))
      if (asked.length === 0) return { outcome: 'kept' as const, dropped: [] }
      const facts: UncheckedSourceFacts = { origin, name: new URL(origin).host, server: 'its server', scheme: 'http', grants: [], others: asked.map(({ row }) => row) }
      const answer = await askAboutUncheckedSource(caller, facts, signal)
      if (signal.aborted || !caller.stillOn(origin)) return withdrawn
      const dropped = answer.load ? asked.filter(({ row }) => answer.dropped.includes(row.key)) : asked
      for (const { row, kind } of dropped) await kind.revoke(origin, row.key)
      if (answer.load) for (const { row, kind } of asked) if (!dropped.some((gone) => gone.row === row)) kind.seen(origin, row.key)
      return { outcome: answer.load ? 'kept' as const : 'refused' as const, dropped: dropped.map(({ row }) => row) }
    }, signal).catch((error: unknown) => {
      // A request that gave up while it waited for its turn withdrew the question.
      if (signal.aborted) return withdrawn
      throw error
    })
  }

  const holdsOver = (origin: string, transport: HeldTransport): boolean => unconfirmed(origin, transport).length > 0 || unconfirmedOthers(origin, transport).length > 0
  /** Whether the integration serving `origin` is judged Web3, so that nothing it serves is held: false for any page that is not one of a claimed scheme. */
  const unlowered = (origin: string): boolean => deps.protocolCap?.bindsAt(origin) === false

  const reload = (origin: string): void => {
    for (const tab of deps.tabsOn(origin)) tab.reload()
  }

  /** The tab the person sees the site in. The page of a load just started is not the tab's own yet, so a page load waits a moment for it; a check nobody is watching does not. */
  async function tabShowing (origin: string, pageLoad: boolean): Promise<Tab | undefined> {
    for (let waited = 0; ; waited += TAB_POLL_MS) {
      const tab = deps.tabsOn(origin)[0]
      if (tab !== undefined || !pageLoad || waited >= TAB_WAIT_MS) return tab
      await new Promise<void>((resolve) => { setTimeout(resolve, TAB_POLL_MS) })
    }
  }

  async function ask (origin: string, notice: Omit<SourceHeldNotice, 'type'>, signal: AbortSignal): Promise<void> {
    const tab = await tabShowing(origin, notice.navigation)
    if (tab === undefined) {
      console.log(`[verifier] ${origin} is held back from its ${notice.row} source, and no tab shows it to ask in`)
      return
    }
    await refresh(origin)
    if (unlowered(origin)) {
      // The integration was judged Web3 since the page was held: nothing it serves needs the person's word.
      reload(origin)
      return
    }
    const words: HeldWords = (deps.heldWords === undefined ? undefined : heldWordsOf(notice, deps.heldWords)) ?? { ...(notice.node !== undefined && { node: notice.node }), ...(notice.resolver === true && { resolver: true as const }) }
    const transport: HeldTransport = words.node !== undefined ? 'node' : notice.row === 'http' ? 'http' : 'https'
    const grants = unconfirmed(origin, transport)
    const others = unconfirmedOthers(origin, transport)
    if (grants.length === 0 && others.length === 0) {
      // Nothing is held any more (the grants were revoked meanwhile): the page loads as it was asked to.
      reload(origin)
      return
    }
    console.log(`[verifier] ${origin} holds permissions given while its files were checked, so ${words.node === undefined ? `its ${notice.row} source` : `what ${words.node} said`} is held back until the person answers`)
    const facts: UncheckedSourceFacts = { origin, name: new URL(origin).host, server: notice.server ?? 'its server', scheme: transport === 'http' ? 'http' : 'https', ...(words.node !== undefined && { node: words.node }), ...(words.resolver === true && { resolver: true as const }), ...(words.carried === true && { carried: true as const }), grants, ...(others.length === 0 ? {} : { others: others.map(({ row }) => row) }) }
    const answer = await askAboutUncheckedSource(deps.callerFor(tab), facts, signal)
    if (!answer.load) {
      declined.add(origin)
      return
    }
    for (const key of answer.dropped) {
      const dropped = grants.find((grant) => grant.key === key)
      if (dropped !== undefined) await broker.revokePersisted(origin, dropped.capability)
    }
    for (const key of answer.dropped) {
      const dropped = others.find(({ row }) => row.key === key)
      if (dropped !== undefined) await dropped.kind.revoke(origin, key)
    }
    choices.confirmGrants(origin, answer.kept, transport)
    await refresh(origin)
    reload(origin)
  }

  return {
    heldAtUse,
    askAtUse,
    confirmGiven: async (origin, row, given) => {
      // Read first: a look at the grants still under way would drop a confirmation of one it has not seen.
      await refresh(origin)
      const own = (broad.get(origin) ?? []).filter(({ capability }) => given.capabilities.includes(capability)).map(({ key }) => key)
      const others = othersOf(origin, 'https').map(({ row: held }) => held.key).filter((key) => given.codes.some(({ code, groups }) => usedBy([code], groups)(key)))
      choices.confirmGrants(origin, [...own, ...others], 'https', row)
    },
    lowers: async (origin, row) => {
      const cap = deps.protocolCap
      const binds = cap?.bindsAt(origin, row)
      if (cap === undefined || binds !== true) return binds
      // It binds on what the providers had said so far, which a verdict still arriving can lift.
      await cap.settle(origin, RATING_WAIT_MS, row)
      return cap.bindsAt(origin, row)
    },
    holds: (origin) => unlowered(origin) ? [] : HELD_TRANSPORTS.filter((transport) => holdsOver(origin, transport)),
    settle: async (origin) => {
      if (deps.protocolCap?.bindsAt(origin) === undefined || !HELD_TRANSPORTS.some((transport) => holdsOver(origin, transport))) return
      await deps.protocolCap.settle(origin, RATING_WAIT_MS)
    },
    held: async function held (notice) {
      const origin = `https://${notice.host}`
      if (notice.navigation) declined.delete(origin)
      const open = asking.get(origin)
      if (open !== undefined) {
        // A page load starting under an open question closes it as Not now: the new page is asked about once that is done.
        if (notice.navigation) {
          renewed.set(origin, notice)
          open.abort()
        }
        return
      }
      if (declined.has(origin)) return
      const controller = new AbortController()
      asking.set(origin, controller)
      try {
        await ask(origin, notice, controller.signal)
      } finally {
        asking.delete(origin)
      }
      const next = renewed.get(origin)
      if (next === undefined) return
      renewed.delete(origin)
      await held(next)
    }
  }
}
