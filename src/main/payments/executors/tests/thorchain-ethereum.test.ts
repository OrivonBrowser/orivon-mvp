import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { BTC_DESTINATION, ETH_VAULT, ROUTER, USDC as USDC_CONTRACT, vault } from '../../../../payments/facilitators/tests/thorchain-support.js'
import { readRouterDeposit } from '../../../../wallet/eth/decoders/thorchain-router.js'
import { readSignedTransaction } from '../../../../wallet/eth/eth-signed.js'
import { decodeApprove } from '../../../../wallet/eth/thorchain-calls.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { ALLOWANCE_SENT_FAILURE, confirmedLeg, LegError, REFUSAL_GRACE_MS } from '../executor.js'
import { createNonceLedger } from '../nonce-ledger.js'
import type { NonceLedger } from '../nonce-ledger.js'
import { PortError } from '../ports.js'
import type { ThorchainState } from '../thorchain-state.js'
import { ask, ETH_ADDRESS, PAYEE, receiptOf, rig } from './rig.js'
import { HOLD_STEP_MARGIN_MS } from '../ethereum-holds.js'
import { SHEET_DEADLINE_MS } from '../thorchain-ethereum.js'
import { createThorchainExecutor } from '../thorchain.js'
import { NOW, routerReceipt, takenLog, thorRig } from './thorchain-rig.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const SATS = 50_000n

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'))

describe('an Ether deposit to THORChain', () => {
  it('signs one transaction: the router, the vault, the amount as value, the memo this build wrote, a short expiry', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent).toHaveLength(0)
    expect(state).toMatchObject({ executor: 'thorchain', phase: 'signed', network: 'ethereum', chainId: 1, from: ETH_ADDRESS, nonce: 5, swap: { stage: 'deposit', source: 'ETH', refundTo: [ETH_ADDRESS], payout: { chain: 'BTC', kind: 'bitcoin', destination: BTC_DESTINATION, minimum: leg.prepared.output.toString() } } })
    const signed = readSignedTransaction(bytes(state.signedHex))
    expect(signed).toMatchObject({ to: ROUTER.toLowerCase(), value: leg.prepared.input, chainId: 1, nonce: 5 })
    const call = readSignedTransaction(bytes(state.signedHex))?.data
    const read = call === undefined ? null : readRouterDeposit(call)
    expect(read).toMatchObject({ vault: ETH_VAULT, asset: null, amount: leg.prepared.input, memo: `=:BTC.BTC:${BTC_DESTINATION}:${leg.prepared.output.toString()}` })
    expect(Number(read?.expiration)).toBeGreaterThan(NOW / 1000)
    expect(Number(read?.expiration)).toBeLessThanOrEqual(NOW / 1000 + 600)
  })

  it('refuses a router that is not the one pinned for the chain, however the node names it', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    r.node.vaults = [vault('BTC'), vault('ETH', { router: '0x5555555555555555555555555555555555555555' })]
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
    r.node.vaults = [vault('BTC'), vault('ETH')]
    const stray = confirmedLeg({ leg: leg.leg, prepared: { ...leg.prepared, target: '0x5555555555555555555555555555555555555555' }, destination: leg.destination, payer: leg.payer })
    expect((await refusal(r.executor().start(stray, r.signal))).reason).toMatch(/router/)
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses when the wallet signs another amount, another contract, or another memo than the one asked', async () => {
    const tampers = [
      (t: Parameters<ReturnType<typeof thorRig>['eth']['world']['tamper']>[0]) => ({ ...t, value: '0x1' }),
      (t: Parameters<ReturnType<typeof thorRig>['eth']['world']['tamper']>[0]) => ({ ...t, to: '0x5555555555555555555555555555555555555555' }),
      (t: Parameters<ReturnType<typeof thorRig>['eth']['world']['tamper']>[0]) => ({ ...t, data: Uint8Array.from([...(t.data ?? new Uint8Array())].map((byte, at) => at === 200 ? byte ^ 1 : byte)) })
    ]
    for (const tamper of tampers) {
      const r = thorRig()
      const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
      r.eth.world.tamper = tamper
      expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
      expect(r.eth.world.sent).toHaveLength(0)
    }
  })

  it('refuses a payer that cannot cover the amount and the gas, and a network the wallet is not on', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    r.eth.world.coin = leg.prepared.input
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/does not hold enough/)
    r.eth.world.coin = 10n ** 18n
    r.eth.world.chain = 5
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/network/)
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses while no mainnet receipt can be proven', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    r.settings.receiptsProvable = false
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/light client/)
  })

  it('is deposited only when the receipt shows the router took it: status 1 and its own Deposit log for this vault and amount', async () => {
    const cases: [string, (state: ThorchainState) => ReturnType<typeof routerReceipt>, boolean][] = [
      ['the router logged it', (s) => routerReceipt(s.txid, [takenLog(ROUTER, { vault: ETH_VAULT, amount: BigInt(s.swap.deposit?.amount ?? '0') })]), true],
      ['no Deposit log', (s) => routerReceipt(s.txid, []), false],
      ['a log of another contract', (s) => routerReceipt(s.txid, [takenLog('0x5555555555555555555555555555555555555555', { vault: ETH_VAULT, amount: BigInt(s.swap.deposit?.amount ?? '0') })]), false],
      ['another vault', (s) => routerReceipt(s.txid, [takenLog(ROUTER, { vault: '0x6666666666666666666666666666666666666666', amount: BigInt(s.swap.deposit?.amount ?? '0') })]), false],
      ['another amount', (s) => routerReceipt(s.txid, [takenLog(ROUTER, { vault: ETH_VAULT, amount: 1n })]), false],
      ['another asset', (s) => routerReceipt(s.txid, [takenLog(ROUTER, { vault: ETH_VAULT, asset: USDC_CONTRACT, amount: BigInt(s.swap.deposit?.amount ?? '0') })]), false],
      ['mined and reverted', (s) => routerReceipt(s.txid, [takenLog(ROUTER, { vault: ETH_VAULT, amount: BigInt(s.swap.deposit?.amount ?? '0') })], 0), false]
    ]
    for (const [, receipt, taken] of cases) {
      const r = thorRig()
      const executor = r.executor()
      const state = await executor.start(await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
      r.eth.world.receipts.set(state.txid, { receipt: receipt(state), verified: true })
      const next = await executor.advance(state, r.signal)
      expect(taken ? { phase: next.phase, stage: (next as ThorchainState).swap.stage } : { phase: next.phase }).toEqual(taken ? { phase: 'confirming', stage: 'swapping' } : { phase: 'failed' })
      expect(next.delivered).toBeUndefined()
    }
  })

  it('does not call a deposit taken on a receipt the light client did not check', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    r.eth.world.receipts.set(state.txid, { receipt: routerReceipt(state.txid, [takenLog(ROUTER, { vault: ETH_VAULT, amount: BigInt(state.swap.deposit?.amount ?? '0') })]), verified: false })
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'broadcast' })
  })

  it('signs once and sends the same bytes after a restart', async () => {
    const r = thorRig()
    const state = await r.executor().start(await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal)
    const stored = JSON.parse(JSON.stringify(state)) as ThorchainState
    const resumed = r.executor()
    resumed.adopt(stored)
    await resumed.advance(stored, r.signal)
    expect(r.eth.world.signs).toBe(1)
    expect(bytesToHex(r.eth.world.sent[0] ?? new Uint8Array())).toBe(state.signedHex)
  })
})

describe('a USDC deposit to THORChain', () => {
  it('signs the exact allowance first and the deposit after it, on the next nonce', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    const state = await r.executor().start(leg, r.signal) as ThorchainState
    expect(r.eth.world.signs).toBe(2)
    expect(state).toMatchObject({ nonce: 6, swap: { stage: 'deposit', deposit: { vault: ETH_VAULT, asset: USDC_CONTRACT, amount: leg.prepared.input.toString(), router: ROUTER }, approval: { nonce: 5 } } })
    const approval = readSignedTransaction(bytes(state.swap.approval?.signedHex ?? ''))
    expect(approval).toMatchObject({ to: USDC_CONTRACT.toLowerCase(), value: 0n, nonce: 5 })
    expect(decodeApprove(approval?.data ?? new Uint8Array())).toEqual({ spender: ROUTER.toLowerCase(), amount: leg.prepared.input })
    const deposit = readSignedTransaction(bytes(state.signedHex))
    expect(deposit).toMatchObject({ to: ROUTER.toLowerCase(), value: 0n, nonce: 6 })
    expect(readRouterDeposit(deposit?.data ?? new Uint8Array())).toMatchObject({ asset: USDC_CONTRACT, amount: leg.prepared.input })
  })

  it('refuses a payer that holds less USDC than it deposits', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    r.eth.world.token = 1n
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/does not hold enough/)
    expect(r.eth.world.signs).toBe(0)
  })

  it('refuses when the wallet signs an allowance larger than the amount deposited', async () => {
    const r = thorRig()
    const leg = await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION)
    r.eth.world.tamper = (t) => t.to.toLowerCase() === USDC_CONTRACT.toLowerCase() ? { ...t, data: Uint8Array.from([...(t.data ?? new Uint8Array())].map((byte, at) => at === 35 ? 0xff : byte)) } : t
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
  })

  it('sends the allowance before the deposit, and the deposit only once the allowance is known', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    const next = await executor.advance(state, r.signal)
    expect(next.phase).toBe('broadcast')
    expect(r.eth.world.sent.map(bytesToHex)).toEqual([state.swap.approval?.signedHex, state.signedHex])
    // A restart after the allowance went out: the network refuses the same bytes as known, and the deposit is still sent.
    const again = thorRig()
    const second = await again.executor().start(await again.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), again.signal) as ThorchainState
    again.eth.world.sendError = new PortError('rejected')
    again.eth.world.known.add(second.swap.approval?.txid ?? '')
    again.eth.world.known.add(second.txid)
    expect((await again.executor().advance(second, again.signal)).phase).toBe('broadcast')
    expect(again.eth.world.signs).toBe(2)
  })

  it('waits while the allowance is refused and unknown, and calls the leg failed once the grace has passed', async () => {
    const r = thorRig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    // The deposit's own expiry ends a leg left signed this long first; it is put far off here to reach the allowance's wait.
    const state: ThorchainState = { ...started, swap: { ...started.swap, deposit: { ...started.swap.deposit as NonNullable<ThorchainState['swap']['deposit']>, expiration: String(Math.floor(NOW / 1000) + 86_400) } } }
    r.eth.world.sendError = new PortError('rejected')
    // Steps as the runner takes them, each from the state the one before returned: a refusal sends nothing, so waiting on it leaves no stamp and the grace runs from signing.
    let held: ThorchainState = state
    for (const at of [5_000, 120_000, REFUSAL_GRACE_MS]) {
      r.clock.now = NOW + at
      held = await executor.advance(held, r.signal) as ThorchainState
      expect(held).toMatchObject({ phase: 'signed' })
      expect(held.broadcastAt).toBeUndefined()
    }
    r.clock.now += 1
    expect(await executor.advance(held, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/allowance/) })
  })

  it('never calls the allowance dropped once the deposit has gone out, whatever the node says of the allowance', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    const sent = await executor.advance(state, r.signal) as ThorchainState
    expect(sent.phase).toBe('broadcast')
    r.eth.world.known.add(state.txid)
    r.eth.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(sent, r.signal)).toMatchObject({ phase: 'broadcast', txid: state.txid })
  })
})

describe('a deposit met by an executor started after it was signed', () => {
  async function relaunched () {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const state = await r.executor(nonces).start(await r.confirm({ from: ETH, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    r.clock.now = NOW + 3 * REFUSAL_GRACE_MS
    return { r, state, nonces, launched: r.clock.now, executor: r.executor(nonces) }
  }

  it('waits a grace from the launch, past its expiry, before it ends the deposit as never sent, whatever stamp the file holds', async () => {
    const { r, state, launched, executor } = await relaunched()
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.clock.now = launched + REFUSAL_GRACE_MS
    expect(await executor.advance(state, r.signal)).toEqual(state)
    r.clock.now += 1
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/expired/) })
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('does not abandon the deposit inside that grace, and does after it', async () => {
    const { r, state, launched, executor } = await relaunched()
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.clock.now = launched + REFUSAL_GRACE_MS + 1
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/before it was sent/) })
  })
})

describe('a deposit and the time it is valid', () => {
  const request = { from: ETH, to: BITCOIN_ASSET, amount: SATS }

  it('is refused at the start when the quote leaves less than two sheets of time', async () => {
    const r = thorRig()
    const leg = await r.confirm(request, BTC_DESTINATION)
    r.node.shape = (quote) => ({ ...quote, expiresAt: NOW + 2 * SHEET_DEADLINE_MS - 1 })
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/lapses before the signatures/)
    expect(r.eth.world.signs).toBe(0)
  })

  it('is not kept when the quote lapsed while the person signed', async () => {
    const r = thorRig()
    const leg = await r.confirm(request, BTC_DESTINATION)
    r.node.shape = (quote) => ({ ...quote, expiresAt: NOW + 2 * SHEET_DEADLINE_MS + 1_000 })
    const sign = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (...call) => { r.clock.now = NOW + 3 * SHEET_DEADLINE_MS; return await sign(...call) }
    expect((await refusal(r.executor().start(leg, r.signal))).reason).toMatch(/lapsed while/)
  })

  it('is never sent after its expiry unless the network already knows it', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    expect(state.swap.deposit?.expiration).toBeDefined()
    r.clock.now = NOW + 11 * 60_000
    r.eth.world.known.clear()
    const failed = await executor.advance(state, r.signal)
    expect(failed).toMatchObject({ phase: 'failed', failure: expect.stringMatching(/expired/) })
    expect(r.eth.world.sent).toHaveLength(0)
    r.eth.world.known.add(state.txid)
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
  })

  it('waits when the network cannot be asked whether it knows a late deposit', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(request, BTC_DESTINATION), r.signal) as ThorchainState
    r.clock.now = NOW + 11 * 60_000
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.eth.world.sent).toHaveLength(0)
  })
})

describe('a deposit given up when the site stops accepting the payment', () => {
  const request = { from: USDC, to: BITCOIN_ASSET, amount: SATS }

  async function held () {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const executor = r.executor(nonces)
    const state = await executor.start(await r.confirm(request, BTC_DESTINATION), r.signal) as ThorchainState
    return { r, executor, state, nonces }
  }

  it('is failed with nothing sent when the network knows neither the deposit nor the allowance, and both nonces go back', async () => {
    const { r, executor, state, nonces } = await held()
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', txid: state.txid, swap: state.swap })
    expect(gone?.failure).toMatch(/before it was sent/)
    expect(r.eth.world.sent).toHaveLength(0)
    expect(await nonces.exclusive('1:' + ETH_ADDRESS.toLowerCase(), async (floor) => floor)).toBe(state.swap.approval?.nonce)
  })

  it('keeps the nonce of an allowance the network already holds, so the next payment does not take it', async () => {
    const { r, executor, state, nonces } = await held()
    r.eth.world.known.add(state.swap.approval?.txid ?? '')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone?.phase).toBe('failed')
    expect(gone?.failure).toBe(ALLOWANCE_SENT_FAILURE)
    // The allowance holds the address until a block shows it (`thorchain-allowance-hold.test.ts`); then the next payment takes the nonce after it, not the allowance's own.
    r.eth.world.count = (state.swap.approval?.nonce ?? 0) + 1
    expect(await nonces.exclusive('1:' + ETH_ADDRESS.toLowerCase(), async (floor) => floor)).toBe(state.nonce)
  })

  it('is left as it is when the network holds the deposit, and waits inside the grace and when the network cannot say', async () => {
    const { r, executor, state } = await held()
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.clock.now += 1
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.eth.port.isKnown = async (txid) => txid === state.txid
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    r.eth.port.isKnown = async (txid) => { if (txid === state.swap.approval?.txid) throw new PortError('unavailable'); return false }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
  })
})

describe('the nonces of an address', () => {
  it('are shared with a direct transfer held unmined: the deposit takes the next one', async () => {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const plain = rig()
    const direct = createDirectTransferExecutor({ now: () => NOW, monotonic: () => NOW, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => r.ports, nonces })
    const held = await direct.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), r.signal)
    expect(held.nonce).toBe(5)
    const begun = r.executor(nonces).start(await r.confirm(request(), BTC_DESTINATION), r.signal)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(r.eth.world.signs).toBe(1)
    r.eth.world.count = 6
    r.eth.world.receipts.set(held.txid, { receipt: receiptOf(held.txid, 1), verified: true })
    await direct.advance(held, r.signal)
    expect((await begun).nonce).toBe(6)
  })

  it('are never signed below the ledger\'s floor: a deposit signs after a direct transfer in a block when the network still shows the count before it', async () => {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const plain = rig()
    const direct = createDirectTransferExecutor({ now: () => NOW, monotonic: () => NOW, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => r.ports, nonces })
    const held = await direct.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), r.signal)
    const begun = r.executor(nonces).start(await r.confirm(request(), BTC_DESTINATION), r.signal)
    await new Promise((resolve) => setTimeout(resolve, 30))
    r.eth.world.receipts.set(held.txid, { receipt: receiptOf(held.txid, 1), verified: true })
    await direct.advance(held, r.signal)
    expect(r.eth.world.count).toBe(held.nonce)
    expect((await begun).nonce).toBe((held.nonce ?? 0) + 1)
  })

  it('go back to the ledger when the allowance is dropped, so the next leg reuses the first', async () => {
    const r = thorRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    r.eth.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 5_000
    const waiting = await executor.advance(state, r.signal)
    expect(waiting.phase).toBe('signed')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.advance(waiting, r.signal)
    expect(gone.phase).toBe('failed')
    r.eth.world.sendError = null
    const next = await executor.start(await r.confirm({ from: USDC, to: BITCOIN_ASSET, amount: SATS }, BTC_DESTINATION), r.signal) as ThorchainState
    expect(next.swap.approval?.nonce).toBe(state.swap.approval?.nonce)
  })
})

describe('the hold of a deposit that a step could not settle', () => {
  const KEY = `1:${ETH_ADDRESS.toLowerCase()}`
  const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
  /** Whether the ledger would make a payment from the rig's address wait: asked, and cancelled once it had no answer. */
  async function isHeld (nonces: NonceLedger): Promise<boolean> {
    const cancel = new AbortController()
    const outcome = nonces.exclusive(KEY, async () => false, cancel.signal).catch(() => true)
    await later(5)
    cancel.abort()
    return await outcome
  }

  async function open () {
    const r = thorRig()
    const nonces = createNonceLedger(() => r.clock.now)
    const broken = { ports: false }
    const executor = createThorchainExecutor({ now: () => r.clock.now, monotonic: () => r.clock.now - r.clock.skew, receiptsProvable: () => true, portsFor: () => { if (broken.ports) throw new Error('the ports are gone'); return r.ports }, nonces })
    const state = await executor.start(await r.confirm(request(), BTC_DESTINATION), r.signal) as ThorchainState
    return { r, nonces, executor, state, broken }
  }

  it('is given again after a step that throws, so the leg keeps the address a grace and a margin past that step', async () => {
    const { r, nonces, executor, state, broken } = await open()
    broken.ports = true
    r.clock.now = NOW + 15 * 60_000
    expect(await executor.advance(state, r.signal)).toEqual(state)
    // Without the new hold the first one, a grace and a margin past the validity, would have run out by now.
    r.clock.now = NOW + 25 * 60_000
    expect(await isHeld(nonces)).toBe(true)
    r.clock.now = NOW + 15 * 60_000 + REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS
    expect(await isHeld(nonces)).toBe(false)
  })

  it('is given again by an abandon that cannot say whether the network has the bytes', async () => {
    const { r, nonces, executor, state } = await open()
    const tried = { ...state, broadcastAt: NOW + 14 * 60_000 }
    r.clock.now = NOW + 15 * 60_000
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now = NOW + 25 * 60_000
    expect(await isHeld(nonces)).toBe(true)
    r.clock.now = NOW + 15 * 60_000 + REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS
    expect(await isHeld(nonces)).toBe(false)
  })
})

function request () {
  return { from: ETH, to: BITCOIN_ASSET, amount: SATS }
}
