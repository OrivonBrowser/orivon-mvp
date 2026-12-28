// The records of the series a site asked for and the person confirmed: who may read and stop one, how many are kept and for how long, what a stop does,
// what is written for a report, and how each end is worded. The sender is the real one, over a fake wire, a fake node and a fake nonce door.
import { describe, expect, it } from 'vitest'
import type { SeriesCheck, SeriesRead } from '../series-checks.js'
import type { SeriesReceipt, SeriesSenderOptions, SeriesWire } from '../series-sender.js'
import { createSeriesStore, MAX_KEPT_PER_OWNER, receiptOf, seriesWireOver } from '../series-store.js'
import type { SeriesProgress, SeriesStart } from '../series-store.js'
import type { SendOutcome, SiteNonces } from '../site-nonces.js'

const SIGNER = '0x9858effd232b4033e47d90003d41ec34ecaeda94'
const SITE = 'https://shop.example\nhttps://shop.example'
const SITE_ROOT = 'https://shop.example'
const OTHER = 'https://other.example\nhttps://other.example'
const HOUR = 60 * 60_000
const coded = (code: string): Error => Object.assign(new Error(code), { code })
const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 2)) }
const mined = (block = 5): SeriesReceipt => ({ status: 1, blockNumber: block, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00' })

/** A wire whose receipts are not in a block until the test says so, and whose waiting ends when the series is told to stop, as a call to the node does. */
function holdingReceipts () {
  const releases: Array<() => void> = []
  const receipt = async (_hash: string, signal: AbortSignal): Promise<SeriesReceipt> => await new Promise<SeriesReceipt>((resolve, reject) => {
    releases.push(() => { resolve(mined()) })
    signal.addEventListener('abort', () => { reject(signal.reason instanceof Error ? signal.reason : new Error('aborted')) }, { once: true })
  })
  const waiting = async (): Promise<void> => { for (let turn = 0; turn < 100 && releases.length === 0; turn += 1) await tick() }
  return { releases, receipt, waiting }
}

interface RigOptions {
  readonly wire?: Partial<SeriesWire>
  readonly read?: SeriesRead
  readonly checks?: readonly (readonly SeriesCheck[])[]
  readonly granted?: () => Promise<boolean>
  readonly sender?: Pick<SeriesSenderOptions, 'pollMs' | 'mineTimeoutMs'>
}

function rig (options: RigOptions = {}) {
  const clock = { now: 1_000 }
  const lines: string[] = []
  const told: Array<[number, SendOutcome]> = []
  const sent: number[] = []
  const grant = { held: true }
  const nonces: SiteNonces = {
    claim: async () => { throw new Error('the wallet claims, the store does not') },
    sent: (_address, raw, outcome) => { told.push([raw[0] as number, outcome]) }
  }
  const store = createSeriesStore({
    now: () => clock.now,
    sleep: async (ms) => { clock.now += ms; await new Promise((resolve) => setTimeout(resolve, 0)) },
    log: (line) => { lines.push(line) }
  }, { nonces, pollMs: 1_000, ...options.sender })
  const wire: SeriesWire = {
    send: async (raw) => { sent.push(raw[0] as number); return `0x${String(raw[0])}` },
    receipt: async () => mined(),
    ...options.wire
  }
  const read: SeriesRead = options.read ?? (async (fn) => fn === 'chainId' ? 1 : fn === 'blockNumber' ? 100 : fn === 'getTransactionCount' ? 0 : null)
  const start = (owner = SITE, count = 3, more: Partial<SeriesStart> = {}): SeriesProgress => store.start(owner, {
    chainId: 1,
    site: owner.split('\n')[1] ?? owner,
    signer: SIGNER,
    nonces: Array.from({ length: count }, (_, at) => 7 + at),
    bytes: Array.from({ length: count }, (_, at) => Uint8Array.of(at + 1)),
    checks: options.checks ?? Array.from({ length: count }, () => []),
    wire,
    read,
    granted: options.granted ?? (async () => grant.held),
    ...more
  })
  /** The record once it is over: it has left `sending` and `stopping`. */
  const over = async (owner: string, id: string): Promise<SeriesProgress> => {
    for (let turn = 0; turn < 400; turn += 1) {
      const progress = store.status(owner, id)
      if (progress !== undefined && progress.state !== 'sending' && progress.state !== 'stopping') return progress
      await tick()
    }
    throw new Error('the series did not end')
  }
  return { store, clock, lines, told, sent, grant, start, over, wire }
}

describe('what a record tells a site', () => {
  it('answers `sending` at once, with every step waiting, and ends done with each step\'s hash, block and cost', async () => {
    const { start, over } = rig()
    const first = start()
    expect(first).toMatchObject({ state: 'sending', chainId: 1 })
    expect(first.steps.map((step) => step.state)).toEqual(['waiting', 'waiting', 'waiting'])
    const ended = await over(SITE, first.id)
    expect(ended.state).toBe('done')
    expect(ended.steps).toEqual([1, 2, 3].map((at) => ({ state: 'mined', hash: `0x${String(at)}`, block: 5, cost: `0x${(21_000n * 1_000_000_000n).toString(16)}`, reason: null, check: null, error: null })))
  })

  it('is read by the owner alone: the caller and the site it works for', async () => {
    const { start, store, over } = rig()
    const { id } = start()
    await over(SITE, id)
    expect(store.status(SITE, id)).toBeDefined()
    expect(store.status(OTHER, id)).toBeUndefined()
    expect(store.status('https://shop.example\nhttps://other.example', id)).toBeUndefined()
    expect(store.status(SITE, 'not an id')).toBeUndefined()
    expect(store.cancel(OTHER, id)).toBe(false)
  })

  it('knows nothing of a series after a restart: a new store has no record', async () => {
    const { start, over } = rig()
    const { id } = start()
    await over(SITE, id)
    expect(rig().store.status(SITE, id)).toBeUndefined()
  })

  it('keeps sixteen for an owner, finished or not, and ends the seventeenth `limit`; another owner is not held to them', async () => {
    const { start, over, store } = rig()
    const ids = Array.from({ length: MAX_KEPT_PER_OWNER }, () => start(SITE, 1).id)
    for (const id of ids) await over(SITE, id)
    expect(store.kept(SITE)).toBe(MAX_KEPT_PER_OWNER)
    expect(() => start(SITE, 1)).toThrow(expect.objectContaining({ code: 'limit' }))
    expect(() => start(OTHER, 1)).not.toThrow()
    expect(store.kept(SITE)).toBe(MAX_KEPT_PER_OWNER)
  })

  it('forgets a record an hour after its end, and makes room for another', async () => {
    const { start, over, store, clock } = rig()
    const { id } = start(SITE, 1)
    await over(SITE, id)
    clock.now += HOUR - 1
    expect(store.status(SITE, id)).toBeDefined()
    clock.now += 2
    expect(store.status(SITE, id)).toBeUndefined()
    expect(store.kept(SITE)).toBe(0)
  })

  it('does not forget a series that is still sending', async () => {
    const held = holdingReceipts()
    const { start, store, clock } = rig({ wire: { receipt: held.receipt } })
    const { id } = start()
    await held.waiting()
    clock.now += 3 * HOUR
    expect(store.status(SITE, id)?.state).toBe('sending')
    store.stopAll()
  })
})

describe('a stop', () => {
  it('by the owner between two steps sends nothing more and ends cancelled, the unsent steps told not sent', async () => {
    const held = holdingReceipts()
    const { start, store, over, sent, told } = rig({ wire: { receipt: held.receipt } })
    const { id } = start()
    await held.waiting()
    expect(store.cancel(SITE, id)).toBe(true)
    expect(store.status(SITE, id)?.state).toBe('stopping')
    expect(store.cancel(SITE, id)).toBe(false)
    held.releases[0]?.()
    const ended = await over(SITE, id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'skipped', 'skipped'])
    expect(sent).toEqual([1])
    expect(told).toEqual([[1, 'sent'], [2, 'not-sent'], [3, 'not-sent']])
  })

  it('by the owner while a step\'s conditions are being read sends nothing at all', async () => {
    let answer: ((value: boolean) => void) | undefined
    const { start, store, over, sent, told } = rig({ granted: async () => await new Promise<boolean>((resolve) => { answer = resolve }) })
    const { id } = start()
    for (let turn = 0; turn < 50 && answer === undefined; turn += 1) await tick()
    expect(store.cancel(SITE, id)).toBe(true)
    answer?.(true)
    const ended = await over(SITE, id)
    await tick()
    await tick()
    expect(ended.state).toBe('cancelled')
    expect(sent).toEqual([])
    expect(told).toEqual([[1, 'not-sent'], [2, 'not-sent'], [3, 'not-sent']])
  })

  it('by the person, from the wallet, whoever owns the series; a second Stop finds nothing to stop', async () => {
    const { start, store, over, sent } = rig({ granted: async () => { await new Promise((resolve) => setTimeout(resolve, 10)); return true } })
    const { id } = start()
    await tick()
    expect(store.stop(id)).toBe(true)
    expect(store.stop(id)).toBe(false)
    expect((await over(SITE, id)).state).toBe('cancelled')
    expect(sent).toEqual([])
    expect(store.stop('not an id')).toBe(false)
  })

  it('answers false for a series that is over', async () => {
    const { start, store, over } = rig()
    const { id } = start()
    await over(SITE, id)
    expect(store.cancel(SITE, id)).toBe(false)
    expect(store.stop(id)).toBe(false)
  })

  it('at a quit ends every series and sends nothing after it, though a receipt arrives later', async () => {
    const held = holdingReceipts()
    const { start, store, sent, told, lines } = rig({ wire: { receipt: held.receipt } })
    const first = start()
    const second = start(OTHER, 2)
    for (let turn = 0; turn < 100 && held.releases.length < 2; turn += 1) await tick()
    store.stopAll()
    for (const release of held.releases) release()
    await tick()
    await tick()
    // A transaction that was sent is still said to be out: the node may mine it, whatever the browser does now.
    expect(store.status(SITE, first.id)?.state).toBe('stopping')
    expect(store.status(OTHER, second.id)?.state).toBe('stopping')
    expect(store.status(SITE, first.id)?.steps.map((step) => step.state)).toEqual(['sent', 'skipped', 'skipped'])
    expect(sent).toEqual([1, 1])
    expect(told.filter(([, outcome]) => outcome === 'sent')).toHaveLength(2)
    expect(told.filter(([, outcome]) => outcome === 'not-sent')).toHaveLength(3)
    expect(lines.filter((line) => /quit/.test(line))).toHaveLength(2)
  })
})

describe('the grant, read before each send', () => {
  it('is asked before every step, and a revoke ends the series cancelled at the step it reached', async () => {
    let asked = 0
    const { start, over, sent } = rig({ granted: async () => { asked += 1; return asked < 2 } })
    const { id } = start()
    const ended = await over(SITE, id)
    expect(ended.state).toBe('cancelled')
    expect(sent).toEqual([1])
    expect(ended.steps.map((step) => [step.state, step.reason])).toEqual([['mined', null], ['skipped', 'revoked'], ['skipped', null]])
    expect(asked).toBe(2)
  })

  it('reads it three times for three steps that all went out', async () => {
    let asked = 0
    const { start, over } = rig({ granted: async () => { asked += 1; return true } })
    const { id } = start()
    expect((await over(SITE, id)).state).toBe('done')
    expect(asked).toBe(3)
  })
})

describe('how each end is worded and what state it gives the series', () => {
  const cases: ReadonlyArray<readonly [string, RigOptions, string, string]> = [
    ['a revert', { wire: { receipt: async () => ({ ...mined(), status: 0 }) } }, 'failed', 'reverted'],
    ['a receipt with no status', { wire: { receipt: async () => ({ ...mined(), status: null }) } }, 'failed', 'no-status'],
    ['a send the node refused', { wire: { send: async () => { throw coded('invalid') } } }, 'failed', 'refused'],
    ['a send nobody answered', { wire: { send: async () => { throw coded('timeout') } } }, 'failed', 'unanswered'],
    ['a transaction that was not mined in time', { wire: { receipt: async () => null }, sender: { mineTimeoutMs: 3_000, pollMs: 1_000 } }, 'failed', 'not-mined'],
    ['a network that changed', { read: async (fn) => fn === 'chainId' ? 5 : 100 }, 'failed', 'network-changed'],
    ['a condition that no longer holds', { checks: [[{ to: SIGNER, data: Uint8Array.of(1), result: Uint8Array.of(1) }], [], []], read: async (fn) => fn === 'chainId' ? 1 : fn === 'blockNumber' ? 100 : { data: Uint8Array.of(9) } }, 'failed', 'check-failed'],
    ['a grant the person took back', { granted: async () => false }, 'cancelled', 'revoked']
  ]
  it.each(cases)('%s', async (_name, options, state, reason) => {
    const { start, over } = rig(options)
    const { id } = start()
    const ended = await over(SITE, id)
    expect(ended.state).toBe(state)
    const stopped = ended.steps.find((step) => step.reason !== null)
    expect(stopped?.reason).toBe(reason)
    expect(stopped?.state === 'failed' || stopped?.state === 'skipped').toBe(true)
    if (state === 'failed') {
      expect(stopped?.error).toEqual(expect.any(String))
      expect((stopped?.error as string).length).toBeGreaterThan(10)
      expect((stopped?.error as string).length).toBeLessThanOrEqual(200)
    }
    expect(ended.steps.filter((step) => step.state === 'mined').every((step) => step.error === null)).toBe(true)
  })

  it('names which condition did not hold', async () => {
    const checks: SeriesCheck[] = [{ to: SIGNER, data: Uint8Array.of(1), result: Uint8Array.of(1) }, { to: SIGNER, data: Uint8Array.of(2), result: Uint8Array.of(2) }]
    const { start, over } = rig({ checks: [[], checks, []], read: async (fn, args) => fn === 'chainId' ? 1 : fn === 'blockNumber' ? 100 : { data: (args[0] as { data: Uint8Array }).data[0] === 1 ? Uint8Array.of(1) : Uint8Array.of(0) } })
    const ended = await over(SITE, start().id)
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'check-failed', check: 1 })
  })

  it('keeps no signed transaction and no address in what it answers', async () => {
    const { start, over } = rig()
    const ended = await over(SITE, start().id)
    // The series' own id is random hex, so it may hold 9858 by chance.
    expect(JSON.stringify({ ...ended, id: undefined })).not.toMatch(/9858|0x[0-9a-f]{40}/i)
    expect(Object.keys(ended).sort()).toEqual(['chainId', 'id', 'state', 'steps'])
    for (const step of ended.steps) expect(Object.keys(step).sort()).toEqual(['block', 'check', 'cost', 'error', 'hash', 'reason', 'state'])
  })
})

describe('an address a series holds', () => {
  it('is held from the start until the series is over, and while a transaction of a stopped one may still be mined', async () => {
    const held = holdingReceipts()
    const { start, store, over } = rig({ wire: { receipt: held.receipt } })
    expect(store.holds(SIGNER)).toBe(false)
    const { id } = start()
    expect(store.holds(SIGNER)).toBe(true)
    expect(store.holds('0x0000000000000000000000000000000000000001')).toBe(false)
    await held.waiting()
    store.cancel(SITE, id)
    expect(store.holds(SIGNER)).toBe(true)
    held.releases[0]?.()
    await over(SITE, id)
    expect(store.holds(SIGNER)).toBe(false)
  })
})

describe('an address a call has taken before it starts', () => {
  it('is taken by one call at a time, in any case of the address, and is let go by the call\'s own release alone, which is safe to call twice', () => {
    const { store } = rig()
    const first = store.reserve(SIGNER)
    expect(first).toBeTypeOf('function')
    expect(store.reserve(SIGNER.toUpperCase().replace('0X', '0x'))).toBeUndefined()
    expect(store.reserve('0x1111111111111111111111111111111111111111')).toBeTypeOf('function')
    first?.()
    const second = store.reserve(SIGNER)
    expect(second).toBeTypeOf('function')
    first?.()
    expect(store.reserve(SIGNER)).toBeUndefined()
    second?.()
    expect(store.reserve(SIGNER)).toBeTypeOf('function')
  })

  it('is not a series that holds the address: only a series that sends does', () => {
    const { store } = rig()
    store.reserve(SIGNER)
    expect(store.holds(SIGNER)).toBe(false)
  })
})

describe('a record that cannot start', () => {
  it('lets every signed transaction go when the numbers it was given disagree, and starts nothing', async () => {
    const { start, told, sent, store } = rig()
    expect(() => start(SITE, 3, { checks: [[], []] })).toThrow()
    expect(sent).toEqual([])
    expect(store.kept(SITE)).toBe(0)
    expect(told.filter(([, outcome]) => outcome === 'not-sent')).toHaveLength(3)
  })

  it('lets every signed transaction go when it ends `limit` too, so nothing stays held by a series that never was', async () => {
    const { start, over, told, sent } = rig()
    for (const id of Array.from({ length: MAX_KEPT_PER_OWNER }, () => start(SITE, 1).id)) await over(SITE, id)
    told.length = 0
    sent.length = 0
    expect(() => start(SITE, 2)).toThrow(expect.objectContaining({ code: 'limit' }))
    expect(told).toEqual([[1, 'not-sent'], [2, 'not-sent']])
    expect(sent).toEqual([])
  })
})

describe('what a series is released from', () => {
  it('is told once when the series ends, done or cancelled, and not before', async () => {
    const held = holdingReceipts()
    const { start, store, over } = rig({ wire: { receipt: held.receipt } })
    let released = 0
    const { id } = start(SITE, 2, { release: () => { released += 1 } })
    await held.waiting()
    expect(released).toBe(0)
    expect(store.cancel(SITE, id)).toBe(true)
    held.releases[0]?.()
    await over(SITE, id)
    expect(released).toBe(1)
    const plain = rig()
    let again = 0
    await plain.over(SITE, plain.start(SITE, 2, { release: () => { again += 1 } }).id)
    expect(again).toBe(1)
  })

  it('is told when the series never started, for the numbers it was given or the records the site already has', async () => {
    const { start, over } = rig()
    let released = 0
    expect(() => start(SITE, 3, { checks: [[], []], release: () => { released += 1 } })).toThrow()
    expect(released).toBe(1)
    for (const id of Array.from({ length: MAX_KEPT_PER_OWNER }, () => start(SITE, 1).id)) await over(SITE, id)
    expect(() => start(SITE, 2, { release: () => { released += 1 } })).toThrow(expect.objectContaining({ code: 'limit' }))
    expect(released).toBe(2)
  })

  it('is told when the browser quits on a series that is going on', async () => {
    const held = holdingReceipts()
    const { start, store } = rig({ wire: { receipt: held.receipt } })
    let released = 0
    const { id } = start(SITE, 2, { release: () => { released += 1 } })
    await held.waiting()
    store.stopAll()
    for (let turn = 0; turn < 100 && released === 0; turn += 1) await tick()
    expect(released).toBe(1)
    expect(store.status(SITE, id)?.state).toBe('stopping')
  })
})

describe('what is written for a report of a problem', () => {
  const allLines = async (options: RigOptions, stopAtQuit = false): Promise<string[]> => {
    const { start, over, lines, store } = rig(options)
    const { id } = start()
    if (stopAtQuit) {
      await tick()
      store.stopAll()
      await tick()
    } else {
      await over(SITE, id)
    }
    return lines
  }

  it('is one line when the series starts, and one when it ends done', async () => {
    const lines = await allLines({})
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^\[wallet\] series [0-9a-f]{8} started: 3 transactions$/)
    expect(lines[1]).toMatch(/^\[wallet\] series [0-9a-f]{8} ended done: 3 of 3 mined$/)
  })

  it('adds a line for each step that did not mine, and one for the end', async () => {
    const lines = await allLines({ wire: { receipt: async (hash) => hash === '0x2' ? { ...mined(), status: 0 } : mined() } })
    expect(lines).toHaveLength(4)
    expect(lines[1]).toMatch(/ step 2 of 3 failed \(reverted\)$/)
    expect(lines[2]).toMatch(/ step 3 of 3 skipped$/)
    expect(lines[3]).toMatch(/ ended failed: 1 of 3 mined$/)
  })

  it('says a quit stopped it, once, with how far it had gone', async () => {
    const held = holdingReceipts()
    const lines = await allLines({ wire: { receipt: held.receipt } }, true)
    expect(lines.filter((line) => /quit/.test(line))).toHaveLength(1)
    expect(lines.at(-1)).toMatch(/quit/)
  })

  it('never carries an address, an amount, data, a hash or a word of the site', async () => {
    for (const options of [{}, { wire: { receipt: async () => ({ ...mined(), status: 0 }) } }, { granted: async () => false }, { wire: { send: async () => { throw coded('timeout') } } }]) {
      const lines = await allLines(options)
      expect(lines.length).toBeGreaterThan(1)
      for (const line of lines) {
        // The line opens with the first 8 hex digits of the random series id, which may hold 9858 by chance.
        expect(line.replace(/^\[wallet\] series [0-9a-f]{8} /, '')).not.toMatch(/0x|https?:|shop\.example|9858/i)
        expect(line.length).toBeLessThan(160)
      }
    }
  })
})

describe('the receipt of a transaction, as the node answers it', () => {
  it('is nothing for a transaction not in a block, and the status, block, gas and price of one that is', () => {
    expect(receiptOf(null)).toBeNull()
    expect(receiptOf({ status: 1, blockNumber: 12, gasUsed: 21_000, effectiveGasPrice: '0x5', logs: [] })).toEqual({ status: 1, blockNumber: 12, gasUsed: 21_000, effectiveGasPrice: '0x5' })
    expect(receiptOf({ status: 0 })).toEqual({ status: 0 })
    expect(receiptOf({ status: null, blockNumber: -1, gasUsed: 'many' })).toEqual({ status: null })
    expect(() => receiptOf('mined')).toThrow(expect.objectContaining({ code: 'unavailable' }))
  })

  it('is read through the wallet\'s own reads, one call for the hash', async () => {
    const asked: unknown[][] = []
    const net = { read: async (fn: string, args: readonly unknown[]) => { asked.push([fn, ...args]); return { status: 1, blockNumber: 3 } }, send: async () => '0x01' }
    const wire = seriesWireOver(net)
    expect(await wire.receipt('0xab', new AbortController().signal)).toEqual({ status: 1, blockNumber: 3 })
    expect(asked).toEqual([['getTransactionReceipt', '0xab']])
    expect(await wire.send(Uint8Array.of(1), new AbortController().signal)).toBe('0x01')
  })
})

describe('what the wallet popover reads of every series', () => {
  it('lists each series with the site it works for, oldest first, however it stands, and nothing else of the site', async () => {
    const held = holdingReceipts()
    const { start, store, over } = rig({ wire: { receipt: held.receipt } })
    const first = start(SITE, 2)
    const second = start(OTHER, 1, { signer: '0x0000000000000000000000000000000000000002' })
    await held.waiting()
    expect(store.list().map((each) => [each.id, each.site, each.progress.state])).toEqual([[first.id, SITE_ROOT, 'sending'], [second.id, 'https://other.example', 'sending']])
    expect(store.list()[0]?.progress.steps.map((step) => step.state)).toEqual(['sent', 'waiting'])
    expect(store.stop(first.id)).toBe(true)
    for (const release of held.releases) release()
    await over(SITE, first.id)
    expect(store.list().find((each) => each.id === first.id)).toMatchObject({ stoppedBy: 'the person', progress: { state: 'cancelled' } })
    expect(Object.keys(store.list()[0] ?? {}).sort()).toEqual(['id', 'mineMinutes', 'progress', 'site', 'stoppedBy'])
  })

  it('says who stopped a series: the site, the person, or nobody', async () => {
    const held = holdingReceipts()
    const { start, store, over } = rig({ wire: { receipt: held.receipt } })
    const bySite = start(SITE, 1)
    await held.waiting()
    store.cancel(SITE, bySite.id)
    held.releases[0]?.()
    await over(SITE, bySite.id)
    const plain = rig()
    const done = plain.start(SITE, 1)
    await plain.over(SITE, done.id)
    expect(store.list()[0]?.stoppedBy).toBe('the site')
    expect(plain.store.list()[0]?.stoppedBy).toBeUndefined()
  })

  it('carries the wait for a block a step is given, in minutes, so that a row can say it', () => {
    const { store, start } = rig({ sender: { mineTimeoutMs: 3 * 60_000 } })
    start(SITE, 1)
    expect(store.list()[0]?.mineMinutes).toBe(3)
    expect(rig().store.list()).toEqual([])
    store.stopAll()
  })

  it('forgets a series an hour after its end, in the list as in a status', async () => {
    const { start, store, over, clock } = rig()
    const { id } = start(SITE, 1)
    await over(SITE, id)
    expect(store.list()).toHaveLength(1)
    clock.now += HOUR + 1
    expect(store.list()).toEqual([])
  })
})

describe('telling the wallet popover that a series moved', () => {
  /** What a listener reads each time it is told: the states of the first series' steps. */
  function watching (rigged: ReturnType<typeof rig>): { readonly seen: string[], readonly stop: () => void } {
    const seen: string[] = []
    const stop = rigged.store.onChange(() => { seen.push(`${rigged.store.list()[0]?.progress.state ?? 'none'}:${rigged.store.list()[0]?.progress.steps.map((step) => step.state).join(',') ?? ''}`) })
    return { seen, stop }
  }

  it('is told when a series starts, when each of its steps is sent and mined, and when it ends, reading each time what is true then', async () => {
    const held = holdingReceipts()
    const rigged = rig({ wire: { receipt: held.receipt } })
    const { seen } = watching(rigged)
    const { id } = rigged.start(SITE, 2)
    expect(seen).toEqual([])
    await tick()
    expect(seen).toContain('sending:waiting,waiting')
    await held.waiting()
    expect(seen).toContain('sending:sent,waiting')
    held.releases[0]?.()
    for (let turn = 0; turn < 100 && !seen.includes('sending:mined,sent'); turn += 1) await tick()
    expect(seen).toContain('sending:mined,sent')
    held.releases[1]?.()
    await rigged.over(SITE, id)
    await tick()
    expect(seen.at(-1)).toBe('done:mined,mined')
  })

  it('is told once for the moves that one turn of the sender makes together, so that a failed step is read with its reason', async () => {
    const rigged = rig({ wire: { receipt: async () => ({ ...mined(), status: 0 }) } })
    const reasons: Array<string | null> = []
    rigged.store.onChange(() => { reasons.push(rigged.store.list()[0]?.progress.steps.find((step) => step.state === 'failed')?.reason ?? null) })
    await rigged.over(SITE, rigged.start(SITE, 2).id)
    await tick()
    expect(reasons.filter((reason) => reason !== null).every((reason) => reason === 'reverted')).toBe(true)
    expect(reasons.at(-1)).toBe('reverted')
  })

  it('is told of a stop, which reads as stopping while a transaction is out, and again when what was out is over', async () => {
    const held = holdingReceipts()
    const rigged = rig({ wire: { receipt: held.receipt } })
    const { seen } = watching(rigged)
    const { id } = rigged.start(SITE, 3)
    await held.waiting()
    await tick()
    seen.length = 0
    rigged.store.stop(id)
    await tick()
    expect(seen).toEqual(['stopping:sent,skipped,skipped'])
    held.releases[0]?.()
    await rigged.over(SITE, id)
    await tick()
    expect(seen.at(-1)).toBe('cancelled:mined,skipped,skipped')
  })

  it('stops telling a listener that was removed, and goes on after a listener that throws', async () => {
    const rigged = rig()
    const { seen, stop } = watching(rigged)
    rigged.store.onChange(() => { throw new Error('a listener that fails') })
    const later: number[] = []
    rigged.store.onChange(() => { later.push(1) })
    stop()
    const { id } = rigged.start(SITE, 1)
    expect((await rigged.over(SITE, id)).state).toBe('done')
    await tick()
    expect(seen).toEqual([])
    expect(later.length).toBeGreaterThan(0)
  })
})

describe('a plan, which the person confirmed whole and which holds at most the grant it was confirmed under', () => {
  const plan = (rigged: ReturnType<typeof rig>, count: number, more: Partial<SeriesStart> = {}): SeriesProgress => rigged.store.start(SITE, {
    chainId: 1,
    site: SITE_ROOT,
    signer: SIGNER,
    nonces: Array.from({ length: count }, (_, at) => 7 + at),
    bytes: Array.from({ length: count }, (_, at) => Uint8Array.of(at + 1)),
    wire: rigged.wire,
    ...more
  })

  it('sends every step in order and ends done, reading no grant and no condition', async () => {
    const rigged = rig({ granted: async () => { throw new Error('a plan has no grant to read') }, read: async () => { throw new Error('a plan has no condition to read') } })
    const ended = await rigged.over(SITE, plan(rigged, 3).id)
    expect(ended.state).toBe('done')
    expect(rigged.sent).toEqual([1, 2, 3])
  })

  it('takes a step that reverted as mined when afterReceipt accepts it, and goes on to the next', async () => {
    const answers = [0, 1]
    const asked: number[] = []
    const rigged = rig({ wire: { receipt: async () => ({ ...mined(), status: answers.shift() as 0 | 1 }) } })
    const ended = await rigged.over(SITE, plan(rigged, 2, { afterReceipt: async (at) => { asked.push(at); return true } }).id)
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'mined'])
    expect(ended.state).toBe('done')
    expect(asked).toEqual([0])
  })

  it('ends failed at a step that reverted when afterReceipt does not accept it, and sends nothing after it', async () => {
    const rigged = rig({ wire: { receipt: async () => ({ ...mined(), status: 0 }) } })
    const ended = await rigged.over(SITE, plan(rigged, 3, { afterReceipt: async () => false }).id)
    expect(ended.steps.map((step) => step.state)).toEqual(['failed', 'skipped', 'skipped'])
    expect(rigged.sent).toEqual([1])
  })

  it('is started with all of the guards, the grant alone, or none: some of the others lets every signed transaction go and starts nothing', () => {
    for (const some of [{ checks: [[], []] }, { read: async () => 1 }, { checks: [[], []], read: async () => 1 }, { checks: [[], []], granted: async () => true }, { read: async () => 1, granted: async () => true }]) {
      const rigged = rig()
      expect(() => plan(rigged, 2, some as Partial<SeriesStart>), JSON.stringify(Object.keys(some))).toThrow()
      expect(rigged.sent).toEqual([])
      expect(rigged.store.kept(SITE)).toBe(0)
      expect(rigged.told.filter(([, outcome]) => outcome === 'not-sent')).toHaveLength(2)
    }
  })

  it('asks the grant before each step when it is given, sends every step while it is held, and reads no condition', async () => {
    let asked = 0
    const rigged = rig({ read: async () => { throw new Error('a plan has no condition to read') } })
    const ended = await rigged.over(SITE, plan(rigged, 3, { granted: async () => { asked += 1; return true } }).id)
    expect(ended.state).toBe('done')
    expect(rigged.sent).toEqual([1, 2, 3])
    expect(asked).toBe(3)
  })

  it('stops at the step that finds the grant gone, sends nothing after it, and ends cancelled saying the permission was removed', async () => {
    let asked = 0
    const rigged = rig()
    const ended = await rigged.over(SITE, plan(rigged, 3, { granted: async () => { asked += 1; return asked < 2 } }).id)
    expect(ended.state).toBe('cancelled')
    expect(ended.steps.map((step) => step.state)).toEqual(['mined', 'skipped', 'skipped'])
    expect(ended.steps[1]).toMatchObject({ state: 'skipped', reason: 'revoked' })
    expect(rigged.sent).toEqual([1])
    expect(rigged.told.filter(([, outcome]) => outcome === 'not-sent')).toHaveLength(2)
  })

  it('sends nothing when the grant is already gone at the first step', async () => {
    const rigged = rig()
    const ended = await rigged.over(SITE, plan(rigged, 2, { granted: async () => false }).id)
    expect(ended.state).toBe('cancelled')
    expect(rigged.sent).toEqual([])
  })
})
