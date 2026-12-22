// The real parts around the keeper: where the list is read from, where the copy is kept, and the test-build seam.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ALLOW_LIST_BYTES } from '../allow-list-format.js'
import type { OwnReader } from '../allow-list-runner.js'
import { keyOf, listOf, originOf } from './allow-list.test-helpers.js'

// The default read is the Web3 Score client's, which is tested where it lives; a test here gives its own.
vi.mock('../../browsing/score-provider-client.js', () => ({ netFetchJson: vi.fn() }))

const LIST_NAME = keyOf('the list')
let dir: string

/** The browser's own reader serving the list's address, or not, and a way to change it. */
function readerNow (handle: string | undefined = 'own'): OwnReader & { set (next: string | undefined): void } {
  let now = handle
  const listeners = new Set<() => void>()
  return {
    of: () => now,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next) => { now = next; for (const listener of [...listeners]) listener() }
  }
}
const ownReader = readerNow()

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-21T12:00:00Z') })
  dir = mkdtempSync(join(tmpdir(), 'orivon-allow-list-'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.doUnmock('../allow-list-format.js')
  vi.resetModules()
  rmSync(dir, { recursive: true, force: true })
})

/** The runner as a build loads it: the list's name compiled in, and the seam on or off. */
async function load (options: { name?: string | null, testBuild?: boolean } = {}): Promise<typeof import('../allow-list-runner.js')> {
  vi.resetModules()
  if (options.name !== undefined) {
    vi.doMock('../allow-list-format.js', async (original) => ({ ...await original<typeof import('../allow-list-format.js')>(), BARE_ALLOW_LIST_IPNS_NAME: options.name }))
  }
  if (options.testBuild === true) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
  return await import('../allow-list-runner.js')
}

const answer = (body: unknown): { kind: 'ok', body: unknown } => ({ kind: 'ok', body })

describe('a build with no list name', () => {
  it('has no list, and reads nothing', async () => {
    const { createProfileAllowList } = await load()
    const fetchJson = vi.fn()
    const list = createProfileAllowList({ profileDir: dir, ownReader, fetchJson, env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status().state).toBe('unset')
    expect(fetchJson).not.toHaveBeenCalled()
    list.stop()
  })

  it('ignores the test seam outside a test build', async () => {
    const { createProfileAllowList } = await load()
    writeFileSync(join(dir, 'fixture.json'), JSON.stringify(listOf([keyOf('a')])))
    const list = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: join(dir, 'fixture.json') } })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status().state).toBe('unset')
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    list.stop()
  })
})

describe('a build with a list name', () => {
  it('reads the list\'s file at the name\'s own origin, as a provider\'s file is read, and keeps it in the profile', async () => {
    const { createProfileAllowList, ALLOW_LIST_STORE_FILE } = await load({ name: LIST_NAME })
    const fetchJson = vi.fn().mockResolvedValue(answer(listOf([keyOf('a')])))
    const list = createProfileAllowList({ profileDir: dir, ownReader, fetchJson, env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchJson).toHaveBeenCalledWith(`https://${LIST_NAME}.ipns.orivon/allowlist.json`, undefined, MAX_ALLOW_LIST_BYTES)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()

    const again = createProfileAllowList({ profileDir: dir, ownReader, fetchJson: vi.fn().mockResolvedValue({ kind: 'failed', reason: 'offline' }), env: {} })
    again.start()
    expect(again.status()).toMatchObject({ state: 'fresh', keys: 1 })
    expect(again.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    again.stop()
    expect(ALLOW_LIST_STORE_FILE).toBe('bare-allow-list.json')
  })

  it('ignores a kept copy that was edited into something that is not one', async () => {
    const { createProfileAllowList, ALLOW_LIST_STORE_FILE } = await load({ name: LIST_NAME })
    writeFileSync(join(dir, ALLOW_LIST_STORE_FILE), JSON.stringify({ version: 1, readAt: Date.now(), issued: 1, keys: ['not a key'] }))
    const list = createProfileAllowList({ profileDir: dir, ownReader, fetchJson: vi.fn().mockResolvedValue({ kind: 'failed', reason: 'offline' }), env: {} })
    list.start()
    expect(list.status().state).toBe('never-read')
    list.stop()
  })

  it('goes on when the profile\'s folder cannot be written to', async () => {
    const { createProfileAllowList } = await load({ name: LIST_NAME })
    const list = createProfileAllowList({ profileDir: join(dir, 'missing'), ownReader, fetchJson: vi.fn().mockResolvedValue(answer(listOf([keyOf('a')]))), env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status()).toMatchObject({ state: 'fresh', keys: 1 })
    expect(list.status().lastError).toMatch(/^The list could not be kept on disk/)
    list.stop()
  })

  it('refuses to be made with a name that is not an IPNS key', async () => {
    const { createProfileAllowList } = await load({ name: 'lists.example.com' })
    expect(() => createProfileAllowList({ profileDir: dir, ownReader, env: {} })).toThrow('not an IPNS key')
  })
})

describe('who reads the list', () => {
  it('is only the browser\'s own reader: a list another reader would give is never asked for', async () => {
    const { createProfileAllowList, OWN_READER_WAIT_MS } = await load({ name: LIST_NAME })
    const fetchJson = vi.fn().mockResolvedValue(answer(listOf([keyOf('a')])))
    const list = createProfileAllowList({ profileDir: dir, ownReader: readerNow(undefined), fetchJson, env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(OWN_READER_WAIT_MS)
    expect(fetchJson).not.toHaveBeenCalled()
    expect(list.status()).toMatchObject({ state: 'never-read', keys: 0, lastError: expect.stringContaining('the reader Orivon carries') })
    list.stop()
  })

  it('is waited for at a start that comes before it, and read as soon as it is there', async () => {
    const { createProfileAllowList } = await load({ name: LIST_NAME })
    const fetchJson = vi.fn().mockResolvedValue(answer(listOf([keyOf('a')])))
    const reader = readerNow(undefined)
    const list = createProfileAllowList({ profileDir: dir, ownReader: reader, fetchJson, env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetchJson).not.toHaveBeenCalled()
    reader.set('own')
    await vi.advanceTimersByTimeAsync(0)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })

  it('throws a read away when another integration took the address over while it ran', async () => {
    const { createProfileAllowList } = await load({ name: LIST_NAME })
    const reader = readerNow('own')
    const fetchJson = vi.fn(async () => { reader.set(undefined); return answer(listOf([keyOf('a')])) })
    const list = createProfileAllowList({ profileDir: dir, ownReader: reader, fetchJson, env: {} })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status()).toMatchObject({ state: 'never-read', lastError: expect.stringContaining('changed while it was read') })
    list.stop()
  })
})

describe('the test seam of a test build', () => {
  it('reads the list from the named file in place of the network, through the same parser', async () => {
    const { createProfileAllowList } = await load({ testBuild: true })
    const fixture = join(dir, 'fixture.json')
    writeFileSync(fixture, JSON.stringify(listOf([keyOf('a')])))
    const fetchJson = vi.fn()
    const list = createProfileAllowList({ profileDir: dir, ownReader, fetchJson, env: { ORIVON_TEST_BARE_ALLOW_LIST: fixture } })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchJson).not.toHaveBeenCalled()
    expect(list.status().state).toBe('fresh')
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    list.stop()
  })

  it.each([
    ['a list of the wrong format', JSON.stringify({ ...listOf([keyOf('a')]), format: 'other/1' }), /The list was refused: its format/],
    ['a list that is not JSON', '{"keys": [', /the list is not JSON/],
    ['a file larger than a list may be', JSON.stringify(listOf([keyOf('a')], { note: 'x'.repeat(MAX_ALLOW_LIST_BYTES) })), /larger than 64 KiB/]
  ])('refuses %s as a list from the network would be', async (_, text, error) => {
    const { createProfileAllowList } = await load({ testBuild: true })
    const fixture = join(dir, 'fixture.json')
    writeFileSync(fixture, text)
    const list = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: fixture } })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status()).toMatchObject({ state: 'never-read', keys: 0 })
    expect(list.status().lastError).toMatch(error)
    list.stop()
  })

  it('says so when the named file is not there, and lists nothing', async () => {
    const { createProfileAllowList } = await load({ testBuild: true })
    mkdirSync(join(dir, 'folder'))
    const list = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: join(dir, 'absent.json') } })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.status().state).toBe('never-read')
    expect(list.status().lastError).toMatch(/^The list could not be read: ENOENT/)
    list.stop()
  })

  it('reads the list again after the time its setting names, and not sooner than 50 ms', async () => {
    const { createProfileAllowList } = await load({ testBuild: true })
    const fixture = join(dir, 'fixture.json')
    writeFileSync(fixture, JSON.stringify(listOf([keyOf('a')])))
    const list = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: fixture, ORIVON_TEST_BARE_ALLOW_LIST_REFRESH_MS: '500' } })
    list.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    writeFileSync(fixture, JSON.stringify(listOf([keyOf('b')])))
    await vi.advanceTimersByTimeAsync(499)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBe(keyOf('a'))
    await vi.advanceTimersByTimeAsync(1)
    expect(list.listedKeyOf(originOf(keyOf('a')))).toBeNull()
    expect(list.listedKeyOf(originOf(keyOf('b')))).toBe(keyOf('b'))
    list.stop()

    const slow = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: fixture, ORIVON_TEST_BARE_ALLOW_LIST_REFRESH_MS: '10' } })
    slow.start()
    await vi.advanceTimersByTimeAsync(0)
    writeFileSync(fixture, JSON.stringify(listOf([keyOf('a')])))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(slow.listedKeyOf(originOf(keyOf('b')))).toBe(keyOf('b'))
    slow.stop()
  })

  it('ignores the refresh setting outside a test build', async () => {
    const { createProfileAllowList } = await load({ name: LIST_NAME })
    const fetchJson = vi.fn().mockResolvedValue(answer(listOf([keyOf('a')])))
    const list = createProfileAllowList({ profileDir: dir, ownReader, fetchJson, env: { ORIVON_TEST_BARE_ALLOW_LIST_REFRESH_MS: '100' } })
    list.start()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetchJson).toHaveBeenCalledTimes(1)
    list.stop()
  })

  it('is not read from a build that is not a test build, nor from an empty setting', async () => {
    const { createProfileAllowList } = await load({ testBuild: true })
    const list = createProfileAllowList({ profileDir: dir, ownReader, env: { ORIVON_TEST_BARE_ALLOW_LIST: '' } })
    expect(list.status().state).toBe('unset')
  })
})
