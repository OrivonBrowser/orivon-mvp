// What the sheets of a send say of who answered for the name: the row's own name, and the kind of answerer main read the provider to be, never a word the resolver wrote.
import { describe, expect, it } from 'vitest'
import { sendFacts } from '../send-facts.js'

const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const name = { kind: 'orivon' as const, text: 'vitalik.eth', by: 'Ethereum Name Service', proven: true, block: 21_000_000 }
const rowOf = (facts: ReturnType<typeof sendFacts>, label: string): string | undefined => facts.rows.find((row) => row.label === label)?.value

describe('the row "Answered by" of a name', () => {
  it('names the row, and says it is Orivon\'s own ENS when Orivon\'s own provider answered', () => {
    expect(rowOf(sendFacts(name, ACCOUNT), 'Answered by')).toBe('Ethereum Name Service (Orivon\'s ENS)')
  })

  it('names the row, and says it is a name resolver the person installed when an installed one answered', () => {
    expect(rowOf(sendFacts({ ...name, kind: 'installed', by: 'Example names', proven: false }, ACCOUNT), 'Answered by')).toBe('Example names (a name resolver you installed)')
  })

  it('names the row alone when main could not tell who answers, and "Unknown" when the row has no name', () => {
    expect(rowOf(sendFacts({ ...name, kind: 'unknown', by: 'Some names' }, ACCOUNT), 'Answered by')).toBe('Some names')
    expect(rowOf(sendFacts({ kind: 'orivon', text: 'vitalik.eth', proven: false }, ACCOUNT), 'Answered by')).toBe('Unknown')
  })

  it('takes the kind from main\'s reading alone: a row that calls itself Orivon\'s ENS is still told as an installed resolver\'s', () => {
    const said = rowOf(sendFacts({ ...name, kind: 'installed', by: 'Orivon\'s ENS' }, ACCOUNT), 'Answered by')
    expect(said).toBe('Orivon\'s ENS (a name resolver you installed)')
  })

  it('says an address the person typed is that, above the account, and has no answerer, no proof and no caution', () => {
    expect(sendFacts({ kind: 'typed', text: ACCOUNT, proven: false }, ACCOUNT)).toEqual({ rows: [{ label: 'Paid to', value: 'An address you typed' }, { label: 'Account', value: ACCOUNT }], cautions: [] })
  })
})
