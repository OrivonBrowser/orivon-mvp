import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { BrowserTunnelFacts, PageList } from '../page-rows.js'
import type { Integration } from '../../../contracts/index.js'
import { SOCKS5_ID, defaultTunnelRow } from '../builtins/tunnels.js'
import { keepTunnelKey } from '../../route/tunnel-keys.js'
import { builtIn, installed, profile } from './support.js'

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

describe('the integrations domain: the tunnel list', () => {
  const TUNNEL: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
  const TOR = { id: 'https://site.example#tor', key: 'browser' }

  async function shown (kind: BrowserTunnelFacts['kind']) {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
    service.install(installed(TUNNEL, 'browser'))
    const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), browserTunnel: () => ({ everywhere: true, kind }) })
    const list = async (): Promise<PageList> => await domain.handle({ type: 'list' }, caller) as PageList
    const rows = async (): Promise<string[]> => (await list()).rows.filter((row) => row.type === 'tunnel').map((row) => `${row.id}:${row.state}`)
    return { service, domain, list, rows }
  }

  it('is an ordered group in the person\'s order, the installed one on top, with its own switches whatever the setting names', async () => {
    for (const kind of ['socks5', 'integration'] as const) {
      const { list, rows } = await shown(kind)
      expect(await rows()).toEqual([`${TOR.id}:on`, `${SOCKS5_ID}:on`])
      const group = (await list()).groups.find((each) => each.type === 'tunnel')
      expect(group?.kind).toBe('ordered')
      expect(group?.keepsDefault).toBe(false)
      expect(group?.canGoBack).toBe(false)
    }
  })

  it('moves a row, and refuses to make one the default, to go back to a built-in or to ask first', async () => {
    const { domain, rows } = await shown('socks5')
    expect(await domain.handle({ type: 'move', ...TOR, toIndex: 1 }, caller)).toEqual({ ok: true })
    expect(await rows()).toEqual([`${SOCKS5_ID}:on`, `${TOR.id}:on`])
    expect(await domain.handle({ type: 'makeDefault', ...TOR }, caller)).toEqual({ ok: false, reason: 'no-default' })
    expect(await domain.handle({ type: 'backToBuiltIn', kind: 'tunnel', key: 'browser' }, caller)).toEqual({ ok: false, reason: 'not-switchable' })
    expect(await domain.handle({ type: 'setState', ...TOR, state: 'ask' }, caller)).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await domain.handle({ type: 'setState', ...TOR, state: 'idle' }, caller)).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await domain.handle({ type: 'setState', ...TOR, state: 'off' }, caller)).toEqual({ ok: true })
    expect(await rows()).toEqual([`${SOCKS5_ID}:on`, `${TOR.id}:off`])
  })

  it('names the row the setting carries everything through, and none while it names no row here', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
    service.install(installed(TUNNEL, 'browser'))
    expect(defaultTunnelRow(service.entries(), 'integration')).toBeUndefined()
    keepTunnelKey('integration:https://site.example#tor', 'integration')
    expect(defaultTunnelRow(service.entries(), 'integration')?.id).toBe(TOR.id)
    expect(defaultTunnelRow(service.entries(), 'socks5')?.id).toBe(SOCKS5_ID)
    expect(defaultTunnelRow(service.entries(), 'nym')).toBeUndefined()
  })
})
