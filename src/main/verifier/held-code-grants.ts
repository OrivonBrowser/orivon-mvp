// The code grants (`orivon.use`) a site is asked about again when it loads from a server Orivon cannot check: the groups it was allowed
// at a broad risk (the one risk table, `../../standards/risk-table.ts`) while its files were checked. A group allowed on a page that
// was already unchecked is not asked about again, because the person saw it then; one with no record of that is, which is the safe side.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { isBroadRisk } from '../../standards/risk-table.js'
import type { HeldRow } from '../consent/unchecked-source-prompt.js'

/** The grants of one kind that a hold covers. The hold is built from a list of these, so a later kind of grant adds one and nothing else. */
export interface HeldGrantSource {
  /** What `origin` holds of this kind. Synchronous, since the stamp on every request of the site asks. */
  readonly held: (origin: string) => readonly HeldRow[]
  /** Takes back the grant the row `key` stands for, as the person switched it off. */
  readonly revoke: (origin: string, key: string) => void | Promise<void>
}

const keyOf = (code: string, group: string): string => `use:${code}:${group}`

export interface HeldCodeGrantDeps {
  readonly use: Pick<BrokerUseMethods, 'granted' | 'hasGrantsSync' | 'revoke'>
  readonly view: Pick<StandardRegistryView, 'describe'>
  /** The icon the row of `code` wears; the same as its question's. */
  readonly iconOf: (code: string) => string
}

export function heldCodeGrants ({ use, view, iconOf }: HeldCodeGrantDeps): HeldGrantSource {
  return {
    held (origin) {
      if (!use.hasGrantsSync(origin)) return []
      return use.granted(origin).flatMap((grant): HeldRow[] => {
        if (grant.givenUnder === 'unchecked') return []
        const group = view.describe(grant.code)?.groups.find((candidate) => candidate.id === grant.group)
        return group !== undefined && isBroadRisk(group.risk) ? [{ key: keyOf(grant.code, grant.group), words: group.words, detail: grant.code, risk: group.risk, icon: iconOf(grant.code) }] : []
      })
    },
    revoke (origin, key) {
      for (const grant of use.granted(origin)) if (keyOf(grant.code, grant.group) === key) use.revoke(origin, grant.code, grant.group)
    }
  }
}
