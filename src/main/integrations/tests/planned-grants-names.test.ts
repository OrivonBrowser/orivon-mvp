import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { capabilityRowsOf } from '../planned-grants.js'

// A system proxy is given by name a server the grant writes out, so the question names each one a wildcard would hide.

const holding = (connect: string[]): Integration => ({ type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1'], capabilities: { net: { https: { connect } } } }) as Integration
const detailOf = (connect: string[]): string => capabilityRowsOf(holding(connect))[0]?.detail ?? ''

describe('the row of an integration that connects to any website and also names servers', () => {
  it('names them, and says the proxy looks them up itself', () => {
    const detail = detailOf(['*:443', 'api.example.com:443', 'b.example.org:443'])
    expect(detail).toContain('api.example.com, b.example.org')
    expect(detail).toContain('proxy')
  })

  it('counts the ones past the rows a question lists', () => {
    const names = Array.from({ length: 25 }, (_, i) => `h${String(i)}.example.com:443`)
    expect(detailOf(['*:443', ...names])).toMatch(/and \d+ more/)
  })

  it('says nothing of a proxy without a name to give it: a wildcard alone, an address beside it, or names with no wildcard', () => {
    for (const connect of [['*:443'], ['*:443', '93.184.216.34:443'], ['api.example.com:443']]) expect(detailOf(connect)).not.toContain('proxy')
  })
})
