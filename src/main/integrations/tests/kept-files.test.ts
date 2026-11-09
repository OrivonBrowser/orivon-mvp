import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { needsKeptFiles } from '../kept-files.js'

const NODE: Integration = { type: 'network-node', id: 'n', name: 'Node', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' }
const SEARCH: Integration = { type: 'search', id: 's', name: 'Search', url: 'https://search.example/?q=%s' }
const SCORE: Integration = { type: 'web3-score', id: 'w', name: 'Score', address: 'scoreprov.eth' }

describe('which entries a record that holds the files of a site bears on', () => {
  it('are those that run from files of the site, while a record holds them', () => {
    expect(needsKeptFiles({ bundle: true }, NODE)).toBe(true)
    expect(needsKeptFiles({ bundle: false }, NODE)).toBe(false)
  })

  it('are not a search, a Web3 Score by address, or a library: adding them again needs none of the files', () => {
    expect(needsKeptFiles({ bundle: true }, SEARCH)).toBe(false)
    expect(needsKeptFiles({ bundle: true }, SCORE)).toBe(false)
    expect(needsKeptFiles({ bundle: true }, { type: 'library', id: 'l', name: 'Lib', module: 'lib.wasm', hash: 'sha256:0' } as unknown as Integration)).toBe(false)
  })
})
