import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { textAnswerOf } from '../records-answer.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const record = (type: string, pointer: unknown): NameRecord => ({ type, pointer, provenance: { via: 'fixture' } }) as unknown as NameRecord

describe('the records of a name as NAMES_0_1 writes them', () => {
  it('writes the contenthash as the default with the protocol it is of, and nothing else when no text record is set', () => {
    expect(textAnswerOf([record('contenthash', { kind: 'ipfs', cid: CID })])).toEqual({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] })
    expect(textAnswerOf([record('contenthash', { kind: 'ipns-key', key: KEY })])).toEqual({ ownerDefault: { type: 'ipns', value: `ipns://${KEY}` }, records: [] })
  })

  it('lists an EthFS contenthash as the record it is, since the standard names no default of that kind', () => {
    const answer = textAnswerOf([record('contenthash', { kind: 'ethfs', pointer: '0x' + '11'.repeat(20) })])
    expect(answer.ownerDefault).toBeNull()
    expect(answer.records).toEqual([{ type: 'ethfs', value: `eth://0x${'11'.repeat(20)}` }])
  })

  it('leaves out a record this build cannot spell and one that is only a link', () => {
    expect(textAnswerOf([record('contenthash', { kind: 'unsupported' }), record('ipfs', { kind: 'link' })])).toEqual({ ownerDefault: null, records: [] })
  })

  it('lists no more than sixteen records', () => {
    const many = Array.from({ length: 20 }, () => record('ipfs', { kind: 'ipfs', cid: CID }))
    expect(textAnswerOf(many).records).toHaveLength(16)
  })
})
