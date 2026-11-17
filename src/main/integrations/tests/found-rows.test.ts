import { describe, expect, it } from 'vitest'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { withFoundDomains } from '../found-rows.js'
import { pageList } from '../page-rows.js'
import type { PageList } from '../page-rows.js'
import { builtIn, installed, resolverDeclaration, seeded } from './support.js'

const TUNNEL_PRINCIPAL = 'integration:https://tunnel.example#carrier'
const tunnelRow = (name = 'Carrier'): IntegrationEntry => ({ id: TUNNEL_PRINCIPAL.slice('integration:'.length), principal: TUNNEL_PRINCIPAL, type: 'tunnel', key: BROWSER_SCOPE, builtIn: false, name, scope: 'browser', state: 'off', order: 0 }) as unknown as IntegrationEntry

const found = (domain: string, extra: Partial<FoundDomain> = {}): FoundDomain => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on', ...extra })

const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), installed(resolverDeclaration('mine', ['.claimed']), '.claimed'), builtIn('chromium', 'name-resolution', '*', { engine: true, name: 'Orivon' }))
const base = (): PageList => pageList(entries, [])
const keys = (list: PageList): string[] => list.groups.filter((group) => group.type === 'name-resolution').map((group) => group.key)

describe('the groups of the domains found for a proxy or a tunnel integration', () => {
  it('adds a group for a found domain, headed as any namespace, before Every other name and after the other namespaces', () => {
    const list = withFoundDomains(base(), [found('.tunnelled'), found('.second')], entries)
    expect(keys(list)).toEqual(['.eth', '.claimed', '.tunnelled', '.second', '*'])
    expect(list.groups.find((group) => group.key === '.tunnelled')).toMatchObject({ type: 'name-resolution', heading: 'Names ending .tunnelled', kind: 'additive', canGoBack: false, empty: false, servedBy: [] })
  })

  it('gives the group one row, the engine row, with the state of the record and no mark, icon or use', () => {
    const list = withFoundDomains(base(), [found('.tunnelled'), found('.second', { state: 'off' })], entries)
    const rows = list.rows.filter((row) => row.key === '.tunnelled' || row.key === '.second')
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.key === '.tunnelled')).toEqual({
      id: 'found:.tunnelled', key: '.tunnelled', type: 'name-resolution', name: 'Orivon', builtIn: true, engine: true, state: 'on', order: 0, isDefault: false,
      health: { status: 'working' }, privateWindows: true, found: { carrier: { kind: 'proxy' } }
    })
    expect(rows.find((row) => row.key === '.second')).toMatchObject({ state: 'off', health: { status: 'off' } })
  })

  it('names the tunnel integration a domain was found for, and says only what it is when the registry does not hold it', () => {
    const carrier = { kind: 'integration' as const, principal: TUNNEL_PRINCIPAL }
    const known = withFoundDomains(base(), [found('.tunnelled', { carrier })], [...entries, tunnelRow()])
    expect(known.rows.find((row) => row.key === '.tunnelled')?.found).toEqual({ carrier: { kind: 'integration', name: 'Carrier' } })
    const unknown = withFoundDomains(base(), [found('.tunnelled', { carrier })], entries)
    expect(unknown.rows.find((row) => row.key === '.tunnelled')?.found).toEqual({ carrier: { kind: 'integration' } })
  })

  it('makes no group for a domain a registry group holds, nor two for one domain', () => {
    const list = withFoundDomains(base(), [found('.claimed'), found('.eth'), found('.tunnelled'), found('.tunnelled')], entries)
    expect(keys(list)).toEqual(['.eth', '.claimed', '.tunnelled', '*'])
    expect(list.rows.filter((row) => row.found !== undefined)).toHaveLength(1)
    expect(list.rows.filter((row) => row.key === '.claimed' || row.key === '.eth').every((row) => row.found === undefined)).toBe(true)
  })

  it('goes after the last group of namespaces when there is none for every other name, and leaves a list with nothing found as it was', () => {
    const noOther = pageList(seeded(builtIn('ens', 'name-resolution', '.eth')), [])
    expect(keys(withFoundDomains(noOther, [found('.tunnelled')], []))).toEqual(['.eth', '.tunnelled'])
    const list = base()
    expect(withFoundDomains(list, [], entries)).toBe(list)
  })
})
