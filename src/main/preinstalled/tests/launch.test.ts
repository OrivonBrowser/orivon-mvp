import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallRunner } from '../../integrations/install-runner.js'
import { PACKETS_LAUNCH_WAIT_MS, RETRY_WAITS_MS, settledWithin, sleep } from '../launch.js'
import { MAX_CUT_SHORT, createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { listedFrom } from './site-fixture.js'

const ORIGIN = 'https://app.example.com'
const rigs: Rig[] = []
const dirs: string[] = []
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('what the launch waits for of the pre-install', () => {
  it('waits for a pass that finishes in time, and leaves no timer running', async () => {
    let finish: (value: string) => void = () => {}
    const pass = new Promise<string>((resolve) => { finish = resolve })
    const waited = settledWithin(pass, PACKETS_LAUNCH_WAIT_MS)
    await vi.advanceTimersByTimeAsync(PACKETS_LAUNCH_WAIT_MS - 1)
    finish('done')
    expect(await waited).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('counts a pass that failed as settled: the launch has nothing more to wait for', async () => {
    expect(await settledWithin(Promise.reject(new Error('broken')), PACKETS_LAUNCH_WAIT_MS)).toBe(true)
  })

  it('stops waiting at the bound for a pass that never finishes, and says so', async () => {
    const waited = settledWithin(new Promise<never>(() => {}), PACKETS_LAUNCH_WAIT_MS)
    let result: boolean | undefined
    waited.then((value) => { result = value }, () => undefined)
    await vi.advanceTimersByTimeAsync(PACKETS_LAUNCH_WAIT_MS - 1)
    expect(result).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toBe(false)
  })

  it('does not hold the launch for a host that never starts, and the next start tries the site again, uncounted', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-launch-'))
    dirs.push(userData)
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const listed = await listedFrom(made, ['trade'])
    // The install never answers, as one waiting on a host that never opens does not.
    const hung: InstallRunner = { install: async () => await new Promise<never>(() => {}) }
    const record = createPreinstallRecord({ userData, log: () => {} })
    const pass = createPreinstaller({ sites: [listed], record, privateSession: false, runnerFor: () => hung, log: () => {} }).run()
    let launched = false
    settledWithin(pass, PACKETS_LAUNCH_WAIT_MS).then(() => { launched = true }, () => undefined)
    await vi.advanceTimersByTimeAsync(PACKETS_LAUNCH_WAIT_MS)
    expect(launched).toBe(true)

    // The browser quits with the pass still hanging: the try was cut short and counted for nothing.
    const next = createPreinstallRecord({ userData, log: () => {} })
    expect(next.outcomeOf(ORIGIN)).toBe('started')
    expect(next.triesOf(ORIGIN)).toBe(0)
    expect(next.mayTry(ORIGIN)).toBe(true)
    const ok: InstallRunner = { install: async () => ({ outcome: 'installed', ids: [`${ORIGIN}#trade`], bundleHash: undefined }) }
    expect(await createPreinstaller({ sites: [listed], record: next, privateSession: false, runnerFor: () => ok, log: () => {} }).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(createPreinstallRecord({ userData, log: () => {} }).triesOf(ORIGIN)).toBe(1)
  })

  it('keeps the rounds that try again few and spaced, and a start that is cut short again and again bounded', () => {
    expect(RETRY_WAITS_MS.length).toBeGreaterThan(0)
    expect(RETRY_WAITS_MS.length).toBeLessThanOrEqual(4)
    expect([...RETRY_WAITS_MS].sort((a, b) => a - b)).toEqual([...RETRY_WAITS_MS])
    expect(RETRY_WAITS_MS[0]).toBeGreaterThanOrEqual(10_000)
    expect(MAX_CUT_SHORT).toBeGreaterThanOrEqual(3)
  })

  it('sleeps for the time it is given', async () => {
    let done = false
    sleep(5_000).then(() => { done = true }, () => undefined)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
  })
})
