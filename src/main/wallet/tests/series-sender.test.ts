// The sender of a signed series of Ethereum transactions, over a fake wire and a fake nonce door: the order, the rule that each goes only after the one before succeeded,
// the bound on the wait for a block, a stop, what the door is told for every transaction, and the bytes dropped at the end.
import { describe, expect, it } from 'vitest'
import { createSeriesRun } from '../series-sender.js'
import type { SendStep, SeriesEnd, SeriesHooks, SeriesSenderOptions, SeriesWire } from '../series-sender.js'
import type { SendOutcome, SiteNonces } from '../site-nonces.js'

const ADDRESS = '0x9858effd232b4033e47d90003d41ec34ecaeda94'
const coded = (code: string): Error => Object.assign(new Error(code), { code })

/** A door that only records how each send was told to have ended: the signed byte, and the outcome. */
function recordingDoor () {
  const told: Array<[string, number, SendOutcome]> = []
  const nonces: SiteNonces = {
    claim: async () => { throw new Error('the series is claimed by the wallet, not by the sender') },
    sent: (address, raw, outcome) => { told.push([address, raw[0] as number, outcome]) }
  }
  return { told, nonces }
}

interface Rig {
  readonly steps: SendStep[]
  readonly run: ReturnType<typeof createSeriesRun<SendStep>>
  readonly told: Array<[string, number, SendOutcome]>
  readonly sleeps: number[]
  readonly abort: AbortController
  readonly advance: (ms: number) => void
}

function rig (count: number, wire: Partial<SeriesWire> = {}, options: Pick<SeriesSenderOptions, 'pollMs' | 'mineTimeoutMs'> & { hooks?: SeriesHooks } = {}): Rig {
  let time = 1_000
  const sleeps: number[] = []
  const { told, nonces } = recordingDoor()
  const abort = new AbortController()
  const steps: SendStep[] = Array.from({ length: count }, () => ({ hash: null, state: 'waiting' }))
  const full: SeriesWire = {
    send: async (raw) => `0x${Buffer.from(raw).toString('hex')}`,
    receipt: async () => ({ status: 1 }),
    ...wire
  }
  const { hooks, ...senderOptions } = options
  const run = createSeriesRun({
    now: () => time,
    sleep: async (ms) => { sleeps.push(ms); time += ms; await new Promise((resolve) => setTimeout(resolve, 0)) }
  }, { ...senderOptions, nonces }, { steps, address: ADDRESS, signal: abort.signal, wire: full, ...(hooks === undefined ? {} : { hooks }) })
  run.take(steps.map((_, at) => Uint8Array.of(at + 1)))
  return { steps, run, told, sleeps, abort, advance: (ms) => { time += ms } }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 5)) }
const states = (steps: readonly SendStep[]): string[] => steps.map((step) => step.state)

describe('the order a series is sent in', () => {
  it('sends each transaction after the receipt of the one before shows it succeeded, and ends done', async () => {
    const order: string[] = []
    const { run, steps, told } = rig(3, {
      send: async (raw) => { order.push(`send ${String(raw[0])}`); return `0x${String(raw[0])}` },
      receipt: async (hash) => { order.push(`receipt ${hash}`); return { status: 1 } }
    })
    expect(await run.send()).toEqual({ kind: 'done' })
    expect(order).toEqual(['send 1', 'receipt 0x1', 'send 2', 'receipt 0x2', 'send 3', 'receipt 0x3'])
    expect(steps.map((step) => [step.state, step.hash])).toEqual([['mined', '0x1'], ['mined', '0x2'], ['mined', '0x3']])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'sent'], [ADDRESS, 3, 'sent']])
  })

  it('polls for a receipt every pollMs, through a read that fails, until the transaction is in a block', async () => {
    let asks = 0
    const { run, sleeps } = rig(1, {
      receipt: async () => {
        asks++
        if (asks === 1) throw new Error('node down')
        return asks < 4 ? null : { status: 1 }
      }
    }, { pollMs: 7 })
    expect((await run.send()).kind).toBe('done')
    expect(asks).toBe(4)
    expect(sleeps).toEqual([7, 7, 7])
  })

  it('stops at a receipt with status 0, sends nothing after it and skips the rest', async () => {
    const sent: number[] = []
    const { run, steps, told } = rig(3, {
      send: async (raw) => { sent.push(raw[0] as number); return `0x${String(raw[0])}` },
      receipt: async (hash) => ({ status: hash === '0x2' ? 0 : 1 })
    })
    expect(await run.send()).toEqual({ kind: 'failed', at: 1, why: 'reverted' })
    expect(sent).toEqual([1, 2])
    expect(states(steps)).toEqual(['mined', 'failed', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('stops at a receipt with no status, and says so apart from a revert', async () => {
    const { run, steps } = rig(2, { receipt: async () => ({ status: null }) })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'no-status' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
  })
})

describe('the wait for a block', () => {
  it('stops with the step failed when the transaction is not in a block within the bound, and sends nothing after it', async () => {
    const sent: number[] = []
    const { run, steps, told } = rig(2, { send: async (raw) => { sent.push(raw[0] as number); return '0xaa' }, receipt: async () => null }, { pollMs: 1_000, mineTimeoutMs: 5_000 })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'not-mined' })
    expect(sent).toEqual([1])
    expect(states(steps)).toEqual(['failed', 'skipped'])
    expect(steps[0]?.hash).toBe('0xaa')
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent']])
  })
})

describe('what the nonce door is told', () => {
  it('tells not-sent for a send the network refused, and for every transaction never sent', async () => {
    const { run, steps, told } = rig(3, { send: async (raw) => { if (raw[0] === 2) throw coded('invalid'); return '0xaa' } })
    const end = await run.send()
    expect(end.kind).toBe('failed')
    expect(end).toMatchObject({ at: 1, why: 'refused' })
    expect(states(steps)).toEqual(['mined', 'failed', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
    expect(run.outstanding()).toBe(false)
  })

  it('tells unknown for a send that timed out, and holds the account for as long as a block can still have it', async () => {
    const { run, steps, told, advance } = rig(2, { send: async () => { throw coded('timeout') } }, { mineTimeoutMs: 60_000 })
    expect(await run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'unanswered' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'unknown'], [ADDRESS, 2, 'not-sent']])
    expect(run.outstanding()).toBe(true)
    advance(59_000)
    expect(run.outstanding()).toBe(true)
    advance(2_000)
    expect(run.outstanding()).toBe(false)
  })

  it('tells each transaction once, however the run ends', async () => {
    const { run, told } = rig(2, { receipt: async () => ({ status: 0 }) })
    await run.send()
    run.release()
    run.release()
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent']])
  })

  it('tells the door nothing when the run has no address', async () => {
    const { nonces, told } = recordingDoor()
    const steps: SendStep[] = [{ hash: null, state: 'waiting' }]
    const run = createSeriesRun({ now: () => 0, sleep: async () => {} }, { nonces }, { steps, address: undefined, signal: new AbortController().signal, wire: { send: async () => '0x1', receipt: async () => ({ status: 1 }) } })
    run.take([Uint8Array.of(1)])
    expect((await run.send()).kind).toBe('done')
    expect(told).toEqual([])
  })
})

describe('the signed bytes', () => {
  it('drops them when the run ends, whichever way it ends', async () => {
    const done = rig(2)
    expect(done.run.held()).toBe(2)
    await done.run.send()
    expect(done.run.held()).toBe(0)
    const failed = rig(2, { receipt: async () => ({ status: 0 }) })
    await failed.run.send()
    expect(failed.run.held()).toBe(0)
    const refused = rig(2, { send: async () => { throw coded('invalid') } })
    await refused.run.send()
    expect(refused.run.held()).toBe(0)
  })

  it('drops them, and tells the door nothing was sent, when the run is aborted', async () => {
    const waiting = rig(2)
    waiting.abort.abort()
    await expect(waiting.run.send()).rejects.toThrow()
    expect(waiting.run.held()).toBe(0)
    expect(waiting.told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])
    expect(states(waiting.steps)).toEqual(['skipped', 'skipped'])
  })

  it('refuses a number of them that is not the number of steps, and still lets go of what it was given', () => {
    const { run, told } = rig(2)
    expect(() => { run.take([Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of(3)]) }).toThrow('another number')
    run.release()
    expect(run.held()).toBe(0)
    expect(told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })
})

describe('a stop', () => {
  /** A receipt that answers only when the test lets it. */
  const slowReceipt = () => {
    let answer: (status: number | null) => void = () => {}
    return {
      answer: (status: number | null) => { answer(status) },
      receipt: async (): Promise<{ status: number | null } | null> => await new Promise((resolve) => { answer = (status) => { resolve({ status }) } })
    }
  }

  it('with a transaction out reads as outstanding, waits for its receipt, ends stopped and sends nothing after it', async () => {
    const slow = slowReceipt()
    const sent: number[] = []
    const { run, steps, told } = rig(3, { send: async (raw) => { sent.push(raw[0] as number); return '0xaa' }, receipt: slow.receipt })
    const ended = run.send()
    await tick()
    expect(states(steps)).toEqual(['sent', 'waiting', 'waiting'])
    expect(run.pending()).toBe(true)
    expect(run.stopped()).toBe(false)
    run.stop()
    expect(run.stopped()).toBe(true)
    expect(run.outstanding()).toBe(true)
    await tick()
    expect(run.outstanding()).toBe(true)
    slow.answer(1)
    expect(await ended).toEqual({ kind: 'stopped' })
    expect(sent).toEqual([1])
    expect(states(steps)).toEqual(['mined', 'skipped', 'skipped'])
    expect(run.outstanding()).toBe(false)
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('with a transaction out that then reverts leaves the step failed and ends stopped', async () => {
    const slow = slowReceipt()
    const { run, steps } = rig(2, { receipt: slow.receipt })
    const ended = run.send()
    await tick()
    run.stop()
    slow.answer(0)
    expect(await ended).toEqual({ kind: 'stopped' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
  })

  it('has nothing pending before the first send', () => {
    const { run } = rig(2)
    expect(run.pending()).toBe(false)
    expect(run.outstanding()).toBe(false)
  })

  it('while a transaction is being handed to the node: a refusal frees the account, and a timeout holds it', async () => {
    const handover = (code: string) => {
      let refuse: (error: Error) => void = () => {}
      const made = rig(2, { send: async () => await new Promise<string>((_, reject) => { refuse = reject }) }, { mineTimeoutMs: 60_000 })
      return { ...made, refuse: () => { refuse(coded(code)) } }
    }
    const refused = handover('invalid')
    const first = refused.run.send()
    await tick()
    expect(refused.run.pending()).toBe(true)
    refused.run.stop()
    refused.refuse()
    expect(await first).toEqual({ kind: 'stopped', during: { at: 0, error: expect.objectContaining({ code: 'invalid' }), unanswered: false } })
    expect(states(refused.steps)).toEqual(['skipped', 'skipped'])
    expect(refused.run.outstanding()).toBe(false)
    expect(refused.told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])

    const silent = handover('timeout')
    const second = silent.run.send()
    await tick()
    silent.run.stop()
    silent.refuse()
    expect(await second).toMatchObject({ kind: 'stopped', during: { at: 0, unanswered: true } })
    expect(states(silent.steps)).toEqual(['failed', 'skipped'])
    expect(silent.run.outstanding()).toBe(true)
    expect(silent.told).toEqual([[ADDRESS, 1, 'unknown'], [ADDRESS, 2, 'not-sent']])
  })
})

describe('the hooks', () => {
  it('asks beforeSend for each step before it is sent, and sends nothing more once it answers a reason', async () => {
    const asked: number[] = []
    const sent: number[] = []
    const { run, steps, told } = rig(3, { send: async (raw) => { sent.push(raw[0] as number); return `0x${String(raw[0])}` } }, {
      hooks: { beforeSend: async (at, signal) => { expect(signal.aborted).toBe(false); asked.push(at); return at === 1 ? 'a condition no longer holds' : undefined } }
    })
    expect(await run.send()).toEqual({ kind: 'failed', at: 1, why: 'held-back', reason: 'a condition no longer holds' })
    expect(asked).toEqual([0, 1])
    expect(sent).toEqual([1])
    expect(states(steps)).toEqual(['mined', 'skipped', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('sends nothing when the run is aborted while beforeSend is answering', async () => {
    let release: () => void = () => {}
    const sent: number[] = []
    const { run, steps, abort, told } = rig(2, { send: async (raw) => { sent.push(raw[0] as number); return '0xaa' } }, {
      hooks: { beforeSend: async () => { await new Promise<void>((resolve) => { release = resolve }); return undefined } }
    })
    const ended = run.send()
    await tick()
    abort.abort()
    release()
    await expect(ended).rejects.toThrow()
    expect(sent).toEqual([])
    expect(states(steps)).toEqual(['skipped', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])
  })

  it('sends nothing after a stop that came while afterReceipt was asking, and ends stopped', async () => {
    let accept: (accepted: boolean) => void = () => {}
    const sent: number[] = []
    const { run, steps, told } = rig(3, { send: async (raw) => { sent.push(raw[0] as number); return '0xaa' }, receipt: async () => ({ status: 0 }) }, {
      hooks: { afterReceipt: async () => await new Promise<boolean>((resolve) => { accept = resolve }) }
    })
    const ended = run.send()
    await tick()
    expect(run.pending()).toBe(true)
    run.stop()
    accept(true)
    expect(await ended).toEqual({ kind: 'stopped' })
    expect(sent).toEqual([1])
    expect(states(steps)).toEqual(['mined', 'skipped', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('asks afterReceipt about a transaction mined with status 0 only, and takes it as mined when it accepts', async () => {
    const asked: Array<[number, number | null]> = []
    const statuses = [0, 1, 0]
    const { run, steps } = rig(3, { receipt: async () => ({ status: statuses.shift() ?? 1 }) }, {
      hooks: { afterReceipt: async (at, receipt) => { asked.push([at, receipt.status]); return true } }
    })
    expect(await run.send()).toEqual({ kind: 'done' })
    expect(asked).toEqual([[0, 0], [2, 0]])
    expect(states(steps)).toEqual(['mined', 'mined', 'mined'])
  })

  it('does not ask afterReceipt about a receipt with no status', async () => {
    const asked: number[] = []
    const { run } = rig(1, { receipt: async () => ({ status: null }) }, { hooks: { afterReceipt: async (at) => { asked.push(at); return true } } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'no-status' })
    expect(asked).toEqual([])
  })

  it('ends failed at a status 0 that afterReceipt does not accept', async () => {
    const { run, steps } = rig(2, { receipt: async () => ({ status: 0 }) }, { hooks: { afterReceipt: async () => false } })
    const end: SeriesEnd = await run.send()
    expect(end).toEqual({ kind: 'failed', at: 0, why: 'reverted' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
  })

  it('passes afterReceipt the signal of the run', async () => {
    const seen: AbortSignal[] = []
    const { run, abort } = rig(1, { receipt: async () => ({ status: 0 }) }, { hooks: { afterReceipt: async (_at, _receipt, signal) => { seen.push(signal); return false } } })
    await run.send()
    expect(seen).toEqual([abort.signal])
  })
})
