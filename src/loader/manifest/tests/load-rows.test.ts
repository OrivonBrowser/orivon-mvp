// The `loadRows`, `identity` and `readsEndpoints` members: read back unchanged, and each form this build refuses.

import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'
import { SAMPLES } from './integration-samples.js'

const manifestWith = (integrations: unknown): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations
})

function read (integrations: unknown): { integrations: readonly Integration[] | undefined, ignored: readonly string[] } {
  const result = parseManifest(manifestWith(integrations))
  if (!result.ok) throw new Error(result.reason)
  return { integrations: result.manifest.integrations, ignored: result.ignoredIntegrations }
}

function rejection (integrations: unknown): string {
  const result = parseManifest(manifestWith(integrations))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

const ROW = { record: 'web3', place: 'late', mode: 'ask', source: 'Sites on Ethereum', note: 'not checked: the integration reads the contract', offer: 'Load from the contract once', yes: 'you said yes' }
const protocolWith = (members: Record<string, unknown>): Record<string, unknown> => ({ type: 'protocol', id: 'fixture', name: 'Fixture', hosting: 'page', entry: 'index.html', schemes: ['web3'], ...members })
const gatheringWith = (members: Record<string, unknown>): Record<string, unknown> => ({ ...SAMPLES['data-gathering'], ...members })

describe('manifest.integrations: the rows a protocol brings to Load sites from', () => {
  it('reads a row back unchanged, with its identity and the record types whose servers it reads', () => {
    const entry = protocolWith({ loadRows: [ROW, { record: 'ipfs', id: 'gateways', note: 'verified' }], identity: 'web3', readsEndpoints: ['ipfs'] })
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
  })

  it('reads a protocol that brings none exactly as before', () => {
    const entry = protocolWith({})
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
  })

  it('refuses a row of a web server, of a type nobody defined, and with no note', () => {
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, record: 'https' }] })])).toContain('loadRows[0].record')
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, record: 'nonesuch' }] })])).toContain('loadRows[0].record')
    expect(rejection([protocolWith({ loadRows: [{ record: 'web3' }] })])).toContain('loadRows[0].note is required')
  })

  it('refuses a place, a mode and an id out of form, and a word past its bound', () => {
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, place: 'middle' }] })])).toContain('loadRows[0].place')
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, mode: 'idle' }] })])).toContain('loadRows[0].mode')
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, id: 'Bad Id' }] })])).toContain('loadRows[0].id')
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, note: 'x'.repeat(161) }] })])).toContain('loadRows[0].note')
    expect(rejection([protocolWith({ loadRows: [{ ...ROW, offer: 'x'.repeat(49) }] })])).toContain('loadRows[0].offer')
  })

  it('refuses two rows of one type that an id does not tell apart, and a fifth row', () => {
    expect(rejection([protocolWith({ loadRows: [ROW, ROW] })])).toContain('an id does not tell apart')
    expect(read([protocolWith({ loadRows: [ROW, { ...ROW, id: 'second' }] })]).integrations).toHaveLength(1)
    const five = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...ROW, id }))
    expect(rejection([protocolWith({ loadRows: five })])).toContain('loadRows has 5 entries')
  })

  it('refuses an empty list, an unknown member of a row, an identity that is no record type, and endpoints no row loads', () => {
    expect(rejection([protocolWith({ loadRows: [] })])).toContain('must not be empty')
    expect(read([protocolWith({ loadRows: [{ ...ROW, extra: 1 }] })]).ignored[0]).toContain('unrecognised field')
    expect(rejection([protocolWith({ loadRows: [ROW], identity: 'nonesuch' })])).toContain('identity')
    expect(rejection([protocolWith({ loadRows: [ROW], readsEndpoints: ['ipfs'] })])).toContain('readsEndpoints lists ipfs')
    expect(rejection([protocolWith({ readsEndpoints: ['web3'] })])).toContain('readsEndpoints lists web3')
  })
})

describe('manifest.integrations: a row that reads only the network', () => {
  it('reads networkOnly back as true, on a row of a protocol and on a row of a data-gathering declaration', () => {
    const protocol = protocolWith({ loadRows: [ROW, { record: 'ipfs', id: 'gateways', note: 'verified', networkOnly: true }] })
    expect(read([protocol])).toEqual({ integrations: [protocol], ignored: [] })
    const gathering = gatheringWith({ records: ['arw'], loadRows: [{ record: 'arw', note: 'verified', networkOnly: true }] })
    expect(read([gathering])).toEqual({ integrations: [gathering], ignored: [] })
  })

  it('refuses every value but true', () => {
    for (const value of [false, 'true', 1, null, {}]) expect(rejection([protocolWith({ loadRows: [{ ...ROW, networkOnly: value }] })]), String(value)).toContain('loadRows[0].networkOnly')
  })
})

describe('manifest.integrations: the rows a data-gathering integration brings', () => {
  it('reads a row of one of its records back unchanged and refuses a row of another', () => {
    const entry = gatheringWith({ records: ['arw'], loadRows: [{ record: 'arw', place: 'early', note: 'verified' }] })
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
    expect(rejection([gatheringWith({ records: ['arw'], loadRows: [{ record: 'magnet', note: 'verified' }] })])).toContain('one of the declaration')
  })
})
