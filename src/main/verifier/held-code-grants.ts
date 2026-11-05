// The code grants (`orivon.use`) a site is asked about again when it loads from a server Orivon cannot check: the groups it was allowed
// at a broad risk (the one risk table, `../../standards/risk-table.ts`) while its files were checked. A group allowed on a page that
// was already unchecked is not asked about again over the transport it was given under or a stronger one, because the person saw it then;
// over a weaker transport, over an Ethereum node that chooses the content itself, and with no record of the page it was given on, it is, which is the safe side.
// The same rows are asked about at their use: a page whose document came over plain HTTP is asked before it gets a handle to a group given under a
// checked load, whatever mount the site holds by then (`./unchecked-source.ts`). A yes records the group as given under plain HTTP, which this reads
// back as seen over every transport but a node's; a no takes it back.
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { HeldTransport } from '../../protocols/resolution/walk.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { isBroadRisk } from '../../standards/risk-table.js'
import type { HeldRow } from '../consent/unchecked-source-prompt.js'

/** The grants of one kind that a hold covers. The hold is built from a list of these, so a later kind of grant adds one and nothing else. */
export interface HeldGrantSource {
  /** What `origin` holds of this kind that a load over `transport` asks about. Synchronous, since the stamp on every request of the site asks. */
  readonly held: (origin: string, transport: HeldTransport) => readonly HeldRow[]
  /** Takes back the grant the row `key` stands for, as the person switched it off. */
  readonly revoke: (origin: string, key: string) => void | Promise<void>
  /** Keeps the grant the row `key` stands for as given under plain HTTP, since the person let a page that came that way use it. */
  readonly seen: (origin: string, key: string) => void
  /** Told of a site whose grants of this kind changed outside the broker, so a confirmation of a row that ended is not kept for a grant given again. */
  readonly onChange?: (listener: (origin: string) => void) => () => void
}

const keyOf = (code: string, group: string): string => `use:${code}:${group}`

/** The code and the group a row key of a code grant names, or undefined for the key of another kind of grant. */
function parseKey (key: string): { readonly code: string, readonly group: string } | undefined {
  const [kind, code, group, ...more] = key.split(':')
  return kind === 'use' && code !== undefined && group !== undefined && more.length === 0 ? { code, group } : undefined
}

/** Whether the row `key` is a group of one of `codes` that a request narrowed to `groups` (all of them when it did not) gets a handle to. */
export function usedBy (codes: readonly string[], groups: readonly string[] | undefined): (key: string) => boolean {
  return (key) => {
    const named = parseKey(key)
    return named !== undefined && codes.includes(named.code) && (groups === undefined || groups.includes(named.group))
  }
}

/** `usedBy`, leaving out the groups `except` names: what the person allowed a moment ago, in the tab that asks. */
export function usedByExcept (codes: readonly string[], groups: readonly string[] | undefined, except: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>): (key: string) => boolean {
  const used = usedBy(codes, groups)
  return (key) => {
    const named = parseKey(key)
    return used(key) && !except.some((row) => row.code === named?.code && row.groups.includes(named.group))
  }
}

/** The code a row key of a code grant names. */
export const codeOfKey = (key: string): string | undefined => parseKey(key)?.code

/** The person saw a page that was already unchecked over this transport or a weaker one, so a load over `transport` has nothing new to say. No grant records a node's choice, so none has seen `node`. */
export const seenUnchecked = (given: GivenUnder | undefined, transport: HeldTransport): boolean =>
  transport !== 'node' && (given === 'unchecked-http' || (given === 'unchecked-https' && transport === 'https'))

export interface HeldCodeGrantDeps {
  readonly use: Pick<BrokerUseMethods, 'granted' | 'hasGrantsSync' | 'revoke' | 'confirmGivenUnder'>
  readonly view: Pick<StandardRegistryView, 'describe'>
  /** The icon the row of `code` wears; the same as its question's. */
  readonly iconOf: (code: string) => string
  /** Told of each group taken back, so a mark can be left for the code's other keepers (the wallet's, which must not connect the site again by itself). */
  readonly onRevoked?: (origin: string, code: string, group: string) => void
}

export function heldCodeGrants ({ use, view, iconOf, onRevoked }: HeldCodeGrantDeps): HeldGrantSource {
  return {
    held (origin, transport) {
      if (!use.hasGrantsSync(origin)) return []
      return use.granted(origin).flatMap((grant): HeldRow[] => {
        if (seenUnchecked(grant.givenUnder, transport)) return []
        const group = view.describe(grant.code)?.groups.find((candidate) => candidate.id === grant.group)
        return group !== undefined && isBroadRisk(group.risk) ? [{ key: keyOf(grant.code, grant.group), words: group.words, detail: grant.code, risk: group.risk, icon: iconOf(grant.code) }] : []
      })
    },
    revoke (origin, key) {
      for (const grant of use.granted(origin)) if (keyOf(grant.code, grant.group) === key) { use.revoke(origin, grant.code, grant.group); onRevoked?.(origin, grant.code, grant.group) }
    },
    seen (origin, key) {
      const named = parseKey(key)
      if (named !== undefined) use.confirmGivenUnder(origin, named.code, named.group, 'unchecked-http')
    }
  }
}
