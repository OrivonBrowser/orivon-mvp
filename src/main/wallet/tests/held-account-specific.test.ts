import { describe, expect, it, vi } from 'vitest'
import { BROAD_RISK } from '../../../standards/risk-table.js'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import type { AccountSpecificGrant } from '../account-specific-grant.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { HeldRow } from '../../consent/unchecked-source-prompt.js'
import type { UncheckedSource, UseAnswer } from '../../verifier/unchecked-source.js'
import { confirmAccountUse, heldAccountSpecific } from '../held-account-specific.js'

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

describe('the Account (specific) grant a page that came over plain HTTP uses', () => {
  it('is kept as given under plain HTTP when the person lets it stand, with its duration and account as they were, and then is not held over either transport', () => {
    const grants = createAccountSpecificGrants(null, { now: () => 1000 })
    grants.grant(grant({ duration: 'this-time' }))
    const held = heldAccountSpecific(grants)
    held.seen(SITE, `account-specific:${TOKEN}`)
    expect(grants.ofOrigin(SITE)).toEqual([grant({ duration: 'this-time', givenUnder: 'unchecked-http', givenAt: 1000 })])
    expect(held.held(SITE, 'http')).toEqual([])
    expect(held.held(SITE, 'https')).toEqual([])
    expect(held.held(SITE, 'node'), 'a node that chooses the content has not been seen').toHaveLength(1)
  })

  it('is left alone when the key names another grant', () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grant())
    heldAccountSpecific(grants).seen(SITE, `account-specific:integration:${SITE}#second`)
    expect(grants.ofOrigin(SITE)[0]?.givenUnder).toBe('checked')
  })
})

describe('the question asked when the integration uses a grant it holds', () => {
  const row: HeldRow = { key: `account-specific:${TOKEN}`, words: 'Use Main account for its own coin', risk: BROAD_RISK, icon: 'code-network' }
  const caller = {} as DialogCaller
  const hold = (held: readonly HeldRow[], answered: UseAnswer) => {
    const askAtUse = vi.fn<UncheckedSource['askAtUse']>(async () => answered)
    const heldAtUse = vi.fn<UncheckedSource['heldAtUse']>((_origin, wanted) => held.filter((each) => wanted(each.key)))
    return { askAtUse, heldAtUse, source: () => ({ askAtUse, heldAtUse }) }
  }
  const signal = new AbortController().signal

  it('asks nothing, and does not even build the caller, when the page did not come over plain HTTP or nothing is held', async () => {
    const callerOf = vi.fn(() => caller)
    const none = hold([row], { outcome: 'kept', dropped: [] })
    expect(await confirmAccountUse({ onPlainHttp: () => false, source: none.source })(SITE, TOKEN, 3, callerOf, signal)).toBe(true)
    expect(await confirmAccountUse({ onPlainHttp: () => true, source: hold([], { outcome: 'kept', dropped: [] }).source })(SITE, TOKEN, 3, callerOf, signal)).toBe(true)
    expect(await confirmAccountUse({ onPlainHttp: () => true, source: () => undefined })(SITE, TOKEN, 3, callerOf, signal)).toBe(true)
    expect(callerOf).not.toHaveBeenCalled()
    expect(none.askAtUse).not.toHaveBeenCalled()
  })

  it('asks about this grant alone, in the caller\'s tab, and says whether it stands', async () => {
    const other: HeldRow = { ...row, key: `account-specific:integration:${SITE}#second` }
    const kept = hold([row, other], { outcome: 'kept', dropped: [] })
    const check = confirmAccountUse({ onPlainHttp: (origin, tab) => origin === SITE && tab === 3, source: kept.source })
    expect(await check(SITE, TOKEN, 3, () => caller, signal)).toBe(true)
    const wanted = kept.askAtUse.mock.calls[0]?.[2]
    expect(kept.askAtUse.mock.calls[0]?.[0]).toBe(SITE)
    expect(kept.askAtUse.mock.calls[0]?.[1]).toBe(caller)
    expect(wanted?.(row.key)).toBe(true)
    expect(wanted?.(other.key)).toBe(false)
    expect(await confirmAccountUse({ onPlainHttp: () => true, source: hold([row], { outcome: 'refused', dropped: [row] }).source })(SITE, TOKEN, 3, () => caller, signal)).toBe(false)
  })

  it('rejects closed when the page left while the question was open', async () => {
    const withdrawn = hold([row], { outcome: 'withdrawn', dropped: [] })
    await expect(confirmAccountUse({ onPlainHttp: () => true, source: withdrawn.source })(SITE, TOKEN, 3, () => caller, signal)).rejects.toMatchObject({ code: 'closed' })
  })
})
