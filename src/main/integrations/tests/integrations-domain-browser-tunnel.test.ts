import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { BrowserTunnelFacts, PageList } from '../page-rows.js'
import { builtIn, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }

async function listWith (browserTunnel?: () => BrowserTunnelFacts): Promise<PageList> {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('nym', 'tunnel', 'browser')])
  const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), ...(browserTunnel === undefined ? {} : { browserTunnel }) })
  return await domain.handle({ type: 'list' }, caller) as PageList
}

describe('the integrations domain: the browser\'s tunnel setting', () => {
  it('lists whether the whole browser goes through a tunnel and which one, read again at each list', async () => {
    let facts: BrowserTunnelFacts = { everywhere: false, kind: 'nym' }
    const read = (): BrowserTunnelFacts => facts
    expect((await listWith(read)).browserTunnel).toEqual({ everywhere: false, kind: 'nym' })
    facts = { everywhere: true, kind: 'integration' }
    expect((await listWith(read)).browserTunnel).toEqual({ everywhere: true, kind: 'integration' })
  })

  it('says nothing of it when the build has no such setting, and still lists the rows', async () => {
    const list = await listWith()
    expect('browserTunnel' in list).toBe(false)
    expect(list.rows.length).toBeGreaterThan(0)
  })
})
