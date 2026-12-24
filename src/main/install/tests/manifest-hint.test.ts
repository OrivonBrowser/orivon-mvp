import { describe, expect, it, vi } from 'vitest'
import { createManifestHintListener, registerManifestHintIpc } from '../manifest-hint.js'
import type { InstallApp, IpcMainOnLike } from '../manifest-hint.js'
import { MANIFEST_HINT_CHANNEL } from '../../channels.js'
import { APP, APP_SESSION, attributedFrom, DEFAULT_SESSION, frameFor, NO_FRAME, OTHER } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { createTokenBucketLimiter } from '../../../broker/transport/token-bucket.js'
import type { LoadResult } from '../../../loader/index.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { isNavigationHeld } from '../../shell/navigation-hold.js'

const REJECTED: LoadResult = { outcome: 'rejected', reason: 'unused' }

/** The shape of the `DialogCaller` the real listener always builds and passes as `installApp`'s third argument -- asserted structurally, since its two closures are fresh per call. */
const ANY_CALLER = expect.objectContaining({ window: expect.any(Function), stillOn: expect.any(Function) })

/** The published `ctx.installApp`, spied. This listener takes that one
 * function rather than `AppInstallDeps`, so these tests assert at the seam
 * the production wiring actually uses -- see the listener's own doc for why
 * assembling deps here would let an install skip consent silently. */
function fakeInstallApp (): ReturnType<typeof vi.fn<InstallApp>> {
  return vi.fn<InstallApp>(async () => REJECTED)
}

/** Flushes a macrotask boundary -- installFromHint's own Promise.all/
 * withOriginQueue chain needs more than a bare microtask flush, the same
 * reasoning app-install.test.ts's own serialization test uses. */
async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function manualClock (start = 0): { now: () => number, advance: (ms: number) => void } {
  let t = start
  return { now: () => t, advance: (ms) => { t += ms } }
}

describe('createManifestHintListener', () => {
  it('ignores a non-string hintedUrl without ever touching the loader', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)

    listener(frameFor(APP), 42)
    await flush()

    expect(installApp).not.toHaveBeenCalled()
  })

  it('ignores an event with no authenticated origin (null/opaque frame), without ever touching the loader', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)

    listener(NO_FRAME, `${APP}/manifest.json`)
    await flush()

    expect(installApp).not.toHaveBeenCalled()
  })

  // T3: the origin passed into installFromHint (and from there into the
  // broker) must come from the SENDER FRAME, never from the reported href.
  it('derives the origin from the sender frame, not from the reported hintedUrl', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)

    listener(frameFor(APP), `${APP}/manifest.json`)
    await flush()

    // The FRAME's origin is what reaches the install path; the reported
    // href is passed through untouched for installFromHint's own
    // same-origin check to judge.
    expect(installApp).toHaveBeenCalledWith(APP, `${APP}/manifest.json`, ANY_CALLER)
  })

  describe('session-bound attribution', () => {
    it('ignores a hint from a sender in the default session when the origin belongs in an isolated one', async () => {
      const installApp = fakeInstallApp()
      const listener = createManifestHintListener(installApp, undefined, attributedFrom(() => APP_SESSION))

      listener(frameFor(APP, DEFAULT_SESSION), `${APP}/manifest.json`)
      await flush()

      expect(installApp).not.toHaveBeenCalled()
    })

    it('accepts a hint from a sender already in the session its origin belongs in', async () => {
      const installApp = fakeInstallApp()
      const listener = createManifestHintListener(installApp, undefined, attributedFrom(() => APP_SESSION))

      listener(frameFor(APP, APP_SESSION), `${APP}/manifest.json`)
      await flush()

      expect(installApp).toHaveBeenCalledWith(APP, `${APP}/manifest.json`, ANY_CALLER)
    })

    it('never checks the session when no attributed predicate is injected', async () => {
      const installApp = fakeInstallApp()
      const listener = createManifestHintListener(installApp)

      listener(frameFor(APP, DEFAULT_SESSION), `${APP}/manifest.json`)
      await flush()

      expect(installApp).toHaveBeenCalledWith(APP, `${APP}/manifest.json`, ANY_CALLER)
    })
  })

  it('rate-limits a repeated hint for the SAME origin, without starving a DIFFERENT origin', async () => {
    const installApp = fakeInstallApp()
    const clock = manualClock()
    const limiter = createTokenBucketLimiter({ capacity: 1, refillPerSecond: 1, now: clock.now })
    const listener = createManifestHintListener(installApp, limiter)

    listener(frameFor(APP), `${APP}/manifest.json`)
    listener(frameFor(APP), `${APP}/manifest.json`) // same origin, same instant -- bucket already spent
    listener(frameFor(OTHER), `${OTHER}/manifest.json`) // a different origin has its own bucket
    await flush()

    expect(installApp).toHaveBeenCalledTimes(2)
  })

  it('allows a repeated hint for the same origin again once the limiter has refilled', async () => {
    const installApp = fakeInstallApp()
    const clock = manualClock()
    const limiter = createTokenBucketLimiter({ capacity: 1, refillPerSecond: 1, now: clock.now })
    const listener = createManifestHintListener(installApp, limiter)

    listener(frameFor(APP), `${APP}/manifest.json`)
    clock.advance(2_000)
    listener(frameFor(APP), `${APP}/manifest.json`)
    await flush()

    expect(installApp).toHaveBeenCalledTimes(2)
  })

  it('hears a page served from this computer at every reload of a developer, and any other origin five times in a row', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)
    const LOCAL = 'http://127.0.0.1:4780'
    for (let reload = 0; reload < 20; reload++) {
      listener(frameFor(LOCAL), `${LOCAL}/.well-known/orivon.json`)
      listener(frameFor(APP), `${APP}/manifest.json`)
    }
    await flush()
    const heard = (origin: string): number => installApp.mock.calls.filter(([from]) => from === origin).length
    expect(heard(LOCAL)).toBe(20)
    expect(heard(APP)).toBe(5)
  })

  it('still holds back a local page that reloads itself without end', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)
    for (let reload = 0; reload < 500; reload++) listener(frameFor('http://127.0.0.1:4780'), 'http://127.0.0.1:4780/.well-known/orivon.json')
    await flush()
    expect(installApp.mock.calls.length).toBeLessThan(80)
  })

  describe('the caller names the tab that reported the hint', () => {
    it('hands the tab over as the panel to ask in, and a hold that keeps its page where it is until released', async () => {
      let caller: DialogCaller | undefined
      const installApp = vi.fn<InstallApp>(async (_origin, _url, given) => { caller = given; return REJECTED })
      const event = frameFor(APP)

      createManifestHintListener(installApp)(event, `${APP}/`)
      await flush()

      expect(caller?.contents?.()).toBe(event.sender)
      const release = caller?.hold?.()
      expect(isNavigationHeld(event.sender as object)).toBe(true)
      release?.()
      expect(isNavigationHeld(event.sender as object)).toBe(false)
    })
  })

  describe('reloading the tab that reported the hint', () => {
    const PIN = { schema: 1 as const, origin: APP, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: '1.0.0', pinnedAt: 0 }
    const MANIFEST = { orivonApiVersion: 0 as const, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {} }

    const onPage = (origin: string): { url: string, origin: string } => ({ url: `${origin}/`, origin })

    function reportingTab (on: string = APP): { reload: ReturnType<typeof vi.fn<() => void>>, isDestroyed: () => boolean, mainFrame: { url: string, origin: string }, session: unknown } {
      return { reload: vi.fn<() => void>(), isDestroyed: () => false, mainFrame: onPage(on), session: undefined }
    }

    it('reloads once after an install that newly registered the app, so the tab is rebuilt with its app-tab flag', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'installed', canonicalOrigin: APP, manifest: MANIFEST, pin: PIN, newlyRegistered: true }))
      const sender = reportingTab()
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).toHaveBeenCalledOnce()
      logSpy.mockRestore()
    })

    it('does not reload after an install for an app that was already registered', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'installed', canonicalOrigin: APP, manifest: MANIFEST, pin: PIN }))
      const sender = reportingTab()

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).not.toHaveBeenCalled()
    })

    it('does not reload a tab that was closed while the install ran', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'installed', canonicalOrigin: APP, manifest: MANIFEST, pin: PIN, newlyRegistered: true }))
      const sender = { reload: vi.fn<() => void>(), isDestroyed: () => true, mainFrame: onPage(APP), session: undefined }
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).not.toHaveBeenCalled()
      logSpy.mockRestore()
    })

    it.each([
      ['an install', { outcome: 'installed' as const, canonicalOrigin: APP, manifest: MANIFEST, pin: PIN, newlyRegistered: true as const }],
      ['a grant without installing', { outcome: 'granted-without-install' as const, canonicalOrigin: APP, newlyRegistered: true }]
    ])('does not reload a tab the person moved to another page while the question after %s was open', async (_name, result) => {
      const installApp = vi.fn<InstallApp>(async () => result)
      const sender = reportingTab()
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      sender.mainFrame = onPage(OTHER)
      await flush()

      expect(sender.reload).not.toHaveBeenCalled()
      logSpy.mockRestore()
    })

    it('reloads once after a grant without installing that newly registered the origin', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'granted-without-install', canonicalOrigin: APP, newlyRegistered: true }))
      const sender = reportingTab()
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).toHaveBeenCalledOnce()
      logSpy.mockRestore()
    })

    it('reloads once when a page registered earlier is allowed more than it held, since its policy was made from the grants of its load', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'granted-without-install', canonicalOrigin: APP, newlyRegistered: false, allowedMore: true }))
      const sender = reportingTab()
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).toHaveBeenCalledOnce()
      logSpy.mockRestore()
    })

    it('does not reload after a grant without installing for an origin already registered, or the reload would hint again and loop', async () => {
      const installApp = vi.fn<InstallApp>(async () => ({ outcome: 'granted-without-install', canonicalOrigin: APP, newlyRegistered: false }))
      const sender = reportingTab()
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      createManifestHintListener(installApp)({ ...frameFor(APP), sender }, `${APP}/`)
      await flush()

      expect(sender.reload).not.toHaveBeenCalled()
      logSpy.mockRestore()
    })
  })

  // installFromHint's own outcomes past 'installed' are S4-3/S4-4/S4-5's
  // job to drive, not this lane's -- but a real outcome nobody acts on yet
  // must still be visible, never silently dropped.
  it('logs an outcome other than "installed" rather than dropping it silently', async () => {
    const installApp = fakeInstallApp()
    const listener = createManifestHintListener(installApp)
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    listener(frameFor(APP), `${APP}/manifest.json`)
    await flush()

    expect(logSpy).toHaveBeenCalled()
    logSpy.mockRestore()
  })

  it('catches an unexpected rejection from the install path rather than crashing the ipcMain.on listener', async () => {
    const installApp = vi.fn<InstallApp>(async () => { throw new Error('boom') })
    const listener = createManifestHintListener(installApp)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => { listener(frameFor(APP), `${APP}/manifest.json`) }).not.toThrow()
    await flush()

    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('registerManifestHintIpc', () => {
  it('registers exactly one ipcMain.on handler on MANIFEST_HINT_CHANNEL', () => {
    const on = vi.fn()
    const ipc: IpcMainOnLike = { on }

    registerManifestHintIpc(ipc, fakeInstallApp())

    expect(on).toHaveBeenCalledExactlyOnceWith(MANIFEST_HINT_CHANNEL, expect.any(Function))
  })
})
