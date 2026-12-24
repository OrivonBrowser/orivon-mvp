import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { startUpdateWatch } from '../update-watch.js'
import { integrationWatchPaused } from '../watch-paused.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const FOLDER = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
const SITE = 'https://site.example'
const OTHER = 'https://other.example'

describe('what the standing look at the integrations of a site passes over', () => {
  it('is a folder loaded as an integration, and no site', () => {
    expect(integrationWatchPaused(FOLDER)).toBe(true)
    expect(integrationWatchPaused(`${FOLDER}/path`)).toBe(true)
    expect(integrationWatchPaused(SITE)).toBe(false)
    expect(integrationWatchPaused('https://unpacked.invalid.example')).toBe(false)
  })

  it('keeps the watch from asking for the folder: no check is queued for it, and the sites around it are still looked at', async () => {
    const check = vi.fn(async (_origin: string) => {})
    const stop = startUpdateWatch({ openOrigins: () => [SITE, FOLDER, OTHER], check, intervalMs: 1000, initialDelayMs: 10, paused: integrationWatchPaused })
    await vi.advanceTimersByTimeAsync(10_000)
    stop()
    expect(check.mock.calls.map(([origin]) => origin)).toEqual(Array.from({ length: 11 }, () => [SITE, OTHER]).flat())
  })
})
