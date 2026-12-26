import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { describe, expect, it, vi } from 'vitest'
import { setSiteChoice } from '../../../wallet/address-groups.js'
import type { SiteChoice } from '../../../wallet/address-groups.js'
import { choicesServedBy, accountRemovalOf, forgetServed, sitesServedBy } from '../account-connections.js'

import { PHRASE_B } from './phrases.js'
import { OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const THIRD = 'https://third.example'
const choice = (principal: string, code: string, extra: Partial<SiteChoice> = {}): SiteChoice => ({ principal, code, groupId: 'main', ...extra })

function keep (fixture: WalletFixture, choices: readonly SiteChoice[]): void {
  for (const each of choices) expect(fixture.triage.edit((state) => setSiteChoice(state, each)).ok).toBe(true)
}

const ref = (fixture: WalletFixture, accountId = fixture.accountId): { entryId: string, accountId: string } => ({ entryId: FIXTURE_ACCOUNT_ID, accountId })
const principals = (choices: readonly SiteChoice[]): string[] => choices.map((each) => `${each.principal} ${each.code}`)

describe('the choices an Account serves', () => {
  it('are those that name it, and those that name none while it answers the code first', async () => {
    const fixture = await walletFixture()
    keep(fixture, [
      choice(SITE, 'ETH_0_1'),
      choice(OTHER_SITE, 'ETH_0_1', { accountEntryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId }),
      choice(THIRD, 'BTC_0_1', { accountEntryId: FIXTURE_ACCOUNT_ID, accountId: 'another' })
    ])
    const served = choicesServedBy(await fixture.service.sources(), fixture.triage.state(), ref(fixture))
    expect(principals(served).sort()).toEqual([`${OTHER_SITE} ETH_0_1`, `${SITE} ETH_0_1`])
  })

  it('leaves out a choice that names no account while another Account answers its code first', async () => {
    const fixture = await walletFixture()
    const secondId = fixture.addAccount(PHRASE_B, 'Second')
    keep(fixture, [choice(SITE, 'ETH_0_1')])
    const sources = await fixture.service.sources()
    const secondRef = ref(fixture, secondId)
    expect(principals(choicesServedBy(sources, fixture.triage.state(), secondRef))).toEqual([])
    expect(principals(choicesServedBy(sources, fixture.triage.state(), ref(fixture)))).toEqual([`${SITE} ETH_0_1`])
  })
})

describe('the sites an Account serves by who holds the grant', () => {
  const held = (...sites: string[]) => (code: string): readonly string[] => code === 'ETH_0_1' ? sites : []

  it('counts a site with a grant and no choice, which a plain connection leaves', async () => {
    const fixture = await walletFixture()
    const served = sitesServedBy(await fixture.service.sources(), fixture.triage.state(), ref(fixture), held(SITE))
    expect(served).toEqual([{ principal: SITE, code: 'ETH_0_1' }])
  })

  it('leaves it to the Account that answers the code first, and counts a site once', async () => {
    const fixture = await walletFixture()
    const secondId = fixture.addAccount(PHRASE_B, 'Second')
    keep(fixture, [choice(OTHER_SITE, 'ETH_0_1')])
    const sources = await fixture.service.sources()
    const secondRef = ref(fixture, secondId)
    expect(sitesServedBy(sources, fixture.triage.state(), secondRef, held(SITE, OTHER_SITE))).toEqual([])
    const first = sitesServedBy(sources, fixture.triage.state(), ref(fixture), held(SITE, OTHER_SITE))
    expect(first.map((each) => each.principal).sort()).toEqual([OTHER_SITE, SITE])
  })
})

describe('forgetting what an Account served', () => {
  it('ends the grant of each site, drops its choice and keeps the groups and the counters', async () => {
    const fixture = await walletFixture()
    keep(fixture, [choice(SITE, 'ETH_0_1'), choice(OTHER_SITE, 'BTC_0_1')])
    const before = fixture.triage.state()
    const revoke = vi.fn()

    forgetServed({ triage: fixture.triage, revoke }, [{ principal: SITE, code: 'ETH_0_1' }])

    expect(revoke.mock.calls).toEqual([[SITE, 'ETH_0_1']])
    expect(principals(fixture.triage.state().choices)).toEqual([`${OTHER_SITE} BTC_0_1`])
    expect(fixture.triage.state().groups).toEqual(before.groups)
    expect(fixture.triage.state().next).toEqual(before.next)
  })

  it('never ends the grant of an integration or an extension, but drops its choice', async () => {
    const fixture = await walletFixture()
    const integration = 'integration:https://attila.example#scores'
    keep(fixture, [choice(integration, 'ETH_0_1')])
    const revoke = vi.fn()
    forgetServed({ triage: fixture.triage, revoke }, [{ principal: integration, code: 'ETH_0_1' }])
    expect(revoke).not.toHaveBeenCalled()
    expect(fixture.triage.state().choices).toEqual([])
  })

  it('still drops the choices when a grant cannot be ended, and says which site by its address only', async () => {
    const fixture = await walletFixture()
    keep(fixture, [choice(SITE, 'ETH_0_1')])
    const logged: string[] = []
    forgetServed({ triage: fixture.triage, revoke: () => { throw new Error('the ledger is busy') }, log: (line) => { logged.push(line) } }, [{ principal: SITE, code: 'ETH_0_1' }])
    expect(fixture.triage.state().choices).toEqual([])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(SITE)
  })

  it('does not hand the same index to the next site that connects', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'ETH_0_1')
    const counter = fixture.triage.state().next
    forgetServed({ triage: fixture.triage, revoke: () => {} }, [{ principal: SITE, code: 'ETH_0_1' }])
    expect(fixture.triage.state().next).toEqual(counter)
  })
})

describe('removing an Account', () => {
  it('ends the grant and the choice of each site it served, found while it still lists its accounts', async () => {
    const fixture = await walletFixture()
    keep(fixture, [choice(OTHER_SITE, 'ETH_0_1', { accountEntryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId })])
    const revoke = vi.fn()
    let listed = true
    const service = { sources: async () => { const read = await fixture.service.sources(); return listed ? read : { ...read, accounts: [] } } }
    const end = await accountRemovalOf({ triage: fixture.triage, service, holders: (code) => code === 'ETH_0_1' ? [SITE, OTHER_SITE] : [], revoke }, FIXTURE_ACCOUNT_ID)
    expect(revoke).not.toHaveBeenCalled()
    listed = false
    end()
    expect(revoke.mock.calls.map((call) => call[0]).sort()).toEqual([OTHER_SITE, SITE])
    expect(fixture.triage.state().choices).toEqual([])
  })

  it('still ends the sites whose choice names it when the wallet is not running', async () => {
    const fixture = await walletFixture()
    keep(fixture, [choice(SITE, 'ETH_0_1', { accountEntryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId }), choice(OTHER_SITE, 'ETH_0_1')])
    const revoke = vi.fn()
    const end = await accountRemovalOf({ triage: fixture.triage, holders: () => [SITE, OTHER_SITE], revoke }, FIXTURE_ACCOUNT_ID)
    end()
    expect(revoke.mock.calls).toEqual([[SITE, 'ETH_0_1']])
    expect(principals(fixture.triage.state().choices)).toEqual([`${OTHER_SITE} ETH_0_1`])
  })
})
