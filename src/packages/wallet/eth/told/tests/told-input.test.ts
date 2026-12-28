// What the browser says is another party's text: anything that does not read by shape is left out, and nothing throws.
import { describe, expect, it } from 'vitest'
import { readToldInput, nameCallHashOf } from '../told-input.js'
import { describing, held } from './world.js'

const FN = { selector: '0x4e71d92d', signature: 'claim()', params: [], does: 'Claims', movesValue: false, grantsPower: false }

describe('what the browser told the Crypto', () => {
  it('reads as nothing said when it is not the shape', () => {
    for (const value of [null, undefined, 3, 'x', [], { providers: 'x', declared: {} }, { providers: [null, 3, {}, { by: 'A' }, { by: 'A', says: 'sure' }, { by: 7, says: 'judged' }], declared: [null, {}, { by: 'A', hash: 'x', contract: '{' }] }]) {
      expect(readToldInput(value)).toEqual({ providers: [], declared: [] })
    }
  })

  it('keeps a provider\'s functions only when it judged the contract, and only those that read by shape', () => {
    const functions = JSON.stringify([FN, { ...FN, selector: 'nope' }])
    const told = readToldInput({ providers: [{ by: 'A', says: 'judged', functions }, { by: 'B', says: 'asking', functions }, { by: 'C', says: 'judged', functions: 'not json' }] })
    expect(told.providers.map((each) => each.functions?.length)).toEqual([1, undefined, undefined])
  })

  it('takes at most sixteen providers and declarations', () => {
    const contract = describing(held)
    const entry = { by: 'A', answers: true, hash: nameCallHashOf(contract), contract: JSON.stringify(contract), siblings: [] }
    const told = readToldInput({ providers: Array.from({ length: 40 }, () => ({ by: 'A', says: 'judged' })), declared: Array.from({ length: 40 }, () => entry) })
    expect(told.providers).toHaveLength(16)
    expect(told.declared).toHaveLength(16)
  })

  it('keeps the id a declaration wrote only when it is one, so no name or address reaches the log in its place', () => {
    const contract = describing(held)
    const entry = { by: 'A', answers: true, hash: nameCallHashOf(contract), contract: JSON.stringify(contract), siblings: [] }
    const idOf = (id: unknown): string | undefined => readToldInput({ declared: [{ ...entry, id }] }).declared[0]?.id
    expect(idOf('orivon.ens')).toBe('orivon.ens')
    for (const odd of ['Demo names', 'a\nb', 'x'.repeat(129), 7]) expect(idOf(odd), JSON.stringify(odd)).toBeUndefined()
  })

  it('takes a declaration only for the chains the Crypto reads and a namespace in lower-case ASCII', () => {
    for (const over of [{ chainId: 10 }, { namespace: '*' }, { namespace: '.d\u00e9mo' }]) {
      const contract = describing(held, over)
      expect(readToldInput({ declared: [{ by: 'A', answers: true, hash: nameCallHashOf(contract), contract: JSON.stringify(contract) }] }).declared, JSON.stringify(over)).toEqual([])
    }
  })
})
