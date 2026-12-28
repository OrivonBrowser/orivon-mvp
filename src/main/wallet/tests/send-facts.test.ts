// What the sheets of a send say of who answered for the name: the row's own name, and whether the answer says it checked the chain, never a word the resolver wrote about itself beyond that.
import { describe, expect, it } from 'vitest'
import { NOT_PROVEN_CAUTION, NOT_PROVEN_WORDS, sendFacts } from '../send-facts.js'

const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const name = { kind: 'name' as const, text: 'vitalik.eth', by: 'Ethereum Name Service', proven: true, block: 21_000_000 }
const rowOf = (facts: ReturnType<typeof sendFacts>, label: string): string | undefined => facts.rows.find((row) => row.label === label)?.value

describe('the rows "Answered by" and "Proof" of a name', () => {
  it('names the row that answered, whichever resolver it is, never a kind main read the provider to be', () => {
    expect(rowOf(sendFacts(name, ACCOUNT), 'Answered by')).toBe('Ethereum Name Service')
    expect(rowOf(sendFacts({ ...name, by: 'Example names' }, ACCOUNT), 'Answered by')).toBe('Example names')
  })

  it('says "Unknown" when the row has no name', () => {
    expect(rowOf(sendFacts({ kind: 'name', text: 'vitalik.eth', proven: false }, ACCOUNT), 'Answered by')).toBe('Unknown')
  })

  it('says a proven answer is the answerer\'s word that it checked the chain, at its block, and cautions nothing', () => {
    const facts = sendFacts(name, ACCOUNT)
    expect(rowOf(facts, 'Proof')).toBe('Ethereum Name Service says it checked this against the chain, block 21000000')
    expect(facts.cautions).toEqual([])
    expect(rowOf(sendFacts({ kind: 'name', text: 'vitalik.eth', by: 'Ethereum Name Service', proven: true }, ACCOUNT), 'Proof')).toBe('Ethereum Name Service says it checked this against the chain')
  })

  it('holds an answer that says it checked the chain to the same words whichever resolver says it', () => {
    expect(rowOf(sendFacts({ ...name, by: 'Example names' }, ACCOUNT), 'Proof')).toBe('Example names says it checked this against the chain, block 21000000')
  })

  it('says an answer not proven is the word of whoever answered, with the caution', () => {
    const facts = sendFacts({ ...name, proven: false }, ACCOUNT)
    expect(rowOf(facts, 'Proof')).toBe(NOT_PROVEN_WORDS)
    expect(facts.cautions).toEqual([NOT_PROVEN_CAUTION])
  })

  it('says an address the person typed is that, above the account, and has no answerer, no proof and no caution', () => {
    expect(sendFacts({ kind: 'typed', text: ACCOUNT, proven: false }, ACCOUNT)).toEqual({ rows: [{ label: 'Paid to', value: 'An address you typed' }, { label: 'Account', value: ACCOUNT }], cautions: [] })
  })
})
