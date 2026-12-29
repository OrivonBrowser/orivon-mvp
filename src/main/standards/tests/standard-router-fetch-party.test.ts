// The calls the browser makes to a source on behalf of a page's fetch (`fetch for <host>`): each page's hops are metered under its own party,
// so one page cannot empty the bucket another page's fetch, or a load of a site, needs.

import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createStandardRouter, type CodeProvider } from '../standard-router.js'

const LOAD = 'DATA_GATHERING_0_1'
const gatherer: CodeProvider = { id: 'gatherer', name: 'gatherer', where: 'here', codes: [LOAD], call: async () => ({ found: false, bytes: new Uint8Array(0) }) }
const router = createStandardRouter({ registry: createStandardRegistry(OFFICIAL_MODULES).asView(), providers: { providersFor: () => [gatherer], coreFor: () => [] }, now: () => 1_000_000 })

async function code (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

const hop = async (party: string): Promise<string> => await code(router.callInternal('internal:verifier', LOAD, 'read', ['m1', '/', 0, 1024], { onBehalfOf: party, provider: 'gatherer' }))

describe('the calls to a source for a page\'s fetch', () => {
  it('are metered under the party of the page that asked: one page spends its own bucket and another page, and a load, keep theirs', async () => {
    for (let index = 0; index < 1024; index++) expect(await hop('fetch for a.example'), String(index)).toBe('resolved')
    expect(await hop('fetch for a.example')).toBe('limit')
    expect(await hop('fetch for b.example')).toBe('resolved')
    expect(await hop('load of a.example')).toBe('resolved')
  })

  it('are not metered at all when no party is named, which is why the host always names one', async () => {
    for (let index = 0; index < 1030; index++) expect(await code(router.callInternal('internal:verifier', LOAD, 'read', ['m1', '/', 0, 1024], { provider: 'gatherer' }))).toBe('resolved')
  })
})
