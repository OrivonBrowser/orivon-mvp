import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { nodeLoaderStorage } from '../../../loader/cache/node-storage.js'
import { createPageTracker } from '../../children/page-tracker.js'
import type { SubsystemContext } from '../../registry.js'
import { setSystemProxyProbe } from '../../route/system-proxy.js'
import type { BareProcess, BareRefusal } from '../worker-host.js'
import { LISTED_NAMES, OTHER_ORIGIN, OWN_ORIGIN, otherReader, ownReader, pinReadBy, rowOf } from './reader-fixtures.js'

// The Bare worker subsystem as the app builds it (`bare-lanes.ts`): the real consent, over a real broker and a fake allow-list.
// The app's files are pinned as read by the browser's own reader and hold no worker pack, so a start that gets past the consent gate is refused at the pack gate, which proves it passed.

const shared = vi.hoisted(() => ({ tracker: undefined as unknown, listed: new Set<string>() }))
vi.mock('../../children/children-subsystem.js', () => ({ sharedPageTracker: () => shared.tracker }))
vi.mock('electron', () => ({ net: { fetch: async () => new Response(null, { status: 404 }) } }))
vi.mock('../allow-list-runner.js', () => ({
  createProfileAllowList: () => ({
    listedKeyOf: (origin: string) => shared.listed.has(origin) ? 'k51key' : null,
    onChange: () => () => undefined,
    status: () => ({ state: 'fresh', readAt: 1_000, keys: shared.listed.size, lastError: null }),
    start: () => undefined,
    stop: () => undefined
  })
}))
vi.mock('../runtime-binary.js', () => ({
  resolveBareRuntime: async () => ({ ok: true, path: '/no/such/bare', version: 'test' }),
  bareRuntimeStatus: async () => ({ state: 'missing', version: null, detail: 'no runtime in this test' })
}))
const askCaller = vi.fn()
vi.mock('../../consent/ask-caller.js', () => ({ askCaller, holdCaller: () => () => undefined }))

const { bareSubsystem } = await import('../bare-lanes.js')
const { installedBareWorkerConsent } = await import('../../consent/bare-worker-consent.js')
const { startBareWorker } = await import('../worker-host.js')

const LOOPBACK = 'http://127.0.0.1:5173'
const LISTED = 'https://k51qzi5uqu5dlisted.ipns.orivon'
const READERS = otherReader(ownReader())
const WORKER = manifestWith({ bare: { worker: { pack: 'pack/', entries: ['main.js'] } } } as never)

let userData: string
let broker: ReturnType<typeof createBroker>
beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'orivon-bare-lanes-'))
  shared.tracker = createPageTracker()
  for (const origin of [LOOPBACK, LISTED]) (shared.tracker as ReturnType<typeof createPageTracker>).recordPageOpened(origin)
  shared.listed = new Set([LISTED])
  setSystemProxyProbe(async () => 'DIRECT')
  askCaller.mockReset()
  broker = createBroker(baseDeps())
  await broker.registerApp(LOOPBACK, WORKER)
  await broker.registerApp(LISTED, WORKER)
  await nodeLoaderStorage(userData).writePin(LISTED, pinReadBy(LISTED, rowOf(OWN_ORIGIN, READERS)))
  await bareSubsystem.afterReady?.(context(false))
})
afterEach(async () => {
  await bareSubsystem.beforeQuit?.()
  setSystemProxyProbe(undefined)
  await rm(userData, { recursive: true, force: true })
})

const context = (privateSession: boolean): SubsystemContext => ({
  app: { getPath: () => userData },
  privateSession,
  routes: { hub: { routeFor: () => undefined, onChange: () => () => undefined }, everywhere: () => false },
  integrations: { entries: () => READERS, revocationOf: () => undefined },
  integrationInstall: { packageNames: LISTED_NAMES },
  broker
} as unknown as SubsystemContext)

const refusalOf = async (origin: string): Promise<BareRefusal> => {
  const answer: BareProcess | BareRefusal = await startBareWorker(origin, 'main.js', [], undefined)
  if ('gate' in answer) return answer
  throw new Error('the worker started')
}

describe('the consent the worker host runs on', () => {
  it('grants an origin whose key is listed with no question, and the start goes on to the pack gate', async () => {
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'pack' })
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('refuses a listed origin whose files a reader a site offered read, and asks nothing', async () => {
    await nodeLoaderStorage(userData).writePin(LISTED, pinReadBy(LISTED, rowOf(OTHER_ORIGIN, READERS)))
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'reader', code: 'denied' })
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('asks a loopback page under the highest warning, and a no stops the start at the consent gate', async () => {
    askCaller.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    expect(await refusalOf(LOOPBACK)).toMatchObject({ gate: 'consent', code: 'denied' })
    expect(askCaller).toHaveBeenCalledOnce()
    expect(askCaller.mock.calls[0]?.[1]).toMatchObject({ warning: 'highest', doublePress: [1], title: 'Let this page run a program on your computer?' })
    expect(broker.app.heldSync(LOOPBACK, 'bare.worker')).toBe(false)
  })

  it('takes a loopback yes as a session grant, which carries the start to the pack gate and is not asked again', async () => {
    askCaller.mockResolvedValueOnce({ response: 1, checkboxChecked: false })
    expect(await refusalOf(LOOPBACK)).toMatchObject({ gate: 'pack' })
    expect(broker.app.heldSync(LOOPBACK, 'bare.worker')).toBe(true)
    expect(await refusalOf(LOOPBACK)).toMatchObject({ gate: 'pack' })
    expect(askCaller).toHaveBeenCalledOnce()
  })

  it('refuses a page that is neither listed nor on this computer, and asks nothing', async () => {
    expect(await refusalOf('https://example.com')).toMatchObject({ gate: 'consent', code: 'denied' })
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('stops granting a listed origin the person turned off, and says so without asking', async () => {
    expect(installedBareWorkerConsent()?.turnOff(LISTED)).toBe(true)
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'consent', code: 'denied', message: expect.stringContaining('turned off') })
    expect(askCaller).not.toHaveBeenCalled()
    expect(installedBareWorkerConsent()?.turnOn(LISTED)).toBe(true)
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'pack' })
  })

  it('keeps the person\'s off in the profile, so a new run still refuses', async () => {
    installedBareWorkerConsent()?.turnOff(LISTED)
    await bareSubsystem.beforeQuit?.()
    await bareSubsystem.afterReady?.(context(false))
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'consent', message: expect.stringContaining('turned off') })
  })

  it('has a listed app\'s worker off in a private session until the person turns it on there, and forgets that when the session ends', async () => {
    const privateRun = async (): Promise<void> => {
      await bareSubsystem.beforeQuit?.()
      await bareSubsystem.afterReady?.(context(true))
    }
    await privateRun()
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'consent', code: 'denied', message: expect.stringContaining('turned off') })
    expect(askCaller).not.toHaveBeenCalled()
    expect(installedBareWorkerConsent()?.turnOn(LISTED)).toBe(true)
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'pack' })
    await privateRun()
    expect(await refusalOf(LISTED)).toMatchObject({ gate: 'consent' })
  })
})
