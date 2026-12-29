import { describe, expect, it } from 'vitest'
import { answerOf, chosenGroup, codeRuns, countWords, footWords, lineOf, NOBODY_WORDS, NOTHING_ON_WORDS, providersOf, SWITCHED_OFF_WORDS } from '../nodes-model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

function group (key: string, extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in', ...extra }
}

function row (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type: 'network-node', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const ETH = group('ETH_PRICE_0_1', { nodeKind: 'price', title: 'Ether price', serves: 'The price of ether in a fiat currency.', heading: 'Ether price · ETH_PRICE_0_1' })
const IPFS = group('IPFS_0_1', { nodeKind: 'network', title: 'IPFS' })
const CHAIN = group('ETH_NET_0_1', { nodeKind: 'chain', title: 'Ethereum network', servedBy: [{ id: 'helios', key: 'ETH_NET_0_1_READONLY' }] })
const MINE = group('MINE_0_1@x.eth', { nodeKind: 'other' })

const SNAPSHOT: Snapshot = {
  rows: [
    row('a', 'ETH_PRICE_0_1', 0, { state: 'off' }),
    row('b', 'ETH_PRICE_0_1', 1),
    row('c', 'IPFS_0_1', 0, { state: 'off' }),
    row('helios', 'ETH_NET_0_1_READONLY', 0)
  ],
  groups: [ETH, IPFS, CHAIN, MINE],
  gaps: []
}

describe('who answers a code', () => {
  it('is the first provider that is on, and the one before it that is off is passed over', () => {
    const rows = [row('a', 'K', 0, { state: 'off' }), row('b', 'K', 1), row('c', 'K', 2)]
    expect(answerOf(rows)).toEqual({ first: rows[1], words: 'B' })
  })

  it('passes over a row Orivon turned off, which no switch brings back', () => {
    const rows = [row('a', 'K', 0, { turnedOff: 'It failed its tests' }), row('b', 'K', 1)]
    expect(answerOf(rows).first?.id).toBe('b')
  })

  it('passes over a row whose provider is switched off, which the router goes past', () => {
    const rows = [row('a', 'K', 0, { switchedOff: true }), row('b', 'K', 1)]
    expect(answerOf(rows).first?.id).toBe('b')
  })

  it('says the providers are switched off when every one that is on is, and that nothing is on when the rest are off', () => {
    expect(answerOf([row('a', 'K', 0, { switchedOff: true })])).toEqual({ first: undefined, words: SWITCHED_OFF_WORDS })
    expect(answerOf([row('a', 'K', 0, { switchedOff: true }), row('b', 'K', 1, { state: 'off' })]).words).toBe(SWITCHED_OFF_WORDS)
    expect(answerOf([row('a', 'K', 0, { switchedOff: true, state: 'off' })]).words).toBe(NOTHING_ON_WORDS)
    expect(lineOf({ rows: [row('a', 'K', 0, { switchedOff: true })], groups: [group('K')], gaps: [] }, group('K')).label).toBe('K, K, switched off')
  })

  it('says why nothing answers: no provider at all, or none that is on', () => {
    expect(answerOf([])).toEqual({ first: undefined, words: NOBODY_WORDS })
    expect(answerOf([row('a', 'K', 0, { state: 'off' })])).toEqual({ first: undefined, words: NOTHING_ON_WORDS })
  })
})

describe('the line of a code', () => {
  it('names the code by its title and the answering provider, and reads as one sentence for a screen reader', () => {
    const line = lineOf(SNAPSHOT, ETH)
    expect(line).toMatchObject({ title: 'Ether price', code: 'ETH_PRICE_0_1', answer: 'B', label: 'Ether price, ETH_PRICE_0_1, answered by B' })
    expect(line.first?.id).toBe('b')
  })

  it('wears the mark of the answering provider, else of the head of the order, else of nobody', () => {
    expect(lineOf(SNAPSHOT, ETH).mark?.id).toBe('b')
    const allOff: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.map((each) => each.key === ETH.key ? { ...each, state: 'off' as const } : each) }
    expect(lineOf(allOff, ETH)).toMatchObject({ first: undefined, answer: NOTHING_ON_WORDS })
    expect(lineOf(allOff, ETH).mark?.id).toBe('a')
    expect(lineOf(SNAPSHOT, MINE).mark).toBeUndefined()
  })

  it('names a code the browser holds no module for by the code alone', () => {
    expect(lineOf(SNAPSHOT, MINE)).toMatchObject({ title: 'MINE_0_1@x.eth', answer: NOBODY_WORDS, label: 'MINE_0_1@x.eth, MINE_0_1@x.eth, nobody provides this yet' })
  })

  it('counts the rows stored under another key that serve the code among its providers, after its own', () => {
    expect(providersOf(SNAPSHOT, CHAIN).map((each) => each.id)).toEqual(['helios'])
    expect(lineOf(SNAPSHOT, CHAIN).answer).toBe('HELIOS')
  })
})

describe('the codes listed under their kinds', () => {
  it('keeps the runs of one kind main ordered, each under its heading, and a line for every group', () => {
    const runs = codeRuns(SNAPSHOT, 'network-node')
    expect(runs.map((run) => [run.kind, run.heading, run.lines.map((line) => line.code)])).toEqual([
      ['price', 'Price nodes', ['ETH_PRICE_0_1']],
      ['network', 'Network nodes', ['IPFS_0_1']],
      ['chain', 'Chain nodes', ['ETH_NET_0_1']],
      ['other', 'Other nodes', ['MINE_0_1@x.eth']]
    ])
  })

  it('lists no groups of another type', () => {
    const other = group('catalogue', { type: 'catalogue' })
    expect(codeRuns({ ...SNAPSHOT, groups: [...SNAPSHOT.groups, other] }, 'network-node').flatMap((run) => run.lines.map((line) => line.code))).not.toContain('catalogue')
  })
})

describe('the chosen code', () => {
  const groups = SNAPSHOT.groups

  it('is the one the address names', () => {
    expect(chosenGroup(groups, 'IPFS_0_1')).toBe(IPFS)
  })

  it('is the first listed when the address names none, and when it names a code that is not listed', () => {
    expect(chosenGroup(groups, undefined)).toBe(ETH)
    expect(chosenGroup(groups, 'GONE_0_1')).toBe(ETH)
  })

  it('is none when no code is listed', () => {
    expect(chosenGroup([], 'IPFS_0_1')).toBeUndefined()
  })
})

describe('the words over and under the providers', () => {
  it('counts them', () => {
    expect([0, 1, 2, 5].map(countWords)).toEqual(['No provider', 'One provider', '2 providers', '5 providers'])
  })

  it('says there is nothing to put in order with one provider, and how the order works with several', () => {
    expect(footWords(1)).toBe('This code has one provider, so there is nothing to put in order. Turn it off and sites get no answer for it.')
    expect(footWords(3)).toContain('The first provider that is on answers')
    expect(footWords(3)).toContain('Alt and an arrow key')
    expect(footWords(0)).toBeNull()
  })
})
