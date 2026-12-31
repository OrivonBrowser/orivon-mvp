import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { totalsFor } from '../accounting.js'
import { deriveInstallId } from '../install-id.js'
import type { SentPayload } from '../disclosure.js'
import { NOTICE_CHANGES, NOTICE_VERSION, REFUSAL_KEEPS_EARLIER, REPORTS_NOTICE_VERSION, SITES_NOTICE_VERSION, recordChoice } from '../consent.js'
import { TelemetryService } from '../service.js'
import { TelemetryStore } from '../store.js'
import { SystemStore } from '../system-store.js'
import { PAYLOAD_SCHEMA } from '../disclosure.js'

const SEC = 1000
const MACHINE = '0123456789abcdef0123456789abcdef'
const start = Date.UTC(2026, 9, 6, 12, 0, 0)

describe('TelemetryService', () => {
  let dir: string
  let now: number
  let sent: SentPayload[]
  let erased: string[]
  let machineReads: number
  let sendOk: boolean
  let order: string[]
  let gate: Promise<void> | undefined
  let sendBegan: (() => void) | undefined
  let reported: (() => void) | undefined
  let flavour: string | null
  let service: TelemetryService
  let system: SystemStore
  let store: TelemetryStore

  async function build (profile = 'profile'): Promise<void> {
    store = new TelemetryStore(join(dir, profile, 'telemetry.json'), () => 'ab'.repeat(16))
    await store.load()
    system = new SystemStore(join(dir, 'home'))
    service = new TelemetryService({
      store,
      system,
      version: '0.1.0',
      country: () => 'IT',
      flavour: () => flavour,
      packages: () => [],
      machineReaders: { platform: 'linux', readFile: async () => { machineReads += 1; return MACHINE }, run: async () => undefined },
      randomId: () => 'cd'.repeat(16),
      clock: () => now,
      send: async (payload) => {
        order.push('send-start')
        sendBegan?.()
        if (gate !== undefined) await gate
        sent.push(payload)
        order.push('send-end')
        reported?.()
        return sendOk
      },
      sendErase: async (payload) => { order.push('erase'); erased.push(payload.installId); return true },
      offsetWindowMs: 0,
      notify: () => {}
    })
  }

  beforeEach(async () => {
    flavour = null
    dir = await mkdtemp(join(tmpdir(), 'orivon-telemetry-service-'))
    now = start
    sent = []
    erased = []
    machineReads = 0
    sendOk = true
    order = []
    gate = undefined
    sendBegan = undefined
    reported = undefined
    await build()
  })

  afterEach(async () => {
    // An acceptance starts a send it does not wait for, and that send writes when it ends: let it land before the folder goes.
    await service.sendNow()
    await rm(dir, { recursive: true, force: true })
  })

  const focused = [{ id: 1, focused: true }]

  /** Accepts and lets the send an acceptance starts finish, then forgets it: a test of a later send starts clean. */
  async function acceptAndSettle (): Promise<void> {
    await service.setOn(true, 'welcome')
    await service.sendNow()
    sent = []
    order = []
  }

  const historyLength = (): number => store.getHistoryState().entries.length

  /** Holds every send from now on until `release` is called, and says when the first has begun: a send in flight, as long as a test needs one. */
  function holdSends (): { began: Promise<void>, release: () => void } {
    let release: () => void = () => {}
    gate = new Promise<void>((resolve) => { release = () => { gate = undefined; resolve() } })
    return { began: new Promise<void>((resolve) => { sendBegan = resolve }), release }
  }

  /** Resolves once `count` payloads are in `sent`: the send that adds one says so, so nothing waits for a length of time. */
  async function untilSent (count: number): Promise<void> {
    while (sent.length < count) await new Promise<void>((resolve) => { reported = resolve })
  }

  /**
   * Resolves once the next write of the consent has reached its file: the withdrawal is on record from then on, and no send may begin after it.
   * A send that began before the write is one the person had not yet withdrawn from, so a test that holds a send open lets it go only after this.
   */
  function nextConsentWrite (): Promise<void> {
    const write = system.writeConsent.bind(system)
    return new Promise<void>((resolve) => {
      vi.spyOn(system, 'writeConsent').mockImplementationOnce(async (record) => {
        await write(record)
        resolve()
      })
    })
  }

  async function browse (seconds: number, site: string): Promise<void> {
    service.noteSite(site)
    await service.checkpointTick(focused, true)
    now += seconds * SEC
    await service.checkpointTick(focused, true)
  }

  it('counts nothing and sends nothing while the person has not chosen, and never reads the machine', async () => {
    await service.checkpointTick(focused, true)
    now += 120 * SEC
    await service.checkpointTick(focused, true)
    await service.sendTick()
    expect(sent).toEqual([])
    expect(machineReads).toBe(0)
    expect(totalsFor(store.getAccountingState(), 'shell', '2026-10')).toEqual({ activeSec: 0, backgroundSec: 0 })
    const status = await service.status()
    expect(status).toMatchObject({ consent: 'undecided', installId: null })
    expect(status.usage.installId).toBe('(made when you turn this on)')
    expect(machineReads).toBe(0)
  })

  it('counts and sends once accepted, under the ID derived from the machine', async () => {
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    await service.sendNow()
    const usage = sent.find((payload) => !('sites' in payload))
    expect(usage).toMatchObject({ schema: PAYLOAD_SCHEMA, installId: deriveInstallId(MACHINE), stream: 'ab'.repeat(16), country: 'IT', period: '2026-10', activeSec: 60, classes: { web3: 60, web25: 0, web2: 0 } })
    expect(sent.find((payload) => 'sites' in payload)).toMatchObject({ installId: deriveInstallId(MACHINE), stream: 'ab'.repeat(16), sites: { 'web3:vitalik.eth': 60 } })
    expect((await service.status()).sent.length).toBeGreaterThanOrEqual(2)
  })

  it('sends the first-run app in the usage report only once accepted, and null when there is none', async () => {
    flavour = 'freetube'
    await service.checkpointTick(focused, true)
    now += 60 * SEC
    await service.checkpointTick(focused, true)
    await service.sendNow()
    expect(sent).toEqual([])
    expect((await service.status()).usage.flavour).toBe('freetube')
    await acceptAndSettle()
    await service.sendNow()
    expect(sent.find((payload) => !('sites' in payload))).toMatchObject({ schema: 5, flavour: 'freetube' })
    sent = []
    flavour = null
    await service.sendNow()
    expect(sent.find((payload) => !('sites' in payload))).toMatchObject({ flavour: null })
  })

  it('accepting sends the usage and sites reports at once, without waiting for a tick or the random offset', async () => {
    service.noteSite('web3:vitalik.eth')
    await service.checkpointTick(focused, true)
    await service.setOn(true, 'welcome')
    await service.checkpointTick(focused, true)
    now += 60 * SEC
    await service.checkpointTick(focused, true)
    await untilSent(1)
    await service.sendTick()
    expect(sent.some((payload) => !('sites' in payload))).toBe(true)
    expect(machineReads).toBeGreaterThan(0)
  })

  it('quitting sends a usage report and a sites report together', async () => {
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    await service.quit()
    expect(sent.filter((payload) => !('sites' in payload))).toHaveLength(1)
    expect(sent.filter((payload) => 'sites' in payload)).toHaveLength(1)
  })

  it('sendNow, which the start of the browser uses, goes past the random offset and the daily gate, again and again', async () => {
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    await service.sendNow()
    expect(sent.map((payload) => 'sites' in payload)).toEqual([false, true])
    await service.sendNow()
    expect(sent.map((payload) => 'sites' in payload)).toEqual([false, true, false, true])
  })

  it('quitting sends a last snapshot that includes the session just closed', async () => {
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    now += 30 * SEC
    await service.quit()
    const usage = sent.filter((payload) => !('sites' in payload)).at(-1)
    // The 30 seconds after the last checkpoint are in it: stop() closed the session before the send.
    expect(usage).toMatchObject({ period: '2026-10', activeSec: 90 })
    expect(sent.filter((payload) => 'sites' in payload).at(-1)).toMatchObject({ sites: { 'web3:vitalik.eth': 90 } })
    expect(store.getAccountingState().openSessions).toEqual({})
  })

  it('quitting with telemetry off sends nothing', async () => {
    await service.quit()
    expect(sent).toEqual([])
    expect(machineReads).toBe(0)
  })

  it('starts counting on the site that was already in front when it was turned on', async () => {
    service.noteSite('web25:app.example.org')
    await service.checkpointTick(focused, false)
    await service.setOn(true, 'settings')
    await service.checkpointTick(focused, true)
    now += 30 * SEC
    await service.checkpointTick(focused, true)
    expect(store.getAccountingState().perSite['2026-10']?.['web25:app.example.org']).toBe(30)
  })

  it('withdrawal stops counting and drops what was queued, and nothing pending is sent later', async () => {
    sendOk = false
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    await service.sendNow()
    expect(sent.length).toBeGreaterThan(0)
    const before = sent.length

    await service.setOn(false, 'settings')
    sendOk = true
    now += 24 * 3600 * SEC
    await service.sendTick()
    expect(sent).toHaveLength(before)

    const counted = totalsFor(store.getAccountingState(), 'shell', '2026-10').activeSec
    now += 60 * SEC
    await service.checkpointTick(focused, true)
    expect(totalsFor(store.getAccountingState(), 'shell', '2026-10').activeSec).toBe(counted)
  })

  it('gives its install ID to a reader only while an acceptance is live, and reads no machine before one', async () => {
    expect(await service.liveInstallId()).toBeUndefined()
    await service.setOn(false, 'welcome')
    expect(await service.liveInstallId()).toBeUndefined()
    expect(machineReads).toBe(0)

    await acceptAndSettle()
    expect(await service.liveInstallId()).toBe(deriveInstallId(MACHINE))

    await service.setOn(false, 'settings')
    expect(await service.liveInstallId()).toBeUndefined()
  })

  it('stops giving its install ID when another profile withdraws the acceptance', async () => {
    await acceptAndSettle()
    expect(await service.liveInstallId()).toBe(deriveInstallId(MACHINE))
    await new SystemStore(join(dir, 'home')).writeConsent({ state: 'declined', atMs: now, noticeVersion: NOTICE_VERSION, source: 'settings', everAccepted: true })
    expect(await service.liveInstallId()).toBeUndefined()
  })

  it('reads a choice another profile made, at the next tick', async () => {
    await new SystemStore(join(dir, 'home')).writeConsent({ state: 'accepted', atMs: start, noticeVersion: NOTICE_VERSION, source: 'welcome', everAccepted: true })
    await service.checkpointTick(focused, true)
    now += 40 * SEC
    await service.checkpointTick(focused, true)
    expect(totalsFor(store.getAccountingState(), 'shell', '2026-10').activeSec).toBe(40)
  })

  it('ignores an acceptance given under an older notice', async () => {
    await system.writeConsent({ state: 'accepted', atMs: start, noticeVersion: 1, source: 'welcome', everAccepted: true })
    expect(await service.consent()).toBe('undecided')
    await service.sendTick()
    expect(sent).toEqual([])
  })

  it('delete my data: turns telemetry off, forgets what was counted and asks the server to erase the install ID', async () => {
    await service.setOn(true, 'welcome')
    await browse(60, 'web3:vitalik.eth')
    expect((await service.status()).everAccepted).toBe(true)
    const outcome = await service.erase()
    expect(outcome).toBe('done')
    expect(erased).toEqual([deriveInstallId(MACHINE)])
    expect(await service.consent()).toBe('declined')
    expect(store.getAccountingState().perSite).toEqual({})
    expect((await service.status()).usage.activeSec).toBe(0)
    expect((await service.status()).everAccepted).toBe(false)
  })

  it('offers the welcome choice only while the system consent is open', async () => {
    expect(await service.offerAtWelcome()).toBe(true)
    await service.setOn(false, 'welcome')
    expect(await service.offerAtWelcome()).toBe(false)
  })

  it('goes on counting under an earlier acceptance after a No to what a changed notice added, and stops when Settings turns it off', async () => {
    await system.writeConsent(recordChoice('accepted', start, 'welcome', REPORTS_NOTICE_VERSION))
    await service.setOn(false, 'welcome')
    expect(await service.consent()).toBe('accepted')
    expect(await service.liveInstallId()).toBeTypeOf('string')
    expect(await service.liveInstallId(SITES_NOTICE_VERSION)).toBeUndefined()
    expect((await service.status()).withoutSites).toBe(true)
    expect(await service.renewalAtStart()).toBeUndefined()
    await service.setOn(false, 'settings')
    expect(await service.consent()).toBe('declined')
    expect(await service.liveInstallId()).toBeUndefined()
    await service.setOn(true, 'settings')
    expect(await service.liveInstallId(SITES_NOTICE_VERSION)).toBeTypeOf('string')
    expect((await service.status()).withoutSites).toBe(false)
  })

  it('asks again at the start only when an acceptance was given under an older notice, and says what changed', async () => {
    expect(await service.renewalAtStart()).toBeUndefined()
    await system.writeConsent(recordChoice('accepted', start, 'welcome', NOTICE_VERSION - 1))
    expect(await service.renewalAtStart()).toEqual([NOTICE_CHANGES[NOTICE_VERSION], REFUSAL_KEEPS_EARLIER])
    await system.writeConsent(recordChoice('declined', start, 'welcome', NOTICE_VERSION - 1))
    expect(await service.renewalAtStart()).toBeUndefined()
    await system.writeConsent(recordChoice('accepted', start, 'welcome', 1))
    expect(await service.renewalAtStart()).toEqual(expect.arrayContaining([NOTICE_CHANGES[NOTICE_VERSION]]))
    await acceptAndSettle()
    expect(await service.renewalAtStart()).toBeUndefined()
  })

  it('writes the counted time to disk at each checkpoint', async () => {
    await acceptAndSettle()
    await browse(60, 'web2')
    const reloaded = new TelemetryStore(join(dir, 'profile', 'telemetry.json'))
    await reloaded.load()
    expect(totalsFor(reloaded.getAccountingState(), 'shell', '2026-10').activeSec).toBe(60)
    vi.restoreAllMocks()
  })

  it('delete my data with nothing ever accepted: says there is nothing to delete, reads no machine and posts nothing', async () => {
    expect((await service.status()).everAccepted).toBe(false)
    expect(await service.erase()).toBe('nothing')
    await service.setOn(false, 'welcome')
    expect(await service.erase()).toBe('nothing')
    expect(machineReads).toBe(0)
    expect(erased).toEqual([])
  })

  it('keeps knowing that an acceptance happened after a refusal, so the data can still be deleted', async () => {
    await service.setOn(true, 'welcome')
    await service.setOn(false, 'settings')
    expect((await service.status()).everAccepted).toBe(true)
    expect(await service.erase()).toBe('done')
  })

  it('delete my data waits for a send in flight: its result is discarded, its POST lands before the erase, and no history is left', async () => {
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    const held = holdSends()
    const tick = service.sendNow()
    await held.began

    const written = nextConsentWrite()
    const erasing = service.erase()
    await written
    // Nothing here can fail for being slow: a moment for an erase that did not wait for the send to show itself.
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(order).not.toContain('erase')

    held.release()
    await tick
    expect(await erasing).toBe('done')
    expect(order.indexOf('erase')).toBeGreaterThan(order.indexOf('send-end'))
    expect(order.filter((entry) => entry === 'send-start')).toHaveLength(1)
    expect(store.getHistoryState().entries).toEqual([])
    expect((await service.status()).sent).toEqual([])
    expect(store.getAccountingState().perSite).toEqual({})
  })

  it('turning it off mid-send still lists the message that went, and queues nothing more', async () => {
    await acceptAndSettle()
    const messages = (): number => store.getHistoryState().entries.reduce((sum, entry) => sum + (entry.times ?? 1), 0)
    const settled = messages()
    await browse(60, 'web3:vitalik.eth')
    const held = holdSends()
    const tick = service.sendNow()
    await held.began
    const written = nextConsentWrite()
    const turningOff = service.setOn(false, 'settings')
    await written
    held.release()
    await Promise.all([tick, turningOff])
    expect(order.filter((entry) => entry === 'send-start')).toHaveLength(1)
    expect(messages()).toBe(settled + 1)
  })

  it('delete my data empties every profile, also one that was closed then', async () => {
    await build('work')
    await acceptAndSettle()
    await browse(60, 'web3:vitalik.eth')
    await service.stop()
    await build('home')
    now += 1_000
    expect(await service.erase()).toBe('done')
    await service.setOn(true, 'settings')
    await service.sendNow()
    sent = []
    await build('work')
    await service.sendNow()
    expect(sent.filter((payload) => 'sites' in payload && Object.keys(payload.sites).length > 0)).toEqual([])
    expect(store.getAccountingState().perSite).toEqual({})
  })

  it('withdrawal stops a send chained behind one in flight', async () => {
    await acceptAndSettle()
    const settled = historyLength()
    await browse(60, 'web3:vitalik.eth')
    const held = holdSends()
    const first = service.sendNow()
    await held.began
    const chained = service.quit()
    const written = nextConsentWrite()
    const turningOff = service.setOn(false, 'settings')
    await written
    held.release()
    await Promise.all([first, chained, turningOff])
    expect(order.filter((entry) => entry === 'send-start')).toHaveLength(1)
    expect(historyLength()).toBe(settled)
  })

  it('does not credit the time between a process that lost its quit write and the next one', async () => {
    await service.setOn(true, 'welcome')
    await browse(60, 'web2')
    await store.checkpoint()
    await service.setOn(false, 'settings')
    // The old process saved with its session open and then vanished.
    const raw = JSON.parse(await readFile(join(dir, 'profile', 'telemetry.json'), 'utf8')) as { accounting: Record<string, unknown> }
    raw.accounting['openSessions'] = { shell: 1 }
    raw.accounting['lastAccountedAt'] = now
    await writeFile(join(dir, 'profile', 'telemetry.json'), JSON.stringify(raw), 'utf8')
    now += 10 * 24 * 3600 * SEC
    await build()
    await service.setOn(true, 'settings')
    await service.checkpointTick(focused, false)
    now += 60 * SEC
    await service.checkpointTick(focused, false)
    expect(totalsFor(store.getAccountingState(), 'shell', '2026-10').backgroundSec).toBeLessThan(200)
  })

  it('writes the end of the counting to disk when it is turned off', async () => {
    await service.setOn(true, 'welcome')
    await browse(30, 'web2')
    await service.setOn(false, 'settings')
    const reloaded = new TelemetryStore(join(dir, 'profile', 'telemetry.json'))
    await reloaded.load()
    expect(reloaded.getAccountingState().openSessions).toEqual({})
    expect(totalsFor(reloaded.getAccountingState(), 'shell', '2026-10').activeSec).toBe(30)
  })
})
