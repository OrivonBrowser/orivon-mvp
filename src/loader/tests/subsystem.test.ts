import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loaderSubsystem } from '../subsystem.js'
import { createSubsystemContext, runAfterReady, runAfterWindow } from '../../main/registry.js'
import { startTail } from '../../main/startup/window-first.js'
import type { TailSteps } from '../../main/startup/window-first.js'
import type { App } from 'electron'

// The real restore unless a test replaces it: the first tests below run it against an empty userData directory.
vi.mock('../electron/serve.js', async (importActual) => ({ ...await importActual<typeof import('../electron/serve.js')>(), restorePinnedServing: vi.fn() }))
const { restorePinnedServing } = await import('../electron/serve.js')
const real = (await vi.importActual<typeof import('../electron/serve.js')>('../electron/serve.js')).restorePinnedServing

// A fake App, not a real one -- getPath is the only method afterReady
// actually calls. `restorePinnedServing` (electron/serve.ts) DOES touch the
// filesystem eagerly now -- a readdir of "<userData>/apps" -- but a fresh
// temp directory has no apps/ at all, so that read fails ENOENT, is caught,
// and the loop over origins never runs, meaning it never reaches the
// `import('electron')` inside registerServingFor either. That is what keeps
// this file's own tests real-Electron-free, the same guarantee
// brokerIpcSubsystem's own afterReady relies on (registry.ts's header) --
// not "nothing here touches the filesystem" any more.
async function fakeApp (): Promise<App> {
  const userData = await mkdtemp(join(tmpdir(), 'orivon-subsystem-test-'))
  return { getPath: () => userData } as unknown as App
}

beforeEach(() => { vi.mocked(restorePinnedServing).mockImplementation(real) })

afterEach(() => {
  globalThis.__orivonDevRegisterServing = undefined
  // Also drops an implementation a test set for one call that never came.
  vi.mocked(restorePinnedServing).mockReset()
})

describe('loaderSubsystem', () => {
  it('is named "loader", per src/main/subsystems.ts\'s convention', () => {
    expect(loaderSubsystem.name).toBe('loader')
  })

  it('registers no beforeReady -- nothing here needs to run before the app is ready', () => {
    expect(loaderSubsystem.beforeReady).toBeUndefined()
  })

  it('afterReady constructs a real Loader and publishes it on ctx', async () => {
    const ctx = createSubsystemContext(await fakeApp())
    expect(ctx.loader).toBeUndefined()

    await loaderSubsystem.afterReady?.(ctx)

    expect(ctx.loader).toBeDefined()
    expect(typeof ctx.loader?.load).toBe('function')
  })

  it('never installs the dev-serve hook under a plain vitest run, because the compiled-in flag is absent (dev-serve.ts, mirroring dev-grant.ts)', async () => {
    const ctx = createSubsystemContext(await fakeApp())

    await loaderSubsystem.afterReady?.(ctx)

    expect(globalThis.__orivonDevRegisterServing).toBeUndefined()
  })

  it('afterReady and afterWindow complete against an empty, real userData directory with no apps installed', async () => {
    const ctx = createSubsystemContext(await fakeApp())

    await expect(loaderSubsystem.afterReady?.(ctx)).resolves.toBeUndefined()
    await expect(loaderSubsystem.afterWindow?.(ctx)).resolves.toBeUndefined()
    expect(restorePinnedServing).toHaveBeenCalledTimes(1)
  })
})

describe('serving the pinned apps again is the loader\'s tail, not its registration', () => {
  /** A restore that ends when the test says so. */
  function heldRestore (): { readonly end: () => void } {
    let end: () => void = () => {}
    vi.mocked(restorePinnedServing).mockImplementationOnce(async () => await new Promise((resolve) => { end = () => { resolve([]) } }))
    return { end: () => { end() } }
  }
  const settled = async (promise: Promise<unknown>): Promise<boolean> => await Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 10) })])

  it('afterReady publishes the loader and restores nothing, so the window never waits for the apps', async () => {
    const restore = heldRestore()
    const ctx = createSubsystemContext(await fakeApp())

    expect(await settled(runAfterReady([loaderSubsystem], ctx))).toBe(true)

    expect(ctx.loader).toBeDefined()
    expect(restorePinnedServing).not.toHaveBeenCalled()
    restore.end()
  })

  it('afterWindow restores with the storage and the broker afterReady had, and ends when the restore does', async () => {
    const restore = heldRestore()
    const ctx = createSubsystemContext(await fakeApp())
    await loaderSubsystem.afterReady?.(ctx)

    const tail = Promise.resolve(loaderSubsystem.afterWindow?.(ctx))

    expect(restorePinnedServing).toHaveBeenCalledTimes(1)
    expect(vi.mocked(restorePinnedServing).mock.calls[0]?.[1]).toBe(ctx.broker)
    expect(await settled(tail)).toBe(false)
    restore.end()
    expect(await settled(tail)).toBe(true)
  })

  it('keeps web pages shut until every app is served: the gate opens when the restore ends, and not before', async () => {
    const restore = heldRestore()
    const ctx = createSubsystemContext(await fakeApp())
    await runAfterReady([loaderSubsystem], ctx)
    const log: string[] = []
    const steps: TailSteps = {
      afterWindow: async () => await runAfterWindow([loaderSubsystem], ctx),
      report: () => { log.push('report') },
      stopOnCritical: () => false,
      openWebContent: async () => { log.push('openWebContent') },
      mark: (name) => { log.push(name) }
    }

    const tail = startTail(steps)

    expect(restorePinnedServing).toHaveBeenCalledTimes(1)
    expect(await settled(tail)).toBe(false)
    expect(log).toEqual([])
    restore.end()
    expect(await tail).toEqual({ stopped: false })
    expect(log).toEqual(['afterWindowDone', 'report', 'openWebContent'])
  })

  it('opens the gate after a restore that failed, and says so as a failure that is not critical', async () => {
    vi.mocked(restorePinnedServing).mockRejectedValueOnce(new Error('the pins could not be listed'))
    const ctx = createSubsystemContext(await fakeApp())
    await runAfterReady([loaderSubsystem], ctx)
    const reported: Array<{ name: string, phase: string, critical: boolean }> = []
    let opened = false

    await startTail({
      afterWindow: async () => await runAfterWindow([loaderSubsystem], ctx),
      report: (failures) => { reported.push(...failures.map(({ name, phase, critical }) => ({ name, phase, critical }))) },
      stopOnCritical: (failures) => failures.some((failure) => failure.critical),
      openWebContent: async () => { opened = true },
      mark: () => {}
    })

    expect(reported).toEqual([{ name: 'loader', phase: 'afterWindow', critical: false }])
    expect(opened).toBe(true)
  })

  it('shows the restore\'s time under the loader\'s afterWindow in the start-up record, and a small afterReady', async () => {
    vi.mocked(restorePinnedServing).mockResolvedValueOnce([])
    const ctx = createSubsystemContext(await fakeApp())
    const timed: Array<{ name: string, phase: string }> = []
    const onTimed = (name: string, phase: string): void => { timed.push({ name, phase }) }

    await runAfterReady([loaderSubsystem], ctx, onTimed)
    await runAfterWindow([loaderSubsystem], ctx, onTimed)

    expect(timed).toEqual([{ name: 'loader', phase: 'afterReady' }, { name: 'loader', phase: 'afterWindow' }])
  })
})
