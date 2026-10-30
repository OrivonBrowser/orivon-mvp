import { describe, expect, it } from 'vitest'
import { createTeardown } from '../assemble-teardown.js'
import { CodeGrantLedger } from '../grants/code-grant-ledger.js'
import { createGrantsChangeEmitter } from '../grants/grant-events.js'
import { GrantLedger } from '../grants/grant-ledger.js'
import { PickedPathLedger } from '../grants/picked-path-ledger.js'
import { HandleTable } from '../handles/handles.js'
import { integrationPrincipal } from '../policy/principal.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'bisq-wallet') ?? ''

function build () {
  const codeGrants = new CodeGrantLedger({ now: () => 1 })
  const grantsChanged = createGrantsChangeEmitter()
  const teardown = createTeardown({
    canonical: (origin) => origin,
    ledger: new GrantLedger(),
    handleTable: new HandleTable(),
    pickedPaths: new PickedPathLedger(),
    embed: { forgetScript: () => {} },
    grantsChanged,
    grants: async () => [],
    pickedPathsFor: async () => [],
    forgetPinnedManifest: () => {},
    codeGrants
  })
  return { codeGrants, teardown }
}

describe('Teardown and code grants', () => {
  it('forgetOrigin clears the site code grants and leaves its integration', async () => {
    const { codeGrants, teardown } = build()
    codeGrants.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    codeGrants.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'remembered' })
    await teardown.forgetOrigin(SITE)
    expect(codeGrants.granted(SITE)).toEqual([])
    expect(codeGrants.has(INTEGRATION, 'BTC_0_1', 'read')).toBe(true)
  })

  it('dropOrigin closes handles and leaves every code grant, so a route change does not end a visit', async () => {
    const { codeGrants, teardown } = build()
    codeGrants.grant(SITE, 'BTC_0_1', ['read'], { duration: 'this-time' })
    codeGrants.declineFor(SITE, 'NAMES_0_1')
    await teardown.dropOrigin(SITE)
    expect(codeGrants.has(SITE, 'BTC_0_1', 'read')).toBe(true)
    expect(codeGrants.isDeclined(SITE, 'NAMES_0_1')).toBe(true)
  })

  it('forgetCodeGrants removes every code grant of the site, remembered ones too, and leaves its integration', async () => {
    const { codeGrants, teardown } = build()
    codeGrants.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    codeGrants.grant(SITE, 'BTC_0_1', ['read'], { duration: 'this-time' })
    codeGrants.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'remembered' })
    await teardown.forgetCodeGrants(SITE)
    expect(codeGrants.granted(SITE)).toEqual([])
    expect(codeGrants.has(INTEGRATION, 'BTC_0_1', 'read')).toBe(true)
  })

  it('forgetAllSiteCodeGrants removes the code grants of every site and leaves every integration', async () => {
    const { codeGrants, teardown } = build()
    codeGrants.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    codeGrants.grant('https://other.eth', 'BTC_0_1', ['read'], { duration: 'this-time' })
    codeGrants.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'remembered' })
    await teardown.forgetAllSiteCodeGrants()
    expect(codeGrants.granted(SITE)).toEqual([])
    expect(codeGrants.granted('https://other.eth')).toEqual([])
    expect(codeGrants.has(INTEGRATION, 'BTC_0_1', 'read')).toBe(true)
  })

  it('endVisit ends Only this time and Not now, and keeps a remembered grant and the integration', async () => {
    const { codeGrants, teardown } = build()
    codeGrants.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    codeGrants.grant(SITE, 'BTC_0_1', ['read'], { duration: 'this-time' })
    codeGrants.declineFor(SITE, 'NAMES_0_1')
    codeGrants.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'this-time' })
    await teardown.endVisit(SITE)
    expect(codeGrants.granted(SITE).map((row) => row.code)).toEqual(['WEB3_SCORE_0_1'])
    expect(codeGrants.isDeclined(SITE, 'NAMES_0_1')).toBe(false)
    expect(codeGrants.has(INTEGRATION, 'BTC_0_1', 'read')).toBe(true)
  })
})
