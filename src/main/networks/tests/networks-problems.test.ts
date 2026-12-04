import { describe, expect, it } from 'vitest'
import { detailText, ProblemNotes } from '../../diagnostics/problem-notes.js'
import type { LightClientView } from '../../verifier/status-view.js'
import { problemOf, reasonCode } from '../networks-problems.js'
import { buildNetworksView } from '../networks-view.js'
import type { NetworkFacts } from '../networks-view.js'

const NOW = 1_000_000_000_000
const VIEW = (over: Partial<LightClientView> = {}): LightClientView => ({ state: 'waiting', summary: 'On, and waiting.', checkpoint: 'Checkpoint 2 hours old, shipped with this release.', about: '', endpoints: [], ...over })

function facts (over: Partial<NetworkFacts> = {}): NetworkFacts {
  return {
    now: NOW,
    integrations: [],
    lightClient: { view: VIEW(), enabled: true, forcedOff: false },
    ipfs: { enabled: true, gatewaysOn: false, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } },
    swarm: { enabled: true, state: { state: 'off' }, traffic: { active: 0, bytes: 0 } },
    nym: { enabled: true, inUse: true, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } },
    ...over
  }
}

/** The problem each card of the view gives, by card id. */
function problems (read: NetworkFacts): Record<string, ReturnType<typeof problemOf>> {
  return Object.fromEntries(buildNetworksView(read).cards.map((card) => [card.id, problemOf(card, read)]))
}

const FAILED_NODE = { enabled: true, gatewaysOn: false, state: { state: 'failed' as const, reason: 'the IPFS node exited with code 1' }, traffic: { active: 2, bytes: 4096 }, process: { startedAt: NOW - 60_000 } }

describe('a card that failed while switched on', () => {
  it('notes the IPFS node in the area `ipfs-node`, with the card\'s words, the exit code as the code, and the rest as detail', () => {
    const found = problems(facts({ ipfs: FAILED_NODE }))['ipfs']
    expect(found).toEqual({
      area: 'ipfs-node',
      summary: 'IPFS node: Not running.',
      code: 'exit-1',
      detail: 'state failed: the IPFS node exited with code 1\n2 requests now, 4.0 KB read this session\nprocess started 2001-09-09T01:45:40.000Z'
    })
  })

  it('notes the Swarm node in `swarm-node`, with the stage a node says it stopped at as the code, and the tunnel that carried it', () => {
    const found = problems(facts({ swarm: { enabled: true, through: { name: 'Nym', seen: 'the Nym network' }, state: { state: 'failed', reason: 'the Swarm node could not run (port): address in use' }, traffic: { active: 0, bytes: 0 } } }))['swarm']
    expect(found).toMatchObject({ area: 'swarm-node', summary: 'Swarm node: Not running.', code: 'stage-port' })
    expect(found?.detail).toContain('connects through Nym')
  })

  it('notes the Nym tunnel in `nym-tunnel`, with the number of tunnels in the detail', () => {
    const found = problems(facts({ nym: { enabled: true, inUse: true, state: { state: 'failed', reason: 'the Nym tunnel exited with code 3' }, tunnels: { connecting: 1, ready: 0 } } }))['nym']
    expect(found).toEqual({
      area: 'nym-tunnel',
      summary: 'Nym tunnel: Not running.',
      code: 'exit-3',
      detail: 'state failed: the Nym tunnel exited with code 3\n0 tunnels open, 1 connecting'
    })
  })

  it('keeps a server the person typed out of the words, which a report sends, and in the detail, which reaches only the log', () => {
    const reason = 'configuration could not be prepared: cannot reach mynode.lan:5001 or 192.168.1.20:5001'
    const node = problems(facts({ ipfs: { ...FAILED_NODE, state: { state: 'failed', reason } } }))['ipfs']
    expect(node?.summary).toBe('IPFS node: Not running.')
    expect(node?.summary).not.toMatch(/5001|mynode|192\.168/)
    expect(node?.detail).toContain('192.168.1.20:5001')
  })

  it('gives words, a code and a detail that diagnostics accepts as they are', () => {
    const notes = new ProblemNotes(() => new Uint8Array(8).fill(1))
    const read = facts({ ipfs: FAILED_NODE })
    const found = problemOf(buildNetworksView(read).cards[0]!, read)!
    const note = notes.note(found, NOW)
    expect(note).toMatchObject({ area: 'ipfs-node', summary: found.summary, code: 'exit-1' })
    expect(detailText(found.detail ?? '')).toContain('state failed: the IPFS node exited with code 1 | 2 requests now')
  })
})

describe('a card that did not fail', () => {
  it('notes nothing for a node that runs, starts, sleeps or is off', () => {
    const read = facts({
      ipfs: { enabled: true, gatewaysOn: false, state: { state: 'ready', peers: 0 }, traffic: { active: 0, bytes: 0 } },
      swarm: { enabled: true, state: { state: 'starting' }, traffic: { active: 0, bytes: 0 } },
      nym: { enabled: true, inUse: true, state: { state: 'off' }, tunnels: { connecting: 0, ready: 0 } }
    })
    expect(Object.values(problems(read)).every((found) => found === undefined)).toBe(true)
    expect(Object.values(problems(facts({ ipfs: { ...FAILED_NODE, enabled: false } }))).every((found) => found === undefined)).toBe(true)
  })

  it('notes nothing for a node that failed after the person switched it off', () => {
    expect(problems(facts({ swarm: { enabled: false, state: { state: 'failed', reason: 'it stopped' }, traffic: { active: 0, bytes: 0 } } }))['swarm']).toBeUndefined()
  })
})

describe('reasonCode', () => {
  it('reads an exit code, even a negative one, and a stage, and otherwise gives the state', () => {
    expect(reasonCode('the verifier host exited with code -1', 'down')).toBe('exit--1')
    expect(reasonCode('the Swarm node could not run (start): boom', 'failed')).toBe('stage-start')
    expect(reasonCode('something else', 'failed')).toBe('failed')
    expect(reasonCode('', 'failed')).toBe('failed')
  })

  it('always fits the code diagnostics accepts', () => {
    for (const words of ['exited with code 12', 'could not run (artifact)', '']) expect(reasonCode(words, 'failed')).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/)
  })
})
