// The Account (specific) grants a site holds, as the kind of held grant a load from a server Orivon cannot check asks about again. Each is read at the
// risk the one table gives it (`BROAD_RISK`), never at the level its question was shown at: a softened question is still a broad grant.
import { fail } from '../../broker/errors.js'
import { BROAD_RISK } from '../../standards/risk-table.js'
import { seenUnchecked } from '../verifier/held-code-grants.js'
import type { HeldGrantSource } from '../verifier/held-code-grants.js'
import type { UncheckedSource } from '../verifier/unchecked-source.js'
import { ACCOUNT_SPECIFIC_TAG } from '../consent/account-specific-words.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { AccountSpecificGrants } from './account-specific-grant.js'

const keyOf = (principal: string): string => `account-specific:${principal}`


export function heldAccountSpecific (grants: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke' | 'grant'>, onChange?: HeldGrantSource['onChange']): HeldGrantSource {
  return {
    ...(onChange === undefined ? {} : { onChange }),
    held: (origin, transport) => grants.ofOrigin(origin)
      .filter((grant) => !seenUnchecked(grant.givenUnder, transport))
      .map((grant) => ({ key: keyOf(grant.principal), words: `Use ${grant.account.label} for its own coin`, detail: ACCOUNT_SPECIFIC_TAG, risk: BROAD_RISK, icon: 'code-network' })),
    revoke: (origin, key) => {
      for (const grant of grants.ofOrigin(origin)) if (keyOf(grant.principal) === key) grants.revoke(grant.principal, origin)
    },
    seen: (origin, key) => {
      for (const grant of grants.ofOrigin(origin)) if (keyOf(grant.principal) === key) grants.grant({ ...grant, givenUnder: 'unchecked-http' })
    }
  }
}

export interface AccountUseDeps {
  /** Whether the document the tab shows at `origin`, or one another tab of its session shows there, came over plain HTTP (`../verifier/loaded-under-origin.ts`). */
  readonly onPlainHttp: (origin: string, tab: number | undefined) => boolean
  /** The hold, once the browser has started it. */
  readonly source: () => Pick<UncheckedSource, 'heldAtUse' | 'askAtUse'> | undefined
}

/**
 * The question put when a site's own integration uses the grant it already holds from a page that came over plain HTTP, which anyone on the path can change: the one a
 * load from a server asks, about this grant alone. True when the grant stands (nothing was held, or the person kept it), false when it was taken back; rejects `closed`
 * when the page left. `callerOf` is read only when there is something to ask.
 */
export function confirmAccountUse ({ onPlainHttp, source }: AccountUseDeps): (origin: string, principal: string, tab: number | undefined, callerOf: () => DialogCaller, signal: AbortSignal) => Promise<boolean> {
  return async (origin, principal, tab, callerOf, signal) => {
    const wanted = (key: string): boolean => key === keyOf(principal)
    const hold = source()
    if (hold === undefined || !onPlainHttp(origin, tab) || hold.heldAtUse(origin, wanted).length === 0) return true
    const answer = await hold.askAtUse(origin, callerOf(), wanted, signal)
    if (answer.outcome === 'withdrawn') throw fail('closed', 'the question was withdrawn')
    return answer.outcome === 'kept'
  }
}
