// The keeper of the allow-list: what is listed and when, from the kept copy and from each read, on a clock the test moves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXPIRES_AFTER_MS, REFRESH_MS, RETRY_MS, createBareAllowList } from '../allow-list.js'
import type { AllowListRead, BareAllowListStore } from '../allow-list.js'
import type { StoredAllowList } from '../allow-list-format.js'
import { keyOf, listOf, originOf, peerIdOf } from './allow-list.test-helpers.js'

const START = Date.parse('2026-12-21T12:00:00Z')
const HOUR = 60 * 60_000

beforeEach(() => { vi.useFakeTimers({ now: START }) })
afterEach(() => { vi.useRealTimers() })

function memoryStore (kept?: StoredAllowList): BareAllowListStore & { kept: StoredAllowList | undefined, writes: number } {
  const store = {
    kept,
    writes: 0,
    read: () => store.kept,
    write: (copy: StoredAllowList) => { store.kept = copy; store.writes += 1 }
  }
  return store
}

/** A read that answers from a queue of answers, the last one repeating, and counts how often it is asked. */
function reads (...answers: AllowListRead[]): (() => Promise<AllowListRead>) & { asked: number } {
  const read = Object.assign(
    () => { const answer = answers[Math.min(read.asked, answers.length - 1)] as AllowListRead; read.asked += 1; return Promise.resolve(answer) },
    { asked: 0 }
  )
  return read
}

const lists = (...keys: string[]): AllowListRead => ({ kind: 'ok', body: listOf(keys) })

async function settled (): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

describe('no list in the build', () => {
  it('lists nothing, reads nothing and says it is unset', async () => {
    const store = memoryStore({ readAt: START, issued: START, keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: null, store })
    list.start()
    await settled()
    expect(list.status()).toEqual({ state: 'unset', readAt: null, keys: 0, lastError: null })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    list.stop()
  })
})

describe('a list that has never answered', () => {
  it('lists nothing and says why the read failed', async () => {
    const list = createBareAllowList({ readList: reads({ kind: 'failed', reason: 'timed out' }), store: memoryStore() })
    list.start()
    await settled()
    expect(list.status()).toEqual({ state: 'never-read', readAt: null, keys: 0, lastError: 'The list could not be read: timed out.' })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    list.stop()
  })

  it('says the list is not published when its name has no file', async () => {
    const list = createBareAllowList({ readList: reads({ kind: 'missing' }), store: memoryStore() })
    list.start()
    await settled()
    expect(list.status().lastError).toBe('The list is not published at its name.')
    list.stop()
  })
})

describe('listing a key', () => {
  it('answers the key for its origin once the list is read, and keeps the list on disk with the time it was read', async () => {
    const store = memoryStore()
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'), peerIdOf('b'))), store })
    list.start()
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    await settled()
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    expect(list.listedKeyOf(originOf(keyOf('b')))).toBe(keyOf('b'))
    expect(list.listedKeyOf(originOf(keyOf('c')))).toBeNull()
    expect(list.status()).toEqual({ state: 'fresh', readAt: START, keys: 2, lastError: null })
    expect(store.kept).toEqual({ readAt: START, issued: Date.parse('2026-12-20'), keys: [keyOf('a'), keyOf('b')] })
    list.stop()
  })

  it.each([
    ['another scheme', (key: string) => `https://${key}.ipfs.orivon`],
    ['a name that is not under .orivon', (key: string) => `https://${key}.ipns.example`],
    ['a longer host', (key: string) => `https://${key}.ipns.orivon.example`],
    ['a subdomain', (key: string) => `https://www.${key}.ipns.orivon`],
    ['http', (key: string) => `http://${key}.ipns.orivon`],
    ['a port', (key: string) => `https://${key}.ipns.orivon:8443`],
    ['a path', (key: string) => `https://${key}.ipns.orivon/`],
    ['a user name', (key: string) => `https://user@${key}.ipns.orivon`],
    ['capitals', (key: string) => `https://${key.toUpperCase()}.ipns.orivon`],
    ['the scheme endpoint', (key: string) => `https://ipns.orivon/${key}`],
    ['the key as a path of a .eth name', (key: string) => `https://${key}.eth`],
    ['a label that is the other spelling of the key', () => `https://${peerIdOf('a').toLowerCase()}.ipns.orivon`],
    ['a label with a hyphen', (key: string) => `https://${key.slice(0, 20)}-${key.slice(20)}.ipns.orivon`]
  ])('does not answer an origin on %s', async (_, make) => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'))), store: memoryStore() })
    list.start()
    await settled()
    expect(list.listedKeyOf(make(keyOf('a')))).toBeNull()
    list.stop()
  })

  it.each(['', 'not a url', 'null', `https://${'a'.repeat(200)}.ipns.orivon`])('does not answer %j', async (origin) => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'))), store: memoryStore() })
    list.start()
    await settled()
    expect(list.listedKeyOf(origin)).toBeNull()
    list.stop()
  })
})

describe('the kept copy', () => {
  it('is used at once, before the list answers', async () => {
    const store = memoryStore({ readAt: START - HOUR, issued: START - 5 * HOUR, keys: [keyOf('a')] })
    const pending = new Promise<AllowListRead>(() => {})
    const list = createBareAllowList({ readList: () => pending, store })
    list.start()
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    expect(list.status()).toEqual({ state: 'fresh', readAt: START - HOUR, keys: 1, lastError: null })
    list.stop()
  })

  it('goes stale after two refresh periods without a new read, and is still listed', async () => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a')), { kind: 'failed', reason: 'down' }), store: memoryStore() })
    list.start()
    await settled()
    await vi.advanceTimersByTimeAsync(REFRESH_MS + RETRY_MS)
    expect(list.status().state).toBe('fresh')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(list.status()).toMatchObject({ state: 'stale', readAt: START, keys: 1, lastError: 'The list could not be read: down.' })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })

  it('expires after 24 hours, and then no key is listed', async () => {
    const store = memoryStore({ readAt: START - EXPIRES_AFTER_MS, issued: START, keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: reads({ kind: 'failed', reason: 'down' }), store })
    list.start()
    await settled()
    expect(list.status()).toMatchObject({ state: 'expired', readAt: START - EXPIRES_AFTER_MS, keys: 1 })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    list.stop()
  })

  it('is listed until the last moment of its 24 hours, and the change is told when they end', async () => {
    const store = memoryStore({ readAt: START - EXPIRES_AFTER_MS + 60_000, issued: START, keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: reads({ kind: 'failed', reason: 'down' }), store })
    const changed = vi.fn()
    list.onChange(changed)
    list.start()
    await settled()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    await vi.advanceTimersByTimeAsync(59_000)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    expect(changed).toHaveBeenCalledTimes(2)
    list.stop()
  })

  it('that cannot be read is no copy, and the reason is said', async () => {
    const store = { read: () => { throw new Error('disk gone') }, write: vi.fn() }
    const list = createBareAllowList({ readList: reads({ kind: 'missing' }), store })
    list.start()
    expect(list.status()).toMatchObject({ state: 'never-read', lastError: 'The kept copy could not be read: disk gone' })
    list.stop()
  })

  it('that cannot be written is said, and the list read is still used', async () => {
    const store = { read: () => undefined, write: () => { throw new Error('disk full') } }
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'))), store })
    list.start()
    await settled()
    expect(list.status()).toMatchObject({ state: 'fresh', keys: 1, lastError: 'The list could not be kept on disk: disk full' })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })
})

describe('reading again', () => {
  it('reads every hour once a read has answered, and sooner after one that failed', async () => {
    const read = reads({ kind: 'failed', reason: 'down' }, { kind: 'failed', reason: 'down' }, lists(keyOf('a')))
    const list = createBareAllowList({ readList: read, store: memoryStore() })
    list.start()
    await settled()
    expect(read.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(read.asked).toBe(2)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(read.asked).toBe(3)
    expect(list.status().state).toBe('fresh')
    await vi.advanceTimersByTimeAsync(REFRESH_MS - 1)
    expect(read.asked).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(read.asked).toBe(4)
    list.stop()
  })

  it('reads again after the time a test build asks for, and retries a failed read no later than that', async () => {
    const read = reads(lists(keyOf('a')), { kind: 'failed', reason: 'down' }, lists(keyOf('a')))
    const list = createBareAllowList({ readList: read, store: memoryStore(), refreshMs: 1_000 })
    list.start()
    await settled()
    expect(read.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(999)
    expect(read.asked).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(read.asked).toBe(2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(read.asked).toBe(3)
    list.stop()
  })

  it('removes a key that a fresh list no longer holds, at once', async () => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'), keyOf('b')), lists(keyOf('b'))), store: memoryStore() })
    list.start()
    await settled()
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    expect(list.listedKeyOf(originOf(keyOf('b')))).toBe(keyOf('b'))
    list.stop()
  })

  it('keeps the copy in hand when a list is refused, and says why', async () => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a')), { kind: 'ok', body: listOf([keyOf('a'), 'nope']) }), store: memoryStore() })
    list.start()
    await settled()
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(list.status()).toMatchObject({ keys: 1, lastError: 'The list was refused: entry 1 is not an IPNS key.' })
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })

  it('treats a read that throws as one that failed', async () => {
    const list = createBareAllowList({ readList: () => Promise.reject(new Error('boom')), store: memoryStore() })
    list.start()
    await settled()
    expect(list.status().lastError).toBe('The list could not be read: boom.')
    list.stop()
  })
})

describe('onChange', () => {
  it('is told when keys come to be listed and when one goes, never for a read that changed nothing', async () => {
    const list = createBareAllowList({
      readList: reads(lists(keyOf('a'), keyOf('b')), lists(keyOf('b'), keyOf('a')), lists(keyOf('a')), lists()),
      store: memoryStore()
    })
    const changed = vi.fn()
    list.onChange(changed)
    list.start()
    await settled()
    expect(changed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(changed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(changed).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(changed).toHaveBeenCalledTimes(3)
    list.stop()
  })

  it('is told by the time the listener is called that the list has changed', async () => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'))), store: memoryStore() })
    const seen: Array<string | null> = []
    list.onChange(() => { seen.push(list.listedKeyOf(originOf(keyOf('a')))) })
    list.start()
    await settled()
    expect(seen).toEqual([keyOf('a')])
    list.stop()
  })

  it('stops calling a listener that unsubscribed, and goes on past one that throws', async () => {
    const list = createBareAllowList({ readList: reads(lists(keyOf('a'))), store: memoryStore() })
    const quiet = vi.fn()
    const after = vi.fn()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    list.onChange(() => { throw new Error('listener') })
    list.onChange(quiet)()
    list.onChange(after)
    list.start()
    await settled()
    expect(quiet).not.toHaveBeenCalled()
    expect(after).toHaveBeenCalledTimes(1)
    list.stop()
  })
})

describe('start and stop', () => {
  it('stops reading when stopped, and an answer that comes after is dropped', async () => {
    let answer: (read: AllowListRead) => void = () => {}
    const read = vi.fn(() => new Promise<AllowListRead>((resolve) => { answer = resolve }))
    const store = memoryStore()
    const list = createBareAllowList({ readList: read, store })
    const changed = vi.fn()
    list.onChange(changed)
    list.start()
    list.stop()
    answer(lists(keyOf('a')))
    await vi.advanceTimersByTimeAsync(3 * REFRESH_MS)
    expect(read).toHaveBeenCalledTimes(1)
    expect(store.writes).toBe(0)
    expect(changed).not.toHaveBeenCalled()
    expect(list.status().state).toBe('never-read')
  })

  it('starts once however often it is asked, and again after a stop', async () => {
    const read = reads(lists(keyOf('a')))
    const list = createBareAllowList({ readList: read, store: memoryStore() })
    list.start()
    list.start()
    await settled()
    expect(read.asked).toBe(1)
    list.stop()
    list.start()
    await settled()
    expect(read.asked).toBe(2)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })
})

describe('a copy dated ahead of the clock, and a list older than the one in hand', () => {
  it('is expired when the read is dated far ahead, and the date is written back', async () => {
    const store = memoryStore({ readAt: START + 30 * 24 * HOUR, issued: START, keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: reads({ kind: 'failed', reason: 'down' }), store })
    list.start()
    await settled()
    expect(list.status().state).toBe('expired')
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    expect(store.kept?.readAt).toBe(START - EXPIRES_AFTER_MS)
    list.stop()
  })

  it('counts from now when the read is a few minutes ahead', async () => {
    const store = memoryStore({ readAt: START + 60_000, issued: START, keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: reads({ kind: 'failed', reason: 'down' }), store })
    list.start()
    await settled()
    expect(list.status()).toMatchObject({ state: 'fresh', readAt: START })
    expect(store.kept?.readAt).toBe(START)
    list.stop()
  })

  it('keeps the list in hand and says so when a read gives one issued before it', async () => {
    const store = memoryStore({ readAt: START - HOUR, issued: Date.parse('2026-12-21'), keys: [keyOf('a')] })
    const list = createBareAllowList({ readList: reads(lists(keyOf('b'))), store })
    list.start()
    await settled()
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    expect(list.listedKeyOf(originOf(keyOf('b')))).toBeNull()
    expect(list.status().lastError).toBe('The list was refused: it was issued before the one in hand.')
    list.stop()
  })
})
