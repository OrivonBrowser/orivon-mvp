import { describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import { FIRST_ASK_MS, LONGEST_ASK_MS } from '../../../../integrations/offer-wait.js'
import { GNOSIS_VALUE, HELD_CONDITION, HELD_WORDS, SETTINGS_VALUE, WAITING_CONDITION, WAITING_WORDS, askOffer, carryGate, importOffered } from '../carry.js'
import type { ImportDeps, OfferFetch } from '../carry.js'
import { CARRY_KEY, GNOSIS_SETTINGS_KEY, SETTINGS_KEY, readCarryNote, readSettings } from '../servers.js'

const OFFERED = { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: '', pending: ['beacon'], skipped: ['https://192.168.1.20:8545/••••'] }
const offerBody = (value: unknown = OFFERED): unknown => ({ files: [], values: { [SETTINGS_VALUE]: typeof value === 'string' ? value : JSON.stringify(value) } })

type Answer = { status: number, body?: unknown } | Error

interface Door extends OfferFetch {
  readonly asked: string[]
  readonly said: unknown[]
}

/** A door that answers the list with `answers` in turn (the last one after that), and takes the page's word. */
function door (answers: readonly Answer[], done: { ok: boolean } = { ok: true }): Door {
  let index = 0
  const asked: string[] = []
  const said: unknown[] = []
  const fetch: OfferFetch = async (input, init) => {
    asked.push(input)
    if (input === OFFER_DONE) {
      said.push(JSON.parse(init?.body ?? 'null'))
      return { ok: done.ok, status: done.ok ? 204 : 500, json: async () => undefined }
    }
    const answer = answers[Math.min(index++, answers.length - 1)] as Answer
    if (answer instanceof Error) throw answer
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => { if (answer.body === undefined) throw new SyntaxError('no body'); return answer.body } }
  }
  return Object.assign(fetch, { asked, said })
}

function memory (initial: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { readonly values: Map<string, string>, writes: string[], failOn: string | undefined } {
  const values = new Map(Object.entries(initial))
  const store = {
    values,
    writes: [] as string[],
    failOn: undefined as string | undefined,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (store.failOn === key) throw new Error('the storage is full')
      store.writes.push(key)
      values.set(key, value)
    },
    removeItem: (key: string) => { values.delete(key) }
  }
  return store
}

function clock (): { readonly sleep: (ms: number) => Promise<void>, readonly waited: number[], readonly reports: Array<[string, string | undefined]>, readonly condition: (id: string, words?: string) => void } {
  const waited: number[] = []
  const reports: Array<[string, string | undefined]> = []
  return { sleep: async (ms) => { waited.push(ms) }, waited, reports, condition: (id, words) => { reports.push([id, words]) } }
}

const depsOf = (fetch: OfferFetch, storage = memory(), time = clock()): ImportDeps & { readonly storage: ReturnType<typeof memory> } => ({ fetch, storage, sleep: time.sleep, condition: time.condition })

describe('the door\'s three answers', () => {
  it('reads a 404, a door that is not there and a door that fails as none', async () => {
    expect(await askOffer(door([{ status: 404 }]))).toEqual({ kind: 'none' })
    expect(await askOffer(door([new TypeError('Failed to fetch')]))).toEqual({ kind: 'none' })
  })

  it('reads a 503 that says not-ready as not ready, and any other 503 as unreadable', async () => {
    expect(await askOffer(door([{ status: 503, body: { state: 'not-ready' } }]))).toEqual({ kind: 'not-ready' })
    expect(await askOffer(door([{ status: 503, body: { state: 'busy' } }]))).toEqual({ kind: 'unreadable' })
    expect(await askOffer(door([{ status: 503 }]))).toEqual({ kind: 'unreadable' })
  })

  it('reads a 200 that holds exactly the settings as the offer', async () => {
    expect(await askOffer(door([{ status: 200, body: offerBody() }]))).toEqual({
      kind: 'offered',
      offered: { settings: { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: '', pending: ['beacon'] }, skipped: ['https://192.168.1.20:8545/••••'] }
    })
  })

  it('reads an offer with files, no settings text, or settings that are not settings as unreadable', async () => {
    const bad: unknown[] = [
      { files: [{ path: 'a', size: 1 }], values: { [SETTINGS_VALUE]: JSON.stringify(OFFERED) } },
      { files: [], values: {} },
      offerBody('not json'),
      offerBody({ ...OFFERED, choice: 'both' }),
      offerBody({ ...OFFERED, pending: ['execution', 'x'] }),
      offerBody({ ...OFFERED, skipped: [1] }),
      offerBody({ ...OFFERED, rpcs: 3 }),
      null
    ]
    for (const body of bad) expect(await askOffer(door([{ status: 200, body }]))).toEqual({ kind: 'unreadable' })
    expect(await askOffer(door([{ status: 500, body: {} }]))).toEqual({ kind: 'unreadable' })
  })
})

describe('keeping what the browser offers', () => {
  it('keeps the settings and a note of the carry, each in one write and the settings last, then says it holds them', async () => {
    const deps = depsOf(door([{ status: 200, body: offerBody() }]))
    expect(await importOffered(deps)).toBe('imported')
    expect(deps.storage.writes).toEqual([CARRY_KEY, SETTINGS_KEY])
    expect(readSettings(deps.storage)).toEqual({ choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: '', pending: ['beacon'] })
    expect(readCarryNote(deps.storage)).toEqual({ state: 'carried', skipped: ['https://192.168.1.20:8545/••••'] })
    expect((deps.fetch as Door).said).toEqual([{ ok: true, files: [] }])
  })

  it('asks the door once, and is told nothing of an address in what it says', async () => {
    const fetch = door([{ status: 200, body: offerBody() }])
    await importOffered(depsOf(fetch))
    expect(fetch.asked).toEqual([OFFER_INDEX, OFFER_DONE])
    expect(JSON.stringify(fetch.said)).not.toContain('example.com')
  })

  it('writes over nothing: a choice the page already holds stands, and the browser is told the page holds settings', async () => {
    const own = JSON.stringify({ choice: 'orivon', rpcs: '', beacon: '', pending: [] })
    const deps = depsOf(door([{ status: 200, body: offerBody() }]), memory({ [SETTINGS_KEY]: own }))
    expect(await importOffered(deps)).toBe('kept')
    expect(deps.storage.writes).toEqual([])
    expect(deps.storage.values.get(SETTINGS_KEY)).toBe(own)
    expect((deps.fetch as Door).said).toEqual([{ ok: true, files: [] }])
  })

  it('says it did not import, and leaves the storage as it was, for an offer it cannot read', async () => {
    const deps = depsOf(door([{ status: 200, body: offerBody('not json') }]))
    expect(await importOffered(deps)).toBe('held')
    expect(deps.storage.values.size).toBe(0)
    expect((deps.fetch as Door).said).toEqual([{ ok: false }])
  })

  it('says it did not import, and removes what it wrote, when a write fails', async () => {
    const storage = memory()
    storage.failOn = SETTINGS_KEY
    const deps = depsOf(door([{ status: 200, body: offerBody() }]), storage)
    expect(await importOffered(deps)).toBe('held')
    expect(storage.values.size).toBe(0)
    expect((deps.fetch as Door).said).toEqual([{ ok: false }])
  })

  it('goes on holding settings it kept when the browser could not be told, and is told again at the next start', async () => {
    const storage = memory()
    expect(await importOffered(depsOf(door([{ status: 200, body: offerBody() }], { ok: false }), storage))).toBe('imported')
    const second = depsOf(door([{ status: 200, body: offerBody() }]), storage)
    expect(await importOffered(second)).toBe('kept')
    expect((second.fetch as Door).said).toEqual([{ ok: true, files: [] }])
  })

  it('acts on none only when the door says none', async () => {
    const deps = depsOf(door([{ status: 404 }]))
    expect(await importOffered(deps)).toBe('none')
    expect((deps.fetch as Door).said).toEqual([])
    expect(deps.storage.values.size).toBe(0)
  })
})

describe('while the door says not ready', () => {
  const notReady: Answer = { status: 503, body: { state: 'not-ready' } }

  it('asks again, slowly, and never reads the wait as none, then keeps the offer when it comes: the row says it waits, and is cleared', async () => {
    const time = clock()
    const fetch = door([notReady, notReady, notReady, { status: 200, body: offerBody() }])
    const deps = depsOf(fetch, memory(), time)
    expect(await importOffered(deps)).toBe('imported')
    expect(time.waited).toEqual([FIRST_ASK_MS, FIRST_ASK_MS * 2, FIRST_ASK_MS * 4])
    expect(fetch.asked.filter((input) => input === OFFER_INDEX)).toHaveLength(4)
    expect(time.reports).toEqual([[WAITING_CONDITION, WAITING_WORDS], [WAITING_CONDITION, undefined]])
  })

  it('reads a none that follows the wait as none', async () => {
    expect(await importOffered(depsOf(door([notReady, { status: 404 }])))).toBe('none')
  })

  it('never gives up on a door that is not ready: it asks for as long as the page runs, with the longest pause, and an offer that comes late is kept without a restart', async () => {
    const time = clock()
    const answers: Answer[] = [...Array.from({ length: 200 }, () => notReady), { status: 200, body: offerBody() }]
    const deps = depsOf(door(answers), memory(), time)
    expect(await importOffered(deps)).toBe('imported')
    expect(time.waited).toHaveLength(200)
    expect(time.waited.at(-1)).toBe(LONGEST_ASK_MS)
    expect(time.waited.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThan(2 * 60_000)
    expect(readSettings(deps.storage)).toMatchObject({ choice: 'custom' })
  })

  it('reports a carry that cannot end on the row, and clears nothing: the next start is offered the settings again', async () => {
    const time = clock()
    const deps = depsOf(door([{ status: 200, body: offerBody('not json') }]), memory(), time)
    expect(await importOffered(deps)).toBe('held')
    expect(time.reports).toEqual([[HELD_CONDITION, HELD_WORDS]])
    expect(HELD_WORDS.length).toBeLessThanOrEqual(80)
    expect(WAITING_WORDS.length).toBeLessThanOrEqual(80)
  })
})

describe('the gate a client waits at', () => {
  it('opens for every end of the carry but a held one, and stays shut for a carry that threw', async () => {
    for (const done of ['none', 'imported', 'kept'] as const) expect(await carryGate(Promise.resolve(done)).settled()).toBe('ready')
    expect(await carryGate(Promise.resolve('held')).settled()).toBe('held')
    expect(await carryGate(Promise.reject(new Error('the storage threw'))).settled()).toBe('held')
  })

  it('does not settle before the carry ends', async () => {
    let end: (outcome: 'imported') => void = () => {}
    const gate = carryGate(new Promise((resolve) => { end = resolve }))
    let settled = false
    void gate.settled().then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    end('imported')
    expect(await gate.settled()).toBe('ready')
  })
})

describe('the carry of Gnosis Chain\'s servers', () => {
  const ORIVONS = { choice: 'orivon', rpcs: '', beacon: '', pending: [], skipped: ['https://192.168.1.20:8545/••••'] }
  const GNOSIS = { choice: 'custom', rpcs: 'https://rpc.gnosischain.com/key', beacon: 'https://beacon.example.com', pending: [] }
  const both = (): unknown => ({ files: [], values: { [SETTINGS_VALUE]: JSON.stringify(ORIVONS), [GNOSIS_VALUE]: JSON.stringify(GNOSIS) } })

  it('keeps the choice made for Gnosis Chain under its own key, and writes nothing for Ethereum when the person made no choice for it', async () => {
    const deps = depsOf(door([{ status: 200, body: both() }]))
    expect(await importOffered(deps)).toBe('imported')
    expect([...deps.storage.values.keys()].sort()).toEqual([CARRY_KEY, GNOSIS_SETTINGS_KEY].sort())
    expect(readSettings(deps.storage, 'gnosis')).toEqual(GNOSIS)
    expect(readSettings(deps.storage)).toEqual(readSettings(memory()))
    expect(readCarryNote(deps.storage)?.skipped).toEqual(ORIVONS.skipped)
  })

  it('leaves a choice the page holds for Gnosis Chain as it is and says it holds the settings', async () => {
    const own = JSON.stringify({ choice: 'orivon', rpcs: '', beacon: '', pending: [] })
    const deps = depsOf(door([{ status: 200, body: both() }]), memory({ [GNOSIS_SETTINGS_KEY]: own }))
    expect(await importOffered(deps)).toBe('kept')
    expect(deps.storage.values.get(GNOSIS_SETTINGS_KEY)).toBe(own)
  })

  it('reads an offer whose text for Gnosis Chain is not settings as unreadable, never as none', async () => {
    const deps = depsOf(door([{ status: 200, body: { files: [], values: { [SETTINGS_VALUE]: JSON.stringify(ORIVONS), [GNOSIS_VALUE]: '{"choice":"x"}' } } }]))
    expect(await importOffered(deps)).toBe('held')
  })
})
