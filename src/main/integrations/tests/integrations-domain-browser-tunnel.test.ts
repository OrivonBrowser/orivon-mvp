import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import type { DomainReply } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { BrowserTunnelFacts, PageList } from '../page-rows.js'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { SOCKS5_ID } from '../builtins/tunnels.js'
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

describe('the integrations domain: which tunnel it shows as the default', () => {
  const TUNNEL: Integration = { type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }
  const TOR = { id: 'https://site.example#tor', key: 'browser' }

  /** What the health reader says of a row that is not the one in use, so the list's states show in the health words. */
  const inUse = (row: { readonly state: string }): { readonly status: 'working' } | { readonly status: 'off', readonly reason: string } => row.state === 'idle' ? { status: 'off', reason: 'Not the one in use' } : { status: 'working' }

  /** The two tunnels, with the installed one switched on in the registry, listed with the default tunnel the setting names. */
  async function shown (kind: BrowserTunnelFacts['kind'], extra: { readonly useTunnel?: (ref: { id: string, key: string }) => Promise<DomainReply> } = {}) {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('socks5', 'tunnel', 'browser', { id: SOCKS5_ID })])
    service.install(installed(TUNNEL, 'browser'))
    service.change((rows) => setState(rows, TOR, 'on'))
    const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), browserTunnel: () => ({ everywhere: true, kind }), healthOf: inUse, ...extra })
    const list = await domain.handle({ type: 'list' }, caller) as PageList
    return { list, domain, rows: list.rows.filter((row) => row.type === 'tunnel').map((row) => `${row.id}:${row.state}:${row.health.status}`) }
  }

  it('is the row the setting names, whatever the registry holds, and the others offer Make default', async () => {
    expect((await shown('socks5')).rows).toEqual([`${SOCKS5_ID}:on:working`, `https://site.example#tor:idle:working`])
    expect((await shown('integration')).rows, 'nothing says which tunnel an earlier build meant, so no row is the default').toEqual([`${SOCKS5_ID}:idle:off`, `https://site.example#tor:idle:working`])
    keepTunnelKey('integration:https://site.example#tor', 'integration')
    expect((await shown('integration')).rows).toEqual([`${SOCKS5_ID}:idle:off`, `https://site.example#tor:on:working`])
  })

  it('hands a press of Make default on a tunnel of the whole browser to the one writer of the default tunnel, and any other row to the registry', async () => {
    const pressed: string[] = []
    const { domain } = await shown('socks5', { useTunnel: async (ref) => { pressed.push(ref.id); return { ok: true } } })
    expect(await domain.handle({ type: 'makeDefault', id: SOCKS5_ID, key: 'browser' }, caller)).toEqual({ ok: true })
    expect(pressed).toEqual([SOCKS5_ID])
  })
})
