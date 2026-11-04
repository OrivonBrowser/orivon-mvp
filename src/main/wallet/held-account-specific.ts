// The Account (specific) grants a site holds, as the kind of held grant a load from a server Orivon cannot check asks about again. Each is read at the
// risk the one table gives it (`BROAD_RISK`), never at the level its question was shown at: a softened question is still a broad grant.
import { BROAD_RISK } from '../../standards/risk-table.js'
import { seenUnchecked } from '../verifier/held-code-grants.js'
import type { HeldGrantSource } from '../verifier/held-code-grants.js'
import { ACCOUNT_SPECIFIC_TAG } from '../consent/account-specific-words.js'
import type { AccountSpecificGrants } from './account-specific-grant.js'

const keyOf = (principal: string): string => `account-specific:${principal}`

export function heldAccountSpecific (grants: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke'>, onChange?: HeldGrantSource['onChange']): HeldGrantSource {
  return {
    ...(onChange === undefined ? {} : { onChange }),
    held: (origin, transport) => grants.ofOrigin(origin)
      .filter((grant) => !seenUnchecked(grant.givenUnder, transport))
      .map((grant) => ({ key: keyOf(grant.principal), words: `Use ${grant.account.label} for its own coin`, detail: ACCOUNT_SPECIFIC_TAG, risk: BROAD_RISK, icon: 'code-network' })),
    revoke: (origin, key) => {
      for (const grant of grants.ofOrigin(origin)) if (keyOf(grant.principal) === key) grants.revoke(grant.principal, origin)
    }
  }
}
