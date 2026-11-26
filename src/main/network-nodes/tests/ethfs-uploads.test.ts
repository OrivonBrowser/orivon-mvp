import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { ADDRESS_AWAITS_WORDS } from '../../standards/page-words.js'
import { addressHeld } from '../../standards/standard-router.js'
import { MAX_KEPT_PER_OWNER, createUploadStore, plainReason, unsignedReason } from '../ethfs-uploads.js'
import type { UploadStart, UploadWire } from '../ethfs-uploads.js'
import type { SendOutcome, SiteNonces } from '../../wallet/site-nonces.js'

const POINTER = '0x0000000000000000000000000000000000000001'
const OWNER = 'https://bisq.eth\n'
const SIGNER = '1:0x9858effd232b4033e47d90003d41ec34ecaeda94'
const coded = (code: string): Error => Object.assign(new Error(code), { code })

/** A door that only records how each send of a series was told to have ended: the signed byte, and the outcome. */
function recordingDoor () {
  const told: Array<[string, number, SendOutcome]> = []
  const nonces: SiteNonces = {
    claim: async () => { throw new Error('a series is claimed by the wallet, not by the record') },
    sent: (address, raw, outcome) => { told.push([address, raw[0] as number, outcome]) }
  }
  return { told, nonces }
}

function rig (wire: Partial<UploadWire> = {}, options: { pollMs?: number, mineTimeoutMs?: number, nonces?: SiteNonces } = {}, sign?: UploadStart['sign']) {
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
  const start = (kinds: Array<'chunk' | 'file' | 'manifest'> = ['chunk', 'file'], signer = SIGNER): UploadStart => ({
    chainId: 1,
    signer,
    files: [{ filename: 'a', pointer: POINTER, url: `eth://${POINTER}`, published: 'new' }],
    steps: kinds.map((kind) => ({ kind, pointer: POINTER })),
    sign: sign ?? (async () => kinds.map((_, i) => Uint8Array.of(i + 1))),
    wire: full
  })
  return { store, logs, sleeps, start, advance: (ms: number) => { time += ms } }
}

const settled = async (store: ReturnType<typeof rig>['store'], id: string): Promise<ReturnType<ReturnType<typeof rig>['store']['status']>> => {
  let progress: ReturnType<ReturnType<typeof rig>['store']['status']>
  await vi.waitFor(() => {
    progress = store.status(OWNER, id)
    expect(progress?.state).not.toBe('sending')
    expect(progress?.state).not.toBe('awaiting-confirmation')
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
    expect(first.state).toBe('awaiting-confirmation')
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
    expect(now?.state).toBe('stopping')
    expect(now?.steps.map((step) => step.state)).toEqual(['sent', 'skipped', 'skipped'])
    expect(store.cancel(OWNER, first.id)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.status(OWNER, first.id)?.state).toBe('stopping')
  })

  it('answers the owner alone, and counts what is kept', async () => {
    const { store, start } = rig({ receipt: async () => null }, { mineTimeoutMs: 10 ** 12 })
    const first = store.start(OWNER, start())
    expect(store.status('https://other.example\n', first.id)).toBeUndefined()
    expect(store.cancel('https://other.example\n', first.id)).toBeUndefined()
    expect(store.holds(SIGNER)).toBe(true)
    store.cancel(OWNER, first.id)
    expect(store.holds(SIGNER)).toBe(false)
    expect(store.kept(OWNER)).toBe(1)
    expect(MAX_KEPT_PER_OWNER).toBeGreaterThan(3)
  })

  it('counts nothing for a record an hour old, without a status call to sweep it', async () => {
    const { store, advance } = rig()
    for (let index = 0; index < MAX_KEPT_PER_OWNER; index++) store.finished(OWNER, 1, [])
    expect(store.kept(OWNER)).toBe(MAX_KEPT_PER_OWNER)
    advance(61 * 60_000)
    expect(store.kept(OWNER)).toBe(0)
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
    expect(store.holds(SIGNER)).toBe(false)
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

describe('the confirmation an upload waits for', () => {
  const open = (): { release: (raw: Uint8Array[]) => void, refuse: (error: Error) => void, signal: () => AbortSignal | undefined, sign: UploadStart['sign'] } => {
    let release: (raw: Uint8Array[]) => void = () => {}
    let refuse: (error: Error) => void = () => {}
    let seen: AbortSignal | undefined
    return {
      release: (raw) => { release(raw) },
      refuse: (error) => { refuse(error) },
      signal: () => seen,
      sign: async (signal) => await new Promise<Uint8Array[]>((resolve, reject) => { seen = signal; release = resolve; refuse = reject })
    }
  }

  it('answers at once as awaiting confirmation, sends nothing until the person confirmed, then sends and ends done', async () => {
    const asked = open()
    const sent: number[] = []
    const { store, start } = rig({ send: async (raw) => { sent.push(raw[0] as number); return '0xaa' } }, {}, asked.sign)
    const first = store.start(OWNER, start())
    expect(first.state).toBe('awaiting-confirmation')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(sent).toEqual([])
    expect(store.status(OWNER, first.id)?.state).toBe('awaiting-confirmation')
    asked.release([Uint8Array.of(1), Uint8Array.of(2)])
    const done = await settled(store, first.id)
    expect(done?.state).toBe('done')
    expect(sent).toEqual([1, 2])
  })

  it('ends cancelled, with nothing sent, when the person does not confirm or the page that asked has left, and puts one line in the report', async () => {
    for (const code of ['denied', 'closed']) {
      const asked = open()
      const sent: number[] = []
      const { store, start, logs } = rig({ send: async (raw) => { sent.push(raw[0] as number); return '0xaa' } }, {}, asked.sign)
      const first = store.start(OWNER, start())
      asked.refuse(coded(code))
      const ended = await settled(store, first.id)
      expect(ended?.state).toBe('cancelled')
      expect(ended?.steps.map((step) => [step.state, step.error])).toEqual([['skipped', null], ['skipped', null]])
      expect(sent).toEqual([])
      expect(logs).toHaveLength(1)
      expect(logs[0]).toContain('was not confirmed')
      expect(store.holds(SIGNER)).toBe(false)
    }
  })

  it('ends failed on the first step, with a plain reason, when the confirmation was not answered in time or the wallet could not sign', async () => {
    const reasons: Record<string, string> = {}
    for (const code of ['timeout', 'unavailable', 'invalid']) {
      const asked = open()
      const { store, start, logs } = rig({}, {}, asked.sign)
      const first = store.start(OWNER, start())
      asked.refuse(coded(code))
      const ended = await settled(store, first.id)
      expect(ended?.state).toBe('failed')
      expect(ended?.steps.map((step) => step.state)).toEqual(['failed', 'skipped'])
      reasons[code] = ended?.steps[0]?.error ?? ''
      expect(logs[0]).toContain('stopped at step 1 of 2')
    }
    expect(reasons['timeout']).toContain('not answered in time')
    expect(reasons['unavailable']).toContain('could not sign')
    expect(reasons['invalid']).toBe(reasons['unavailable'])
  })

  it('ends failed when the wallet signs another number of transactions than were planned, and sends nothing', async () => {
    const sent: number[] = []
    const { store, start } = rig({ send: async (raw) => { sent.push(raw[0] as number); return '0xaa' } }, {}, async () => [Uint8Array.of(1)])
    const ended = await settled(store, store.start(OWNER, start()).id)
    expect(ended?.state).toBe('failed')
    expect(sent).toEqual([])
  })

  it('stops asking when it is cancelled while awaiting, which closes the sheet through the signal it asked with', async () => {
    const asked = open()
    const { store, start } = rig({}, {}, asked.sign)
    const first = store.start(OWNER, start())
    expect(asked.signal()?.aborted).toBe(false)
    expect(store.cancel(OWNER, first.id)).toBe(true)
    expect(asked.signal()?.aborted).toBe(true)
    expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
    asked.release([Uint8Array.of(1), Uint8Array.of(2)])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
    expect(store.status(OWNER, first.id)?.steps.map((step) => step.state)).toEqual(['skipped', 'skipped'])
  })

  it('holds the account of a series from its start to its end, whichever way it ends, and no other account', async () => {
    const asked = open()
    const { store, start } = rig({ receipt: async () => null }, { mineTimeoutMs: 10 ** 12 }, asked.sign)
    const awaiting = store.start(OWNER, start())
    expect(store.cancel(OWNER, awaiting.id)).toBe(true)
    expect(store.holds(SIGNER)).toBe(false)
    expect(store.holds(SIGNER)).toBe(false)
    const first = store.start(OWNER, start())
    expect(store.holds(SIGNER)).toBe(true)
    expect(store.holds('1:0x0000000000000000000000000000000000000002')).toBe(false)
    expect(store.holds('8453:0x9858effd232b4033e47d90003d41ec34ecaeda94')).toBe(false)
    asked.release([Uint8Array.of(1), Uint8Array.of(2)])
    await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.state).toBe('sending') })
    expect(store.holds(SIGNER)).toBe(true)
    store.cancel(OWNER, first.id)
    const failing = rig({ send: async () => { throw coded('invalid') } })
    const second = failing.store.start(OWNER, failing.start())
    await settled(failing.store, second.id)
    expect(failing.store.holds(SIGNER)).toBe(false)
  })

  it('keeps the account held after a cancel while a sent transaction is not yet seen mined, and frees it once the receipt arrives, sending nothing after', async () => {
    let mined = false
    const sent: string[] = []
    const { store, start } = rig({
      send: async (raw) => { const hash = `0x${Buffer.from(raw).toString('hex')}`; sent.push(hash); return hash },
      receipt: async () => mined ? { status: 1 } : null
    }, { mineTimeoutMs: 10 ** 12 })
    const first = store.start(OWNER, start(['chunk', 'chunk', 'file']))
    await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.steps[0]?.state).toBe('sent') })
    expect(store.cancel(OWNER, first.id)).toBe(true)
    expect(store.status(OWNER, first.id)?.state).toBe('stopping')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.holds(SIGNER)).toBe(true)
    expect(store.stopping(SIGNER)).toBe(true)
    mined = true
    await vi.waitFor(() => { expect(store.holds(SIGNER)).toBe(false) })
    expect(store.status(OWNER, first.id)?.steps.map((step) => step.state)).toEqual(['mined', 'skipped', 'skipped'])
    expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
    expect(store.stopping(SIGNER)).toBe(false)
    expect(sent).toHaveLength(1)
  })

  describe('a cancel while a transaction is being handed to the node', () => {
    /** A send that answers only when the test lets it, and fails at once when its signal fires, as a call the router stops waiting for does. */
    const slowSend = () => {
      let answer: (hash: string) => void = () => {}
      let refuse: (error: Error) => void = () => {}
      let signal: AbortSignal | undefined
      const sent: string[] = []
      return {
        sent,
        answer: (hash: string) => { answer(hash) },
        refuse: (error: Error) => { refuse(error) },
        aborted: () => signal?.aborted === true,
        send: async (raw: Uint8Array, given: AbortSignal): Promise<string> => await new Promise<string>((resolve, reject) => {
          signal = given
          sent.push(`0x${Buffer.from(raw).toString('hex')}`)
          answer = resolve
          refuse = reject
          given.addEventListener('abort', () => { reject(new Error('stopped waiting')) }, { once: true })
        })
      }
    }

    it('keeps the account held and the transaction unaborted, waits for it once the node answers, and frees the account at the receipt', async () => {
      const slow = slowSend()
      let mined = false
      const { store, start } = rig({ send: slow.send, receipt: async () => mined ? { status: 1 } : null }, { mineTimeoutMs: 10 ** 12 })
      const first = store.start(OWNER, start(['chunk', 'chunk', 'file']))
      await vi.waitFor(() => { expect(slow.sent).toHaveLength(1) })
      expect(store.status(OWNER, first.id)?.state).toBe('sending')
      expect(store.cancel(OWNER, first.id)).toBe(true)
      expect(slow.aborted()).toBe(false)
      const during = store.status(OWNER, first.id)
      expect(during?.state).toBe('stopping')
      expect(during?.steps.map((step) => step.state)).toEqual(['waiting', 'skipped', 'skipped'])
      expect(store.holds(SIGNER)).toBe(true)
      expect(store.stopping(SIGNER)).toBe(true)
      expect(store.cancel(OWNER, first.id)).toBe(false)
      slow.answer('0xaa')
      await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.steps[0]?.state).toBe('sent') })
      expect(store.status(OWNER, first.id)?.steps[0]?.hash).toBe('0xaa')
      expect(store.holds(SIGNER)).toBe(true)
      expect(store.status(OWNER, first.id)?.state).toBe('stopping')
      mined = true
      await vi.waitFor(() => { expect(store.holds(SIGNER)).toBe(false) })
      expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
      expect(store.status(OWNER, first.id)?.steps.map((step) => step.state)).toEqual(['mined', 'skipped', 'skipped'])
      expect(slow.sent).toHaveLength(1)
    })

    it('frees the account at once when the node refuses the transaction, and says so in the report', async () => {
      const slow = slowSend()
      const { store, start, logs } = rig({ send: slow.send })
      const first = store.start(OWNER, start())
      await vi.waitFor(() => { expect(slow.sent).toHaveLength(1) })
      store.cancel(OWNER, first.id)
      slow.refuse(coded('invalid'))
      await vi.waitFor(() => { expect(store.holds(SIGNER)).toBe(false) })
      expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
      expect(store.status(OWNER, first.id)?.steps.map((step) => step.state)).toEqual(['skipped', 'skipped'])
      expect(logs.some((line) => line.includes('was stopped while step 1 of 2 was being sent') && line.includes('refused'))).toBe(true)
    })

    it('holds the account for the mine timeout when the node never answered, as the transaction may be in its pool', async () => {
      const slow = slowSend()
      const { store, start, advance } = rig({ send: slow.send }, { mineTimeoutMs: 60_000 })
      const first = store.start(OWNER, start())
      await vi.waitFor(() => { expect(slow.sent).toHaveLength(1) })
      store.cancel(OWNER, first.id)
      slow.refuse(coded('timeout'))
      await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.steps[0]?.state).toBe('failed') })
      expect(store.status(OWNER, first.id)?.steps[0]?.error).toContain('may or may not have been sent')
      expect(store.holds(SIGNER)).toBe(true)
      expect(store.status(OWNER, first.id)?.state).toBe('stopping')
      advance(59_000)
      expect(store.holds(SIGNER)).toBe(true)
      advance(2_000)
      expect(store.holds(SIGNER)).toBe(false)
      expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
    })

    it('holds the account for the mine timeout when a send times out and nobody cancelled, and does not call it stopped', async () => {
      const slow = slowSend()
      const { store, start, advance } = rig({ send: slow.send }, { mineTimeoutMs: 60_000 })
      const first = store.start(OWNER, start())
      await vi.waitFor(() => { expect(slow.sent).toHaveLength(1) })
      slow.refuse(coded('timeout'))
      await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.state).toBe('failed') })
      expect(store.holds(SIGNER)).toBe(true)
      expect(store.stopping(SIGNER)).toBe(false)
      expect(store.unanswered(SIGNER)).toBe(true)
      advance(59_000)
      expect(store.holds(SIGNER)).toBe(true)
      advance(2_000)
      expect(store.holds(SIGNER)).toBe(false)
    })

    it('sends nothing after a cancel that came while a reverted chunk was being looked up on the chain', async () => {
      let release: (held: boolean) => void = () => {}
      const sent: number[] = []
      const { store, start } = rig({
        send: async (raw) => { sent.push(raw[0] as number); return `0x${String(raw[0])}` },
        receipt: async () => ({ status: 0 }),
        hasCode: async () => await new Promise<boolean>((resolve) => { release = resolve })
      })
      const first = store.start(OWNER, start(['chunk', 'chunk']))
      await vi.waitFor(() => { expect(sent).toHaveLength(1) })
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(store.cancel(OWNER, first.id)).toBe(true)
      release(true)
      await vi.waitFor(() => { expect(store.holds(SIGNER)).toBe(false) })
      expect(sent).toEqual([1])
      expect(store.status(OWNER, first.id)?.state).toBe('cancelled')
      expect(store.status(OWNER, first.id)?.steps.map((step) => step.state)).toEqual(['mined', 'skipped'])
    })

    it('holds the account of a series that was not stopped while its transaction is handed over, and frees it when that fails', async () => {
      const slow = slowSend()
      const { store, start } = rig({ send: slow.send })
      const first = store.start(OWNER, start())
      await vi.waitFor(() => { expect(slow.sent).toHaveLength(1) })
      expect(store.holds(SIGNER)).toBe(true)
      expect(store.stopping(SIGNER)).toBe(false)
      slow.refuse(coded('invalid'))
      await settled(store, first.id)
      expect(store.holds(SIGNER)).toBe(false)
      expect(store.status(OWNER, first.id)?.state).toBe('failed')
    })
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

  it('tells a series that was not signed: nothing for a person who did not confirm, a reason for the rest', () => {
    expect(unsignedReason({ code: 'denied' })).toBeUndefined()
    expect(unsignedReason({ code: 'closed' })).toBeUndefined()
    expect(unsignedReason({ code: 'timeout' })).toContain('not answered in time')
    expect(unsignedReason(addressHeld(fail('limit', 'x')))).toContain('earlier transaction')
    expect(unsignedReason(addressHeld(fail('limit', ADDRESS_AWAITS_WORDS)))).toBe('a request on this account had not ended yet (it was waiting for your answer, or your account was signing it), so the series was not signed: try again once it has ended')
    // The router's meter, its cap on calls in flight, its depth and the wallet's reads of a site are limits too, and none of them says a transaction is in the way.
    expect(unsignedReason(fail('limit', 'x'))).toContain('could not sign')
    expect(unsignedReason({ code: 'unavailable' })).toContain('could not sign')
    expect(unsignedReason(new Error('x'))).toContain('could not sign')
  })
})

describe('the sends of a series, told to the door of the site\'s transactions', () => {
  const ADDRESS = '0x9858effd232b4033e47d90003d41ec34ecaeda94'

  it('tells each send that the network took, in order, with the address the series was signed from', async () => {
    const door = recordingDoor()
    const { store, start } = rig({}, { nonces: door.nonces })
    await settled(store, store.start(OWNER, start(['chunk', 'chunk', 'file'])).id)
    expect(door.told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'sent'], [ADDRESS, 3, 'sent']])
  })

  it('tells that a send the network refused was not sent, and so is every transaction after it, which no send will ever reach', async () => {
    const door = recordingDoor()
    const { store, start } = rig({ send: async (raw) => { if (raw[0] === 2) throw coded('invalid'); return '0xaa' } }, { nonces: door.nonces })
    await settled(store, store.start(OWNER, start(['chunk', 'chunk', 'file', 'file'])).id)
    expect(door.told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent'], [ADDRESS, 4, 'not-sent']])
  })

  it('tells that a send which gave no answer may have been sent, and that the transactions after it were not', async () => {
    const door = recordingDoor()
    const { store, start } = rig({ send: async (raw) => { if (raw[0] === 2) throw coded('timeout'); return '0xaa' } }, { nonces: door.nonces })
    await settled(store, store.start(OWNER, start(['chunk', 'chunk', 'file'])).id)
    expect(door.told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'unknown'], [ADDRESS, 3, 'not-sent']])
  })

  it('tells that nothing was sent when the series ends at a transaction that was mined and reverted, for the ones after it', async () => {
    const door = recordingDoor()
    const { store, start } = rig({ receipt: async () => ({ status: 0 }) }, { nonces: door.nonces })
    await settled(store, store.start(OWNER, start(['file', 'file', 'file'])).id)
    expect(door.told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']])
  })

  it('tells that every transaction was not sent when the series is cancelled after the signature and before the first send', async () => {
    const door = recordingDoor()
    let release: (raw: Uint8Array[]) => void = () => {}
    const { store, start } = rig({}, { nonces: door.nonces }, async () => await new Promise<Uint8Array[]>((resolve) => { release = resolve }))
    const first = store.start(OWNER, start())
    expect(store.cancel(OWNER, first.id)).toBe(true)
    release([Uint8Array.of(1), Uint8Array.of(2)])
    await vi.waitFor(() => { expect(door.told).toEqual([[ADDRESS, 1, 'not-sent'], [ADDRESS, 2, 'not-sent']]) })
  })

  it('tells that the transactions after a stopped one were not sent, and that the stopped one was, once the node has it', async () => {
    const door = recordingDoor()
    let mined = false
    const { store, start } = rig({ receipt: async () => mined ? { status: 1 } : null }, { nonces: door.nonces, mineTimeoutMs: 10 ** 12 })
    const first = store.start(OWNER, start(['chunk', 'chunk', 'file']))
    await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.steps[0]?.state).toBe('sent') })
    store.cancel(OWNER, first.id)
    mined = true
    await vi.waitFor(() => { expect(door.told).toEqual([[ADDRESS, 1, 'sent'], [ADDRESS, 2, 'not-sent'], [ADDRESS, 3, 'not-sent']]) })
  })

  it('tells that a transaction handed to the node when the series was stopped may have been sent when the node never answered, and was not when it refused', async () => {
    for (const [code, outcome] of [['timeout', 'unknown'], ['invalid', 'not-sent']] as const) {
      const door = recordingDoor()
      let refuse: (error: Error) => void = () => {}
      const { store, start } = rig({ send: async () => await new Promise<string>((_, reject) => { refuse = reject }) }, { nonces: door.nonces })
      const first = store.start(OWNER, start(['chunk', 'file']))
      await vi.waitFor(() => { expect(store.status(OWNER, first.id)?.state).toBe('sending') })
      store.cancel(OWNER, first.id)
      refuse(coded(code))
      await vi.waitFor(() => { expect(door.told).toEqual([[ADDRESS, 1, outcome], [ADDRESS, 2, 'not-sent']]) })
    }
  })

  it('tells that every transaction was not sent when the wallet signs another number than were planned', async () => {
    const door = recordingDoor()
    const { store, start } = rig({}, { nonces: door.nonces }, async () => [Uint8Array.of(1)])
    await settled(store, store.start(OWNER, start()).id)
    expect(door.told).toEqual([[ADDRESS, 1, 'not-sent']])
  })

  it('tells nothing when nothing was signed', async () => {
    const door = recordingDoor()
    const { store, start } = rig({}, { nonces: door.nonces }, async () => { throw coded('denied') })
    await settled(store, store.start(OWNER, start()).id)
    expect(door.told).toEqual([])
  })
})
