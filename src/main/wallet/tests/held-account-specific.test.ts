import { describe, expect, it } from 'vitest'
import { BROAD_RISK } from '../../../standards/risk-table.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import type { AccountSpecificGrant } from '../account-specific-grant.js'
import { heldAccountSpecific } from '../held-account-specific.js'

const SITE = 'https://token-site.eth'
const OTHER = 'https://other-site.eth'
const TOKEN = `integration:${SITE}#token`
const grant = (extra: Partial<AccountSpecificGrant> = {}): AccountSpecificGrant =>
  ({ principal: TOKEN, origin: SITE, declarationHash: 'a'.repeat(64), account: { entryId: 'builtin:orivon-mnemonic', accountId: 'main', label: 'Main account' }, duration: 'remembered', givenUnder: 'checked', ...extra })

describe('the Account (specific) grants a load from a server that cannot be checked asks about again', () => {
  it('reads each grant of the site at the broad risk of the one table', () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grant())
    grants.grant(grant({ principal: `integration:${OTHER}#token`, origin: OTHER }))
    const rows = heldAccountSpecific(grants).held(SITE, 'https')
    expect(rows).toEqual([{ key: `account-specific:${TOKEN}`, words: 'Use Main account for its own coin', detail: 'Account (specific)', risk: BROAD_RISK, icon: 'code-network' }])
  })

  it('leaves out a grant the person gave while the page was already unchecked, over that transport or a stronger one', () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grant({ givenUnder: 'unchecked-https' }))
    expect(heldAccountSpecific(grants).held(SITE, 'https')).toEqual([])
    expect(heldAccountSpecific(grants).held(SITE, 'http')).toHaveLength(1)
  })

  it('asks about a grant that records no load, which is the safe side', () => {
    const grants = createAccountSpecificGrants(null)
    const { givenUnder: _given, ...bare } = grant()
    grants.grant(bare)
    expect(heldAccountSpecific(grants).held(SITE, 'https')).toHaveLength(1)
  })

  it('takes the grant back when its row is switched off, and no other', () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grant())
    grants.grant(grant({ principal: `integration:${SITE}#second` }))
    heldAccountSpecific(grants).revoke(SITE, `account-specific:${TOKEN}`)
    expect(grants.ofOrigin(SITE).map((each) => each.principal)).toEqual([`integration:${SITE}#second`])
  })
})
