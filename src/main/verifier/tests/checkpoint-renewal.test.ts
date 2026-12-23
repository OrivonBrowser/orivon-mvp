import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import shippedCheckpoint from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import type { StoredCheckpoint } from '../checkpoint.js'
import { CutShort } from '../checkpoint-fetch.js'
import { CheckpointRenewal } from '../checkpoint-renewal.js'
import { DEFAULT_ENDPOINTS } from '../endpoints.js'
import { VerifierStore } from '../verifier-store.js'

const answers = vi.hoisted(() => new Map<string, unknown>())
const asked = vi.hoisted(() => [] as string[])
/** The second argument of each ask: the local server the request is for, if any. */
const askedLocal = vi.hoisted(() => [] as Array<string | undefined>)
/** How far the beacon servers' `Date` is ahead of this computer's clock; undefined: they send none. */
const beaconTime = vi.hoisted(() => ({ aheadMs: undefined as number | undefined }))

vi.mock('../checkpoint-fetch-net.js', () => ({
  beaconJson: async (url: string, local?: string, heard?: (reading: { serverMs: number, sentAt: number, receivedAt: number }) => void) => {
    asked.push(url)
    askedLocal.push(local)
    if (beaconTime.aheadMs !== undefined) heard?.({ serverMs: Date.now() + beaconTime.aheadMs, sentAt: Date.now(), receivedAt: Date.now() })
    const answer = answers.get(url)
    if (answer === undefined) throw new (await import('../checkpoint-fetch.js')).NotFoundAnswer('404')
    if (answer instanceof Error) throw answer
    return answer
  }
}))

const [CONSENSUS, OTHER] = DEFAULT_ENDPOINTS.checkpointBeaconApis
const SHIPPED_ROOT = shippedCheckpoint.root
const FRESH = `0x${'c'.repeat(64)}`
const HEAD = `0x${'e'.repeat(64)}`
const NOW_MS = (MAINNET_GENESIS_SECONDS + shippedCheckpoint.slot * SECONDS_PER_SLOT) * 1000 + 24 * 3600 * 1000
const EPOCH_FIRST = Math.floor((NOW_MS / 1000 - 1800 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT / 32) * 32

/** The header a server answers with for the block at a slot. */
function headerAt (root: string, slot: number): unknown {
  return { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } } }
}

/** Both servers vouch for `root` as the first block of the newest epoch and the first serves its bootstrap. */
function serve (root: string, slot = EPOCH_FIRST, head = EPOCH_FIRST + 31): void {
  for (const server of [CONSENSUS!, OTHER!]) {
    answers.set(`${server}/eth/v1/beacon/headers/finalized`, { execution_optimistic: false, finalized: true, data: { root: HEAD, canonical: true, header: { message: { slot: String(head) } } } })
    answers.set(`${server}/eth/v1/beacon/headers/${String(slot)}`, headerAt(root, slot))
  }
  answers.set(`${CONSENSUS!}/eth/v1/beacon/light_client/bootstrap/${root}`, { data: { header: { beacon: { slot: String(slot) } } } })
}

const OWN = 'https://beacon.example.com'
const LOCAL_OWN = 'http://127.0.0.1:5052'

/** What the renewal was told to keep of a beacon server found unreachable. */
const silentKept: Array<[string, boolean]> = []
/** The beacon servers it was told to keep as stopping part way through a long answer. */
const cutKept: string[] = []

interface Harness { renewal: CheckpointRenewal, saved: Array<{ root: string, replacing: ReadonlySet<string> }>, restarts: () => number, host: { running: boolean }, stored: { value: StoredCheckpoint | undefined } }

function harness (saveThrows = false, onSave: () => void = () => {}, consensus?: () => { url: string, local: boolean, fallbacks?: readonly string[] }): Harness {
  const saved: Harness['saved'] = []
  const stored: Harness['stored'] = { value: undefined }
  const host = { running: true }
  const restart = vi.fn()
  const store = {
    beaconSilent: () => false,
    beaconCut: () => false,
    saveBeaconCut: (server: string) => { cutKept.push(server) },
    saveBeaconSilent: (server: string, silent: boolean) => { silentKept.push([server, silent]) },
    checkpoint: () => stored.value,
    saveFetchedCheckpoint: (checkpoint: { root: string, timestamp: number }, servers: readonly string[], _now: number, unserved: ReadonlySet<string>) => {
      if (saveThrows) throw new Error('read-only profile')
      saved.push({ root: checkpoint.root, replacing: new Set(unserved) })
      stored.value = { ...checkpoint, fetchedFrom: servers }
      onSave()
    }
  }
  const renewal = new CheckpointRenewal({ store: () => store as never, switchedOff: () => false, changed: () => {}, hostRunning: () => host.running, restartHost: restart, ...(consensus !== undefined && { consensus }) })
  return { renewal, saved, restarts: () => restart.mock.calls.length, host, stored }
}

/** Lets the chain of awaited requests of one attempt run through. */
async function settle (): Promise<void> {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0)
}

describe('CheckpointRenewal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    answers.clear()
    asked.length = 0
    askedLocal.length = 0
    beaconTime.aheadMs = undefined
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('chooses the release\'s checkpoint while it is fresh, and starts nothing', () => {
    const { renewal } = harness()
    expect(renewal.chooseForStart()).toMatchObject({ ok: true, source: 'release' })
    expect(renewal.start()).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('waits for nothing after a proxy that refused every server was signed in to, however short ago the last attempt was', async () => {
    vi.setSystemTime(NOW_MS + 60 * 24 * 3600 * 1000)
    const { renewal } = harness()
    renewal.chooseForStart()
    const attempt = renewal.start()
    await settle()
    await attempt
    const before = asked.length
    renewal.networkReturned()
    await settle()
    expect(asked, 'the network coming back moments after an attempt waits').toHaveLength(before)
    renewal.proxyAnswers()
    await settle()
    expect(asked.length).toBeGreaterThan(before)
  })

  it('asks again at once when the computer is back online, and restarts a running host that had no checkpoint only once it has one', async () => {
    vi.setSystemTime(NOW_MS + 60 * 24 * 3600 * 1000)
    const { renewal, restarts, host } = harness()
    renewal.chooseForStart()
    // Two failures: the wait after the second is 30 s.
    const fail = async (): Promise<void> => { const attempt = renewal.start(); await settle(); await attempt }
    await fail()
    await vi.advanceTimersByTimeAsync(10_000)
    await fail()
    renewal.networkReturned()
    expect(restarts()).toBe(0)
    await vi.advanceTimersByTimeAsync(10_000)
    host.running = false
    renewal.networkReturned()
    expect(restarts()).toBe(0)
    expect(renewal.due()).toBe(true)
    host.running = true
    renewal.networkReturned()
    await settle()
    // Asked, and nothing came of it: the host has nothing new to start with.
    expect(restarts()).toBe(0)
    const slot = Math.floor((Date.now() / 1000 - 1800 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT / 32) * 32
    serve(FRESH, slot, slot + 31)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    renewal.networkReturned()
    await settle()
    expect(restarts()).toBe(1)
  })

  it('leaves a host that has a checkpoint alone when the computer is back online', () => {
    const { renewal, restarts } = harness()
    renewal.chooseForStart()
    vi.setSystemTime(NOW_MS + 60 * 24 * 3600 * 1000)
    renewal.networkReturned()
    expect(restarts()).toBe(0)
  })

  it('gives up the root it started with when the bootstrap is missing, fetches another, and restarts the host with it', async () => {
    const { renewal, saved, restarts } = harness()
    renewal.chooseForStart()
    serve(FRESH)
    renewal.recoverUnserved()
    await settle()
    expect(saved).toEqual([{ root: FRESH, replacing: new Set([SHIPPED_ROOT]) }])
    expect(renewal.choose()).toMatchObject({ ok: true, checkpoint: { root: FRESH }, source: 'fetched' })
    expect(restarts()).toBe(1)
  })

  it('does nothing for a root it already gave up, or when nothing was started with one', async () => {
    const { renewal, restarts } = harness()
    renewal.recoverUnserved()
    await settle()
    renewal.chooseForStart()
    serve(FRESH)
    renewal.recoverUnserved()
    renewal.recoverUnserved()
    await settle()
    expect(asked.filter((url) => url.endsWith('/headers/finalized'))).toHaveLength(2)
    expect(restarts()).toBe(1)
  })

  it('restarts a host that is asleep by not restarting it: its next start builds the new configuration', async () => {
    const { renewal, host, restarts } = harness()
    renewal.chooseForStart()
    serve(FRESH)
    host.running = false
    renewal.recoverUnserved()
    await settle()
    expect(renewal.choose()).toMatchObject({ ok: true, checkpoint: { root: FRESH } })
    expect(restarts()).toBe(0)
  })

  it('does not restart a host that was started with the new root in the meantime', async () => {
    let started: (() => void) | undefined
    const { renewal, restarts } = harness(false, () => { started?.() })
    started = () => { renewal.chooseForStart() }
    renewal.chooseForStart()
    serve(FRESH)
    renewal.recoverUnserved()
    await settle()
    expect(renewal.chooseForStart()).toMatchObject({ ok: true, checkpoint: { root: FRESH } })
    expect(restarts()).toBe(0)
  })

  it('counts an attempt that only finds roots already given up as a failure, and waits before asking again', async () => {
    const { renewal, restarts } = harness()
    renewal.chooseForStart()
    serve(SHIPPED_ROOT)
    renewal.recoverUnserved()
    await settle()
    expect(renewal.problem()).toBe('no-bootstrap')
    expect(restarts()).toBe(0)
    const askedOnce = asked.length
    expect(renewal.due()).toBe(false)
    expect(renewal.start()).toBeDefined()
    await settle()
    expect(asked).toHaveLength(askedOnce)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(renewal.due()).toBe(true)
  })

  it('counts an attempt that leaves no checkpoint at hand as a failure too', async () => {
    const { renewal, restarts } = harness(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renewal.chooseForStart()
    serve(FRESH)
    renewal.recoverUnserved()
    await settle()
    expect(renewal.problem()).toBe('no-bootstrap')
    expect(renewal.due()).toBe(false)
    expect(restarts()).toBe(0)
  })

  it('walks past a root it gave up to an earlier epoch\'s, when the servers still name the given-up one first', async () => {
    const { renewal, saved } = harness()
    renewal.chooseForStart()
    serve(SHIPPED_ROOT)
    serve(FRESH, EPOCH_FIRST - 32, EPOCH_FIRST + 31)
    answers.set(`${CONSENSUS!}/eth/v1/beacon/headers/${String(EPOCH_FIRST)}`, headerAt(SHIPPED_ROOT, EPOCH_FIRST))
    renewal.recoverUnserved()
    await settle()
    expect(saved.map((s) => s.root)).toEqual([FRESH])
    expect(asked.some((url) => url.includes(`/bootstrap/${SHIPPED_ROOT}`))).toBe(false)
  })

  describe('with this computer\'s clock off from the beacon servers\'', () => {
    const HOUR_MS = 3_600_000
    /** The shipped checkpoint is thirty days old: a fresh one is fetched. */
    function aged (): void { vi.setSystemTime(NOW_MS + 30 * 24 * HOUR_MS) }
    /** The epoch first slot as the servers' time, `aheadMs` past this computer's, has it thirty minutes back. */
    function serveAt (aheadMs: number): void {
      const slot = Math.floor(((Date.now() + aheadMs) / 1000 - 1800 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT / 32) * 32
      serve(FRESH, slot, slot + 31)
      beaconTime.aheadMs = aheadMs
    }

    it('forgets that the clock was too far off once it has been set', async () => {
      const { renewal } = harness()
      serve(FRESH)
      vi.setSystemTime(NOW_MS + 30 * 24 * 3600 * 1000)
      beaconTime.aheadMs = -30 * 24 * 3600 * 1000
      await renewal.start()
      expect(renewal.problem()).toBe('clock-off')
      vi.setSystemTime(NOW_MS)
      expect(renewal.problem()).toBeUndefined()
      expect(renewal.clockLeadMs()).toBeUndefined()
    })

    it('fetches, keeps and chooses a checkpoint dated by their time, and tells of the lead', async () => {
      aged()
      const { renewal, saved } = harness()
      serveAt(2 * HOUR_MS)
      await renewal.start()
      expect(saved.map((s) => s.root)).toEqual([FRESH])
      expect(renewal.problem()).toBeUndefined()
      expect(renewal.choose()).toMatchObject({ ok: true, source: 'fetched', checkpoint: { root: FRESH } })
      expect(renewal.canStart()).toBe(true)
      expect(renewal.clockLeadMs()).toBe(2 * HOUR_MS + 500)
    })

    it('forgets the lead once the clock is set', async () => {
      aged()
      const { renewal } = harness()
      serveAt(2 * HOUR_MS)
      await renewal.start()
      vi.setSystemTime(Date.now() + 2 * HOUR_MS)
      expect(renewal.clockLeadMs()).toBeUndefined()
      expect(renewal.nowSeconds()).toBe(Math.floor(Date.now() / 1000))
    })

    it('tells how far off a clock past the cap is', async () => {
      aged()
      const { renewal, saved } = harness()
      serveAt(-15 * 24 * HOUR_MS)
      await renewal.start()
      expect(saved).toEqual([])
      expect(renewal.problem()).toBe('clock-off')
      expect(renewal.clockLeadMs()).toBe(-15 * 24 * HOUR_MS)
    })

    it('asks the servers when the clock is behind the shipped checkpoint itself, and uses that one by their time', async () => {
      vi.setSystemTime(NOW_MS - 30 * HOUR_MS)
      const { renewal } = harness()
      expect(renewal.choose()).toEqual({ ok: false, problem: 'clock-behind' })
      serveAt(10 * HOUR_MS)
      await renewal.start()
      expect(renewal.choose()).toMatchObject({ ok: true })
    })
  })

  describe('with a beacon server of the person\'s', () => {
    /** The person's server vouches for `root` as the first block of the epoch at `slot` and serves its bootstrap. */
    function serveBeaconOf (server: string, root: string, slot = EPOCH_FIRST): void {
      answers.set(`${server}/eth/v1/beacon/headers/${String(slot)}`, headerAt(root, slot))
      answers.set(`${server}/eth/v1/beacon/light_client/bootstrap/${root}`, { data: { header: { beacon: { slot: String(slot) } } } })
    }

    function serveOwn (root: string): void {
      serve(root)
      serveBeaconOf(OWN, root)
    }

    it('asks it, and not Orivon\'s, whether it serves the bootstrap of a fresh checkpoint', async () => {
      const { renewal, saved } = harness(false, () => {}, () => ({ url: OWN, local: false }))
      expect(renewal.consensusRpc()).toBe(OWN)
      renewal.chooseForStart()
      serveOwn(FRESH)
      renewal.recoverUnserved()
      await settle()
      expect(saved.map((s) => s.root)).toEqual([FRESH])
      expect(asked.some((url) => url === `${OWN}/eth/v1/beacon/light_client/bootstrap/${FRESH}`)).toBe(true)
      expect(asked.some((url) => url.startsWith(`${CONSENSUS!}/eth/v1/beacon/light_client`))).toBe(false)
    })

    it('still asks Orivon\'s two servers for the finalized header and the block roots, which the person\'s server does not decide', async () => {
      const { renewal } = harness(false, () => {}, () => ({ url: OWN, local: false }))
      renewal.chooseForStart()
      serveOwn(FRESH)
      renewal.recoverUnserved()
      await settle()
      expect(asked).toContain(`${CONSENSUS!}/eth/v1/beacon/headers/finalized`)
      expect(asked).toContain(`${OTHER!}/eth/v1/beacon/headers/finalized`)
    })

    it('tells every request which server is on this computer, so that the fetch can send that one alone straight', async () => {
      const { renewal, saved } = harness(false, () => {}, () => ({ url: LOCAL_OWN, local: true }))
      renewal.chooseForStart()
      serve(FRESH)
      serveBeaconOf(LOCAL_OWN, FRESH)
      renewal.recoverUnserved()
      await settle()
      expect(saved.map((s) => s.root)).toEqual([FRESH])
      expect(asked.some((url) => url.startsWith(LOCAL_OWN))).toBe(true)
      expect(asked.some((url) => url.startsWith(CONSENSUS!))).toBe(true)
      expect(new Set(askedLocal)).toEqual(new Set([LOCAL_OWN]))
    })

    it('names no server as local when the person\'s is not', async () => {
      const { renewal } = harness(false, () => {}, () => ({ url: OWN, local: false }))
      renewal.chooseForStart()
      serveOwn(FRESH)
      renewal.recoverUnserved()
      await settle()
      expect(asked.length).toBeGreaterThan(0)
      expect(new Set(askedLocal)).toEqual(new Set([undefined]))
    })

    it('forgets the roots the old beacon server had no bootstrap for, because the new one may have them', async () => {
      let server = { url: OWN, local: false }
      const { renewal } = harness(false, () => {}, () => server)
      renewal.chooseForStart()
      renewal.recoverUnserved()
      await settle()
      expect(renewal.choose()).toMatchObject({ ok: false, problem: 'not-served' })
      server = { url: 'https://other-beacon.example.com', local: false }
      expect(renewal.choose()).toMatchObject({ ok: true, source: 'release' })
    })

    it('keeps them while the server is the same', async () => {
      const { renewal } = harness(false, () => {}, () => ({ url: OWN, local: false }))
      renewal.chooseForStart()
      renewal.recoverUnserved()
      await settle()
      expect(renewal.choose()).toMatchObject({ ok: false, problem: 'not-served' })
      expect(renewal.choose()).toMatchObject({ ok: false, problem: 'not-served' })
    })

    describe('once every checkpoint at hand has aged out', () => {
      const LATER_MS = NOW_MS + 30 * 24 * 3600 * 1000
      const LATER_EPOCH = Math.floor((LATER_MS / 1000 - 1800 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT / 32) * 32

      it('tries a beacon server named after a failure at once, and does not blame it for the old one\'s failure', async () => {
        vi.setSystemTime(LATER_MS)
        let server: { url: string, local: boolean } = { url: CONSENSUS!, local: false }
        const { renewal, saved } = harness(false, () => {}, () => server)
        serve(FRESH, LATER_EPOCH, LATER_EPOCH + 31)
        answers.delete(`${CONSENSUS!}/eth/v1/beacon/light_client/bootstrap/${FRESH}`)
        void renewal.start()
        await settle()
        expect(renewal.problem()).toBe('no-bootstrap')
        expect(renewal.due()).toBe(false)

        server = { url: OWN, local: false }
        serveBeaconOf(OWN, FRESH, LATER_EPOCH)
        expect(renewal.due()).toBe(true)
        expect(renewal.problem()).toBeUndefined()
        void renewal.start()
        await settle()
        expect(saved.map((s) => s.root)).toEqual([FRESH])
      })
    })

    describe('a consensus server found unreachable', () => {
      it('is remembered when it gave nothing while the others agreed, and forgotten once it agrees', async () => {
        const [, BACKUP] = [CONSENSUS, DEFAULT_ENDPOINTS.consensusFallbackRpcs[0]!]
        const [ROOTS] = DEFAULT_ENDPOINTS.checkpointRootApis
        const { renewal } = harness(false, () => {}, () => ({ url: CONSENSUS!, local: false, fallbacks: [BACKUP] }))
        serve(FRESH)
        answers.set(`${ROOTS!}/eth/v1/beacon/blocks/${String(EPOCH_FIRST)}/root`, { data: { root: FRESH } })
        answers.set(`${CONSENSUS!}/eth/v1/beacon/headers/finalized`, new Error('no answer'))
        answers.set(`${CONSENSUS!}/eth/v1/beacon/headers/${String(EPOCH_FIRST)}`, new Error('no answer'))
        answers.set(`${BACKUP}/eth/v1/beacon/light_client/bootstrap/${FRESH}`, { data: { header: { beacon: { slot: String(EPOCH_FIRST) } } } })
        silentKept.length = 0
        renewal.chooseForStart()
        renewal.recoverUnserved()
        await settle()
        expect(silentKept).toEqual([[CONSENSUS, true]])

        serve(FRESH)
        silentKept.length = 0
        const again = harness(false, () => {}, () => ({ url: CONSENSUS!, local: false }))
        again.renewal.chooseForStart()
        again.renewal.recoverUnserved()
        await settle()
        expect(silentKept).toEqual([[CONSENSUS, false]])
      })

      it('is remembered as cut short when its bootstrap stopped part way and the next server gave it', async () => {
        const BACKUP = DEFAULT_ENDPOINTS.consensusFallbackRpcs[0]!
        const { renewal } = harness(false, () => {}, () => ({ url: CONSENSUS!, local: false, fallbacks: [BACKUP] }))
        serve(FRESH)
        answers.set(`${CONSENSUS!}/eth/v1/beacon/light_client/bootstrap/${FRESH}`, new CutShort('stopped'))
        answers.set(`${BACKUP}/eth/v1/beacon/light_client/bootstrap/${FRESH}`, { data: { header: { beacon: { slot: String(EPOCH_FIRST) } } } })
        cutKept.length = 0
        renewal.chooseForStart()
        renewal.recoverUnserved()
        await settle()
        expect(cutKept).toEqual([CONSENSUS])
      })
    })

    describe('what the checkpoint file says about where the checkpoint came from', () => {
      it('names Orivon\'s two servers as the ones that agreed, and not the person\'s own, whose address may hold a key', async () => {
        const own = `${OWN}/v1/FAKEKEY123456`
        const { renewal, stored } = harness(false, () => {}, () => ({ url: own, local: false }))
        renewal.chooseForStart()
        serve(FRESH)
        serveBeaconOf(own, FRESH)
        renewal.recoverUnserved()
        await settle()
        expect(stored.value?.fetchedFrom).toEqual([CONSENSUS, OTHER])
      })

      it('names Orivon\'s two servers when they are the ones the light client bootstraps from', async () => {
        const { renewal, stored } = harness()
        renewal.chooseForStart()
        serve(FRESH)
        renewal.recoverUnserved()
        await settle()
        expect(stored.value?.fetchedFrom).toEqual([CONSENSUS, OTHER])
      })

      it('leaves no part of the person\'s address in checkpoint.json, which every new profile and private window is copied', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'orivon-renewal-'))
        try {
          const own = 'https://beacon-0123456789abcdef0123.example.com/v1/FAKEKEY123456'
          const store = new VerifierStore(join(dir, 'verifier'))
          const renewal = new CheckpointRenewal({ store: () => store, switchedOff: () => false, changed: () => {}, hostRunning: () => true, restartHost: () => {}, consensus: () => ({ url: own, local: false }) })
          renewal.chooseForStart()
          serve(FRESH)
          serveBeaconOf(own, FRESH)
          renewal.recoverUnserved()
          await settle()
          const written = readFileSync(join(dir, 'verifier', 'checkpoint.json'), 'utf8')
          expect(JSON.parse(written)).toMatchObject({ root: FRESH, fetchedFrom: [CONSENSUS, OTHER] })
          expect(written).not.toContain('FAKEKEY')
          expect(written).not.toContain('0123456789abcdef0123')
          expect(written).not.toContain('example.com')
        } finally {
          rmSync(dir, { recursive: true, force: true })
        }
      })
    })
  })
  describe('when the beacon server the light client bootstraps from does not give the bootstrap', () => {
    const [ROOT_ONLY] = DEFAULT_ENDPOINTS.checkpointRootApis
    const bootstrapOf = (server: string): string => `${server}/eth/v1/beacon/light_client/bootstrap/${FRESH}`

    /** The second beacon server and the root server name `FRESH`; the second one alone serves its bootstrap. */
    function serveWithoutTheFirst (): void {
      serve(FRESH)
      answers.delete(bootstrapOf(CONSENSUS!))
      answers.set(`${ROOT_ONLY!}/eth/v1/beacon/blocks/${String(EPOCH_FIRST)}/root`, { execution_optimistic: false, data: { root: FRESH } })
      answers.set(bootstrapOf(OTHER!), { data: { header: { beacon: { slot: String(EPOCH_FIRST) } } } })
    }

    async function renew (renewal: CheckpointRenewal): Promise<void> {
      renewal.chooseForStart()
      renewal.recoverUnserved()
      await settle()
    }

    it('takes the second server\'s when the first is silent', async () => {
      const { renewal, saved } = harness()
      serveWithoutTheFirst()
      for (const url of [`${CONSENSUS!}/eth/v1/beacon/headers/finalized`, `${CONSENSUS!}/eth/v1/beacon/headers/${String(EPOCH_FIRST)}`, bootstrapOf(CONSENSUS!)]) answers.set(url, new Error('timed out'))
      await renew(renewal)
      expect(saved.map((s) => s.root)).toEqual([FRESH])
      expect(asked).toContain(bootstrapOf(OTHER!))
    })

    it('does not pass over a root the first has no bootstrap for and the second serves', async () => {
      const { renewal, saved } = harness()
      serveWithoutTheFirst()
      await renew(renewal)
      expect(saved.map((s) => s.root)).toEqual([FRESH])
    })

    it('asks no second server when there is none to fall back to, as with a server of the person\'s', async () => {
      const { renewal, saved } = harness(false, () => {}, () => ({ url: OWN, local: false, fallbacks: [] }))
      serveWithoutTheFirst()
      await renew(renewal)
      expect(saved).toEqual([])
      expect(asked).not.toContain(bootstrapOf(OTHER!))
    })
  })

})
