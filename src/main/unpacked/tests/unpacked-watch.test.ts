// The standing look at the integrations of a site never reaches a folder: the folder is listed among the origins the watch would look at, and the watch passes over it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { updatesRig } from '../../integrations/tests/updates-rig.js'
import { startUpdateWatch } from '../../install/update-watch.js'
import { integrationWatchPaused } from '../../install/watch-paused.js'
import { arithmetic, calculatorFolder, nodesAnswering, unpackedRig } from './unpacked-rig.js'
import type { UnpackedRig } from './unpacked-rig.js'

const rigs: UnpackedRig[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

describe('a folder loaded as an integration, with the update watch running', () => {
  it('is listed among the origins of the watch, which never asks the network about it, and an explicit check of it is paused', async () => {
    const rig = unpackedRig({ nodes: nodesAnswering(arithmetic) })
    rigs.push(rig)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    rig.put(calculatorFolder(new URL(rig.origin).hostname))
    expect(await rig.unpacked.add(rig.folder, undefined)).toMatchObject({ outcome: 'loaded' })
    const paused = integrationWatchPaused(() => false)
    const up = updatesRig(rig.made, { extras: { paused: (origin) => paused(origin) } })
    expect(up.updates.origins()).toContain(rig.origin)

    vi.useFakeTimers()
    const check = vi.fn(async (origin: string) => { await up.updates.check(origin) })
    const stop = startUpdateWatch({ openOrigins: up.updates.origins, check, intervalMs: 1000, paused })
    await vi.advanceTimersByTimeAsync(5000)
    stop()

    expect(check).not.toHaveBeenCalled()
    expect(up.publisher).not.toHaveBeenCalled()
    expect(await up.updates.check(rig.origin)).toEqual({ outcome: 'paused' })
    expect(up.publisher).not.toHaveBeenCalled()
  })
})
