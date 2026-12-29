// The standards of this process in one place: the registry (whose installing side is for the installer), the router
// and its tracker, the providers that answer, and the connection levels shown beside them. `ctx.standards` is this.

import type { Principal } from '../../broker/policy/principal.js'
import { parseStandardCode, satisfiesCode } from '../../broker/policy/standard-code.js'
import type { ProviderOutcomes } from '../../integrations/strikes.js'
import type { UseBudgets, UseRouter } from '../../broker/use-contracts.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { NameLookupEnding } from '../diagnostics/name-lookup-hook.js'
import { createCallTracker, type CallTracker } from './call-tracker.js'
import { createConnectionLevels, type ConnectionLevels } from './connection-levels.js'
import { liveRegistry, type LiveRegistry } from './live-registry.js'
import { createStandardRouter, type CodeProvider, type ProviderTable, type StandardRouter } from './standard-router.js'
import type { AskConfirmEachCall, AskSpentSite } from './router-types.js'

/** The provider whose turn a stand-in takes: its id, or a choice among the providers the person's order holds for the code (the last that serves a namespace, say); none chosen leaves it unasked. */
export type InPlaceOf = string | ((rows: readonly CodeProvider[]) => CodeProvider | undefined)

/** A test build's stand-in for a provider, and the provider whose turn in the person's order it takes. */
export interface StandIn {
  readonly provider: CodeProvider
  readonly inPlaceOf: InPlaceOf
}

/** The providers that answer, and the person's order among them. */
export interface ProviderBook extends ProviderTable {
  /**
   * Adds a provider; `core` is for the browser's own, which alone answer a coreAnswered code. `inPlaceOf` is for a test build's stand-in for a node or for names, and names the provider whose turn it takes (`InPlaceOf`): the
   * router asks it at that provider's turn in the person's order (`ProviderTable.walkFor`) and counts it when it checks whether anything answers a code, and it is in no table anyone else reads.
   * Throws on a second provider with the same id, on a code that is a profile (a provider answers the module's code), and on a key of a namespace
   * module that has no leading dot (`.eth`), which the router would never match.
   */
  add (provider: CodeProvider, options?: { readonly core?: boolean, readonly inPlaceOf?: InPlaceOf }): void
  remove (id: string): boolean
  /** Puts the providers named by `ids` first, in that order (a repeated id counts once), for one module code, never a profile; the others follow as they were added. */
  order (code: string, ids: readonly string[]): void
  /** The providers added for a module code, in the order `order` gave them, whatever table is in charge of `providersFor`. */
  held (code: string): readonly CodeProvider[]
  /** The providers added with `inPlaceOf` for a module code, with the provider each names; the router sees them only through `walkFor`. */
  standInsFor (code: string): readonly StandIn[]
  walkFor (code: string, caller?: Principal): readonly CodeProvider[]
  /** Puts `table` in charge of `providersFor`, for the router and for everyone who asks who would answer; `undefined` gives it back to the order kept here. */
  govern (table: ProviderTable | undefined): void
  /**
   * Says that whoever adds and removes the providers of `codes` has a pass of its own that `pending` hands back while it is on its way, and undefined when none is: `settling` is that promise
   * for a call of one of the codes. Returns the removal.
   */
  settlesWith (codes: readonly string[], pending: (code: string) => Promise<void> | undefined): () => void
  settling (code: string): Promise<void> | undefined
}

/** Which source answered a site's last call of a group, for the Uses page. It is the person's to read and never a page's: a call's answer does not carry it. */
export interface ServedNotes {
  note (origin: string, code: string, group: string, name: string): void
  of (origin: string, code: string, group: string): string | undefined
}

/** The most sites remembered at once, and the longest name kept. */
export const MAX_SERVED_ORIGINS = 256
const MAX_SERVED_NAME = 120

export function createServedNotes (): ServedNotes {
  const held = new Map<string, Map<string, string>>()
  return {
    note (origin, code, group, name) {
      const own = held.get(origin) ?? new Map<string, string>()
      // Re-inserted last: the site that asked most recently is the one kept longest.
      held.delete(origin)
      held.set(origin, own)
      if (held.size > MAX_SERVED_ORIGINS) held.delete(held.keys().next().value as string)
      own.set(`${code}\n${group}`, name.slice(0, MAX_SERVED_NAME))
    },
    of: (origin, code, group) => held.get(origin)?.get(`${code}\n${group}`)
  }
}

export interface StandardsService {
  /** The installing side belongs to the integrations installer; everyone else reads `view`. */
  readonly registry: LiveRegistry
  readonly view: StandardRegistryView
  readonly router: StandardRouter
  /** What the broker is given: a router that cannot make an internal call. */
  readonly useRouter: UseRouter
  readonly tracker: CallTracker
  readonly connectionLevels: ConnectionLevels
  readonly providers: ProviderBook
  readonly served: ServedNotes
  /** Tells `outcomes` which provider answered each call and which missed its deadline. The router asks at each call; none until this is called. */
  observe (outcomes: ProviderOutcomes | undefined): void
  /** Where the router finds the daily budgets of metered groups, asked at each call; a metered call is `unavailable` until it answers. */
  budgetsFrom (source: (() => UseBudgets | undefined) | undefined): void
  /** Where the router puts a site's metered call that was refused for a figure the site has spent, asked at each call; until this is called such a call is refused at once. */
  askSpentFrom (source: (() => AskSpentSite | undefined) | undefined): void
  /** Where the router puts a call of a function a group marks `confirmEachCall` to the person, asked at each call; until this is called such a call is refused `unavailable`. */
  confirmEachCallFrom (source: (() => AskConfirmEachCall | undefined) | undefined): void
  /** Tells the router which parties' chains follow no offchain lookup (`StandardRouterOptions.followsNoOffchain`). The router asks at each call; until this is called, none does. */
  followNoOffchain (judge: ((party: string) => boolean) | undefined): void
  /** Tells the router where to note how each lookup of a name ended (`StandardRouterOptions.noteLookup`). The router asks at each call; until this is called, none is counted. */
  countLookups (note: ((ending: NameLookupEnding) => void) | undefined): void
}

export interface StandardsServiceOptions {
  /** Defaults to the process's one live registry, which throws on an official module that differs from its pin. */
  readonly registry?: LiveRegistry
  readonly now?: () => number
}

const NAMESPACE_KEY = /^\.[^.\s]+$/

function createProviderBook (registry: StandardRegistryView): ProviderBook {
  const ordinary: CodeProvider[] = []
  const core: CodeProvider[] = []
  const standIns: StandIn[] = []
  const orders = new Map<string, readonly string[]>()
  let governing: ProviderTable | undefined
  const passes = new Set<{ readonly codes: readonly string[], readonly pending: (code: string) => Promise<void> | undefined }>()
  const serving = (list: readonly CodeProvider[], code: string): readonly CodeProvider[] => list.filter((provider) => provider.codes.includes(code))
  const held = (code: string): readonly CodeProvider[] => {
    const added = serving(ordinary, code)
    const ids = orders.get(code) ?? []
    const first = ids.flatMap((id) => added.filter((provider) => provider.id === id))
    return [...first, ...added.filter((provider) => !ids.includes(provider.id))]
  }
  const rowsAt = (code: string, caller?: Principal): readonly CodeProvider[] => governing === undefined ? held(code) : governing.providersFor(code, caller)
  /** `provider` of the newer `own` code, listed and asked for `code`. */
  const servingAs = (provider: CodeProvider, own: string, code: string): CodeProvider => {
    const { groups, ...rest } = provider
    const narrowed = groups !== undefined && Object.hasOwn(groups, own) ? { groups: { [code]: groups[own] as readonly string[] } } : {}
    return { ...rest, ...narrowed, codes: [code], call: async (_code, fn, args, context) => await provider.call(own, fn, args, context) }
  }
  /** The providers of `code`, then those of each newer installed MINOR, which serve it too. */
  const rowsOf = (code: string, caller?: Principal): readonly CodeProvider[] => {
    const rows = rowsAt(code, caller)
    const newer = registry.list().map((module) => module.code).filter((own) => own !== code && satisfiesCode(own, code))
    if (newer.length === 0) return rows
    const seen = new Set(rows.map((provider) => provider.id))
    return [...rows, ...newer.flatMap((own) => rowsAt(own, caller).filter((provider) => !seen.has(provider.id) && seen.add(provider.id)).map((provider) => servingAs(provider, own, code)))]
  }
  const standInsFor = (code: string): readonly StandIn[] => standIns.filter(({ provider }) => provider.codes.includes(code))
  return {
    add (provider, options = {}) {
      if (typeof provider.id !== 'string' || provider.id.length === 0) throw new Error('a provider needs an id')
      if (!Array.isArray(provider.codes)) throw new Error(`provider ${provider.id} needs the list of codes it answers`)
      if ([...ordinary, ...core, ...standIns.map((standIn) => standIn.provider)].some((held) => held.id === provider.id)) throw new Error(`provider ${provider.id} is already added`)
      for (const code of provider.codes) {
        if (parseStandardCode(code)?.profile !== undefined) throw new Error(`provider ${provider.id} lists ${code}, a profile: list the module's code`)
        if (registry.lookup(code)?.keyedBy?.kind === 'namespace' && provider.keys?.some((key) => !NAMESPACE_KEY.test(key))) {
          throw new Error(`provider ${provider.id} serves ${code} by namespace: each key is a dot and a label, such as .eth`)
        }
      }
      if (options.inPlaceOf === undefined) (options.core === true ? core : ordinary).push(provider)
      else standIns.push({ provider, inPlaceOf: options.inPlaceOf })
    },
    remove (id) {
      for (const list of [ordinary, core]) {
        const at = list.findIndex((provider) => provider.id === id)
        if (at !== -1) {
          list.splice(at, 1)
          return true
        }
      }
      const standIn = standIns.findIndex((each) => each.provider.id === id)
      if (standIn === -1) return false
      standIns.splice(standIn, 1)
      return true
    },
    order (code, ids) {
      if (parseStandardCode(code)?.profile !== undefined) throw new Error(`${code} is a profile: order the module's code`)
      orders.set(code, [...new Set(ids)])
    },
    held,
    govern (table) {
      governing = table
    },
    settlesWith (codes, pending) {
      const pass = { codes, pending }
      passes.add(pass)
      return () => { passes.delete(pass) }
    },
    settling (code) {
      const waits = [...passes].filter((pass) => pass.codes.includes(code)).flatMap((pass) => pass.pending(code) ?? [])
      return waits.length === 0 ? undefined : Promise.allSettled(waits).then(() => {})
    },
    providersFor: rowsOf,
    coreFor: (code) => serving(core, code),
    standInsFor,
    // A stand-in is asked at the turn of the provider it names, with that provider behind it; with no row at all there is no order to keep, so the stand-ins alone.
    walkFor (code, caller) {
      const rows = rowsOf(code, caller)
      const mine = standInsFor(code)
      if (mine.length === 0) return rows
      if (rows.length === 0) return mine.map(({ provider }) => provider)
      const before = new Map<CodeProvider, CodeProvider[]>()
      for (const { provider, inPlaceOf } of mine) {
        const row = typeof inPlaceOf === 'string' ? rows.find((each) => each.id === inPlaceOf) : inPlaceOf(rows)
        if (row !== undefined) before.set(row, [...(before.get(row) ?? []), provider])
      }
      return rows.flatMap((row) => {
        const here = before.get(row) ?? []
        before.delete(row)
        return [...here, row]
      })
    }
  }
}

export function createStandardsService ({ registry = liveRegistry(), now = Date.now }: StandardsServiceOptions = {}): StandardsService {
  const tracker = createCallTracker({ now })
  const providers = createProviderBook(registry.view)
  let watching: ProviderOutcomes | undefined
  let budgets: (() => UseBudgets | undefined) | undefined
  let spentAsker: (() => AskSpentSite | undefined) | undefined
  let confirmer: (() => AskConfirmEachCall | undefined) | undefined
  let noOffchain: ((party: string) => boolean) | undefined
  let lookupNote: ((ending: NameLookupEnding) => void) | undefined
  const router = createStandardRouter({ registry: registry.view, providers, now, tracker, outcomes: () => watching, budgets: () => budgets?.(), askSpent: () => spentAsker?.(), confirmEach: () => confirmer?.(), followsNoOffchain: () => noOffchain, noteLookup: () => lookupNote, say: (line) => { console.warn(line) } })
  return {
    registry,
    view: registry.view,
    router,
    // What a page's request is told is being decided: the settlement of the providers of the module code the registry defines, which none is for any other.
    useRouter: { ...router.forBroker, settling: (code) => { const module = registry.view.lookup(code); return module === null ? undefined : providers.settling(module.code) } },
    tracker,
    connectionLevels: createConnectionLevels(),
    providers,
    served: createServedNotes(),
    observe: (outcomes) => { watching = outcomes },
    budgetsFrom: (source) => { budgets = source },
    askSpentFrom: (source) => { spentAsker = source },
    confirmEachCallFrom: (source) => { confirmer = source },
    followNoOffchain: (judge) => { noOffchain = judge },
    countLookups: (note) => { lookupNote = note }
  }
}
