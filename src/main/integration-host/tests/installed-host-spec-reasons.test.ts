import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { readInstalledHostSpec } from '../installed-host-spec.js'

const HASH = 'b'.repeat(64)
const BUNDLES = {} as unknown as LoaderStorage
const node: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' }
const principal = integrationPrincipal(ORIGIN, 'node')!

function read (entries: readonly IntegrationEntry[], grant: IntegrationGrant | undefined = grantFor(node, ORIGIN, { bundleHash: HASH }), who = principal): ReturnType<typeof readInstalledHostSpec> {
  const grants = { get: (asked: string) => (asked === grant?.principal ? grant : undefined) }
  return readInstalledHostSpec({ entries: () => entries, grants } as unknown as Parameters<typeof readInstalledHostSpec>[0], BUNDLES, who, () => [], true)
}

const why = (result: ReturnType<typeof read>): string => 'none' in result ? result.none : ''

describe('readInstalledHostSpec says why a host has no spec', () => {
  const [row] = seeded(installed(node, 'BTC_NET_0_1'))

  it('gives the spec when every check holds, and no reason', () => {
    const result = read([row!])
    expect(result).toMatchObject({ spec: { principal, kind: 'installed' } })
    expect('none' in result).toBe(false)
  })

  it.each([
    ['an address that is not an integration\'s', 'site:https://site.example', "the address is not an installed integration's"],
    ['a principal no row holds', 'integration:https://other.example#node', 'no installed row of the registry holds this address']
  ])('names %s', (_name, who, words) => {
    expect(why(read([row!], undefined, who as typeof principal))).toBe(words)
  })

  it('names a record of what was accepted that is missing, and one that holds no bundle hash, apart', () => {
    expect(why(read([row!], { ...grantFor(node, ORIGIN, { bundleHash: HASH }), principal: 'integration:https://other.example#node' }))).toBe('the record of what was accepted holds none for it')
    const { bundleHash: _unpinned, ...unpinned } = grantFor(node, ORIGIN, { bundleHash: HASH })
    expect(why(read([row!], unpinned))).toBe('the record holds no bundle hash, so nothing was pinned to serve')
  })

  it('names the rows and their states when none of them lets a host run', () => {
    expect(why(read([{ ...row!, state: 'off' }]))).toBe('no row of it lets a host run (network-node off)')
  })

  it('says a row is off because the person has yet to accept who publishes it, when the record is stopped', () => {
    const stopped = grantFor(node, ORIGIN, { bundleHash: HASH, stopped: { reason: 'not-recorded', at: 1 } })
    expect(why(read([{ ...row!, state: 'off' }], stopped))).toBe('its rows are off while it waits for the person to accept who publishes it (publisher not recorded)')
  })

  it('names a declaration hosted as data, which runs no page, and one with no entry page', () => {
    const data: Integration = { type: 'search', id: 'node', name: 'Search', url: 'https://s.example/?q=%s' }
    expect(why(read(seeded(installed(data, 'search')), grantFor(data, ORIGIN, { bundleHash: HASH })))).toBe('its declaration is hosted as data, which runs no page')
    const entryless = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'] } as unknown as Integration
    expect(why(read(seeded(installed(entryless, 'BTC_NET_0_1')), grantFor(entryless, ORIGIN, { bundleHash: HASH })))).toBe('its declaration names no entry page')
  })

  it('names a built-in, which is the browser\'s own and holds no installed row', () => {
    expect(why(read([{ ...row!, builtIn: true } as unknown as IntegrationEntry]))).toBe('no installed row of the registry holds this address')
  })
})
