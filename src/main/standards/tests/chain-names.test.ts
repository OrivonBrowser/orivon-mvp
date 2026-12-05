import { describe, expect, it } from 'vitest'
import { MAX_CHAIN_NAMES, nested, topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { chainNamesOf } from '../chain-names.js'

const text = { kind: 'string', maxLength: 253 } as const
const module = {
  functions: {
    resolve: { group: 'resolve', args: [{ name: 'name', type: text }], result: { kind: 'boolean' }, effect: 'network' },
    setRecord: { group: 'manage', args: [{ name: 'name', type: text }, { name: 'recordType', type: text }, { name: 'value', type: text }], result: { kind: 'boolean' }, effect: 'account' },
    owner: { group: 'owner', args: [{ name: 'account', type: text }], result: { kind: 'boolean' }, effect: 'network' },
    number: { group: 'resolve', args: [{ name: 'name', type: { kind: 'integer', min: 0, max: 9 } }], result: { kind: 'boolean' }, effect: 'network' }
  }
} as unknown as Pick<StandardModule, 'functions'>

describe('the names a chain carries', () => {
  it('takes the name a function was called with, in lower case', () => {
    expect(chainNamesOf(module, 'resolve', ['Alice.Fixturens'], undefined)).toEqual(['alice.fixturens'])
    expect(chainNamesOf(module, 'setRecord', ['alice.fixturens', 'contenthash', 'ipfs://x'], undefined)).toEqual(['alice.fixturens'])
  })

  it('carries nothing for a function that takes no name as a string, an argument that is not one, or a name that is empty or too long', () => {
    expect(chainNamesOf(module, 'owner', ['alice.fixturens'], undefined)).toBeUndefined()
    expect(chainNamesOf(module, 'number', [3], undefined)).toBeUndefined()
    expect(chainNamesOf(module, 'resolve', [''], undefined)).toBeUndefined()
    expect(chainNamesOf(module, 'resolve', ['a'.repeat(254)], undefined)).toBeUndefined()
    expect(chainNamesOf(module, 'resolve', [{ toString: () => 'x' }], undefined)).toBeUndefined()
    expect(chainNamesOf(module, 'nothing', ['alice.fixturens'], undefined)).toBeUndefined()
    expect(chainNamesOf(null, 'resolve', ['alice.fixturens'], undefined)).toBeUndefined()
  })

  it('keeps what the chain already carried, once each, the latest last and at most the bound', () => {
    expect(chainNamesOf(module, 'resolve', ['a.x'], ['b.x', 'a.x'])).toEqual(['b.x', 'a.x'])
    expect(chainNamesOf(module, 'owner', ['z'], ['b.x'])).toEqual(['b.x'])
    const full = Array.from({ length: MAX_CHAIN_NAMES }, (_, at) => `n${String(at)}.x`)
    const next = chainNamesOf(module, 'resolve', ['last.x'], full) ?? []
    expect(next).toHaveLength(MAX_CHAIN_NAMES)
    expect(next.at(-1)).toBe('last.x')
    expect(next[0]).toBe('n1.x')
  })

  it('reaches a call made inside the call that carried it', () => {
    const first = { ...topLevel('internal:browser', 1000, 5000), names: ['alice.fixturens'] }
    const inside = nested(first, 'internal:browser', 1000)
    expect(inside.ok && inside.context.names).toEqual(['alice.fixturens'])
    const plain = nested(topLevel('internal:browser', 1000, 5000), 'internal:browser', 1000)
    expect(plain.ok && plain.context.names).toBeUndefined()
  })
})
