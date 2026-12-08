// What Delete does to the lasting addresses (IPNS keys) a site and its integrations made in the IPFS node: every key in every scope the principal can make
// one in is deleted, and the principal leaves the record of who made one (`keyed-principals.ts`) only once none remains. A node that cannot be asked
// keeps the keys and writes the debt down, and the next time the node runs it is paid. The counts and log lines are fixed words (`forgotten-stats.ts`).
// Durable: no Electron.
import type { IpfsForgetOp } from '../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../route/site-partition.js'
import type { Profile } from '../route/site-partition.js'
import type { ForgetStats } from './forgotten-stats.js'
import type { KeyedPrincipals } from './keyed-principals.js'

/** How long the node is given for each ask. */
const CALL_DEADLINE_MS = 30_000
/** How long it is given to list keys for a count the question shows, which must not hold the question up. */
const COUNT_DEADLINE_MS = 4_000
/** How long the browser is left alone after launch before a node nobody asked for is started to pay what a Delete owed. */
export const KEY_DEBT_DELAY_MS = 20_000
/** The scopes a principal can make a key in: the shared one, then each profile's. */
const EVERY_SCOPE: readonly (Profile | undefined)[] = [undefined, ...PROFILES]

/** `gone`: no key of the principal remains and it is out of the record. `not-reachable`: the node could not be asked, so the keys stay and are owed. `failed`: the node refused, or the record could not be kept. */
export type KeysOutcome = 'gone' | 'not-reachable' | 'failed'

export interface KeyForgetDeps {
  readonly keyed: () => KeyedPrincipals
  readonly publish: (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number) => Promise<HostReplies['ipfs-publish']>
  readonly stats: ForgetStats
  /** Whether the node runs now: a count is read only then, since asking would start it. */
  readonly ready: () => boolean
  /** Called after keys were deleted, so what keeps the node running can look again at what it still publishes. */
  readonly changed?: () => void
}

export interface KeyForget {
  /** The principals of the site at `origin` that made a lasting address, but those in `spare`. Empty while the record cannot be used (`blocked`). */
  readonly principalsOf: (origin: string, spare?: readonly string[]) => string[]
  /** Whether the record of who made a lasting address cannot be used: no principal can then be told to have none. */
  readonly blocked: () => boolean
  /** How many lasting addresses the principals hold, or undefined when the node does not run or cannot say. Never starts the node. */
  readonly count: (principals: readonly string[]) => Promise<number | undefined>
  /** Deletes every lasting address of the principal and, when none remains, takes it out of the record. */
  readonly forget: (principal: string) => Promise<KeysOutcome>
  /** How many principals' addresses are owed for removal. */
  readonly owed: () => number
  /** Pays what Delete owed; asks nothing when nothing is. Never rejects, and two calls at once are one. */
  readonly payDebts: () => Promise<void>
}

type Listed = { readonly keys: readonly string[] } | { readonly kind: 'not-reachable' | 'failed' | 'none' }

export function createKeyForget (deps: KeyForgetDeps): KeyForget {
  /** The labels of the keys the principal has in the scope of a profile, or why they could not be listed. */
  async function list (principal: string, profile: Profile | undefined, deadlineMs: number): Promise<Listed> {
    const reply = await deps.publish(principal, profile, { op: 'keys' }, deadlineMs)
    if (reply.ok) return reply.published.op === 'keys' ? { keys: reply.published.keys.map(({ label }) => label) } : { kind: 'failed' }
    // The host refuses only a scope name it would never keep a key in: nothing is held there.
    if (reply.failure === 'refused') return { kind: 'none' }
    return { kind: reply.failure === 'unavailable' ? 'not-reachable' : 'failed' }
  }

  /** Deletes the keys of the principal in the scope of a profile. */
  async function empty (principal: string, profile: Profile | undefined): Promise<KeysOutcome> {
    // The names the site keeps put again are the host's own book and need no node to be let go of, so they go first: a node that cannot be asked keeps none for a deleted site.
    const names = await deps.publish(principal, profile, { op: 'name-forget' }, CALL_DEADLINE_MS)
    if (!names.ok && names.failure !== 'refused' && names.failure !== 'not-found') return names.failure === 'unavailable' ? 'not-reachable' : 'failed'
    const listed = await list(principal, profile, CALL_DEADLINE_MS)
    if ('kind' in listed) return listed.kind === 'none' ? 'gone' : listed.kind
    let outcome: KeysOutcome = 'gone'
    for (const label of listed.keys) {
      const reply = await deps.publish(principal, profile, { op: 'key-delete', label }, CALL_DEADLINE_MS)
      if (reply.ok || reply.failure === 'not-found') continue
      if (reply.failure === 'unavailable') return 'not-reachable'
      outcome = 'failed'
    }
    return outcome
  }

  /** Every scope, for one principal, without saying anything of it: the node is the same for all of them, so one it cannot be asked about ends the walk. */
  async function attempt (principal: string): Promise<KeysOutcome> {
    const keyed = deps.keyed()
    if (keyed.blocked()) return 'failed'
    let outcome: KeysOutcome = 'gone'
    try {
      for (const profile of EVERY_SCOPE) {
        const scope = await empty(principal, profile)
        if (scope === 'not-reachable') { outcome = 'not-reachable'; break }
        if (scope === 'failed') outcome = 'failed'
      }
    } catch {
      outcome = 'not-reachable'
    }
    if (outcome === 'gone') return keyed.drop(principal) ? 'gone' : 'failed'
    if (outcome === 'not-reachable') return keyed.owe(principal) ? 'not-reachable' : 'failed'
    return outcome
  }

  const said = (outcome: KeysOutcome): void => {
    deps.stats.note(outcome === 'gone' ? 'dropped' : outcome)
  }

  let paying: Promise<void> | undefined

  return {
    principalsOf: (origin, spare = []) => deps.keyed().principalsOf(origin).filter((principal) => !spare.includes(principal)),
    blocked: () => deps.keyed().blocked(),

    async count (principals) {
      if (principals.length === 0) return 0
      if (!deps.ready()) return undefined
      try {
        const listed = await Promise.all(principals.flatMap((principal) => EVERY_SCOPE.map(async (profile) => await list(principal, profile, COUNT_DEADLINE_MS))))
        let total = 0
        for (const each of listed) {
          if ('kind' in each) {
            if (each.kind === 'none') continue
            return undefined
          }
          total += each.keys.length
        }
        return total
      } catch {
        return undefined
      }
    },

    async forget (principal) {
      if (!deps.keyed().has(principal)) return 'gone'
      const outcome = await attempt(principal)
      said(outcome)
      deps.changed?.()
      return outcome
    },

    owed: () => deps.keyed().owed().length,

    async payDebts () {
      if (paying !== undefined) return await paying
      if (deps.keyed().owed().length === 0) return
      paying = (async () => {
        for (const principal of deps.keyed().owed()) {
          const outcome = await attempt(principal)
          // A node that still cannot be asked is not counted again: the Delete that wrote the debt did.
          if (outcome !== 'not-reachable') said(outcome)
        }
        deps.changed?.()
      })().catch(() => {}).finally(() => { paying = undefined })
      return await paying
    }
  }
}

/** The node, as far as paying a debt needs it. */
export interface DebtNode {
  readonly ready: () => boolean
  /** Starts the node if it is not running; rejects when it must not run. */
  readonly ensure: () => Promise<unknown>
  readonly onChange: (listener: () => void) => () => void
}

/**
 * Pays the keys a Delete owed whenever the node becomes ready. When some are owed at launch the node is started once, `delayMs` after it (the browser is left
 * alone first), since nothing else would ever run it for them; a node that must not run stays off and the debt stays written down.
 */
export function payKeyDebtsWhenReady (node: DebtNode, keys: KeyForget, delayMs = KEY_DEBT_DELAY_MS): void {
  node.onChange(() => {
    if (node.ready() && keys.owed() > 0) keys.payDebts().catch(() => {})
  })
  if (keys.owed() === 0) return
  setTimeout(() => {
    if (keys.owed() === 0) return
    node.ensure().then(async () => { await keys.payDebts() }).catch(() => {})
  }, delayMs).unref()
}
