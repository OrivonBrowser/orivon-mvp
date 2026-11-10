// The broker tells a Web3site from an ordinary website by the manifest in its grant ledger, as the rest of the broker does: the page reader's group is
// offered to the one and read as an unknown code by the other.

import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../../standards/official/index.js'
import { createBroker } from '../index.js'
import { baseDeps } from './index.test-helpers.js'

const FETCH = 'WEB_FETCH_0_1'
const WEB3SITE = 'https://reader.eth'
const WEBSITE = 'https://plain.example'

function broker () {
  return createBroker(baseDeps({ standards: createOfficialRegistry() }))
}

describe('the page reader reaches a site only when the broker holds its manifest', () => {
  it('reads the code as unknown for a website nobody registered', () => {
    expect(broker().use.plan(WEBSITE, [FETCH]).codes[0]).toEqual({ code: FETCH, known: false, groups: [], declined: false })
  })

  it('offers its one group to a site once its manifest is registered, and to no other site', () => {
    const b = broker()
    expect(b.use.plan(WEB3SITE, [FETCH]).codes[0]?.known).toBe(false)
    b.registerApp(WEB3SITE, { orivonApiVersion: 0, id: 'org.orivon.test', name: 'Reader', version: '1.0.0', entry: '/index.html', capabilities: {} })
    expect(b.use.plan(WEB3SITE, [FETCH]).codes[0]?.groups.map((group) => group.id)).toEqual(['read'])
    expect(b.use.plan(WEBSITE, [FETCH]).codes[0]?.known).toBe(false)
  })
})
