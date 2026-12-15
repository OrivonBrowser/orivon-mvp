import { describe, expect, it, vi } from 'vitest'
import type { Integration, NameGateway } from '../../../contracts/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createLinkGatewayTable } from '../../name-gateways/link-gateway-table.js'
import { followLinkGateways, linkGatewaysInForce } from '../link-gateways-in-force.js'
import type { LinkGatewaySource } from '../link-gateways-in-force.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const link = (host: string, scheme = 'demo'): NameGateway => ({ host, namespace: `${scheme}:` })
const protocol = (id: string, gateways: readonly NameGateway[], schemes: readonly string[] = ['demo']): Integration =>
  ({ type: 'protocol', id, name: id.toUpperCase(), hosting: 'page', entry: 'host.html', schemes, gateways }) as Integration
const rowsOf = (declaration: Integration, origin?: string): NewBuiltIn[] =>
  (declaration.type === 'protocol' ? declaration.schemes : []).map((scheme) => installed(declaration, scheme, origin) as unknown as NewBuiltIn)

/** The rows a source holds, and the ids of those revoked: no grant is among what it reads. */
function sourceOf (entries: readonly IntegrationEntry[], revoked: readonly string[] = []): LinkGatewaySource {
  return { entries: () => entries, revocationOf: (entry) => revoked.includes(entry.id) ? 'revoked' : undefined }
}
const inForce = (entries: readonly IntegrationEntry[], revoked: readonly string[] = [], left?: (why: string) => void): readonly NameGateway[] => linkGatewaysInForce(sourceOf(entries, revoked), left)
const withState = (entries: readonly IntegrationEntry[], id: string, state: IntegrationEntry['state']): IntegrationEntry[] => entries.map((entry) => entry.id.endsWith(`#${id}`) ? { ...entry, state } : entry)

const A = protocol('first', [link('one.example'), link('two.example')])
const idOf = (declaration: Integration, origin = ORIGIN): string => `${origin}#${declaration.id}`

describe('the link hosts in force', () => {
  it('are those the protocol in use for the scheme lists for it, in the order it lists them, with no grant held', () => {
    expect(inForce(seeded(...rowsOf(A)))).toEqual([link('one.example'), link('two.example')])
  })

  it('are none while the protocol\'s row is off or asking: an off integration writes no link', () => {
    const rows = seeded(...rowsOf(A))
    expect(inForce(withState(rows, 'first', 'off'))).toEqual([])
    expect(inForce(withState(rows, 'first', 'ask'))).toEqual([])
  })

  it('are none for a revoked integration, and no other integration of the scheme takes its place', () => {
    const second = protocol('second', [link('second.example')])
    const rows = seeded(...rowsOf(A), ...rowsOf(second, OTHER_ORIGIN))
    expect(inForce(rows)).toEqual([link('one.example'), link('two.example')])
    expect(inForce(rows, [idOf(A)])).toEqual([])
  })

  it('are only the active one\'s of a scheme: an idle integration of the same scheme writes no link, and the next takes its place only while the first is off', () => {
    const second = protocol('second', [link('second.example')])
    const rows = seeded(...rowsOf(A), ...rowsOf(second, OTHER_ORIGIN))
    expect(rows.find((row) => row.id === idOf(second, OTHER_ORIGIN))?.state).toBe('idle')
    expect(inForce(rows)).toEqual([link('one.example'), link('two.example')])
    expect(inForce(withState(rows, 'second', 'on'))).toEqual([link('one.example'), link('two.example')])
    expect(inForce(withState(withState(rows, 'second', 'on'), 'first', 'off'))).toEqual([link('second.example')])
    expect(inForce(withState(rows, 'first', 'off'))).toEqual([])
  })

  it('are read for each scheme apart: a protocol that serves two lists a host for each, and a scheme with none has none', () => {
    const both = protocol('both', [link('a.example', 'one'), link('b.example', 'two')], ['one', 'two', 'three'])
    expect(inForce(seeded(...rowsOf(both)))).toEqual([link('a.example', 'one'), link('b.example', 'two')])
    expect(inForce(withState(seeded(...rowsOf(both)).map((row) => row.key === 'one' ? { ...row, state: 'off' as const } : row), 'nothing', 'on'))).toEqual([link('b.example', 'two')])
  })

  it('claim nothing: two protocols list one host, each for its own scheme, and both write a link; a name resolver\'s gateways are none of them', () => {
    const other = protocol('other', [link('one.example', 'other')], ['other'])
    const resolver = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.demo'], gateways: [{ host: 'names.example', namespace: '.demo' }] } as Integration
    const rows = seeded(...rowsOf(A), ...rowsOf(other, OTHER_ORIGIN), installed(resolver, '.demo', OTHER_ORIGIN))
    expect(inForce(rows)).toEqual([link('one.example'), link('two.example'), link('one.example', 'other')])
    expect(createLinkGatewayTable().firstFor('.demo')).toBeUndefined()
  })

  it('are read as `<scheme>:` of the scheme the row serves: a host listed for another scheme or for a name ending writes nothing here', () => {
    const odd = protocol('odd', [link('b.example', 'other'), { host: 'c.example', namespace: '.demo' }, link('d.example')])
    expect(inForce(seeded(...rowsOf(odd)))).toEqual([link('d.example')])
  })

  it('are none for a row the browser ships that lists none, and for a row that is not a protocol', () => {
    expect(inForce(seeded(builtIn('ens', 'name-resolution', '.eth', { gateways: [link('eth.limo', 'eth')] })))).toEqual([])
    const crypto = { type: 'crypto', id: 'monero', name: 'Monero', codes: ['XMR_0_1'], gateways: [link('x.example')] } as unknown as Integration
    expect(inForce(seeded(installed(crypto, 'XMR_0_1')))).toEqual([])
  })

  it('include a host that is a public suffix: the integration in use for the scheme chooses where a link it writes points', () => {
    const rows = seeded(...rowsOf(protocol('pages', [link('co.uk'), link('github.io'), link('ipfs.dweb.link')])))
    const left = vi.fn()
    expect(inForce(rows, [], left)).toEqual([link('co.uk'), link('github.io'), link('ipfs.dweb.link')])
    expect(left).not.toHaveBeenCalled()
  })

  it.each([
    ['a host under Orivon\'s own', 'gateway.orivon', 'it is under .orivon or .localhost, which only Orivon or this computer answers'],
    ['a host under localhost', 'gateway.localhost', 'it is under .orivon or .localhost, which only Orivon or this computer answers'],
    ['a host a name resolver lists', 'names.example', 'Names lists it already'],
    ['a host under one a name resolver lists', 'alice.names.example', 'it is under a host Names lists'],
    ['a host over one a name resolver lists', 'example.net', 'a host Names lists is under it']
  ])('leave out %s, and say why in the log', (_what, host, words) => {
    const resolver = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.demo'], gateways: [{ host: host === 'example.net' ? 'x.example.net' : 'names.example', namespace: '.demo' }] } as Integration
    const left = vi.fn()
    const rows = seeded(...rowsOf(protocol('pages', [link(host), link('fine.example')])), installed(resolver, '.demo', OTHER_ORIGIN))
    expect(inForce(rows, [], left)).toEqual([link('fine.example')])
    expect(left).toHaveBeenCalledWith(`the link host ${host} of PAGES was left out: ${words}`)
  })
})

describe('following the registry', () => {
  it('feeds the table now, and again at every change of the rows, until stopped', () => {
    let entries = seeded(...rowsOf(A))
    const listeners: Array<() => void> = []
    const source = { ...sourceOf([]), entries: () => entries, onChange: (listener: () => void) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1) } } }
    const table = createLinkGatewayTable()
    const stop = followLinkGateways(source, table)
    expect(table.list()).toEqual([link('one.example'), link('two.example')])
    expect(table.firstFor('demo:')).toEqual(link('one.example'))
    entries = withState(entries, 'first', 'off')
    for (const listener of listeners) listener()
    expect(table.list()).toEqual([])
    expect(table.firstFor('demo:')).toBeUndefined()
    stop()
    expect(listeners).toEqual([])
  })
})
