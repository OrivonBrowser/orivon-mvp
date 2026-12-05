// The newest IPNS sequence seen of each name is a list of the names read, shared by every site: a Clear drops it, and a retired space does not.
import { describe, expect, it } from 'vitest'
import { memorySequenceStore } from '../../../../protocols/ipfs/ipns.js'
import type { SequenceStore } from '../../../../protocols/ipfs/ipns.js'
import { fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createIpfsRow } from '../row.js'
import { storedSequences } from '../sequences.js'

function storage (initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { held: Map<string, string> } {
  const held = new Map(Object.entries(initial))
  return { held, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } }
}

describe('the IPNS sequences the page keeps', () => {
  it('are dropped from memory and from storage by clear, so a restart finds none', () => {
    const kept = storage()
    const sequences = storedSequences(kept)
    sequences.record('k51a', 7n)
    sequences.record('k51b', 9n)
    expect(kept.held.get('ipns-sequences')).toContain('k51a')
    sequences.clear?.()
    expect(sequences.highest('k51a')).toBeUndefined()
    expect(kept.held.has('ipns-sequences')).toBe(false)
    expect(storedSequences(kept).highest('k51b')).toBeUndefined()
    sequences.record('k51c', 1n)
    expect(sequences.highest('k51c')).toBe(1n)
  })

  it('are overwritten when storage refuses the removal, and a refused write keeps nothing in memory', () => {
    const kept = storage({ 'ipns-sequences': '{"k51a":"7"}' })
    kept.removeItem = () => { throw new Error('refused') }
    const sequences = storedSequences(kept)
    expect(sequences.highest('k51a')).toBe(7n)
    sequences.clear?.()
    expect(sequences.highest('k51a')).toBeUndefined()
    expect(storedSequences(kept).highest('k51a')).toBeUndefined()
  })

  it('are dropped when the browser says the person cleared cached data, and kept when it retires some spaces', () => {
    const sequences = memorySequenceStore()
    sequences.record('k51a', 7n)
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences })
    row.forget(['space-a'], false)
    expect(sequences.highest('k51a')).toBe(7n)
    row.forget([], true)
    expect(sequences.highest('k51a')).toBeUndefined()
  })

  it('are left alone by a Clear when the store has no way to drop them', () => {
    const plain: SequenceStore = { highest: () => 3n, record: () => {} }
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences: plain })
    expect(() => { row.forget([], true) }).not.toThrow()
  })
})
