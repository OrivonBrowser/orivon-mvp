// What the runner keeps and shows of a transaction a leg sent ahead of its own that no block has shown: it stays on the leg's record, it is taken up again at the next
// launch, it holds the address until the chain shows it over or the person lets it go, and a payment stuck behind a missing transaction can be let go (`runner-give-up.test.ts`).
import { chmodSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { NO_RULES } from '../../../payments/rules.js'
import { DISMISS_GAP_MS } from '../../wallet/dismiss-arm.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { AddressHeldError, LegError } from '../executors/executor.js'
import type { PendingStep } from '../executors/executor.js'
import { CHANNEL_EXECUTOR_ID } from '../executors/facilitator-channel.js'
import { channelRig, ROW } from '../executors/tests/channel-rig.js'
import type { ChannelRig } from '../executors/tests/channel-rig.js'
import { ETH_ADDRESS, PAYEE as RIG_PAYEE, PAYER } from '../executors/tests/rig.js'
import { createNonceLedger } from '../executors/nonce-ledger.js'
import type { HoldNote, NonceLedger } from '../executors/nonce-ledger.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'
import { fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, OWN, planOf, SITE } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'
import { popoverOver } from './popover-presses.js'

const HELD = heldOf().txid
const PENDING: PendingStep = { chainId: 1, from: OWN, nonce: 7, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW }
const unavailable = (): never => { throw new LegError('unavailable', 'the network did not answer') }

/** The ledger as the runner reads it: the transactions that hold an address, with what is known of each, and the ones the person let go. */
function fakeHolds (live: Map<string, HoldNote>) {
  const letGone: string[] = []
  const holds: Pick<NonceLedger, 'holdOn' | 'letGo'> = { holdOn: (txid) => live.get(txid), letGo: (txid) => { live.delete(txid); letGone.push(txid) } }
  return { holds, letGone }
}

interface Made {
  readonly runner: PaymentRunner
  readonly dir: string
  readonly file: () => { payments: Array<{ id: string, legs: Array<Record<string, unknown>> }> }
}

/** A runner over `executors` on a folder, whose polling payments take a turn of the clock between steps. */
function runnerOf (executors: Fake[], options: { dir?: string, holds?: Pick<NonceLedger, 'holdOn' | 'letGo'>, logs?: string[], known?: readonly string[] } = {}): Made {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-held-steps-'))
  const facilitator = fakeFacilitator()
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (id) => executors.find((executor) => executor.id === id),
    knownExecutors: new Set([...executors.map((executor) => executor.id), ...options.known ?? []]),
    facilitatorFor: (id) => id === facilitator.id ? facilitator : undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => NOW,
    delay: async () => { await new Promise((resolve) => setTimeout(resolve, 1)) },
    ...options.holds === undefined ? {} : { holds: options.holds },
    log: (message) => { options.logs?.push(message) }
  })
  return { runner, dir, file: () => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')) }
}

async function until (check: () => boolean): Promise<void> {
  for (let at = 0; at < 1000 && !check(); at++) await new Promise((resolve) => setTimeout(resolve, 2))
  expect(check()).toBe(true)
}

/** An executor whose payments reach the network and then wait for a block that does not come. */
const stuck = (script: Parameters<typeof fakeExecutor>[1] = {}): Fake => fakeExecutor('fake', { advance: (state) => ({ ...state, phase: 'broadcast' }), ...script })

describe('a transaction a leg sent ahead of its own that no block has shown', () => {
  it('is kept on the record of the leg from its send, and no longer once a block shows it', async () => {
    const seen: Array<Record<string, unknown>> = []
    const executor = fakeExecutor('fake', {
      start: (input) => {
        input.sent?.('allowance', PENDING)
        seen.push(made.file().payments[0]?.legs[0] ?? {})
        input.sent?.('allowance')
        seen.push(made.file().payments[0]?.legs[0] ?? {})
      }
    })
    const made = runnerOf([executor])
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    expect(seen[0]).toMatchObject({ sent: 'allowance', pending: PENDING })
    expect(seen[1]).toMatchObject({ sent: 'allowance' })
    expect(seen[1]).not.toHaveProperty('pending')
  })

  it('stays on the record of a leg that ended, and is taken up again by the executor at the next launch with the origin its reads are made for', async () => {
    const first = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })])
    first.runner.begin(planOf([legOf(true)]))
    await first.runner.settled()
    expect(first.file().payments[0]?.legs[0]).toMatchObject({ state: 'failed', stop: 'network-failed', sent: 'allowance', pending: PENDING })

    const taken: Array<[PendingStep, string]> = []
    const after = fakeExecutor()
    after.adoptStep = (step, payer) => { taken.push([step, payer]) }
    const second = runnerOf([after], { dir: first.dir })
    second.runner.resume()
    await second.runner.settled()
    expect(taken).toEqual([[PENDING, SITE]])
    expect(second.runner.view().items).toHaveLength(1)
  })

  it('is taken up again at the next launch through the direct transfer\'s executor when the executor of its own facilitator is gone', async () => {
    const first = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })])
    first.runner.begin(planOf([legOf(true)]))
    await first.runner.settled()

    const direct = fakeExecutor(DIRECT_TRANSFER_ID)
    const taken: Array<[PendingStep, string]> = []
    direct.adoptStep = (step, payer) => { taken.push([step, payer]) }
    const second = runnerOf([direct], { dir: first.dir, known: ['fake'] })
    second.runner.resume()
    await second.runner.settled()
    expect(taken).toEqual([[PENDING, SITE]])
    expect(second.runner.view().items).toHaveLength(1)
  })

  it('is told on the panel while it holds the address, and what Dismiss does', async () => {
    const live = new Map<string, HoldNote>([[PENDING.txid, {}]])
    const { holds, letGone } = fakeHolds(live)
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    const [item] = made.runner.view().items
    expect(item).toMatchObject({ status: 'stopped', actions: ['dismiss'], ifItStops: expect.stringContaining('may not be in a block yet') })
    expect(item?.ifItStops).toContain('may still be mined')
    expect(item?.ifItStops).toContain('may then be signed with the same number, and only one of the two is mined')
    expect(letGone).toEqual([])
    expect(made.runner.view().items).toHaveLength(1)
  })

  it('offers the words of what dismissing does as the risk to be read between the presses, and keeps the hold through a double press of Dismiss', async () => {
    const live = new Map<string, HoldNote>([[PENDING.txid, {}]])
    const { holds, letGone } = fakeHolds(live)
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    const [item] = made.runner.view().items
    const id = item?.id ?? ''
    expect(item).toMatchObject({ status: 'stopped', actions: ['dismiss'], now: 'It stopped: the network did not carry a step.' })
    expect(item?.dismissRisk).toMatch(/stops the wait for it.*no longer follow it.*may still be mined later/)
    const popover = popoverOver(made.runner)
    await popover.arm(id)
    for (let click = 0; click < 3; click++) {
      popover.advance(DISMISS_GAP_MS / 4)
      await popover.dismiss(id)
    }
    expect(letGone).toEqual([])
    expect(made.runner.view().items).toHaveLength(1)
    expect(made.file().payments).toHaveLength(1)
    popover.advance(DISMISS_GAP_MS)
    await popover.dismiss(id)
    expect(letGone).toEqual([PENDING.txid])
    expect(made.runner.view().items).toEqual([])
    popover.stop()
  })

  it('carries no risk, and is dismissed by the first press, once no hold remains on it', async () => {
    const { holds, letGone } = fakeHolds(new Map())
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    const [item] = made.runner.view().items
    expect(item?.dismissRisk).toBeUndefined()
    const popover = popoverOver(made.runner)
    await popover.dismiss(item?.id ?? '')
    expect(made.runner.view().items).toEqual([])
    expect(letGone).toEqual([])
    popover.stop()
  })

  it('lets the address go when Dismiss is pressed, logs the nonce in constant words, and removes the record', async () => {
    const live = new Map<string, HoldNote>([[PENDING.txid, {}]])
    const { holds, letGone } = fakeHolds(live)
    const logs: string[] = []
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds, logs })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    const id = made.runner.view().items[0]?.id ?? ''
    expect(made.runner.dismiss(id)).toBe(true)
    expect(letGone).toEqual([PENDING.txid])
    expect(logs).toContain('[payments] a transaction a payment sent ahead of its own was let go while no block showed it: nonce 7')
    expect(made.runner.view().items).toEqual([])
    expect(made.file().payments).toEqual([])
  })

  it('is dismissed at once when no hold remains on it, as every ended record is', async () => {
    const { holds, letGone } = fakeHolds(new Map())
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    expect(made.runner.view().items[0]?.ifItStops).not.toContain('may not be in a block yet')
    expect(made.runner.dismiss(made.runner.view().items[0]?.id ?? '')).toBe(true)
    expect(made.runner.view().items).toEqual([])
    expect(letGone).toEqual([])
  })

  it('holds nothing once the person let it go: only the memory of that stays on it, and the record is dismissed at once', async () => {
    const { holds, letGone } = fakeHolds(new Map<string, HoldNote>([[PENDING.txid, { letGo: 5 }]]))
    const made = runnerOf([fakeExecutor('fake', { start: (input) => { input.sent?.('allowance', PENDING); unavailable() } })], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await made.runner.settled()
    expect(made.runner.view().items[0]?.ifItStops).not.toContain('may not be in a block yet')
    expect(made.runner.dismiss(made.runner.view().items[0]?.id ?? '')).toBe(true)
    expect(made.runner.view().items).toEqual([])
    expect(letGone).toEqual([])
  })
})

describe('a payment stuck behind a transaction nothing is known at', () => {
  async function stuckPayment (live: Map<string, HoldNote>) {
    const { holds, letGone } = fakeHolds(live)
    const made = runnerOf([stuck()], { holds })
    const begun = made.runner.begin(planOf([legOf(true)]))
    await until(() => made.file().payments[0]?.legs[0]?.['state'] === 'broadcast')
    return { made, letGone, id: begun.ok ? begun.id : '' }
  }

  it('is worded as stuck, naming the number it cannot go on without, and offers Dismiss', async () => {
    const { made, id } = await stuckPayment(new Map([[HELD, { missing: 4 }]]))
    await until(() => made.runner.view().items[0]?.now?.includes('stuck') === true)
    expect(made.runner.view().items[0]).toMatchObject({ id, status: 'active', actions: ['dismiss'], now: expect.stringContaining('numbered 4'), ifItStops: expect.stringContaining('most likely be paid too') })
    made.runner.stop()
  })

  it('is not stuck while the ledger knows of no missing transaction, and cannot be dismissed while it runs', async () => {
    const { made, id } = await stuckPayment(new Map([[HELD, {}]]))
    expect(made.runner.view().items[0]).toMatchObject({ status: 'active', actions: [] })
    expect(made.runner.dismiss(id)).toBe(false)
    made.runner.stop()
  })

  it('does nothing for a press that comes when the payment has gone on meanwhile', async () => {
    const live = new Map<string, HoldNote>([[HELD, { missing: 4 }]])
    const { made, letGone, id } = await stuckPayment(live)
    live.set(HELD, {})
    expect(made.runner.dismiss(id)).toBe(false)
    expect(letGone).toEqual([])
    made.runner.stop()
  })
})

describe('a payment that waits for the address of an earlier one', () => {
  it('names the payment that holds the address, and says when that payment is stuck and how to stop waiting for it', async () => {
    const live = new Map<string, HoldNote>([[HELD, {}]])
    const { holds } = fakeHolds(live)
    const executor = stuck({
      start: async (input, call) => {
        if (call === 2) {
          input.waiting?.(true, HELD)
          await new Promise(() => {})
        }
      }
    })
    const made = runnerOf([executor], { holds })
    made.runner.begin(planOf([legOf(true)]))
    await until(() => made.file().payments[0]?.legs[0]?.['state'] === 'broadcast')
    made.runner.begin(planOf([legOf(true)]))
    await until(() => made.runner.view().items[1]?.now?.includes('waiting for an earlier payment') === true)
    expect(made.runner.view().items[1]?.now).toBe('Now: waiting for an earlier payment from this address, 25.00 USD to shop.eth, to go through')

    live.set(HELD, { missing: 4 })
    expect(made.runner.view().items[1]?.now).toMatch(/which is stuck.*numbered 4.*Dismiss that payment to stop waiting for it/)
    made.runner.stop()
  })
})

describe('a payment refused for its address', () => {
  it('leaves the latest record only, so retries cannot fill the list', async () => {
    const executor = fakeExecutor('fake', { start: () => { throw new AddressHeldError() } })
    const made = runnerOf([executor])
    const ids: string[] = []
    for (let at = 0; at < 4; at++) {
      const begun = made.runner.begin(planOf([legOf(true)]))
      if (begun.ok) ids.push(begun.id)
      await made.runner.settled()
    }
    expect(made.runner.view().items.map((item) => item.id)).toEqual([ids[3]])
    expect(made.file().payments.map((payment) => payment.id)).toEqual([ids[3]])
  })

  it('keeps the records of payments that differ, and of one that moved funds', async () => {
    const executor = fakeExecutor('fake', { start: () => { throw new AddressHeldError() } })
    const made = runnerOf([executor])
    made.runner.begin(planOf([legOf(true)], { amount: '25.00' }))
    await made.runner.settled()
    made.runner.begin(planOf([legOf(true)], { amount: '30.00' }))
    await made.runner.settled()
    expect(made.runner.view().items).toHaveLength(2)
  })
})

describe('the endings of a leg that sent a transaction of its own and was not begun again', () => {
  it('are logged and listed as a problem, so a report shows why the payment stopped', async () => {
    const first = runnerOf([fakeExecutor('fake', { start: (input, call) => { if (call === 2) { input.sent?.('step'); first.runner.stop(); throw new LegError('cancelled', 'the app quit') } } })])
    first.runner.begin(planOf([legOf(false), legOf(true)]))
    await first.runner.settled()

    const logs: string[] = []
    const after = fakeExecutor()
    const second = runnerOf([after], { dir: first.dir, logs })
    second.runner.resume()
    await second.runner.settled()
    expect(after.started).toEqual([])
    expect(logs).toEqual([expect.stringContaining('ended after a transaction it needs was sent')])
    expect(second.runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'interrupted' }])
  })

  it('are logged when the sheet of a later leg closed after a step went out', async () => {
    const logs: string[] = []
    const made = runnerOf([fakeExecutor('fake', { start: (input, call) => { if (call === 2) { input.sent?.('step'); throw new LegError('cancelled', 'the page left') } } })], { logs })
    made.runner.begin(planOf([legOf(false), legOf(true)]))
    await made.runner.settled()
    expect(logs).toEqual([expect.stringContaining('ended after a transaction it needs was sent')])
    expect(made.runner.problems()).toMatchObject([{ reason: 'interrupted' }])
  })
})

describe('an earlier transaction of a real executor that the quote outlived', () => {
  const KEY = `1:${ETH_ADDRESS.toLowerCase()}`

  async function stranded () {
    const r: ChannelRig = channelRig()
    r.world.from = 'DAI'
    r.world.mine = false
    const nonces = createNonceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    const dir = mkdtempSync(join(tmpdir(), 'orivon-held-steps-'))
    const over = (ledger: NonceLedger, withExecutor = executor): PaymentRunner => createPaymentRunner({
      dir,
      privateSession: false,
      executorFor: (id) => id === ROW.id ? withExecutor : undefined,
      knownExecutors: new Set([CHANNEL_EXECUTOR_ID]),
      facilitatorFor: (id) => id === ROW.id ? r.facilitator : undefined,
      rules: () => NO_RULES,
      ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
      tabIsLive: () => true,
      now: () => r.world.now,
      delay: async () => { await Promise.resolve() },
      holds: ledger,
      log: () => {}
    })
    const runner = over(nonces)
    const confirmed = await r.confirm()
    const begun = runner.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: RIG_PAYEE }], first: confirmed.prepared, unit: { symbol: 'USDC', decimals: 6 }, amount: '1500', waived: [] }))
    await runner.settled()
    return { r, runner, nonces, executor, over, dir, id: begun.ok ? begun.id : '' }
  }

  const held = async (nonces: NonceLedger): Promise<boolean> => {
    const cancel = new AbortController()
    const outcome = nonces.exclusive(KEY, async () => false, cancel.signal).catch(() => true)
    await new Promise((resolve) => setTimeout(resolve, 5))
    cancel.abort()
    return await outcome
  }

  it('holds the address after the payment ended, and Dismiss lets it go', async () => {
    const { runner, nonces, id } = await stranded()
    expect(runner.view().items[0]).toMatchObject({ status: 'stopped', ifItStops: expect.stringContaining('may not be in a block yet') })
    expect(await held(nonces)).toBe(true)
    expect(runner.dismiss(id)).toBe(true)
    expect(runner.view().items).toEqual([])
    expect(await held(nonces)).toBe(false)
  })

  it('holds the address again at the next launch, from the record alone', async () => {
    const { r, over, dir } = await stranded()
    const fresh = createNonceLedger(() => r.world.now)
    const next = over(fresh, r.executor({ nonces: fresh }))
    expect(await held(fresh)).toBe(false)
    next.resume()
    await next.settled()
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments).toHaveLength(1)
    expect(await held(fresh)).toBe(true)
  })
})

describe('a disk that refuses the record of a step before it is sent', () => {
  it('ends the payment at once with nothing sent, and the person is not asked to sign again', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const r: ChannelRig = channelRig()
    r.world.from = 'DAI'
    const dir = mkdtempSync(join(tmpdir(), 'orivon-held-steps-'))
    const signing = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => {
      const raw = await signing(transaction, payer, signal)
      chmodSync(dir, 0o500)
      return raw
    }
    const runner = createPaymentRunner({
      dir,
      privateSession: false,
      executorFor: (id) => id === ROW.id ? r.executor() : undefined,
      knownExecutors: new Set([CHANNEL_EXECUTOR_ID]),
      facilitatorFor: (id) => id === ROW.id ? r.facilitator : undefined,
      rules: () => NO_RULES,
      ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
      tabIsLive: () => true,
      now: () => r.world.now,
      delay: async () => { await Promise.resolve() },
      log: () => {}
    })
    try {
      const confirmed = await r.confirm()
      const begun = runner.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: RIG_PAYEE }], first: confirmed.prepared, unit: { symbol: 'USDC', decimals: 6 }, amount: '1500', waived: [] }))
      await runner.settled()
      expect(begun.ok && await begun.outcome).toBe('failed')
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent.map((raw) => bytesToHex(readSignedTransaction(raw)?.data ?? new Uint8Array()))).toEqual([])
  })
})
