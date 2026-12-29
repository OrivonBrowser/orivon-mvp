// The packages report of the running service: which packages it counts, when a day of use is kept, what it sends and when, and that withdrawal and
// erase leave nothing. The set of packages the browser reports comes from outside (`deps.packages`); the service decides nothing about what is Featured.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PackagesPayload, SentPayload } from '../disclosure.js'
import { PAYLOAD_SCHEMA } from '../disclosure.js'
import { TelemetryService } from '../service.js'
import { TelemetryStore } from '../store.js'
import { SystemStore } from '../system-store.js'

const DAY = 24 * 3600 * 1000
const MACHINE = '0123456789abcdef0123456789abcdef'
const start = Date.UTC(2026, 9, 6, 12, 0, 0)
const FEATURED = 'com.example.featured'
const OTHER_FEATURED = 'org.example.second'
const TYPED = 'com.example.typed'

describe('the packages report of TelemetryService', () => {
  let dir: string
  let now: number
  let sent: SentPayload[]
  let eligible: string[]
  let service: TelemetryService
  let store: TelemetryStore
  let system: SystemStore

  async function build (profile = 'profile'): Promise<void> {
    store = new TelemetryStore(join(dir, profile, 'telemetry.json'), () => 'ab'.repeat(16))
    await store.load()
    system = new SystemStore(join(dir, 'home'))
    service = new TelemetryService({
      store,
      system,
      version: '0.1.0',
      country: () => 'IT',
      flavour: () => null,
      packages: () => eligible,
      machineReaders: { platform: 'linux', readFile: async () => MACHINE, run: async () => undefined },
      randomId: () => 'cd'.repeat(16),
      clock: () => now,
      send: async (payload) => { sent.push(payload); return true },
      sendErase: async () => true,
      offsetWindowMs: 0,
      notify: () => {}
    })
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'orivon-telemetry-packages-'))
    now = start
    sent = []
    eligible = [FEATURED]
    await build()
  })

  afterEach(async () => {
    await service.sendNow()
    await rm(dir, { recursive: true, force: true })
  })

  const focused = [{ id: 1, focused: true }]
  const packageReports = (): PackagesPayload[] => sent.filter((payload): payload is PackagesPayload => 'packages' in payload)
  const lastReport = (): PackagesPayload => {
    const reports = packageReports()
    const last = reports[reports.length - 1]
    if (last === undefined) throw new Error('no packages report was sent')
    return last
  }

  /** Accepts, lets the send an acceptance starts finish, and takes one checkpoint so the service has looked at what is installed. */
  async function acceptAndSettle (): Promise<void> {
    await service.setOn(true, 'welcome')
    await service.sendNow()
    await service.checkpointTick(focused, true)
    sent = []
  }

  it('sends a report of the installed package with no day used, in exactly the shape the server takes', async () => {
    await acceptAndSettle()
    await service.sendNow()
    const report = lastReport()
    expect(Object.keys(report)).toEqual(['schema', 'installId', 'stream', 'version', 'period', 'packages'])
    expect(report).toEqual({ schema: PAYLOAD_SCHEMA, installId: expect.stringMatching(/^[0-9a-f]{32}$/), stream: 'ab'.repeat(16), version: '0.1.0', period: '2026-10', packages: { [FEATURED]: { installed: true, daysUsed: 0 } } })
  })

  it('counts and reports only the packages the browser reports: a name it does not is never kept, not even as a name', async () => {
    await acceptAndSettle()
    service.notePackageUsed(TYPED)
    service.notePackageUsed(FEATURED)
    await service.checkpointTick(focused, true)
    await service.sendNow()
    expect(lastReport().packages).toEqual({ [FEATURED]: { installed: true, daysUsed: 1 } })
    expect(JSON.stringify(store.getPackageUse())).not.toContain(TYPED)
  })

  it('keeps a day once, however often the package is used in it, and another day as another', async () => {
    await acceptAndSettle()
    for (let call = 0; call < 5; call++) service.notePackageUsed(FEATURED)
    now += 3600 * 1000
    service.notePackageUsed(FEATURED)
    await service.sendNow()
    expect(lastReport().packages[FEATURED]).toEqual({ installed: true, daysUsed: 1 })
    now += DAY
    service.notePackageUsed(FEATURED)
    await service.sendNow()
    expect(lastReport().packages[FEATURED]).toEqual({ installed: true, daysUsed: 2 })
  })

  it('counts nothing before an acceptance, and nothing after a withdrawal', async () => {
    service.notePackageUsed(FEATURED)
    await service.checkpointTick(focused, true)
    expect(store.getPackageUse()).toEqual({})
    await acceptAndSettle()
    await service.setOn(false, 'settings')
    service.notePackageUsed(FEATURED)
    expect(store.getPackageUse()['2026-10']?.[FEATURED]?.days).toEqual([])
    await service.sendNow()
    expect(sent).toEqual([])
  })

  it('reports a package that was removed as not installed for the rest of the month, with the days it had, and not in the next month', async () => {
    await acceptAndSettle()
    service.notePackageUsed(FEATURED)
    eligible = []
    now += 2 * DAY
    await service.checkpointTick(focused, true)
    await service.sendNow()
    expect(lastReport()).toMatchObject({ period: '2026-10', packages: { [FEATURED]: { installed: false, daysUsed: 1 } } })
    // The next month closes October with what it had, and holds nothing of a package that is gone.
    now = Date.UTC(2026, 10, 3)
    await service.checkpointTick(focused, true)
    sent = []
    await service.sendNow()
    expect(sent.filter((payload) => 'packages' in payload).map((payload) => [payload.period, Object.keys((payload as PackagesPayload).packages)])).toEqual([['2026-10', [FEATURED]]])
  })

  it('lists a package installed later, and one that came back after it was removed', async () => {
    await acceptAndSettle()
    eligible = [FEATURED, OTHER_FEATURED]
    now += 60 * 1000
    await service.checkpointTick(focused, true)
    await service.sendNow()
    expect(lastReport().packages).toEqual({ [FEATURED]: { installed: true, daysUsed: 0 }, [OTHER_FEATURED]: { installed: true, daysUsed: 0 } })
    eligible = [OTHER_FEATURED]
    now += 60 * 1000
    await service.sendNow()
    expect(lastReport().packages[FEATURED]).toEqual({ installed: false, daysUsed: 0 })
    eligible = [FEATURED, OTHER_FEATURED]
    now += 60 * 1000
    await service.sendNow()
    expect(lastReport().packages[FEATURED]).toEqual({ installed: true, daysUsed: 0 })
  })

  it('sends no packages report when none is installed and none was used', async () => {
    eligible = []
    await acceptAndSettle()
    await service.sendNow()
    expect(packageReports()).toEqual([])
  })

  it('shows the report in the status as it would be sent, and with no package before an acceptance', async () => {
    expect((await service.status()).packages.packages).toEqual({})
    await acceptAndSettle()
    service.notePackageUsed(FEATURED)
    expect((await service.status()).packages).toMatchObject({ period: '2026-10', packages: { [FEATURED]: { installed: true, daysUsed: 1 } } })
  })

  it('writes the days to disk with the rest of the counting, and reads them back at the next start', async () => {
    await acceptAndSettle()
    service.notePackageUsed(FEATURED)
    await service.checkpointTick(focused, true)
    const reloaded = new TelemetryStore(join(dir, 'profile', 'telemetry.json'))
    await reloaded.load()
    expect(reloaded.getPackageUse()).toEqual({ '2026-10': { [FEATURED]: { installed: true, days: [6] } } })
  })

  it('forgets the days of a profile that was closed when another one asked to delete the data', async () => {
    await build('work')
    await acceptAndSettle()
    service.notePackageUsed(FEATURED)
    await service.stop()
    await build('home')
    now += 1_000
    expect(await service.erase()).toBe('done')
    await build('work')
    await service.setOn(true, 'settings')
    await service.sendNow()
    expect(lastReport().packages).toEqual({ [FEATURED]: { installed: true, daysUsed: 0 } })
  })

  it('is erased with the rest: delete my data forgets every day and every package', async () => {
    await acceptAndSettle()
    service.notePackageUsed(FEATURED)
    await service.checkpointTick(focused, true)
    expect(await service.erase()).toBe('done')
    expect(store.getPackageUse()).toEqual({})
    const reloaded = new TelemetryStore(join(dir, 'profile', 'telemetry.json'))
    await reloaded.load()
    expect(reloaded.getPackageUse()).toEqual({})
  })
})
