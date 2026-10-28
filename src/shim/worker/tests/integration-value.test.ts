import { describe, expect, it } from 'vitest'
import { MAX_DEPTH, MAX_NODES, ValueError, fromTable, toTable } from '../integration-value.js'

const scalar = (tag: string, val?: unknown): Record<string, unknown> => (val === undefined ? { tag } : { tag, val })

describe('a value as a table of nodes', () => {
  it.each([
    ['null', null],
    ['a boolean', true],
    ['an integer', 42],
    ['a number', 1.5],
    ['text', 'héllo'],
    ['bytes', new Uint8Array([1, 2, 3])],
    ['an array', [1, 'two', [3]]],
    ['an object', { a: 1, b: { c: [true, null] } }],
    ['an empty array and object', { list: [], map: {} }]
  ])('round-trips %s', (_label, value) => {
    expect(fromTable(toTable(value))).toEqual(value)
  })

  it('writes each container before its members, so the table rule holds for what it writes', () => {
    const table = toTable({ a: [1, 2], b: 3 })
    expect(table.root).toBe(0)
    expect(table.nodes[0]).toEqual({ tag: 'object-of', val: [['a', 1], ['b', 2]] })
    expect(table.nodes[1]).toEqual({ tag: 'array-of', val: [3, 4] })
  })

  it('writes an integral number as an integer and any other as a number', () => {
    expect(toTable(7).nodes[0]).toEqual({ tag: 'integer', val: 7n })
    expect(toTable(7.5).nodes[0]).toEqual({ tag: 'number', val: 7.5 })
  })

  it('refuses a value the language has no node for', () => {
    for (const bad of [() => 1, Symbol('x'), new Date(), new Map(), Number.NaN, Infinity, 2n ** 63n, { f: () => 1 }]) {
      expect(() => toTable(bad)).toThrow(ValueError)
    }
  })

  it('refuses a value nested deeper than the language allows, and one with too many nodes', () => {
    let deep: unknown = 1
    for (let level = 0; level < MAX_DEPTH; level += 1) deep = [deep]
    expect(() => toTable(deep)).toThrow(/deeper/)
    expect(() => toTable(new Array(MAX_NODES).fill(0))).toThrow(/more than/)
  })

  it('reads a typed array of member indexes as jco lifts one', () => {
    expect(fromTable({ nodes: [scalar('array-of', new Uint32Array([1, 2])), scalar('integer', 1n), scalar('integer', 2n)], root: 0 })).toEqual([1, 2])
  })

  it('gives an object no prototype, so a name like __proto__ is a name', () => {
    const value = fromTable({ nodes: [scalar('object-of', [['__proto__', 1]]), scalar('integer', 1n)], root: 0 }) as Record<string, unknown>
    expect(Object.getPrototypeOf(value)).toBeNull()
    expect(Object.keys(value)).toEqual(['__proto__'])
  })
})

describe('a table that breaks the rule is refused before any node is expanded', () => {
  const leaf = scalar('integer', 1n)
  it.each([
    ['not a table', 'x'],
    ['no nodes', { nodes: [], root: 0 }],
    ['a root past the nodes', { nodes: [leaf], root: 1 }],
    ['a fractional root', { nodes: [leaf], root: 0.5 }],
    ['a node listed by no container', { nodes: [scalar('array-of', []), leaf], root: 0 }],
    ['a node listed twice', { nodes: [scalar('array-of', [1, 1]), leaf], root: 0 }],
    ['a node listed by two containers', { nodes: [scalar('array-of', [1, 2]), scalar('array-of', [3]), scalar('array-of', [3]), leaf], root: 0 }],
    ['a container that lists itself', { nodes: [scalar('array-of', [0])], root: 0 }],
    ['a cycle', { nodes: [scalar('array-of', [1]), scalar('array-of', [0])], root: 0 }],
    ['a member listed by a later container', { nodes: [scalar('array-of', []), scalar('array-of', [0])], root: 0 }],
    ['the root listed by a container', { nodes: [scalar('array-of', [1]), scalar('array-of', [])], root: 1 }],
    ['an index past the nodes', { nodes: [scalar('array-of', [5])], root: 0 }],
    ['a fractional index', { nodes: [scalar('array-of', [0.5])], root: 0 }],
    ['an unknown tag', { nodes: [scalar('function')], root: 0 }],
    ['a node with no tag', { nodes: [{}], root: 0 }],
    ['an integer that is not a bigint', { nodes: [scalar('integer', 1)], root: 0 }],
    ['an integer beyond 64 bits', { nodes: [scalar('integer', 2n ** 63n)], root: 0 }],
    ['an integer a number cannot hold exactly', { nodes: [scalar('integer', 2n ** 60n)], root: 0 }],
    ['a number that is not finite', { nodes: [scalar('number', Number.NaN)], root: 0 }],
    ['text that is not a string', { nodes: [scalar('text', 5)], root: 0 }],
    ['an object member that is not a pair', { nodes: [scalar('object-of', [['a']]), leaf], root: 0 }],
    ['a repeated name', { nodes: [scalar('object-of', [['a', 1], ['a', 2]]), leaf, leaf], root: 0 }]
  ])('refuses %s', (_label, table) => {
    expect(() => fromTable(table)).toThrow(ValueError)
  })

  it('checks every node first: a table with a malformed node far from the root is refused though the root is a scalar', () => {
    expect(() => fromTable({ nodes: [leaf, scalar('array-of', [9])], root: 0 })).toThrow(ValueError)
  })

  it('refuses a table over the node bound without walking it', () => {
    const nodes = new Array(MAX_NODES + 1).fill(leaf)
    expect(() => fromTable({ nodes, root: 0 })).toThrow(/between one and/)
  })

  it('refuses a chain deeper than the language allows', () => {
    const nodes: unknown[] = []
    for (let level = 0; level <= MAX_DEPTH; level += 1) nodes.push(scalar('array-of', [level + 1]))
    nodes.push(leaf)
    expect(() => fromTable({ nodes, root: 0 })).toThrow(/deeper/)
  })

  it('carries the code invalid', () => {
    expect(new ValueError('x').code).toBe('invalid')
  })
})

describe('a member list is bounded before it is walked', () => {
  it('refuses an array-like of an enormous length at once', () => {
    const table = { nodes: [{ tag: 'array-of', val: { length: 2 ** 32 - 2 } }], root: 0 }
    expect(() => fromTable(table as never)).toThrow(ValueError)
  })

  it('refuses an array node whose list is a plain object, and a list past the node bound', () => {
    expect(() => fromTable({ nodes: [{ tag: 'array-of', val: { length: 1 } }], root: 0 } as never)).toThrow(ValueError)
    expect(() => fromTable({ nodes: [{ tag: 'array-of', val: { length: MAX_NODES + 1 } }], root: 0 } as never)).toThrow(ValueError)
    expect(() => fromTable({ nodes: [{ tag: 'object-of', val: new Array(MAX_NODES + 1).fill(['a', 1]) }], root: 0 } as never)).toThrow(ValueError)
  })
})

