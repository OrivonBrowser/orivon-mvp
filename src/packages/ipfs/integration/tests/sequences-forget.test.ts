// The newest IPNS sequence seen of each name is a list of the names read, shared by every site: a Clear drops it, and a retired space does not.
import { describe, expect, it } from 'vitest'
import { memorySequenceStore } from '../../../../protocols/ipfs/ipns.js'
import type { SequenceStore } from '../../../../protocols/ipfs/ipns.js'
import { fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createIpfsRow } from '../row.js'
import { storedSequences } from '../sequences.js'

function storage (initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { held: Map<string, string> } {
  const held = new Map(Object.entries(initial))
  return { held, getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) } }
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
    expect(kept.held.get('ipns-sequences')).toBe('{}')
    expect(storedSequences(kept).highest('k51b')).toBeUndefined()
    sequences.record('k51c', 1n)
    expect(sequences.highest('k51c')).toBe(1n)
  })

  it('are dropped from memory when storage refuses the write, and clear says it could not drop them from storage, where the next start reads them again', () => {
    const kept = storage({ 'ipns-sequences': '{"k51a":"7"}' })
    const sequences = storedSequences({ getItem: kept.getItem, setItem: () => { throw new Error('refused') } })
    expect(sequences.highest('k51a')).toBe(7n)
    expect(() => { sequences.clear?.() }).toThrow('could not be dropped')
    expect(sequences.highest('k51a')).toBeUndefined()
    expect(storedSequences(kept).highest('k51a')).toBe(7n)
  })

  it('are not counted as dropped by a Clear when storage refused the write: the page\'s handler rejects, after it dropped everything it held in memory, so the browser tells the Clear again', async () => {
    const kept = storage({ 'ipns-sequences': '{"k51a":"7"}' })
    let refusing = true
    const sequences = storedSequences({ getItem: kept.getItem, setItem: (key, value) => { if (refusing) throw new Error('refused'); kept.setItem(key, value) } })
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences })
    await expect(row.forget([], true)).rejects.toThrow('could not be dropped')
    expect(sequences.highest('k51a')).toBeUndefined()
    // Told again at the next start, when the names are read back, and storage takes the write: the Clear is done.
    refusing = false
    const again = storedSequences({ getItem: kept.getItem, setItem: kept.setItem })
    expect(again.highest('k51a')).toBe(7n)
    const rowAgain = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences: again })
    await expect(rowAgain.forget([], true)).resolves.toBeUndefined()
    expect(kept.held.get('ipns-sequences')).toBe('{}')
    expect(storedSequences(kept).highest('k51a')).toBeUndefined()
  })

  it('does not touch the names when a space is retired, so a storage that refuses a write fails no Delete', async () => {
    const kept = storage({ 'ipns-sequences': '{"k51a":"7"}' })
    const sequences = storedSequences({ getItem: kept.getItem, setItem: () => { throw new Error('refused') } })
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences })
    await expect(row.forget(['space-a'], false)).resolves.toBeUndefined()
    expect(sequences.highest('k51a')).toBe(7n)
  })

  it('are dropped when the browser says the person cleared cached data, and kept when it retires some spaces', async () => {
    const sequences = memorySequenceStore()
    sequences.record('k51a', 7n)
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences })
    await row.forget(['space-a'], false)
    expect(sequences.highest('k51a')).toBe(7n)
    await row.forget([], true)
    expect(sequences.highest('k51a')).toBeUndefined()
  })

  it('are left alone by a Clear when the store has no way to drop them', async () => {
    const plain: SequenceStore = { highest: () => 3n, record: () => {} }
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, sequences: plain })
    await expect(row.forget([], true)).resolves.toBeUndefined()
  })
})
