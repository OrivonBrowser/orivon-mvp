import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { Manifest } from '../../../contracts/index.js'
import { BareWorkerOff } from '../bare-worker-off.js'

const askCaller = vi.fn()
const release = vi.fn()
vi.mock('../ask-caller.js', () => ({ askCaller, holdCaller: () => release }))
const { createPageTracker } = await import('../../children/page-tracker.js')
const { createBareWorkerConsent, isLoopbackOrigin } = await import('../bare-worker-consent.js')
const { BARE_WORKER, BARE_WORKER_QUESTION_TITLE } = await import('../bare-worker-words.js')
const { normaliseSpec } = await import('../../shell/question/question-spec.js')

const LISTED = 'https://k51listed.ipns.orivon'
const UNLISTED = 'https://k51other.ipns.orivon'
const LOOPBACK = 'http://127.0.0.1:5173'

const withWorker = (entries: string[] = ['main.js']): Manifest => manifestWith({ bare: { worker: { pack: 'worker/', entries } } } as never)

const folder = mkdtempSync(join(tmpdir(), 'orivon-bare-consent-'))
afterAll(() => { rmSync(folder, { recursive: true, force: true }) })
let files = 0
/** The record of a profile where nobody turned anything off. */
const profileOff = (): BareWorkerOff => new BareWorkerOff(join(folder, `off-${String(files += 1)}.json`))

/** A broker that keeps session grants in a set and tells its listeners when they change. */
function rig (options: { listed?: readonly string[], manifest?: () => Manifest | Promise<Manifest>, off?: BareWorkerOff } = {}) {
  const held = new Set<string>()
  const changed = new Set<() => void>()
  const listed = new Set(options.listed ?? [LISTED])
  const pages = createPageTracker()
  pages.recordPageOpened(LOOPBACK)
  const revoke = vi.fn(async (origin: string) => {
    held.delete(`${origin}|bare.worker`)
    for (const listener of changed) listener()
  })
  const grants = async (origin: string): Promise<never> => (held.has(`${origin}|bare.worker`) ? [{ id: 'g', capability: 'bare.worker' }] : []) as never
  const grant = vi.fn(async (origin: string, capability: string, patterns: readonly string[]) => {
    held.add(`${origin}|${capability}`)
    for (const listener of changed) listener()
    return { id: 'g', origin, capability, patterns, grantedAt: 0 }
  })
  const consent = createBareWorkerConsent({
    allowList: { listedKeyOf: (origin) => listed.has(origin) ? 'k51key' : null },
    off: options.off ?? profileOff(),
    broker: {
      app: { heldSync: (origin, capability) => held.has(`${origin}|${capability}`), manifest: async () => await (options.manifest?.() ?? withWorker()), grants },
      grant: grant as never,
      revoke: revoke as never,
      onGrantsChanged: (listener) => { changed.add(listener as () => void); return () => { changed.delete(listener as () => void) } }
    },
    pages
  })
  /** What the person revoking the session grant does: the ledger drops it and says so. */
  const revokeSession = (origin: string): void => { held.delete(`${origin}|${BARE_WORKER}`); for (const listener of changed) listener() }
  return { consent, grant, listed, revokeSession, changed, pages, revoke }
}

const specOf = (call = 0): Record<string, unknown> => askCaller.mock.calls[call]?.[1] as Record<string, unknown>
const yes = { response: 1, checkboxChecked: false }
const no = { response: 0, checkboxChecked: false }

beforeEach(() => { askCaller.mockReset(); release.mockReset() })

describe('isLoopbackOrigin', () => {
  it.each(['http://127.0.0.1:5173', 'http://localhost:3000', 'https://localhost', 'http://[::1]:8080', 'http://127.0.0.1', 'http://app.localhost:4000'])('takes %s', (origin) => {
    expect(isLoopbackOrigin(origin)).toBe(true)
  })

  it.each([
    'https://example.com', 'http://192.168.1.5:80', 'http://10.0.0.1', 'https://k51abc.ipns.orivon', 'file:///home/u/a.html', 'ftp://127.0.0.1',
    'http://127.0.0.1:5173/', 'http://127.0.0.1:5173/path', 'http://127.0.0.1@evil.example', 'http://evil.example#@127.0.0.1', '', 'not a url', 'http://0.0.0.0:80'
  ])('refuses %j', (origin) => {
    expect(isLoopbackOrigin(origin)).toBe(false)
  })
})

describe('an origin whose key is on the allow-list', () => {
  it('holds the kind with no question and with no ledger grant', () => {
    const { consent, grant } = rig()
    expect(consent.bareWorkerGranted(LISTED)).toBe(true)
    expect(grant).not.toHaveBeenCalled()
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('is not asked, whether or not the answer is yes', async () => {
    const { consent } = rig()
    expect(await consent.askBareWorker(LISTED, undefined)).toBe(false)
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('shows its row on, with a switch that can be turned on again', () => {
    expect(rig().consent.listedState(LISTED)).toEqual({ on: true })
  })

  it('is not granted while the record of what the person turned off is lost, until the person turns it on', () => {
    writeFileSync(join(folder, 'damaged.json'), 'damaged')
    const { consent } = rig({ off: new BareWorkerOff(join(folder, 'damaged.json')) })
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    expect(consent.listedState(LISTED)).toEqual({ on: false, off: 'lost' })
    expect(consent.turnOn(LISTED)).toBe(true)
    expect(consent.bareWorkerGranted(LISTED)).toBe(true)
    expect(consent.listedState(LISTED)).toEqual({ on: true })
  })

  it('is not granted in a private session until the person turns it on there, and is off again once they turn it off', () => {
    const { consent } = rig({ off: new BareWorkerOff(null) })
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    expect(consent.listedState(LISTED)).toEqual({ on: false, off: 'private' })
    expect(consent.turnOn(LISTED)).toBe(true)
    expect(consent.bareWorkerGranted(LISTED)).toBe(true)
    expect(consent.turnOff(LISTED)).toBe(true)
    expect(consent.listedState(LISTED)).toEqual({ on: false, off: 'person' })
  })

  it('is no longer granted once the person turns it off, which the listeners are told once', () => {
    const { consent } = rig()
    const told = vi.fn()
    consent.onBareWorkerRevoked(told)
    expect(consent.turnOff(LISTED)).toBe(true)
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    expect(consent.listedState(LISTED)).toEqual({ on: false, off: 'person' })
    expect(told).toHaveBeenCalledExactlyOnceWith(LISTED)
    expect(consent.turnOff(LISTED)).toBe(false)
    expect(told).toHaveBeenCalledOnce()
  })

  it('stays off across a list refresh that drops the key and lists it again', () => {
    const { consent, listed } = rig()
    consent.turnOff(LISTED)
    listed.delete(LISTED)
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    listed.add(LISTED)
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    expect(consent.listedState(LISTED)).toEqual({ on: false, off: 'person' })
  })

  it('is granted again, with no question, only when the person turns the switch on', () => {
    const { consent } = rig()
    consent.turnOff(LISTED)
    expect(consent.turnOn(LISTED)).toBe(true)
    expect(consent.bareWorkerGranted(LISTED)).toBe(true)
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('stays off after a restart: a new consent over the same record still refuses', () => {
    const off = profileOff()
    const make = () => createBareWorkerConsent({ allowList: { listedKeyOf: () => 'k' }, off, broker: { app: { heldSync: () => false, manifest: async () => withWorker(), grants: async () => [] }, grant: vi.fn() as never, revoke: vi.fn() as never, onGrantsChanged: () => () => {} }, pages: createPageTracker() })
    make().turnOff(LISTED)
    expect(make().bareWorkerGranted(LISTED)).toBe(false)
  })

  it('is not granted, nor switched, when its key is not listed now', () => {
    const { consent } = rig({ listed: [] })
    expect(consent.bareWorkerGranted(LISTED)).toBe(false)
    expect(consent.listedState(LISTED)).toBeUndefined()
    expect(consent.turnOn(LISTED)).toBe(false)
    expect(consent.turnOff(LISTED)).toBe(false)
  })
})

describe('a loopback origin', () => {
  it('is never granted before the session has said yes, with a key listed or not', () => {
    expect(rig().consent.bareWorkerGranted(LOOPBACK)).toBe(false)
    expect(rig({ listed: [LOOPBACK] }).consent.bareWorkerGranted(LOOPBACK)).toBe(false)
  })

  it('asks under the highest warning with two presses and the words of the question, and a yes is a session grant of no patterns', async () => {
    const { consent, grant } = rig({ manifest: () => withWorker(['main.js', 'sync/worker.js']) })
    askCaller.mockResolvedValueOnce(yes)
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(true)

    const spec = specOf()
    expect(spec).toMatchObject({ kind: 'consent', warning: 'highest', title: BARE_WORKER_QUESTION_TITLE, buttons: ["Don't allow", 'Allow (press twice)'], cancelId: 0, doublePress: [1], focus: 'dialog', origin: LOOPBACK })
    expect(BARE_WORKER_QUESTION_TITLE).toBe('Let this page run a program on your computer?')
    expect(String(spec['message'])).toContain('no Orivon protection applies to it')
    expect(String(spec['message'])).toContain('Allow it only for code you are writing yourself.')
    const detail = String(spec['detail']).split('\n')
    expect(detail).toEqual([
      'Run a program on your computer with everything you can do on it',
      'Programs it may start: main.js, sync/worker.js',
      "Its files come from this page's own server, and Orivon does not check them",
      LOOPBACK
    ])
    expect(grant).toHaveBeenCalledExactlyOnceWith(LOOPBACK, 'bare.worker', [])
    expect(consent.bareWorkerGranted(LOOPBACK)).toBe(true)
    expect(release).toHaveBeenCalledOnce()
  })

  it('holds the highest level to its panel: the spec normalises to two presses on Allow and no native box', async () => {
    const { consent } = rig()
    askCaller.mockResolvedValueOnce(no)
    await consent.askBareWorker(LOOPBACK, undefined)
    const normalised = normaliseSpec(specOf() as never)
    expect(normalised.warning).toBe('highest')
    expect(normalised.doublePress).toEqual([1])
    expect(normalised.guarded).toEqual([1])
  })

  it('is refused by Don\'t allow and by a way out, and is asked again at the next call', async () => {
    const { consent, grant } = rig()
    askCaller.mockResolvedValue(no)
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    expect(askCaller).toHaveBeenCalledTimes(2)
    expect(grant).not.toHaveBeenCalled()
    expect(consent.bareWorkerGranted(LOOPBACK)).toBe(false)
  })

  it('does not ask again while it holds the session grant', async () => {
    const { consent } = rig()
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(true)
    expect(askCaller).toHaveBeenCalledOnce()
  })

  it('shares one question between calls from the same tab that overlap, and asks another tab its own', async () => {
    const { consent } = rig()
    let answer: (value: unknown) => void = () => {}
    askCaller.mockImplementationOnce(async () => await new Promise((resolve) => { answer = resolve }))
    const tab = { id: 'tab-1', stillOn: () => true } as never
    const first = consent.askBareWorker(LOOPBACK, tab)
    const second = consent.askBareWorker(LOOPBACK, tab)
    await vi.waitFor(() => { expect(askCaller).toHaveBeenCalledOnce() })
    expect(consent.status().asking).toEqual([LOOPBACK])
    answer(yes)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(askCaller).toHaveBeenCalledOnce()
    expect(consent.status().asking).toEqual([])
  })

  it('asks nothing when the tab already left, and grants nothing when the tab left while the question was up', async () => {
    const { consent, grant } = rig()
    expect(await consent.askBareWorker(LOOPBACK, { stillOn: () => false } as never)).toBe(false)
    expect(askCaller).not.toHaveBeenCalled()
    let still = true
    askCaller.mockImplementationOnce(async () => { still = false; return yes })
    expect(await consent.askBareWorker(LOOPBACK, { stillOn: () => still } as never)).toBe(false)
    expect(grant).not.toHaveBeenCalled()
  })

  it('asks nothing for a page whose manifest names no worker, or has none', async () => {
    const none = rig({ manifest: () => manifestWith({}) })
    expect(await none.consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    const missing = rig({ manifest: () => { throw new Error('not registered') } })
    expect(await missing.consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    expect(askCaller).not.toHaveBeenCalled()
  })

  it('grants nothing when the manifest changed what it may start while the question was up', async () => {
    let entries = ['main.js']
    const { consent, grant } = rig({ manifest: () => withWorker(entries) })
    askCaller.mockImplementationOnce(async () => { entries = ['main.js', 'other.js']; return yes })
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    expect(grant).not.toHaveBeenCalled()
  })

  it('names the entries it shows up to a limit, and how many more there are', async () => {
    const { consent } = rig({ manifest: () => withWorker(Array.from({ length: 11 }, (_, index) => `w${String(index)}.js`)) })
    askCaller.mockResolvedValueOnce(no)
    await consent.askBareWorker(LOOPBACK, undefined)
    expect(String(specOf()['detail'])).toContain('Programs it may start: w0.js, w1.js, w2.js, w3.js, w4.js, w5.js, w6.js, w7.js and 3 more')
  })

  it('answers no, and releases the page, when the question itself fails', async () => {
    const { consent, grant } = rig()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    askCaller.mockRejectedValueOnce(new Error('panel gone'))
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(false)
    expect(grant).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
    error.mockRestore()
  })

  it('tells its listeners when the session grant is revoked, once', async () => {
    const { consent, revokeSession } = rig()
    const told = vi.fn()
    consent.onBareWorkerRevoked(told)
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    expect(told).not.toHaveBeenCalled()
    revokeSession(LOOPBACK)
    expect(told).toHaveBeenCalledExactlyOnceWith(LOOPBACK)
    expect(consent.bareWorkerGranted(LOOPBACK)).toBe(false)
    revokeSession(LOOPBACK)
    expect(told).toHaveBeenCalledOnce()
  })

  it('is not asked a switch on: the row of a loopback page is never turned on, only asked at use', () => {
    const { consent } = rig()
    expect(consent.listedState(LOOPBACK)).toBeUndefined()
    expect(consent.turnOn(LOOPBACK)).toBe(false)
  })
})

describe('every other origin', () => {
  it.each([
    ['an https site', 'https://example.com'],
    ['an https origin of an IPNS key that is not listed', UNLISTED],
    ['a LAN address', 'http://192.168.1.5:8080'],
    ['a local file', 'file:///home/u/app.html'],
    ['an .eth name', 'https://app.orivonstack.eth'],
    ['an integration that a listed publisher\'s page offers', `integration:${LISTED}#node`],
    ['an integration that a page on this computer offers', 'integration:http://127.0.0.1:5173#node']
  ])('is refused with no question: %s', async (_name, origin) => {
    const { consent, grant } = rig()
    expect(consent.bareWorkerGranted(origin)).toBe(false)
    expect(await consent.askBareWorker(origin, undefined)).toBe(false)
    expect(askCaller).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
  })
})

describe('the status the report shows, and dispose', () => {
  it('lists what is off, what holds a session grant and what is being asked', async () => {
    const { consent } = rig()
    consent.turnOff(LISTED)
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    expect(consent.status()).toEqual({ off: [LISTED], offError: null, sessionGrants: [LOOPBACK], asking: [] })
  })

  it('stops watching the broker and drops its listeners', async () => {
    const { consent, revokeSession, changed } = rig()
    const told = vi.fn()
    consent.onBareWorkerRevoked(told)
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    consent.dispose()
    expect(changed.size).toBe(0)
    revokeSession(LOOPBACK)
    expect(told).not.toHaveBeenCalled()
  })

  it('goes on past a listener that throws', () => {
    const { consent } = rig()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const after = vi.fn()
    consent.onBareWorkerRevoked(() => { throw new Error('listener') })
    consent.onBareWorkerRevoked(after)
    consent.turnOff(LISTED)
    expect(after).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})

/** A tab: its contents say when they load another document. */
function tab () {
  const listeners: Array<() => void> = []
  const contents = { once: (_event: 'did-navigate', listener: () => void) => { listeners.push(listener) } }
  return { caller: { id: contents, stillOn: () => true, contents: () => contents } as never, reload: () => { for (const listener of listeners.splice(0)) listener() } }
}

describe('a loopback yes, after it was given', () => {
  it('is asked again when the manifest names another folder or other programs', async () => {
    let entries = ['main.js']
    const { consent, revoke, grant } = rig({ manifest: () => withWorker(entries) })
    askCaller.mockResolvedValue(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(true)
    expect(askCaller).toHaveBeenCalledOnce()
    entries = ['main.js', 'other.js']
    expect(await consent.askBareWorker(LOOPBACK, undefined)).toBe(true)
    expect(askCaller).toHaveBeenCalledTimes(2)
    expect(revoke).toHaveBeenCalledOnce()
    expect(grant).toHaveBeenCalledTimes(2)
  })

  it('is dropped when the last page of the origin closes, and its listeners are told', async () => {
    const { consent, pages, revoke } = rig()
    const told = vi.fn()
    consent.onBareWorkerRevoked(told)
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    pages.recordPageClosed(LOOPBACK)
    await vi.waitFor(() => { expect(consent.bareWorkerGranted(LOOPBACK)).toBe(false) })
    expect(revoke).toHaveBeenCalledOnce()
    expect(told).toHaveBeenCalledExactlyOnceWith(LOOPBACK)
  })

  it('stands across a reload, which closes the old document and opens the new one at once, and still ends with the last page', async () => {
    const { consent, pages, revoke } = rig()
    askCaller.mockResolvedValueOnce(yes)
    await consent.askBareWorker(LOOPBACK, undefined)
    for (let reload = 0; reload < 2; reload += 1) {
      pages.recordPageClosed(LOOPBACK)
      pages.recordPageOpened(LOOPBACK)
      await Promise.resolve()
    }
    expect(revoke).not.toHaveBeenCalled()
    expect(consent.bareWorkerGranted(LOOPBACK)).toBe(true)
    pages.recordPageClosed(LOOPBACK)
    await vi.waitFor(() => { expect(consent.bareWorkerGranted(LOOPBACK)).toBe(false) })
  })
})

describe('a loopback no', () => {
  it('is not asked again until the page that was asked is loaded again', async () => {
    const { consent } = rig()
    const page = tab()
    askCaller.mockResolvedValue(no)
    expect(await consent.askBareWorker(LOOPBACK, page.caller)).toBe(false)
    expect(await consent.askBareWorker(LOOPBACK, page.caller)).toBe(false)
    expect(askCaller).toHaveBeenCalledOnce()
    page.reload()
    await consent.askBareWorker(LOOPBACK, page.caller)
    expect(askCaller).toHaveBeenCalledTimes(2)
  })

  it('is the asking page\'s own: another tab of the origin is asked', async () => {
    const { consent } = rig()
    askCaller.mockResolvedValue(no)
    await consent.askBareWorker(LOOPBACK, tab().caller)
    await consent.askBareWorker(LOOPBACK, tab().caller)
    expect(askCaller).toHaveBeenCalledTimes(2)
  })
})
