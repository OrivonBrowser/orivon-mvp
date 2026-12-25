import { readAnsweredAt } from '../revocation-store.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REVOCATION_FORMAT } from '../../../integrations/revocations.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { DEFAULT_SCHEDULE, REVOCATION_ADDRESS, feedIsDue, startRevocationFeed } from '../revocation-feed.js'
import type { FeedSchedule, RevocationFeed } from '../revocation-feed.js'
import { readAnsweredAt, readCachedRevocations, writeAnsweredAt } from '../revocation-store.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile } from './support.js'

const NOW = Date.parse('2026-10-28T12:00:00Z')
const BAD = nodeDeclaration('bad', ['IPFS_0_1'])
const BAD_ID = `${ORIGIN}#bad`
const wire = (issued: string, ...hashes: string[]): unknown => ({ format: REVOCATION_FORMAT, issued, entries: hashes.map((value) => ({ kind: 'hash', value, reason: 'It sent addresses away.' })) })
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })

interface Rig {
  readonly userData: string
  readonly service: IntegrationsService
  readonly asked: string[]
  readonly said: string[]
  readonly taken: RevocationList[]
  answer: FetchedJson | (() => Promise<FetchedJson>)
  proven: boolean
  start: (schedule?: Partial<FeedSchedule>) => RevocationFeed
}

function rig (bundled: RevocationList = { issued: Date.parse('2026-01-01T00:00:00Z'), entries: [] }): Rig {
  const userData = profile()
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {}, revocations: bundled })
  service.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
  service.install(installed(BAD, 'IPFS_0_1'))
  const made: Rig = {
    userData,
    service,
    asked: [],
    said: [],
    taken: [],
    answer: ok(wire('2026-02-01T00:00:00Z')),
    proven: true,
    start: (schedule = {}) => startRevocationFeed({
      userData,
      address: REVOCATION_ADDRESS,
      fetchJson: async (url) => {
        made.asked.push(url)
        return typeof made.answer === 'function' ? await made.answer() : made.answer
      },
      proven: async () => made.proven,
      integrations: service,
      onTaken: (list) => { made.taken.push(list) },
      now: () => NOW,
      log: (message) => made.said.push(message),
      schedule
    })
  }
  return made
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('when the feed asks', () => {
  it('asks when the last answer is a day old and the last attempt is not recent', () => {
    expect(feedIsDue(NOW, 0, 0)).toBe(true)
    const { answeredEveryMs, retryAfterMs } = DEFAULT_SCHEDULE
    expect(feedIsDue(NOW, NOW - answeredEveryMs, 0)).toBe(true)
    expect(feedIsDue(NOW, NOW - answeredEveryMs + 1, 0)).toBe(false)
    expect(feedIsDue(NOW, 0, NOW - retryAfterMs + 1)).toBe(false)
    expect(feedIsDue(NOW, 0, NOW - retryAfterMs)).toBe(true)
    expect(feedIsDue(NOW, NOW, 0, { ...DEFAULT_SCHEDULE, answeredEveryMs: 0 })).toBe(true)
  })

  it('first asks a minute after start, then waits for the next tick that finds it due', async () => {
    const r = rig()
    const feed = r.start()
    expect(r.asked).toEqual([])
    await vi.advanceTimersByTimeAsync(59_000)
    expect(r.asked).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(r.asked).toEqual([REVOCATION_ADDRESS])
    feed.stop()
  })

  it('does not ask while the answer it has is less than a day old', async () => {
    const r = rig()
    writeAnsweredAt(r.userData, NOW - 1000)
    const feed = r.start()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
    expect(r.asked).toEqual([])
    feed.stop()
  })

  it('asks at the first tick when the stored answer is dated after now', async () => {
    const r = rig()
    writeAnsweredAt(r.userData, NOW + 365 * 24 * 60 * 60 * 1000)
    const feed = r.start()
    await vi.advanceTimersByTimeAsync(61_000)
    expect(r.asked).toEqual([REVOCATION_ADDRESS])
    feed.stop()
  })

  it('asks on the schedule it is given', async () => {
    const r = rig()
    writeAnsweredAt(r.userData, NOW - 1000)
    const feed = r.start({ answeredEveryMs: 0, retryAfterMs: 500, startDelayMs: 100, tickMs: 500 })
    await vi.advanceTimersByTimeAsync(150)
    expect(r.asked).toHaveLength(1)
    feed.stop()
  })

  it('stops asking when stopped', async () => {
    const r = rig()
    r.start().stop()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
    expect(r.asked).toEqual([])
  })
})

describe('what a check does with the answer', () => {
  it('takes a newer list: keeps it for the next start, turns off the rows it names, and tells the caller', async () => {
    const r = rig()
    r.answer = ok(wire('2026-02-01T00:00:00Z', declarationHashOf(BAD)))
    const feed = r.start()
    expect(await feed.check()).toBe('taken')
    expect(r.service.entries().find((entry) => entry.id === BAD_ID)?.state).toBe('off')
    expect(readCachedRevocations(r.userData)?.issued).toBe(Date.parse('2026-02-01T00:00:00Z'))
    expect(r.taken).toHaveLength(1)
    expect(readAnsweredAt(r.userData)).toBe(NOW)
    feed.stop()
  })

  it('leaves the registry as it was for a list that is not newer, and counts that as an answer', async () => {
    const r = rig({ issued: Date.parse('2026-03-01T00:00:00Z'), entries: [] })
    r.answer = ok(wire('2026-02-01T00:00:00Z', declarationHashOf(BAD)))
    const feed = r.start()
    expect(await feed.check()).toBe('current')
    expect(r.service.entries().find((entry) => entry.id === BAD_ID)?.state).toBe('on')
    expect(readCachedRevocations(r.userData)).toBeUndefined()
    expect(r.taken).toEqual([])
    expect(readAnsweredAt(r.userData)).toBe(NOW)
    feed.stop()
  })

  it('does not go back to an older list after a newer one', async () => {
    const r = rig()
    const feed = r.start()
    r.answer = ok(wire('2026-05-01T00:00:00Z', declarationHashOf(BAD)))
    expect(await feed.check()).toBe('taken')
    r.answer = ok(wire('2026-04-01T00:00:00Z'))
    expect(await feed.check()).toBe('current')
    expect(r.service.entries().find((entry) => entry.id === BAD_ID)?.state).toBe('off')
    expect(readCachedRevocations(r.userData)?.issued).toBe(Date.parse('2026-05-01T00:00:00Z'))
    feed.stop()
  })

  it('refuses what is not a list, a list dated ahead, and says why; neither counts as an answer', async () => {
    const r = rig()
    const feed = r.start()
    r.answer = ok({ hello: 'world' })
    expect(await feed.check()).toBe('refused')
    r.answer = ok(wire('2027-10-28T12:00:00Z'))
    expect(await feed.check()).toBe('refused')
    expect(r.said.filter((message) => message.includes('was refused'))).toHaveLength(2)
    expect(readAnsweredAt(r.userData)).toBe(0)
    expect(r.service.revocations().entries).toEqual([])
    feed.stop()
  })

  it('reports a name with nothing at it quietly, and a failure with its reason', async () => {
    const r = rig()
    const feed = r.start()
    r.answer = { kind: 'missing' }
    expect(await feed.check()).toBe('missing')
    expect(r.said).toEqual([])
    r.answer = { kind: 'failed', reason: 'it did not answer', transient: true }
    expect(await feed.check()).toBe('failed')
    expect(r.said).toEqual(['[integrations] the revocation list could not be fetched: it did not answer'])
    expect(readAnsweredAt(r.userData)).toBe(0)
    feed.stop()
  })

  it('never throws, and runs one fetch at a time', async () => {
    const r = rig()
    let release: (answer: FetchedJson) => void = () => {}
    r.answer = async () => await new Promise<FetchedJson>((resolve) => { release = resolve })
    const feed = r.start()
    const first = feed.check()
    const second = feed.check()
    await Promise.resolve()
    expect(r.asked).toHaveLength(1)
    release(ok(wire('2026-02-01T00:00:00Z')))
    expect(await Promise.all([first, second])).toEqual(['taken', 'taken'])
    expect(r.taken).toHaveLength(1)
    r.answer = async () => { throw new Error('the verifier is not running') }
    expect(await feed.check()).toBe('failed')
    feed.stop()
  })

  it('keeps the rows off in memory when the list cannot be kept for the next start', async () => {
    const r = rig()
    r.answer = ok(wire('2026-02-01T00:00:00Z', declarationHashOf(BAD)))
    const feed = r.start()
    vi.spyOn(await import('../revocation-store.js'), 'writeCachedRevocations').mockImplementation(() => { throw new Error('disk full') })
    expect(await feed.check()).toBe('taken')
    expect(r.said.some((message) => message.includes('not kept for the next start'))).toBe(true)
    expect(r.service.entries().find((entry) => entry.id === BAD_ID)?.state).toBe('off')
    feed.stop()
  })
})

describe('a list whose name was not proven', () => {
  it('turns nothing off and is not kept or counted as an answer, and one proven later is taken', async () => {
    const made = rig()
    made.proven = false
    const feed = made.start()
    const before = made.service.revocations()

    expect(await feed.check()).toBe('failed')
    expect(made.service.revocations()).toBe(before)
    expect(made.taken).toEqual([])
    expect(readAnsweredAt(made.userData, () => {})).toBe(0)

    made.proven = true
    expect(await feed.check()).toBe('taken')
    feed.stop()
  })
})
