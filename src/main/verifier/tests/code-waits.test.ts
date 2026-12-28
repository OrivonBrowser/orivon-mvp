import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { createCallTracker } from '../../standards/call-tracker.js'
import { createCodeWaits, MAX_OPEN_WAITS } from '../code-waits.js'

const WORDS: Readonly<Record<string, string>> = { ETH_NET_0_1_READONLY: 'your Ethereum node' }

function harness (): { waits: ReturnType<typeof createCodeWaits>, tracker: ReturnType<typeof createCallTracker> } {
  const tracker = createCallTracker({ now: () => 0 })
  return { tracker, waits: createCodeWaits({ tracker: () => tracker, waitWords: (code) => WORDS[code] }) }
}

const start = (id: number, code = 'ETH_NET_0_1_READONLY'): { id: number, code: string, onBehalfOf: string, state: 'start' } => ({ id, code, onBehalfOf: 'load of bisq.eth', state: 'start' })

describe('the waits the verifier host reports', () => {
  it('records a start as an internal call of the verifier on behalf of the load, and clears it at the end', () => {
    const { waits, tracker } = harness()
    waits.note(start(1))
    expect(tracker.list()).toMatchObject([{ caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', code: 'ETH_NET_0_1_READONLY', waitWords: 'your Ethereum node' }])
    waits.note({ ...start(1), state: 'end' })
    expect(tracker.list()).toEqual([])
  })

  it('records a start once, and ignores an end for a wait it never recorded', () => {
    const { waits, tracker } = harness()
    waits.note(start(1))
    waits.note(start(1))
    waits.note({ ...start(2), state: 'end' })
    expect(tracker.list()).toHaveLength(1)
  })

  it('words the wait with what the official module of the code says, as the verifier subsystem reads it', () => {
    const registry = createOfficialRegistry()
    const tracker = createCallTracker({ now: () => 0 })
    const waits = createCodeWaits({ tracker: () => tracker, waitWords: (code) => registry.lookup(code)?.waitWords })
    waits.note(start(1))
    expect(tracker.list()).toMatchObject([{ code: 'ETH_NET_0_1_READONLY', waitWords: 'your Ethereum node' }])
  })

  it('records nothing for a code no module defines', () => {
    const { waits, tracker } = harness()
    waits.note(start(1, 'NOT_A_CODE_0_1'))
    expect(tracker.list()).toEqual([])
  })

  it('records nothing before the standards exist', () => {
    const waits = createCodeWaits({ tracker: () => undefined, waitWords: (code) => WORDS[code] })
    expect(() => { waits.note(start(1)) }).not.toThrow()
  })

  it('clears every wait of a host that went away, so a failed host leaves none behind', () => {
    const { waits, tracker } = harness()
    waits.note(start(1))
    waits.note(start(2))
    waits.clear()
    expect(tracker.list()).toEqual([])
    waits.note({ ...start(1), state: 'end' })
    expect(tracker.list()).toEqual([])
  })

  it('holds no more than a bounded number of waits, whatever the host reports', () => {
    const { waits, tracker } = harness()
    for (let id = 1; id <= MAX_OPEN_WAITS + 10; id++) waits.note(start(id))
    expect(tracker.list()).toHaveLength(MAX_OPEN_WAITS)
  })
})
