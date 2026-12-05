import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { pageList } from '../page-rows.js'
import { OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const READER: Integration = {
  type: 'protocol',
  id: 'reader',
  name: 'Reader',
  hosting: 'page',
  entry: 'reader.html',
  schemes: ['readme'],
  loadRows: [
    { id: 'first', record: 'ipfs', place: 'early', mode: 'on', source: 'First source', note: 'verified; the peers see which content you open', offer: 'Load from the first once' },
    { id: 'second', record: 'ipfs', place: 'late', mode: 'ask', source: 'Second source', note: 'verified; the second source sees which sites you open', offer: 'Load from the second once' }
  ]
} as Integration

describe('the words a protocol\'s rows carry to the page', () => {
  const list = pageList(seeded(builtIn('swarm', 'data-gathering', 'bzz'), installed(READER, 'readme', OTHER_ORIGIN), installed(READER, 'ipfs', OTHER_ORIGIN, { row: { record: 'ipfs', id: 'first' } }), installed(READER, 'ipfs', OTHER_ORIGIN, { row: { record: 'ipfs', id: 'second' } })), [])
  const noteOf = (suffix: string): string | undefined => list.rows.find((row) => row.id.endsWith(suffix))?.rowNote

  it('are the integration\'s own words for loading through each row, as its declaration gave them', () => {
    expect(noteOf('@ipfs.first')).toBe('verified; the peers see which content you open')
    expect(noteOf('@ipfs.second')).toBe('verified; the second source sees which sites you open')
  })

  it('are on no built-in row, which has its own words', () => {
    expect(list.rows.filter((row) => row.builtIn).every((row) => !('rowNote' in row))).toBe(true)
  })
})
