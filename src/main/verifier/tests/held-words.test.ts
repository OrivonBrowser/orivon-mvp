import { describe, expect, it } from 'vitest'
import { heldWordsOf } from '../held-words.js'

// A load held for the word of a name resolver is asked about in the words of whoever said it: the nodes a carried resolver read through, else the resolver.
const nodes = new Map([['nabc', { row: 'https://node.example#node', name: 'Chain node' }], ['ndef', { row: 'https://other.example#node', name: 'Other node' }]])
const deps = { carried: (handle: string) => handle === 'rown' ? 'own-word' as const : handle === 'rcarried', nodeRowOf: (handle: string) => nodes.get(handle) }
const said = { node: "Orivon's ENS resolver (installed resolver)", resolver: true as const }

describe('heldWordsOf', () => {
  it('is nothing for a hold that is for no node and no resolver, and the node as it is named for a node', () => {
    expect(heldWordsOf({}, deps)).toEqual({})
    expect(heldWordsOf({ node: 'dRPC' }, deps)).toEqual({ node: 'dRPC' })
  })

  it('keeps an installed resolver as it is shown, whatever nodes it names', () => {
    expect(heldWordsOf({ ...said, resolverRow: 'rinstalled', readThrough: ['nabc'] }, deps)).toEqual(said)
    expect(heldWordsOf(said, deps)).toEqual(said)
  })

  it('names the nodes a carried resolver read through, once each, and not the resolver', () => {
    expect(heldWordsOf({ ...said, resolverRow: 'rcarried', readThrough: ['nabc'] }, deps)).toEqual({ node: 'Chain node' })
    expect(heldWordsOf({ ...said, resolverRow: 'rcarried', readThrough: ['nabc', 'ndef', 'nabc', 'ngone'] }, deps)).toEqual({ node: 'Chain node and Other node' })
  })

  it('names a carried resolver that opens a connection of its own, whatever nodes it read through: the word it did not prove is its own', () => {
    expect(heldWordsOf({ ...said, resolverRow: 'rown', readThrough: ['nabc', 'ndef'] }, deps)).toEqual({ node: "Orivon's ENS resolver", resolver: true, carried: true })
  })

  it('names the carried resolver, without the mark of an installed one, when no node it read through is known', () => {
    const plain = { node: "Orivon's ENS resolver", resolver: true, carried: true }
    expect(heldWordsOf({ ...said, resolverRow: 'rcarried' }, deps)).toEqual(plain)
    expect(heldWordsOf({ ...said, resolverRow: 'rcarried', readThrough: ['ngone'] }, deps)).toEqual(plain)
  })
})
