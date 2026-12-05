// A space handed before anyone listens is held with the call that hands it, and the call goes on only once the listener has recorded it: a hand the listener refuses when it comes is a call refused,
// so no stamp is in use that the sender does not hold.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'
import { HAND_WAIT_MS, createRetiredSpaces } from '../retired-spaces.js'

const PRINCIPAL = 'integration:https://reader.example#reader'
const noted: NewProblem[] = []
beforeEach(() => { setProblemNoter((problem) => { noted.push(problem); return 'note' }) })
afterEach(() => {
  noted.length = 0
  setProblemNoter(() => undefined)
  vi.useRealTimers()
})

/** Settles every hand and says which went ahead: the call of one that rejects is never made. */
const settled = async (hands: ReadonlyArray<void | Promise<void>>): Promise<boolean[]> => await Promise.all(hands.map(async (hand) => await Promise.resolve(hand).then(() => true, () => false)))

describe('a space handed before anyone listens, replayed to a sender that has room for some', () => {
  it('goes ahead only for the ones the sender recorded: every stamp in use is one it holds', async () => {
    const spaces = createRetiredSpaces()
    const hands = Array.from({ length: 6 }, (_, at) => spaces.hand(PRINCIPAL, `stamp${String(at)}`, { site: 'bzz.orivon' }))
    const recorded: string[] = []
    spaces.listenHanded((_principal, space) => {
      if (recorded.length >= 4) throw fail('unavailable', 'the integration holds as much for this site as it may')
      recorded.push(space)
    })
    const went = await settled(hands)
    expect(went).toEqual([true, true, true, true, false, false])
    expect(recorded).toEqual(['stamp0', 'stamp1', 'stamp2', 'stamp3'])
    // What a call went ahead with, and what the sender holds, are the one set.
    expect(hands.flatMap((_hand, at) => went[at] === true ? [`stamp${String(at)}`] : [])).toEqual(recorded)
  })

  it('is noted once, with counts and no site, however many replays refuse', async () => {
    const spaces = createRetiredSpaces()
    const first = [spaces.hand(PRINCIPAL, 'one', { site: 'bzz.orivon' }), spaces.hand(PRINCIPAL, 'two', { site: 'bzz.orivon' })]
    spaces.listenHanded(() => { throw fail('unavailable', 'full') })
    await settled(first)
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'retired-spaces', code: 'hands-refused-on-replay', detail: '2/2' })
    expect(JSON.stringify(noted)).not.toContain('bzz.orivon')
    spaces.listenHanded(undefined)
    const second = spaces.hand(PRINCIPAL, 'three')
    spaces.listenHanded(() => { throw fail('unavailable', 'full') })
    await settled([second])
    expect(noted).toHaveLength(1)
  })

  it('is not noted when the sender recorded every one', async () => {
    const spaces = createRetiredSpaces()
    const hands = [spaces.hand(PRINCIPAL, 'one'), spaces.hand(PRINCIPAL, 'two')]
    spaces.listenHanded(() => {})
    expect(await settled(hands)).toEqual([true, true])
    expect(noted).toEqual([])
  })

  it('is refused when no listener came in time, and is not given to one that comes later', async () => {
    vi.useFakeTimers()
    const spaces = createRetiredSpaces()
    const late = spaces.hand(PRINCIPAL, 'late')
    const refused = expect(late).rejects.toMatchObject({ code: 'unavailable' })
    await vi.advanceTimersByTimeAsync(HAND_WAIT_MS + 1)
    await refused
    const heard: string[] = []
    spaces.listenHanded((_principal, space) => { heard.push(space) })
    expect(heard).toEqual([])
  })

  it('is recorded at once when a listener is there, as it was before', () => {
    const spaces = createRetiredSpaces()
    const heard: string[] = []
    spaces.listenHanded((_principal, space, to) => { heard.push(`${space} ${String(to.site)}`) })
    expect(spaces.hand(PRINCIPAL, 'now', { site: 'bzz.orivon' })).toBeUndefined()
    expect(heard).toEqual(['now bzz.orivon'])
  })
})

describe('a mount whose space is handed before anyone listens', () => {
  const HANDLE = 'p0123456789ab'
  const mount = { type: 'protocol-call', id: 1, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'host-key', deadlineMs: 1000, call: { fn: 'mount', name: 'hello', partition: 'host-key' } } as const

  function answering () {
    const spaces = createRetiredSpaces()
    const asked: unknown[][] = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, given, options) => { await options?.hostAsked?.(undefined); asked.push([...given]); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      handed: (provider, space, to) => spaces.hand(provider, space, to)
    })
    return { spaces, asked, answerer }
  }

  it('waits for the listener, and the row is asked once the sender recorded the space', async () => {
    const { spaces, asked, answerer } = answering()
    const answer = answerer.answer(mount, 1)
    await Promise.resolve()
    expect(asked).toEqual([])
    const heard: string[] = []
    spaces.listenHanded((_principal, space) => { heard.push(space) })
    expect(await answer).toMatchObject({ ok: true })
    expect(heard).toEqual(['host-key'])
    expect(asked).toEqual([['fixproto', 'hello', 'host-key']])
  })

  it('is answered `unavailable`, and the row is never asked, when the sender refuses it on replay', async () => {
    const { spaces, asked, answerer } = answering()
    const answer = answerer.answer(mount, 1)
    spaces.listenHanded(() => { throw fail('unavailable', 'the integration holds as much as it may') })
    expect(await answer).toEqual({ ok: false, code: 'unavailable' })
    expect(asked).toEqual([])
  })
})
