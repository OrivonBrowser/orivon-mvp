import { describe, expect, it } from 'vitest'
import { acceptedEndpointSources } from '../endpoint-sources.js'
import { MAX_ENDPOINT_SOURCES, MAX_ENDPOINT_SOURCE_NAME } from '../protocol.js'
import type { EndpointSource } from '../protocol.js'

const ORIGIN = 'https://bee.example'
const ROW = 'https://integrations.example#mirror'

const source = (over: Partial<EndpointSource> = {}): EndpointSource => ({ row: ROW, record: 'bzz', endpoint: ORIGIN, name: 'Example mirror', ...over })

describe('acceptedEndpointSources', () => {
  it('keeps a well-formed source, with its endpoint reduced to the origin', () => {
    expect(acceptedEndpointSources([source({ endpoint: 'https://Bee.Example:443/' })])).toEqual([source()])
  })

  it('keeps what it is given in order', () => {
    const two = [source({ row: `${ROW}-one` }), source({ row: `${ROW}-two`, endpoint: 'https://other.example' })]
    expect(acceptedEndpointSources(two).map((s) => s.row)).toEqual([`${ROW}-one`, `${ROW}-two`])
  })

  it.each([
    ['a built-in row id', source({ row: 'ipfs-gateways' })],
    ['an id that is no row of the table', source({ row: 'not a row' })],
    ['a plain http endpoint', source({ endpoint: 'http://bee.example' })],
    ['an endpoint with credentials', source({ endpoint: 'https://user:pw@bee.example' })],
    ['an endpoint with a path', source({ endpoint: 'https://bee.example/chunks' })],
    ['a kind of record the host has no gatherer for, one a protocol integration reads included', { ...source(), record: 'ipfs' } as unknown as EndpointSource],
    ['something that is no source', null as unknown as EndpointSource]
  ])('drops %s', (_what, bad) => {
    expect(acceptedEndpointSources([bad, source({ row: `${ROW}-two` })]).map((s) => s.row)).toEqual([`${ROW}-two`])
  })

  it('keeps the first of two sources for one row', () => {
    expect(acceptedEndpointSources([source(), source({ endpoint: 'https://other.example' })])).toEqual([source()])
  })

  it('stops at the most sources a host takes, and cuts a name to what a row shows', () => {
    const many = Array.from({ length: MAX_ENDPOINT_SOURCES + 5 }, (_, i) => source({ row: `https://integrations.example#row-${i}` }))
    expect(acceptedEndpointSources(many)).toHaveLength(MAX_ENDPOINT_SOURCES)
    expect(acceptedEndpointSources([source({ name: 'x'.repeat(500) })])[0]!.name).toHaveLength(MAX_ENDPOINT_SOURCE_NAME)
  })

  it('names a source by its server when the declaration gave it no name', () => {
    expect(acceptedEndpointSources([source({ name: '  ' })])[0]!.name).toBe('bee.example')
  })

  it('takes nothing from no sources', () => {
    expect(acceptedEndpointSources(undefined)).toEqual([])
    expect(acceptedEndpointSources([])).toEqual([])
  })
})
