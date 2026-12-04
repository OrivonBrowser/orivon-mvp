import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { createFoundDomains } from '../../route/tunnel-domains-service.js'
import type { FoundDomainsService } from '../../route/tunnel-domains-service.js'
import { FoundDomainsStore } from '../../route/tunnel-domains-store.js'
import { builtIn, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const PROXY = { kind: 'socks5' as const, address: '127.0.0.1:9050' }

function rig (privateSession = false): { service: IntegrationsService, found: FoundDomainsService, ask: (command: object) => Promise<unknown> } {
  const service = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
  service.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth')])
  const found = createFoundDomains({ store: new FoundDomainsStore(undefined), integrations: service, now: () => 1, log: () => {} })
  const domain = integrationsDomain({ service, modules: [], found: () => found })
  return { service, found, ask: async (command) => await domain.handle(command, caller) }
}

describe('the integrations domain: the domains found for a proxy', () => {
  it('lists a group for each found domain beside the registry groups, and none while the record does not exist', async () => {
    const { found, ask } = rig()
    expect(found.record('.tunnelled', PROXY).ok).toBe(true)
    const list = await ask({ type: 'list' }) as PageList
    expect(list.groups.filter((group) => group.type === 'name-resolution').map((group) => group.key)).toContain('.tunnelled')
    expect(list.rows.find((row) => row.id === 'found:.tunnelled')).toMatchObject({ engine: true, state: 'on', found: { carrier: { kind: 'proxy' } } })
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const without = await integrationsDomain({ service, modules: [], found: () => undefined }).handle({ type: 'list' }, caller) as PageList
    expect(without.rows.some((row) => row.found !== undefined)).toBe(false)
  })

  it('switches a found domain off and on, and forgets it, each as a change of the record', async () => {
    const { found, ask } = rig()
    found.record('.tunnelled', PROXY)
    expect(await ask({ type: 'setFoundState', domain: '.tunnelled', state: 'off' })).toEqual({ ok: true })
    expect(found.list()[0]?.state).toBe('off')
    expect(((await ask({ type: 'list' })) as PageList).rows.find((row) => row.key === '.tunnelled')).toMatchObject({ state: 'off', health: { status: 'off' } })
    expect(await ask({ type: 'setFoundState', domain: '.tunnelled', state: 'on' })).toEqual({ ok: true })
    expect(await ask({ type: 'setFoundState', domain: '.tunnelled', state: 'on' })).toEqual({ ok: true })
    expect(found.list()[0]?.state).toBe('on')
    expect(await ask({ type: 'forgetFound', domain: '.tunnelled' })).toEqual({ ok: true })
    expect(found.list()).toEqual([])
    expect(((await ask({ type: 'list' })) as PageList).rows.some((row) => row.found !== undefined)).toBe(false)
  })

  it('refuses a domain the record does not hold with the words of an unknown entry, and a request that is no request', async () => {
    const { found, ask } = rig()
    found.record('.tunnelled', PROXY)
    for (const domain of ['.nothing', '.eth', 'tunnelled.example', '*']) {
      expect(await ask({ type: 'setFoundState', domain, state: 'off' }), domain).toEqual({ ok: false, reason: 'unknown-entry' })
      expect(await ask({ type: 'forgetFound', domain }), domain).toEqual({ ok: false, reason: 'unknown-entry' })
    }
    for (const bad of [{ type: 'setFoundState', domain: '.tunnelled', state: 'ask' }, { type: 'setFoundState', domain: '.tunnelled' }, { type: 'setFoundState', domain: 7, state: 'on' }, { type: 'forgetFound' }, { type: 'forgetFound', domain: 'x'.repeat(200) }]) {
      expect(await ask(bad), JSON.stringify(bad)).toEqual({ ok: false, reason: 'invalid-request' })
    }
    expect(found.list().map((record) => [record.domain, record.state])).toEqual([['.tunnelled', 'on']])
  })

  it('takes a domain written without its dot, and answers unavailable while the record does not exist', async () => {
    const { found, ask } = rig()
    found.record('.tunnelled', PROXY)
    expect(await ask({ type: 'setFoundState', domain: 'Tunnelled', state: 'off' })).toEqual({ ok: true })
    expect(found.list()[0]?.state).toBe('off')
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const domain = integrationsDomain({ service, modules: [], found: () => undefined })
    expect(await domain.handle({ type: 'forgetFound', domain: '.tunnelled' }, caller)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('lets a private window switch a found domain but never forget it', async () => {
    const { found, ask } = rig(true)
    found.record('.tunnelled', PROXY)
    expect(await ask({ type: 'setFoundState', domain: '.tunnelled', state: 'off' })).toEqual({ ok: true })
    expect(await ask({ type: 'forgetFound', domain: '.tunnelled' })).toEqual({ ok: false, reason: 'private-session' })
    expect(found.list()).toHaveLength(1)
  })
})
