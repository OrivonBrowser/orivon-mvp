import { describe, expect, it } from 'vitest'
import { detailText, ProblemNotes } from '../../diagnostics/problem-notes.js'
import { problemOf, reasonCode } from '../networks-problems.js'
import { buildNetworksView } from '../networks-view.js'
import type { NetworkFacts } from '../networks-view.js'

const NOW = 1_000_000_000_000

function facts (over: Partial<NetworkFacts> = {}): NetworkFacts {
  return {
    now: NOW,
    integrations: [],
    nodes: [],
    nym: { enabled: true, inUse: true, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } },
    ...over
  }
}

/** The problem each card of the view gives, by card id. */
function problems (read: NetworkFacts): Record<string, ReturnType<typeof problemOf>> {
  return Object.fromEntries(buildNetworksView(read).cards.map((card) => [card.id, problemOf(card, read)]))
}

const FAILED_NYM = { enabled: true, inUse: true, state: { state: 'failed' as const, reason: 'the Nym tunnel exited with code 3' }, tunnels: { connecting: 1, ready: 0 }, process: { startedAt: NOW - 60_000 } }

describe('a card that failed while switched on', () => {
  it('notes the Nym tunnel in `nym-tunnel`, with the card\'s words, the exit code as the code, and the number of tunnels in the detail', () => {
    expect(problems(facts({ nym: FAILED_NYM }))['nym']).toEqual({
      area: 'nym-tunnel',
      summary: 'Nym tunnel: Not running.',
      code: 'exit-3',
      detail: 'state failed: the Nym tunnel exited with code 3\n0 tunnels open, 1 connecting\nprocess started 2001-09-09T01:45:40.000Z'
    })
  })

  it('keeps a server the person typed out of the words, which a report sends, and in the detail, which reaches only the log', () => {
    const reason = 'configuration could not be prepared: cannot reach mynode.lan:5001 or 192.168.1.20:5001'
    const found = problems(facts({ nym: { ...FAILED_NYM, state: { state: 'failed', reason } } }))['nym']
    expect(found?.summary).toBe('Nym tunnel: Not running.')
    expect(found?.summary).not.toMatch(/5001|mynode|192\.168/)
    expect(found?.detail).toContain('192.168.1.20:5001')
  })

  it('gives words, a code and a detail that diagnostics accepts as they are', () => {
    const notes = new ProblemNotes(() => new Uint8Array(8).fill(1))
    const read = facts({ nym: FAILED_NYM })
    const found = problemOf(buildNetworksView(read).cards[0]!, read)!
    const note = notes.note(found, NOW)
    expect(note).toMatchObject({ area: 'nym-tunnel', summary: found.summary, code: 'exit-3' })
    expect(detailText(found.detail ?? '')).toContain('state failed: the Nym tunnel exited with code 3 | 0 tunnels open')
  })

  it('notes nothing for a node: its card is noted as an integration is, by its row\'s id (networks-source.test.ts)', () => {
    const node = { id: 'https://node.example#node', name: 'Node', health: { status: 'failing' as const, reason: 'it trapped', since: 1, strikes: 3 }, on: true, read: true, started: true }
    expect(problems(facts({ nodes: [node] }))[node.id]).toBeUndefined()
  })
})

describe('a card that did not fail', () => {
  it('notes nothing for a tunnel that runs, starts, sleeps or is off', () => {
    expect(Object.values(problems(facts())).every((found) => found === undefined)).toBe(true)
    expect(Object.values(problems(facts({ nym: { ...FAILED_NYM, enabled: false } }))).every((found) => found === undefined)).toBe(true)
  })
})

describe('reasonCode', () => {
  it('reads an exit code, even a negative one, and a stage, and otherwise gives the state', () => {
    expect(reasonCode('the verifier host exited with code -1', 'down')).toBe('exit--1')
    expect(reasonCode('the tunnel could not run (start): boom', 'failed')).toBe('stage-start')
    expect(reasonCode('something else', 'failed')).toBe('failed')
    expect(reasonCode('', 'failed')).toBe('failed')
  })

  it('always fits the code diagnostics accepts', () => {
    for (const words of ['exited with code 12', 'could not run (artifact)', '']) expect(reasonCode(words, 'failed')).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/)
  })
})
