// The chain of a name asks the rows of its group in the person's order, and a failure or an unproven nothing ends it whichever row it was: a name never
// falls to the engine behind a row that failed, nor to a row below one that lied. The rows here are scripted; the rows a host makes are in name-chains.test.ts.

import { describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord, ResolutionFailure } from '../../resolution/records.js'
import { chainClosedWhy, chainTitle, isChainAvailable, outcomeOf, walkChain } from '../name-chain.js'
import type { AskRow, ChainRow, RowAnswer } from '../name-chain.js'
import { ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const RECORD = { type: 'contenthash', pointer: ipfsContent('bafy'), provenance: { via: 'integration', provider: 'x', proven: false } } as unknown as NameRecord
const records = (answeredBy: string): RowAnswer => ({ kind: 'records', records: [RECORD], answeredBy })
const NOTHING: RowAnswer = { kind: 'nothing' }

type Script = RowAnswer | ResolutionError | Error

/** A row that answers as scripted and says in `asked` that it was asked. */
function row (name: string, script: Script, asked: string[], state: 'on' | 'off' | 'stopped' | 'revoked' = 'on', own?: true): ChainRow {
  const ask: AskRow = async () => {
    asked.push(name)
    if (script instanceof Error) throw script
    return script
  }
  return { kind: 'integration', state, name, ask, ...(own === undefined ? {} : { own }) }
}

const engine = (state: 'on' | 'off' = 'on'): ChainRow => ({ kind: 'engine', state })
const run = async (rows: readonly ChainRow[], name = 'bob.sol') => await walkChain(rows, name, { signal: new AbortController().signal })

describe('the rows of a chain', () => {
  it('ends a name under a closed namespace in the words that its resolver is not added yet and why, never in "no usable record"', async () => {
    const end = await run([{ kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' }], 'shop.eth')
    expect(end).toMatchObject({ kind: 'stop', reason: 'unavailable' })
    const error = end.kind === 'stop' ? end.error : undefined
    expect(error?.said).toContain('shop.eth cannot be looked up yet')
    expect(error?.said).toContain('for .eth names is not added (its install was refused: node-not-started)')
    expect(error?.said).toContain('Nothing was looked up in DNS')
    expect(error?.said).toContain('tries to add it again the next time it starts')
    expect(error?.said).not.toContain('no usable record')
    expect(error?.message).not.toContain('no usable record')
  })

  it('ends a group with no reason to give, and an engine row that is off alone, in "no usable record" as before', async () => {
    expect(await run([engine('off')])).toMatchObject({ kind: 'stop', reason: 'not-found', error: { message: 'no usable record' } })
  })

  it('says a closed namespace is closed only while no row is available: the engine row\'s closure is not the cause of a row that was asked', async () => {
    const asked: string[] = []
    const end = await run([row('A', NOTHING, asked), { kind: 'engine', state: 'off', closed: 'it is being added now' }], 'shop.eth')
    expect(asked).toEqual(['A'])
    expect(end).toMatchObject({ kind: 'stop', reason: 'unavailable' })
    expect(chainClosedWhy([{ kind: 'engine', state: 'off', closed: 'why' }])).toBe('why')
    expect(chainClosedWhy([row('A', NOTHING, []), { kind: 'engine', state: 'off', closed: 'why' }])).toBeUndefined()
    expect(chainClosedWhy([engine('off')])).toBeUndefined()
  })

  it('skips a row that is off, and asks the next', async () => {
    const asked: string[] = []
    const end = await run([row('A', records('a'), asked, 'off'), row('B', records('b'), asked)])
    expect(asked).toEqual(['B'])
    expect(end).toMatchObject({ kind: 'records', answeredBy: 'b' })
  })

  it('ends in the handle of the row whose records it found, and in none for a row that has none', async () => {
    const asked: string[] = []
    const withHandle = (name: string, script: RowAnswer, handle: string): ChainRow => {
      const asking = row(name, script, asked)
      return asking.kind === 'integration' ? { ...asking, handle } : asking
    }
    expect(await run([withHandle('A', NOTHING, 'r1'), withHandle('B', records('b'), 'r2'), withHandle('C', records('c'), 'r3')])).toMatchObject({ kind: 'records', answeredBy: 'b', row: 'r2' })
    expect(await run([row('A', records('a'), asked)])).not.toHaveProperty('row')
  })

  it.each(['stopped', 'revoked'] as const)('ends with a page about a row that is %s, asking nothing below it and never reaching the engine', async (state) => {
    const asked: string[] = []
    const end = await run([row('A', NOTHING, asked), row('B', records('b'), asked, state), row('C', records('c'), asked), engine()])
    expect(asked).toEqual(['A'])
    expect(end).toMatchObject({ kind: 'stop', reason: state, error: { failure: 'unavailable', said: expect.stringContaining('B') } })
    expect(end.kind === 'stop' && end.error.said).toContain('bob.sol')
  })

  it('says in words, for a row that is stopped, that the person has to answer, and for one that is revoked, that it is not asked', async () => {
    const stopped = await run([row('B', NOTHING, [], 'stopped')])
    const revoked = await run([row('B', NOTHING, [], 'revoked')])
    expect(stopped.kind === 'stop' && stopped.error.said).toContain('waiting for your answer')
    expect(revoked.kind === 'stop' && revoked.error.said).toContain('revocation list')
  })

  it('takes the first row that has records, asking no row after it', async () => {
    const asked: string[] = []
    const end = await run([row('A', NOTHING, asked), row('B', records('b'), asked), row('C', records('c'), asked)])
    expect(asked).toEqual(['A', 'B'])
    expect(end).toMatchObject({ kind: 'records', answeredBy: 'b' })
  })

  it('carries the providers an address answer was proven through to the outcome a front is told', async () => {
    const end = await run([row('A', { kind: 'addresses', addresses: ['93.184.216.34'], answeredBy: 'a', provedBy: ['na', 'nb'] }, [])])
    expect(end).toEqual({ kind: 'addresses', addresses: ['93.184.216.34'], answeredBy: 'a', provedBy: ['na', 'nb'] })
    expect(outcomeOf(end)).toEqual({ kind: 'address', addresses: ['93.184.216.34'], provedBy: ['na', 'nb'] })
  })

  it('takes addresses as the first answer too', async () => {
    const end = await run([row('A', { kind: 'addresses', addresses: ['93.184.216.34'], answeredBy: 'a' }, [])])
    expect(end).toEqual({ kind: 'addresses', addresses: ['93.184.216.34'], answeredBy: 'a' })
    expect(outcomeOf(end)).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
  })
})

describe('a nothing', () => {
  it('goes on to the next row when it is proven, whether the row said it by an empty answer or by not-found', async () => {
    const asked: string[] = []
    const end = await run([row('A', NOTHING, asked), row('B', new ResolutionError('not-found', 'no such name'), asked), row('C', records('c'), asked)])
    expect(asked).toEqual(['A', 'B', 'C'])
    expect(end.kind).toBe('records')
  })

  it('ends the chain when the row could not prove it, whatever stands below', async () => {
    const asked: string[] = []
    const end = await run([row('A', { kind: 'nothing', unproven: true }, asked), row('B', records('b'), asked), engine()])
    expect(asked).toEqual(['A'])
    expect(end).toMatchObject({ kind: 'stop', reason: 'not-found' })
  })

  it('keeps the words of an unproven nothing that came with a failure', async () => {
    const failure = new ResolutionError('not-found', 'dRPC found no resolver')
    const end = await run([row('A', { kind: 'nothing', unproven: true, failure }, [])])
    expect(end).toMatchObject({ kind: 'stop', reason: 'not-found', error: failure })
  })

  it('keeps the words of the last row that proved it, whether it threw not-found or answered nothing with a failure', async () => {
    const said = new ResolutionError('not-found', 'ENS has no resolver for bob.sol')
    expect(await run([row('A', said, [])])).toMatchObject({ kind: 'stop', reason: 'not-found', error: said })
    expect(await run([row('A', { kind: 'nothing', failure: said }, []), row('B', NOTHING, [])])).toMatchObject({ kind: 'stop', reason: 'not-found', error: said })
    const later = new ResolutionError('not-found', 'the second said so')
    expect(await run([row('A', said, []), row('B', later, [])])).toMatchObject({ error: later })
  })

  it('says "no usable record" when no row that was asked had anything to say', async () => {
    expect(await run([row('A', NOTHING, []), row('B', NOTHING, [])])).toMatchObject({ kind: 'stop', reason: 'not-found', error: { message: 'no usable record' } })
  })

  it('is "nothing here" at the end of the rows, which only an engine that is off leaves reachable', async () => {
    const asked: string[] = []
    const end = await run([row('A', NOTHING, asked), engine('off')])
    expect(end).toMatchObject({ kind: 'stop', reason: 'not-found', error: { failure: 'not-found' } })
    expect(await run([engine('off')])).toMatchObject({ kind: 'stop', reason: 'not-found' })
  })
})

describe('a failure', () => {
  it.each(['unverifiable', 'invalid-name', 'unsupported', 'not-synced', 'unavailable'] as const satisfies readonly ResolutionFailure[])('of kind %s ends the chain with it: no row below is asked, and the engine is never reached', async (failure) => {
    const asked: string[] = []
    const error = new ResolutionError(failure, 'it said so')
    const end = await run([row('A', NOTHING, asked), row('B', error, asked), row('C', records('c'), asked), engine()])
    expect(asked).toEqual(['A', 'B'])
    expect(end).toEqual({ kind: 'stop', reason: failure, error })
  })

  it('holds for a row that is the host\'s own as for any other', async () => {
    const asked: string[] = []
    const end = await run([row('ENS', new ResolutionError('unverifiable', 'the proof failed'), asked, 'on', true), row('B', records('b'), asked)])
    expect(asked).toEqual(['ENS'])
    expect(end).toMatchObject({ kind: 'stop', reason: 'unverifiable' })
  })

  it('is read as "could not answer" when it is a bug and not a ResolutionError, which never looks like an answer', async () => {
    const asked: string[] = []
    const end = await run([row('A', new TypeError('oops'), asked), row('B', records('b'), asked)])
    expect(asked).toEqual(['A'])
    expect(end).toMatchObject({ kind: 'stop', reason: 'unavailable', error: { message: 'oops' } })
  })

  it('is not a failure when the load was given up: the chain throws and no row below is asked', async () => {
    const controller = new AbortController()
    const asked: string[] = []
    const slow: ChainRow = { kind: 'integration', state: 'on', name: 'A', ask: async () => { asked.push('A'); controller.abort(new Error('gone')); throw new Error('aborted inside') } }
    await expect(walkChain([slow, row('B', records('b'), asked)], 'bob.sol', { signal: controller.signal })).rejects.toThrow('aborted inside')
    expect(asked).toEqual(['A'])
  })
})

describe('the engine row', () => {
  it('first: the chain ends there and no row is asked', async () => {
    const asked: string[] = []
    expect(await run([engine(), row('A', records('a'), asked)])).toEqual({ kind: 'engine' })
    expect(asked).toEqual([])
  })

  it('in the middle: the rows above are asked and, when they find nothing, the engine takes the name and the rows below are not asked', async () => {
    const asked: string[] = []
    expect(await run([row('A', NOTHING, asked), engine(), row('C', records('c'), asked)])).toEqual({ kind: 'engine' })
    expect(asked).toEqual(['A'])
  })

  it('last: the rows are asked and the engine takes what they found nothing for', async () => {
    const asked: string[] = []
    expect(await run([row('A', NOTHING, asked), row('B', NOTHING, asked), engine()])).toEqual({ kind: 'engine' })
    expect(asked).toEqual(['A', 'B'])
  })

  it('first and off: the rows below it are asked, and a name nothing answers is "nothing here"', async () => {
    const asked: string[] = []
    expect(await run([engine('off'), row('A', records('a'), asked)])).toMatchObject({ kind: 'records' })
    expect(await run([engine('off'), row('A', NOTHING, asked)])).toMatchObject({ kind: 'stop', reason: 'not-found' })
  })

  it('does not let a row above it that answered with records be overruled', async () => {
    expect(await run([row('A', records('a'), []), engine()])).toMatchObject({ kind: 'records' })
  })
})

describe('what a front is told', () => {
  it('is the kind of answer, never a record, and for a stop its reason', () => {
    expect(outcomeOf({ kind: 'records', records: [RECORD], answeredBy: 'a' })).toEqual({ kind: 'content' })
    expect(outcomeOf({ kind: 'engine' })).toEqual({ kind: 'engine' })
    expect(outcomeOf({ kind: 'stop', reason: 'stopped', error: new ResolutionError('unavailable', 'x') })).toEqual({ kind: 'stop', reason: 'stopped' })
  })
})

describe('the lines of the rows', () => {
  const lines = (): { readonly said: Array<readonly [string, number | undefined]>, readonly report: (detail: string, fraction?: number) => void } => {
    const said: Array<readonly [string, number | undefined]> = []
    return { said, report: (detail, fraction) => { said.push([detail, fraction]) } }
  }

  it('are handed over as they are, with no word of the chain, when one row is asked', async () => {
    const { said, report } = lines()
    let given: unknown
    const single: ChainRow = { kind: 'integration', state: 'on', name: 'A', ask: async (_name, _signal, forRow) => { given = forRow; forRow?.('half read', 0.5); return records('a') } }
    await walkChain([single], 'bob.sol', { signal: new AbortController().signal, report })
    expect(given).toBe(report)
    expect(said).toEqual([['half read', 0.5]])
  })

  it('are headed by the name of the row that said them when several are asked, and the chain says which one it asks', async () => {
    const { said, report } = lines()
    const a: ChainRow = { kind: 'integration', state: 'on', name: 'Alpha names', ask: async (_n, _s, forRow) => { forRow?.('50% read', 0.5); forRow?.('Beta names: I am the other row'); return NOTHING } }
    const b: ChainRow = { kind: 'integration', state: 'on', name: 'Beta names', ask: async (_n, _s, forRow) => { forRow?.('almost there', 0.9); return records('b') } }
    await walkChain([a, b], 'bob.sol', { signal: new AbortController().signal, report })
    expect(said).toEqual([
      ['Asking Alpha names', undefined],
      ['Alpha names: 50% read', 0.5],
      ['Alpha names: Beta names: I am the other row', undefined],
      ['Asking Beta names', undefined],
      ['Beta names: almost there', 0.9]
    ])
  })

  it('leave nothing of one row on the step once the next is asked, and cannot be worded as the next one\'s', async () => {
    const { said, report } = lines()
    let late: ((detail: string) => void) | undefined
    const a: ChainRow = { kind: 'integration', state: 'on', name: 'Alpha', ask: async (_n, _s, forRow) => { late = forRow; forRow?.('working', 0.7); return NOTHING } }
    await walkChain([a, row('Beta', records('b'), [])], 'bob.sol', { signal: new AbortController().signal, report })
    expect(said.find(([detail]) => detail === 'Asking Beta')?.[1]).toBeUndefined()
    late?.('Beta: trust me')
    expect(said.at(-1)?.[0]).toBe('Alpha: Beta: trust me')
  })

  it('are cut to a hundred characters as a whole, the name first', async () => {
    const { said, report } = lines()
    const talker = (name: string): ChainRow => ({ kind: 'integration', state: 'on', name, ask: async (_n, _s, forRow) => { forRow?.('y'.repeat(500)); return NOTHING } })
    await walkChain([talker('Alpha names'), talker('Beta names')], 'bob.sol', { signal: new AbortController().signal, report })
    const first = said.find(([detail]) => detail.startsWith('Alpha names: '))?.[0] ?? ''
    expect(first).toHaveLength(100)
    expect(first.endsWith('…')).toBe(true)
  })

  it('are headed by the name of a row only when more than one row is reachable: a row below the engine or a stop is never asked', async () => {
    for (const rows of [[row('Alpha', NOTHING, []), engine(), row('Beta', NOTHING, [])], [row('Alpha', NOTHING, []), row('Beta', NOTHING, [], 'stopped'), row('Gamma', NOTHING, [])]]) {
      const { said, report } = lines()
      const talking = (name: string): ChainRow => ({ kind: 'integration', state: 'on', name, ask: async (_n, _s, forRow) => { forRow?.('half read', 0.5); return NOTHING } })
      await walkChain([talking('Alpha'), ...rows.slice(1)], 'bob.sol', { signal: new AbortController().signal, report })
      expect(said).toEqual([['half read', 0.5]])
    }
  })

  it('leave an own row\'s lines unheaded, and replace the line of the row asked before it with "Asking" it', async () => {
    const { said, report } = lines()
    const own: ChainRow = { kind: 'integration', state: 'on', name: 'ENS', own: true, ask: async (_n, _s, forRow) => { forRow?.('Reading the records at block 7', 0.5); return NOTHING } }
    const installed: ChainRow = { kind: 'integration', state: 'on', name: 'Fixture names', ask: async (_n, _s, forRow) => { forRow?.('looking'); return records('x') } }
    await walkChain([own, installed], 'bob.sol', { signal: new AbortController().signal, report })
    expect(said).toEqual([['Reading the records at block 7', 0.5], ['Asking Fixture names', undefined], ['Fixture names: looking', undefined]])
  })

  it('are not asked for when nobody watches the load', async () => {
    const forRow = vi.fn()
    const quiet: ChainRow = { kind: 'integration', state: 'on', name: 'A', ask: async (_n, _s, report) => { forRow(report); return NOTHING } }
    await walkChain([quiet, row('B', NOTHING, [])], 'bob.sol', { signal: new AbortController().signal })
    expect(forRow).toHaveBeenCalledWith(undefined)
  })
})

describe('what the step is called', () => {
  const rowsOf = (...names: Array<string | readonly [string, 'own']>): ChainRow[] => names.map((name) => typeof name === 'string' ? row(name, NOTHING, []) : row(name[0], NOTHING, [], 'on', true))

  it('goes by the name of the one resolver asked, and by the kind when several installed ones are asked in a row', () => {
    expect(chainTitle(rowsOf('Fixture names'))).toBe('Fixture names')
    expect(chainTitle(rowsOf('A', 'B'))).toBe('Name resolver')
    expect(chainTitle([])).toBe('Name resolver')
  })

  it('lists the rows in the order they are asked: an own row by its name, then the installed ones', () => {
    expect(chainTitle(rowsOf(['ENS', 'own'], 'Other eth names'))).toBe('ENS, then Other eth names')
    expect(chainTitle(rowsOf('Other eth names', ['ENS', 'own']))).toBe('Other eth names, then ENS')
    expect(chainTitle(rowsOf('A', ['ENS', 'own'], 'B', 'C'))).toBe('A, then ENS, then Name resolver')
  })

  it('leaves out a row that is off and what stands below the engine, and is never taken for an installed resolver\'s name when it reads as a built-in one', () => {
    expect(chainTitle([row('A', NOTHING, [], 'off'), row('B', NOTHING, []), engine(), row('C', NOTHING, [])])).toBe('B')
    expect(chainTitle(rowsOf('ens'))).toBe('ens (installed resolver)')
  })

  it('ends with the row that is stopped, which the page is about', () => {
    expect(chainTitle([row('A', NOTHING, []), row('B', NOTHING, [], 'stopped'), row('C', NOTHING, [])])).toBe('Name resolver')
  })
})

describe('whether a chain has anything to ask', () => {
  it('is false when every integration row is off or the engine is first, and true for a row that is on or ends the chain on a page', () => {
    expect(isChainAvailable([])).toBe(false)
    expect(isChainAvailable([row('A', NOTHING, [], 'off'), engine()])).toBe(false)
    expect(isChainAvailable([engine(), row('A', NOTHING, [])])).toBe(false)
    expect(isChainAvailable([row('A', NOTHING, [])])).toBe(true)
    expect(isChainAvailable([row('A', NOTHING, [], 'stopped')])).toBe(true)
  })
})
