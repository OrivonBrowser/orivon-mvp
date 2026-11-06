import { describe, expect, it, vi } from 'vitest'
import { MAX_KEPT_PER_OWNER, createUploadStore, plainReason } from '../ethfs-uploads.js'
import type { UploadStart, UploadWire } from '../ethfs-uploads.js'

const POINTER = '0x0000000000000000000000000000000000000001'
const OWNER = 'https://bisq.eth\n'

function rig (wire: Partial<UploadWire> = {}, options: { pollMs?: number, mineTimeoutMs?: number } = {}) {
  let time = 1_000
  const logs: string[] = []
  const sleeps: number[] = []
  const store = createUploadStore({
    now: () => time,
    log: (line) => { logs.push(line) },
    sleep: async (ms) => { sleeps.push(ms); time += ms; await new Promise((resolve) => setTimeout(resolve, 0)) }
  }, options)
  const full: UploadWire = {
    send: async (raw) => `0x${Buffer.from(raw).toString('hex')}`,
    receipt: async () => ({ status: 1 }),
    hasCode: async () => false,
    ...wire
  }
  const start = (kinds: Array<'chunk' | 'file' | 'manifest'> = ['chunk', 'file']): UploadStart => ({
    chainId: 1,
    files: [{ filename: 'a', pointer: POINTER, url: `eth://${POINTER}`, published: 'new' }],
    steps: kinds.map((kind) => ({ kind, pointer: POINTER })),
    raw: kinds.map((_, i) => Uint8Array.of(i + 1)),
    wire: full
  })
  return { store, logs, sleeps, start, advance: (ms: number) => { time += ms } }
}

const settled = async (store: ReturnType<typeof rig>['store'], id: string): Promise<ReturnType<ReturnType<typeof rig>['store']['status']>> => {
  let progress: ReturnType<ReturnType<typeof rig>['store']['status']>
  await vi.waitFor(() => {
    progress = store.status(OWNER, id)
    expect(progress?.state).not.toBe('sending')
  })
  return progress
}

describe('the uploads being sent', () => {
  it('sends each transaction after the one before was mined, and ends done with every hash', async () => {
    const order: string[] = []
    const { store, start } = rig({
      send: async (raw) => { order.push(`send ${String(raw[0])}`); return `0x${String(raw[0])}` },
      receipt: async (hash) => { order.push(`receipt ${hash}`); return { status: 1 } }
    })
    const first = store.start(OWNER, start(['chunk', 'chunk', 'file']))
    expect(first.state).toBe('sending')
    expect(first.steps.every((step) => step.state === 'waiting' && step.hash === null)).toBe(true)
    const done = await settled(store, first.id)
    expect(order).toEqual(['send 1', 'receipt 0x1', 'send 2', 'receipt 0x2', 'send 3', 'receipt 0x3'])
    expect(done?.state).toBe('done')
    expect(done?.steps.map((step) => [step.state, step.hash])).toEqual([['mined', '0x1'], ['mined', '0x2'], ['mined', '0x3']])
  })

  it('polls until the transaction is mined, and keeps polling through a read that fails', async () => {
    let asks = 0
    const { store, start, sleeps } = rig({
      receipt: async () => {
        asks++
        if (asks === 1) throw new Error('node down')
        return asks < 4 ? null : { status: 1 }
      }
    }, { pollMs: 7 })
    const done = await settled(store, store.start(OWNER, start(['file'])).id)
    expect(done?.state).toBe('done')
    expect(asks).toBe(4)
    expect(sleeps).toEqual([7, 7, 7])
  })

  it('stops with a plain reason when the transaction is not mined in time, and says what was not sent', async () => {
    const { store, start, logs } = rig({ receipt: async () => null }, { pollMs: 1_000, mineTimeoutMs: 5_000 })
    const done = await settled(store, store.start(OWNER, start()).id)
    expect(done?.state).toBe('failed')
    expect(done?.steps.map((step) => step.state)).toEqual(['failed', 'skipped'])
    expect(done?.steps[0]?.error).toContain('not mined within')
    expect(logs[0]).toContain('stopped at step 1 of 2 (chunk')
  })

  it('ends failed at a send the network refused, with the step, the reason and no later send', async () => {
    const sent: number[] = []
    const { store, start, logs } = rig({
      send: async (raw) => {
        sent.push(raw[0] as number)
        if (raw[0] === 2) throw Object.assign(new Error('refused'), { code: 'invalid' })
        return '0xaa'
      }
    })
    const done = await settled(store, store.start(OWNER, start(['chunk', 'chunk', 'file'])).id)
    expect(sent).toEqual([1, 2])
    expect(done?.state).toBe('failed')
    expect(done?.steps.map((step) => step.state)).toEqual(['mined', 'failed', 'skipped'])
    expect(done?.steps[1]?.error).toBe(plainReason({ code: 'invalid' }))
    expect(logs).toHaveLength(1)
  })

  it('ends failed on a reverted file and on a receipt with no status, and takes a reverted chunk that has its code as stored', async () => {
    const reverted = rig({ receipt: async () => ({ status: 0 }), hasCode: async () => true })
    const stored = await settled(reverted.store, reverted.store.start(OWNER, reverted.start()).id)
    expect(stored?.steps.map((step) => step.state)).toEqual(['mined', 'failed'])
    expect(stored?.steps[1]?.error).toBe('the transaction was mined and reverted')
    const empty = rig({ receipt: async () => ({ status: null }) })
    const none = await settled(empty.store, empty.store.start(OWNER, empty.start(['file'])).id)
    expect(none?.steps[0]?.error).toBe('the transaction was mined with no status')
    const broken = rig({ receipt: async () => ({ status: 0 }), hasCode: async () => { throw new Error('down') } })
    const lost = await settled(broken.store, broken.store.start(OWNER, broken.start(['chunk'])).id)
    expect(lost?.steps[0]?.state).toBe('failed')
  })

  it('cancels at once, leaves what was sent as sent, and skips the rest', async () => {
    const { store, start } = rig({ receipt: async () => null }, { mineTimeoutMs: 10 ** 12 })
    const first = store.start(OWNER, start(['chunk', 'chunk', 'file']))
    await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.steps[0]?.state).toBe('sent') })
    expect(store.cancel(OWNER, first.id)).toBe(true)
    const now = store.status(OWNER, first.id)
    expect(now?.state).toBe('cancelled')
    expect(now?.steps.map((step) => step.state)).toEqual(['sent', 'skipped', 'skipped'])
    expect(store.cancel(OWNER, first.id)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
  })

  it('answers the owner alone, and counts what is running and kept', async () => {
    const { store, start } = rig({ receipt: async () => null }, { mineTimeoutMs: 10 ** 12 })
    const first = store.start(OWNER, start())
    expect(store.status('https://other.example\n', first.id)).toBeUndefined()
    expect(store.cancel('https://other.example\n', first.id)).toBeUndefined()
    expect(store.running(OWNER)).toBe(1)
    expect(store.running('https://other.example\n')).toBe(0)
    store.cancel(OWNER, first.id)
    expect(store.running(OWNER)).toBe(0)
    expect(store.kept(OWNER)).toBe(1)
    expect(MAX_KEPT_PER_OWNER).toBeGreaterThan(3)
  })

  it('counts nothing for a record an hour old, without a status call to sweep it', async () => {
    const { store, advance } = rig()
    for (let index = 0; index < MAX_KEPT_PER_OWNER; index++) store.finished(OWNER, 1, [])
    expect(store.kept(OWNER)).toBe(MAX_KEPT_PER_OWNER)
    advance(61 * 60_000)
    expect(store.kept(OWNER)).toBe(0)
    expect(store.running(OWNER)).toBe(0)
  })

  it('forgets a finished upload an hour after it ended, and not before', async () => {
    const { store, start, advance } = rig()
    const first = store.start(OWNER, start())
    await settled(store, first.id)
    advance(59 * 60_000)
    expect(store.status(OWNER, first.id)?.state).toBe('done')
    advance(2 * 60_000)
    expect(store.status(OWNER, first.id)).toBeUndefined()
  })

  it('keeps a record of what it had nothing to send for, ended already', () => {
    const { store } = rig()
    const record = store.finished(OWNER, 1, [{ filename: 'a', pointer: POINTER, url: `eth://${POINTER}`, published: 'already' }])
    expect(record.state).toBe('nothing-to-send')
    expect(record.steps).toEqual([])
    expect(store.running(OWNER)).toBe(0)
    expect(store.status(OWNER, record.id)?.id).toBe(record.id)
  })

  it('ends failed, and says it is a fault of this browser, on an error that is not the network\'s', async () => {
    const { store, start, logs } = rig({ receipt: async () => undefined as never })
    const done = await settled(store, store.start(OWNER, start()).id)
    expect(done?.state).toBe('failed')
    expect(done?.steps.map((step) => step.state)).toEqual(['sent', 'skipped'])
    expect(logs[0]).toContain('error in this browser')
  })
})

describe('the words for a failed call', () => {
  it('tells a person what to do, whatever the node\'s code', () => {
    expect(plainReason({ code: 'invalid' })).toContain('nonce')
    expect(plainReason({ code: 'timeout' })).toContain('may or may not have been sent')
    expect(plainReason({ code: 'limit' })).toContain('too many')
    expect(plainReason({ code: 'denied' })).toContain('may not send')
    expect(plainReason({ code: 'unavailable' })).toBe('no Ethereum node could be reached')
    expect(plainReason(new Error('x'))).toBe('no Ethereum node could be reached')
    expect(plainReason(undefined)).toBe('no Ethereum node could be reached')
  })
})
