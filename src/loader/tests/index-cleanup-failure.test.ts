import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLoader } from '../index.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'
import type { MemoryStorage } from './test-helpers.js'

// Once the files and the pin are written the app is installed: what remains is clean-up, and its failure does not undo that.

const routes = { [MANIFEST_URL]: { body: utf8(manifestJson()) }, [`${ORIGIN}/index.html`]: { body: utf8('<!doctype html>v1') } }

async function install (storage: MemoryStorage): Promise<string> {
  const loader = createLoader({ fetch: stubFetch(routes), storage, now: () => 1_700_000_000_000, resolve: PUBLIC_RESOLVER, updateCheckIntervalMs: 3_600_000, contentAddress: async () => undefined })
  return (await loader.load(ORIGIN, { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined })).outcome
}

describe('an install whose clean-up fails after the pin is written', () => {
  afterEach(() => { vi.restoreAllMocks() })

  for (const [name, broken] of [
    ['the staging area cannot be emptied', (storage: MemoryStorage): void => {
      const clear = storage.clearStaging
      storage.clearStaging = async (origin, area) => { if (storage.pins.has(origin)) throw new Error('EPERM'); await clear(origin, area) }
    }],
    ['the consent record cannot be removed', (storage: MemoryStorage): void => { storage.writePending = async () => { throw new Error('EPERM') } }]
  ] as const) {
    it(`is reported as installed when ${name}`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const storage = memoryStorage()
      broken(storage)
      expect(await install(storage)).toBe('installed')
      expect(storage.pins.has(ORIGIN)).toBe(true)
    })
  }

  it('is still rejected when the pin itself cannot be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const storage = memoryStorage()
    storage.writePin = async () => { throw new Error('ENOSPC') }
    expect(await install(storage)).toBe('rejected')
  })
})
