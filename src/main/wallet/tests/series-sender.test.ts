// The sender of a signed series of Ethereum transactions, over a fake wire and a fake nonce door: the order, the rule that each goes only after the one before succeeded,
// the bound on the wait for a block, a stop, what the door is told for every transaction, and the bytes dropped at the end.
import { describe, expect, it } from 'vitest'
import type { SeriesCheck, SeriesRead } from '../series-checks.js'
import { createSeriesRun } from '../series-sender.js'
import type { SendStep, SeriesEnd, SeriesGuards, SeriesHooks, SeriesReceipt, SeriesSenderOptions, SeriesWire } from '../series-sender.js'
import type { SendOutcome, SiteNonces } from '../site-nonces.js'

const ADDRESS = '0x9858effd232b4033e47d90003d41ec34ecaeda94'
const coded = (code: string): Error => Object.assign(new Error(code), { code })

/** A door that only records how each send was told to have ended: the signed byte, and the outcome. */
function recordingDoor () {
  const told: Array<[string | undefined, number, SendOutcome]> = []
  const nonces: SiteNonces = {
    claim: async () => { throw new Error('the series is claimed by the wallet, not by the sender') },
    sent: (address, raw, outcome) => { told.push([address, raw[0] as number, outcome]) }
  }
  return { told, nonces }
}

interface Rig {
  readonly steps: SendStep[]
  readonly run: ReturnType<typeof createSeriesRun<SendStep>>
  readonly told: Array<[string | undefined, number, SendOutcome]>
  readonly sleeps: number[]
  readonly abort: AbortController
  readonly advance: (ms: number) => void
}

function rig (count: number, wire: Partial<SeriesWire> = {}, options: Pick<SeriesSenderOptions, 'pollMs' | 'mineTimeoutMs'> & { hooks?: SeriesHooks, guards?: SeriesGuards } = {}): Rig {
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
  const { hooks, guards, ...senderOptions } = options
  const run = createSeriesRun({
    now: () => time,
    sleep: async (ms) => { sleeps.push(ms); time += ms; await new Promise((resolve) => setTimeout(resolve, 0)) }
  }, { ...senderOptions, nonces }, { steps, address: ADDRESS, signal: abort.signal, wire: full, ...(hooks === undefined ? {} : { hooks }), ...(guards === undefined ? {} : { guards }) })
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

  it('does not fire the signal of a transaction being handed to the node, so the node is not told to drop it, and fires it when the run is aborted', async () => {
    const handover = (): { signal: () => AbortSignal | undefined, answer: (hash: string) => void } & Rig => {
      let seen: AbortSignal | undefined
      let answer: (hash: string) => void = () => {}
      const made = rig(2, { send: async (_raw, given) => await new Promise<string>((resolve) => { seen = given; answer = resolve }) }, { mineTimeoutMs: 60_000 })
      return { ...made, signal: () => seen, answer: (hash) => { answer(hash) } }
    }
    const stopped = handover()
    const first = stopped.run.send()
    await tick()
    expect(stopped.signal()?.aborted).toBe(false)
    stopped.run.stop()
    await tick()
    expect(stopped.signal()?.aborted).toBe(false)
    expect(stopped.run.outstanding()).toBe(true)
    stopped.answer('0xaa')
    expect(await first).toEqual({ kind: 'stopped' })
    expect(states(stopped.steps)).toEqual(['mined', 'skipped'])
    expect(stopped.run.outstanding()).toBe(false)

    const aborted = handover()
    const second = aborted.run.send().catch((error: unknown) => error)
    await tick()
    aborted.abort.abort()
    expect(aborted.signal()?.aborted).toBe(true)
    aborted.answer('0xbb')
    await second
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

  it('ends the step reverted, with nothing outstanding, when afterReceipt cannot be answered', async () => {
    const { run, steps } = rig(2, { receipt: async () => ({ status: 0 }) }, { hooks: { afterReceipt: async () => { throw new Error('the node did not answer') } } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'reverted' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
    expect(run.pending()).toBe(false)
  })

  it('asks afterReceipt again after a read that failed', async () => {
    let calls = 0
    const { run } = rig(1, { receipt: async () => ({ status: 0 }) }, { hooks: { afterReceipt: async () => { if (++calls === 1) throw new Error('the node did not answer'); return true } } })
    expect(await run.send()).toEqual({ kind: 'done' })
  })

  it('passes afterReceipt the signal of the run', async () => {
    const seen: AbortSignal[] = []
    const { run, abort } = rig(1, { receipt: async () => ({ status: 0 }) }, { hooks: { afterReceipt: async (_at, _receipt, signal) => { seen.push(signal); return false } } })
    await run.send()
    expect(seen).toEqual([abort.signal])
  })
})

const FIRST_NONCE = 5
const GOOD = { data: Uint8Array.of(1), revert: null, offchainLookup: null }

interface Chain {
  id: number
  count: number
  head: number
  granted: boolean
}

interface Guarded extends Rig {
  readonly chain: Chain
  readonly events: string[]
  readonly sends: Map<number, number>
}

interface GuardedOptions {
  readonly wire?: Partial<SeriesWire>
  readonly checks?: readonly (readonly SeriesCheck[])[]
  readonly chain?: Partial<Chain>
  /** Answers a read before the chain does; undefined leaves it to the chain, a throw is a node that does not answer. */
  readonly read?: (fn: string, args: readonly unknown[], chain: Chain) => unknown
  readonly hooks?: SeriesHooks
  readonly pollMs?: number
  readonly mineTimeoutMs?: number
}

/** A series with guards over a chain a test moves: its network, the count of the signer, its head and whether the site is still granted. Every send is counted by its first byte. */
function guarded (count: number, options: GuardedOptions = {}): Guarded {
  const chain: Chain = { id: 1, count: FIRST_NONCE, head: 100, granted: true, ...options.chain }
  const events: string[] = []
  const sends = new Map<number, number>()
  const read: SeriesRead = async (fn, args) => {
    events.push(fn)
    const given = options.read?.(fn, args, chain)
    if (given !== undefined) return given
    switch (fn) {
      case 'chainId': return chain.id
      case 'getTransactionCount': return chain.count
      case 'blockNumber': return chain.head
      case 'call': return GOOD
      default: throw new Error(`a read nobody expected: ${fn}`)
    }
  }
  const guards: SeriesGuards = {
    chainId: 1,
    signer: ADDRESS,
    nonces: Array.from({ length: count }, (_, at) => FIRST_NONCE + at),
    checks: options.checks ?? [],
    read,
    granted: async () => { events.push('granted'); return chain.granted }
  }
  const send = options.wire?.send ?? (async (raw: Uint8Array) => `0x${String(raw[0])}`)
  const wire: Partial<SeriesWire> = {
    ...options.wire,
    send: async (raw, signal) => { sends.set(raw[0] as number, (sends.get(raw[0] as number) ?? 0) + 1); events.push(`send ${String(raw[0])}`); return await send(raw, signal) }
  }
  const made = rig(count, wire, {
    guards,
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
    ...(options.mineTimeoutMs === undefined ? {} : { mineTimeoutMs: options.mineTimeoutMs })
  })
  return { ...made, chain, events, sends }
}

const exact = (result: number): SeriesCheck => ({ to: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e', data: Uint8Array.of(0xaa), result: Uint8Array.of(result) })
const reasons = (steps: readonly SendStep[]): Array<string | null | undefined> => steps.map((step) => step.reason)
const countReads = (events: readonly string[], fn: string): number => events.filter((event) => event === fn).length

describe('a series with guards: the order of what is read before a step', () => {
  it('asks the grant, then the network, then the conditions, then the network again, and only then the hook and the send', async () => {
    const { run, events } = guarded(1, { checks: [[exact(1)]], hooks: { beforeSend: async () => { events.push('hook'); return undefined } } })
    expect((await run.send()).kind).toBe('done')
    expect(events).toEqual(['granted', 'chainId', 'blockNumber', 'call', 'chainId', 'hook', 'send 1'])
  })

  it('reads the network once for a step with no condition', async () => {
    const { run, events } = guarded(2)
    await run.send()
    expect(events.filter((event) => event !== 'getTransactionCount')).toEqual(['granted', 'chainId', 'send 1', 'granted', 'chainId', 'send 2'])
  })

  it('reads the conditions of each step at a block that includes the one before, waiting for a node that is behind', async () => {
    const heads = [100, 106, 107]
    const pinned: unknown[] = []
    let reads = 0
    const { run, sleeps } = guarded(2, {
      checks: [[exact(1)], [exact(1)]],
      wire: { receipt: async () => ({ status: 1, blockNumber: 107 }) },
      read: (fn, args) => {
        if (fn === 'blockNumber') { reads += 1; return heads[reads - 1] ?? 107 }
        if (fn === 'call') pinned.push(args[1])
        return undefined
      }
    })
    expect((await run.send()).kind).toBe('done')
    expect(pinned).toEqual(['0x64', '0x6b'])
    expect(sleeps).toEqual([2_000])
  })
})

describe('a series with guards: the network and the grant', () => {
  it('sends nothing, and skips every step, when the network is not the one confirmed', async () => {
    const { run, steps, told, sends } = guarded(2, { chain: { id: 5 } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'network-changed' })
    expect(sends.size).toBe(0)
    expect(states(steps)).toEqual(['skipped', 'skipped'])
    expect(reasons(steps)).toEqual(['network-changed', undefined])
    expect(told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])
  })

  it('stops before the next step when the network changed while the one before was out', async () => {
    const { run, steps, told, chain, sends } = guarded(3, { wire: { receipt: async (hash) => { if (hash === '0x1') chain.id = 10; return { status: 1 } } } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 1, why: 'network-changed' })
    expect([...sends.keys()]).toEqual([1])
    expect(states(steps)).toEqual(['mined', 'skipped', 'skipped'])
    expect(reasons(steps)).toEqual([undefined, 'network-changed', undefined])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('reads the network again just before the send, after the conditions, and stops when it changed meanwhile', async () => {
    let chains = 0
    const { run, steps, sends } = guarded(1, { checks: [[exact(1)]], read: (fn, _args, chain) => { if (fn === 'chainId') { chains += 1; return chains === 1 ? chain.id : 7 } return undefined } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'network-changed' })
    expect(sends.size).toBe(0)
    expect(reasons(steps)).toEqual(['network-changed'])
  })

  it('fails a step that is out when the network changes, stops, and sends nothing after it', async () => {
    let polls = 0
    const { run, steps, told, sends } = guarded(3, {
      wire: { receipt: async () => { polls += 1; return null } },
      read: (fn) => fn === 'chainId' && polls >= 3 ? 10 : undefined
    })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'network-changed' })
    expect([...sends.keys()]).toEqual([1])
    expect(states(steps)).toEqual(['failed', 'skipped', 'skipped'])
    expect(reasons(steps)).toEqual(['network-changed', undefined, undefined])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
    expect(run.outstanding()).toBe(false)
  })

  it('stops with `revoked` before the first step when the site no longer holds the grant, reading no network and sending nothing', async () => {
    const { run, steps, events, told } = guarded(2, { chain: { granted: false } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'revoked' })
    expect(events).toEqual(['granted'])
    expect(states(steps)).toEqual(['skipped', 'skipped'])
    expect(reasons(steps)).toEqual(['revoked', undefined])
    expect(told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])
  })

  it('asks the grant before every send and stops at the step it was taken back before', async () => {
    const { run, steps, told, chain, sends } = guarded(3, { wire: { receipt: async (hash) => { if (hash === '0x2') chain.granted = false; return { status: 1 } } } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 2, why: 'revoked' })
    expect([...sends.keys()]).toEqual([1, 2])
    expect(states(steps)).toEqual(['mined', 'mined', 'skipped'])
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('ends as an error in this browser when the grant read throws, with nothing sent and the bytes let go', async () => {
    const failing = rig(2, {}, { guards: { chainId: 1, signer: ADDRESS, nonces: [5, 6], checks: [], read: async () => 1, granted: async () => { throw new Error('the grants are gone') } } })
    await expect(failing.run.send()).rejects.toThrow('the grants are gone')
    expect(failing.run.held()).toBe(0)
    expect(failing.told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])
    expect(states(failing.steps)).toEqual(['skipped', 'skipped'])
  })

  it('tries a network that cannot be read again for 60 seconds, then stops as unreadable with nothing sent', async () => {
    const { run, steps, sends, sleeps } = guarded(2, { read: (fn) => { if (fn === 'chainId') throw new Error('node down'); return undefined } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'check-unreadable' })
    expect(sends.size).toBe(0)
    expect(sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(60_000)
    expect(reasons(steps)).toEqual(['check-unreadable', undefined])
  })
})

describe('a series with guards: the conditions', () => {
  it('stops at a condition that no longer holds, naming it, and sends nothing from that step on', async () => {
    const { run, steps, told, sends } = guarded(3, { checks: [[exact(1)], [exact(1), exact(2)], []] })
    expect(await run.send()).toEqual({ kind: 'failed', at: 1, why: 'check-failed', check: 1 })
    expect([...sends.keys()]).toEqual([1])
    expect(states(steps)).toEqual(['mined', 'skipped', 'skipped'])
    expect(reasons(steps)).toEqual([undefined, 'check-failed', undefined])
    expect(steps[1]?.check).toBe(1)
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('stops as unreadable after 60 seconds of a node that does not answer a condition, naming it', async () => {
    const { run, steps, sends } = guarded(2, { checks: [[exact(1)]], read: (fn) => { if (fn === 'call') throw new Error('node down'); return undefined } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'check-unreadable', check: 0 })
    expect(sends.size).toBe(0)
    expect(reasons(steps)).toEqual(['check-unreadable', undefined])
    expect(steps[0]?.check).toBe(0)
  })

  it('stops at an offchain lookup and never follows it', async () => {
    const asked: unknown[] = []
    const { run } = guarded(1, { checks: [[exact(1)]], read: (fn, args) => { if (fn === 'call') { asked.push(args[2]); return { data: null, revert: null, offchainLookup: Uint8Array.of(9) } } return undefined } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'check-failed', check: 0 })
    expect(asked).toEqual([{ ccipRead: false }])
  })

  it('does not wait for the node on a step with no conditions', async () => {
    const { run, events } = guarded(2, { read: (fn) => { if (fn === 'blockNumber') throw new Error('a head nobody needs'); return undefined } })
    expect((await run.send()).kind).toBe('done')
    expect(countReads(events, 'blockNumber')).toBe(0)
  })
})

describe('a series with guards: a transaction that is outrun', () => {
  it('ends the step `replaced` when the count of the signer passed its nonce and no receipt shows its hash', async () => {
    const { run, steps, told, chain, sends } = guarded(3, { wire: { receipt: async () => null }, pollMs: 2_000 })
    chain.count = FIRST_NONCE + 1
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'replaced' })
    expect([...sends.keys()]).toEqual([1])
    expect(states(steps)).toEqual(['failed', 'skipped', 'skipped'])
    expect(reasons(steps)[0]).toBe('replaced')
    expect(steps[0]?.hash).toBe('0x1')
    expect(told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('takes the receipt, not the count, when the transaction was mined between the two reads', async () => {
    let asks = 0
    const { run, steps, chain } = guarded(1, { wire: { receipt: async () => { asks += 1; return asks < 7 ? null : { status: 1, blockNumber: 12 } } }, pollMs: 2_000 })
    chain.count = FIRST_NONCE + 1
    expect(await run.send()).toEqual({ kind: 'done' })
    expect(states(steps)).toEqual(['mined'])
    expect(steps[0]?.block).toBe(12)
  })

  it('keeps waiting while the count has not passed the nonce', async () => {
    let asks = 0
    const { run, steps } = guarded(1, { wire: { receipt: async () => { asks += 1; return asks < 9 ? null : { status: 1 } } }, pollMs: 2_000 })
    expect((await run.send()).kind).toBe('done')
    expect(states(steps)).toEqual(['mined'])
  })

  it('reads the count at most every 10 seconds, the first time 10 seconds after the send', async () => {
    let asks = 0
    const { run, events } = guarded(1, { wire: { receipt: async () => { asks += 1; return asks <= 12 ? null : { status: 1 } } }, pollMs: 2_000 })
    expect((await run.send()).kind).toBe('done')
    expect(asks).toBe(13)
    expect(countReads(events, 'getTransactionCount')).toBe(2)
  })

  it('reads the network with each count, never a count of another network', async () => {
    const { run, events } = guarded(1, { wire: { receipt: async () => null }, pollMs: 5_000, mineTimeoutMs: 22_000 })
    expect(await run.send()).toMatchObject({ kind: 'failed', why: 'not-mined' })
    const reads = events.filter((event) => event === 'chainId' || event === 'getTransactionCount')
    expect(reads.slice(1)).toEqual(['chainId', 'getTransactionCount', 'chainId', 'getTransactionCount'])
  })

  it('keeps waiting when the count cannot be read', async () => {
    let asks = 0
    const { run } = guarded(1, {
      wire: { receipt: async () => { asks += 1; return asks < 8 ? null : { status: 1 } } },
      pollMs: 2_000,
      read: (fn) => { if (fn === 'getTransactionCount') throw new Error('node down'); return undefined }
    })
    expect((await run.send()).kind).toBe('done')
  })

  it('ends a send the node refused as `replaced` when the count passed the nonce, and as `refused` when it did not', async () => {
    const refusing = { send: async () => { throw coded('invalid') } }
    const outrun = guarded(2, { wire: refusing, chain: { count: FIRST_NONCE + 1 } })
    expect(await outrun.run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'replaced' })
    expect(reasons(outrun.steps)[0]).toBe('replaced')
    expect(states(outrun.steps)).toEqual(['failed', 'skipped'])
    expect(outrun.told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']])

    const plain = guarded(2, { wire: refusing })
    expect(await plain.run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'refused' })
    expect(reasons(plain.steps)[0]).toBe('refused')

    const blind = guarded(2, { wire: refusing, chain: { count: FIRST_NONCE + 1 }, read: (fn) => { if (fn === 'getTransactionCount') throw new Error('node down'); return undefined } })
    expect(await blind.run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'refused' })
  })

  it('ends a send that got no answer as `unanswered`, reads no count, and holds the account', async () => {
    const { run, steps, events, told } = guarded(2, { wire: { send: async () => { throw coded('timeout') } }, chain: { count: FIRST_NONCE + 1 }, mineTimeoutMs: 60_000 })
    expect(await run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'unanswered' })
    expect(reasons(steps)[0]).toBe('unanswered')
    expect(countReads(events, 'getTransactionCount')).toBe(0)
    expect(told).toEqual([[ADDRESS, 1, 'unknown'], [ADDRESS, 2, 'not-sent']])
    expect(run.outstanding()).toBe(true)
  })

  it('names a step that was not mined in time', async () => {
    const { run, steps } = guarded(2, { wire: { receipt: async () => null }, pollMs: 1_000, mineTimeoutMs: 5_000 })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'not-mined' })
    expect(reasons(steps)[0]).toBe('not-mined')
  })

  it('ends stopped, with the step failed and named, when a stop was asked and the transaction was then outrun', async () => {
    const { run, steps, chain } = guarded(2, { wire: { receipt: async () => null }, pollMs: 2_000 })
    const ended = run.send()
    await tick()
    run.stop()
    chain.count = FIRST_NONCE + 1
    expect(await ended).toEqual({ kind: 'stopped' })
    expect(states(steps)).toEqual(['failed', 'skipped'])
    expect(reasons(steps)[0]).toBe('replaced')
  })
})

describe('a series with guards: what a receipt tells', () => {
  const receipt = (status: number, block: number, gasUsed: number, price: string): SeriesReceipt => ({ status, blockNumber: block, gasUsed, effectiveGasPrice: price })

  it('keeps the block of a receipt, and its cost as gas used times the price paid, in hex wei', async () => {
    const { run, steps } = guarded(2, { wire: { receipt: async (hash) => hash === '0x1' ? receipt(1, 9, 21_000, '0x3b9aca00') : receipt(1, 10, 100_000, '0x1') } })
    expect(await run.send()).toEqual({ kind: 'done' })
    expect(steps.map((step) => [step.block, step.cost])).toEqual([[9, `0x${(21_000n * 1_000_000_000n).toString(16)}`], [10, '0x186a0']])
  })

  it('writes `0x0` for a cost of nothing', async () => {
    const { run, steps } = guarded(1, { wire: { receipt: async () => receipt(1, 9, 0, '0x0') } })
    await run.send()
    expect(steps[0]?.cost).toBe('0x0')
  })

  it('keeps the block and the cost of a transaction that reverted, and names it', async () => {
    const { run, steps } = guarded(2, { wire: { receipt: async () => receipt(0, 31, 50_000, '0x2') } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'reverted' })
    expect(steps[0]).toMatchObject({ state: 'failed', block: 31, cost: '0x186a0', reason: 'reverted' })
    expect(reasons(steps)).toEqual(['reverted', undefined])
  })

  it('names a receipt that shows no status, so the site is told why the series stopped there', async () => {
    const { run, steps } = guarded(2, { wire: { receipt: async () => ({ status: null, blockNumber: 31, gasUsed: 50_000, effectiveGasPrice: '0x2' }) } })
    expect(await run.send()).toEqual({ kind: 'failed', at: 0, why: 'no-status' })
    expect(steps[0]).toMatchObject({ state: 'failed', block: 31, reason: 'no-status' })
    expect(reasons(steps)).toEqual(['no-status', undefined])
  })

  it('leaves the block and the cost alone when the receipt carries none, or carries what cannot be read', async () => {
    const { run, steps } = guarded(2, { wire: { receipt: async (hash) => hash === '0x1' ? { status: 1 } : { status: 1, blockNumber: 3, gasUsed: 21_000, effectiveGasPrice: 'a lot' } } })
    await run.send()
    expect(steps.map((step) => [step.block ?? null, step.cost ?? null])).toEqual([[null, null], [3, null]])
  })
})

describe('a series is sent once', () => {
  const everyEnd = async (): Promise<void> => {
    const refused = guarded(3, { wire: { send: async (raw) => { if (raw[0] === 2) throw coded('invalid'); return `0x${String(raw[0])}` } } })
    await refused.run.send()
    const unanswered = guarded(3, { wire: { send: async () => { throw coded('timeout') } } })
    await unanswered.run.send()
    const reverted = guarded(3, { wire: { receipt: async () => ({ status: 0 }) } })
    await reverted.run.send()
    const replaced = guarded(3, { wire: { receipt: async () => null }, chain: { count: FIRST_NONCE + 1 } })
    await replaced.run.send()
    for (const made of [refused, unanswered, reverted, replaced]) expect([...made.sends.values()].every((times) => times === 1)).toBe(true)
  }

  it('hands each transaction to the wire at most once, whatever the end', everyEnd)

  it('refuses a second send of a run, so no transaction goes out twice, also while the first is going', async () => {
    const made = guarded(3)
    const first = made.run.send()
    await expect(made.run.send()).rejects.toThrow('once')
    expect(await first).toEqual({ kind: 'done' })
    await expect(made.run.send()).rejects.toThrow('once')
    expect([...made.sends.entries()]).toEqual([[1, 1], [2, 1], [3, 1]])
  })
})

describe('a run with no guards, as the EthFS uploads have', () => {
  it('reads nothing of the network, and writes no reason, block or cost on a step', async () => {
    const { run, steps } = rig(3, { receipt: async (hash) => ({ status: hash === '0x02' ? 0 : 1, blockNumber: 4, gasUsed: 21_000, effectiveGasPrice: '0x1' }) })
    expect(await run.send()).toEqual({ kind: 'failed', at: 1, why: 'reverted' })
    for (const step of steps) {
      expect(Object.keys(step).sort()).toEqual(['hash', 'state'])
    }
  })

  it('does not read a count after a refused send', async () => {
    const reads: string[] = []
    const { run } = rig(2, { send: async () => { reads.push('send'); throw coded('invalid') } })
    expect(await run.send()).toMatchObject({ kind: 'failed', at: 0, why: 'refused' })
    expect(reads).toEqual(['send'])
  })
})
