import { describe, expect, it } from 'vitest'
import { MAX_ETH_FEE_PER_GAS } from '../fees.js'
import { encodeTransfer } from '../../../../../wallet/eth/eth-token-calls.js'
import { decodePlain } from '../../../../../wallet/plain-wire.js'
import { parseUnsignedTransaction } from '../../../../../wallet/sign-payloads/eth-transaction.js'
import { CAP, chain, FROM, GWEI, hex, moneyOver, PAYEE, PAYER, USDC, word } from './support.js'
import type { Chain } from './support.js'

const TENTH = 10n ** 17n
const ether = { kind: 'transfer', asset: 'ETH', to: PAYEE, amount: TENTH.toString() }
const usdc = { kind: 'transfer', asset: 'USDC', to: PAYEE, amount: '25000000' }
const tokenChain = (held: bigint, more: Parameters<typeof chain>[0] = {}): Chain => chain({ call: () => ({ data: word(held) }), estimateGas: () => 70_000, ...more })

interface Built { ok: boolean, operation?: string, fee?: string, words?: string, reason?: string }
const build = async (world: Chain, move: unknown, place: unknown = 5): Promise<Built> => await moneyOver(world)('build', 'ETH_0_1', move, FROM, place, [], null) as Built
const transactionOf = (built: Built): Record<string, unknown> => ((decodePlain(built.operation ?? '', 262_144) as { args: Array<Record<string, unknown>> }).args[0] as Record<string, unknown>)

describe('the transaction of a move', () => {
  it('pays Ether with a quarter more gas than the estimate, at the place given and a cap with room for the base fee to double', async () => {
    const world = chain()
    const built = await build(world, ether)
    expect(built.fee).toBe((26_250n * CAP).toString())
    expect(transactionOf(built)).toEqual({ from: PAYER, to: PAYEE, value: hex(TENTH), nonce: 5, gas: 26_250, maxFeePerGas: hex(CAP), maxPriorityFeePerGas: hex(2n * GWEI), chainId: 1 })
    expect(world.calls.find((each) => each.fn === 'estimateGas')?.args).toEqual([{ from: PAYER, to: PAYEE, value: hex(TENTH) }, 'latest'])
  })

  it('calls the pinned contract for a token, whose recipient and amount are the move\'s', async () => {
    const built = await build(tokenChain(25_000_000n), usdc)
    expect(transactionOf(built)).toMatchObject({ to: USDC, data: encodeTransfer(PAYEE, 25_000_000n), gas: 87_500 })
    expect(transactionOf(built).value).toBeUndefined()
  })

  it('is what `prepare` builds the request an Account signs from, with the same numbers', async () => {
    const world = chain()
    const built = await build(world, ether)
    const prepared = await moneyOver(world)('prepare', 'ETH_0_1', built.operation, FROM) as { ok: boolean, request?: { payload: Uint8Array } }
    expect(prepared.ok).toBe(true)
    expect(parseUnsignedTransaction((prepared.request?.payload as Uint8Array).subarray(1))).toMatchObject({ chainId: 1n, nonce: 5n, gasLimit: 26_250n, value: TENTH, maxFeePerGas: CAP })
  })

  it('signs a call with the gas its quote allowed, and refuses one above a payment step or below a plain transfer', async () => {
    const call = { kind: 'call', to: PAYEE, data: '0x095ea7b3', value: '7', gas: '150000' }
    const built = await build(chain({ estimateGas: () => 140_000 }), call)
    expect(transactionOf(built)).toMatchObject({ to: PAYEE, value: '0x7', gas: 150_000, data: Uint8Array.from([0x09, 0x5e, 0xa7, 0xb3]) })
    expect((await build(chain({ estimateGas: () => 150_001 }), call)).words).toBe('the transaction asks for more gas than a payment step needs')
    expect((await build(chain({ estimateGas: () => 20_999 }), call)).words).toBe('the transaction asks for more gas than a payment step needs')
    expect((await build(chain(), { ...call, gas: '700001' })).ok).toBe(false)
  })

  it('refuses gas a transfer has no use for', async () => {
    for (const estimate of [20_999, 150_001]) expect(await build(chain({ estimateGas: () => estimate }), ether)).toEqual({ ok: false, words: 'the payment asks for more gas than a transfer needs', reason: 'other' })
  })

  it('refuses a payee that would keep what is sent: the zero address and a token contract', async () => {
    for (const to of ['0x0000000000000000000000000000000000000000', USDC, USDC.toLowerCase()]) expect(await build(chain(), { ...ether, to })).toEqual({ ok: false, words: 'funds sent to this address could not be taken back', reason: 'other' })
    expect((await build(chain(), { ...ether, to: 'bc1qnotanaddress' })).words).toBe('the payee is not an Ethereum address')
  })

  it('refuses a network other than the move\'s, a fee above what Orivon pays and one that cannot be read', async () => {
    expect(await build(chain({ chainId: () => 11155111 }), ether)).toEqual({ ok: false, words: 'the wallet is not on the network of this payment', reason: 'other' })
    expect((await build(chain({ chainId: () => 11155111 }), { ...ether, asset: 'ETH@sepolia' })).ok).toBe(true)
    expect(await build(chain({ gasPrice: () => hex(MAX_ETH_FEE_PER_GAS) }), ether)).toEqual({ ok: false, words: 'the network asks a fee above what Orivon pays', reason: 'fee-too-high' })
    expect(await build(chain({ gasPrice: () => { throw new Error('down') } }), ether)).toEqual({ ok: false, words: 'the network fee could not be read', reason: 'fee-unreadable' })
  })

  it('refuses nothing for a network that does not answer: the call fails, so the browser takes it as not answered', async () => {
    const down = (): never => { throw new Error('down') }
    for (const dead of [{ getBalance: down }, { estimateGas: down }, { chainId: down }]) await expect(build(chain(dead), ether)).rejects.toThrow()
  })

  it('needs the amount and the fee at the cap, and for a token its amount and the coin of the fee', async () => {
    const short = 'the paying address does not hold enough for this payment and its network fee'
    const need = TENTH + 26_250n * CAP
    expect((await build(chain({ getBalance: () => hex(need) }), ether)).ok).toBe(true)
    expect(await build(chain({ getBalance: () => hex(need - 1n) }), ether)).toEqual({ ok: false, words: short, reason: 'fee-short' })
    expect(await build(tokenChain(24_999_999n), usdc)).toEqual({ ok: false, words: 'the paying address does not hold enough of what this payment pays', reason: 'input-short' })
    expect((await build(tokenChain(25_000_000n, { getBalance: () => '0x0' }), usdc)).reason).toBe('fee-short')
  })

  it('signs a step at a cap its address can pay, while that leaves a quarter of the base fee above the fee of now, and never a transfer', async () => {
    const call = { kind: 'call', to: PAYEE, data: '0x095ea7b3', value: '7', gas: '150000' }
    const over = (coin: bigint): Chain => chain({ estimateGas: () => 120_000, getBalance: () => hex(coin) })
    // A base fee of 28 gwei and a tip of 2: the whole cap is 58, and the least that leaves the room is 37.
    const gas = 150_000n
    for (const [cap, signed] of [[58n, 58n], [45n, 45n], [37n, 37n]] as const) {
      const built = await build(over(7n + gas * cap * GWEI), call)
      expect(transactionOf(built)).toMatchObject({ maxFeePerGas: hex(signed * GWEI), maxPriorityFeePerGas: hex(2n * GWEI), gas: 150_000, value: '0x7' })
      expect(built.fee).toBe((gas * signed * GWEI).toString())
    }
    expect((await build(over(7n + gas * 37n * GWEI - gas), call)).reason).toBe('fee-short')
    expect((await build(over(6n), call)).reason).toBe('fee-short')
    expect((await build(chain({ getBalance: () => hex(TENTH + 26_250n * 57n * GWEI) }), ether)).reason).toBe('fee-short')
  })

  it('refuses a move it cannot make, a payment with no place, and no amount', async () => {
    expect((await build(chain(), { kind: 'deposit', to: PAYEE, amount: '1', memo: 'x' })).words).toBe('this coin makes no payment of this kind')
    expect((await build(chain(), { ...ether, asset: 'BTC' })).ok).toBe(false)
    expect((await build(chain(), ether, null)).words).toBe('the payment has no place in line')
    for (const amount of ['0', '-1', '0x5', undefined]) expect((await build(chain(), { ...ether, amount })).words).toBe('the amount cannot be read')
  })
})

describe('what moves cost', () => {
  const cost = async (world: Chain, ...moves: unknown[]): Promise<unknown> => await moneyOver(world)('cost', 'ETH_0_1', moves, FROM)
  const answer = (shown: bigint, reserved: bigint): unknown => ({ ok: true, fee: (shown * CAP).toString(), reserve: (reserved * CAP).toString() })

  it('shows a plain transfer\'s gas and reserves what the transfer may be signed for', async () => {
    expect(await cost(chain(), ether)).toEqual(answer(21_000n, 26_250n))
    expect(await cost(chain(), { kind: 'transfer', asset: 'ETH' })).toEqual(answer(21_000n, 26_250n))
    expect(await cost(chain({ getCode: () => Uint8Array.from([1]) }), ether)).toEqual(answer(21_000n, 150_000n))
    expect(await cost(chain({ getCode: () => { throw new Error('down') } }), ether)).toEqual(answer(21_000n, 150_000n))
    expect(await cost(chain(), usdc)).toEqual(answer(70_000n, 150_000n))
  })

  it('counts each call at the gas its quote states, else at the ceiling of a step, and sums the moves', async () => {
    expect(await cost(chain(), { kind: 'call', to: PAYEE }, { kind: 'call', to: PAYEE, gas: '150000' }, usdc)).toEqual(answer(700_000n + 150_000n + 70_000n, 700_000n + 150_000n + 150_000n))
  })

  it('prices nothing it cannot sign', async () => {
    expect(await cost(chain({ chainId: () => 11155111 }), ether)).toEqual({ ok: false, words: 'the wallet is not on the network of this payment', reason: 'other' })
    expect(await cost(chain({ maxPriorityFeePerGas: () => { throw new Error('down') } }), ether)).toEqual({ ok: false, words: 'the network fee could not be read', reason: 'fee-unreadable' })
    expect(await cost(chain())).toMatchObject({ ok: false })
    await expect(cost(chain({ chainId: () => { throw new Error('down') } }), ether)).rejects.toThrow()
    expect(await cost(chain(), { kind: 'deposit' })).toMatchObject({ ok: false })
  })
})

describe('the place of a transaction', () => {
  const operation = async (world: Chain): Promise<string> => (await build(world, ether)).operation ?? ''
  const place = async (world: Chain, text: string): Promise<unknown> => await moneyOver(world)('place', 'ETH_0_1', text, FROM)

  it('is the nonce on the chain: the node\'s count next, and the number the call named', async () => {
    const world = chain({ getTransactionCount: () => 9 })
    expect(await place(world, await operation(world))).toEqual({ key: 'eip155:1', next: 9, given: 5 })
    expect(await place(world, JSON.stringify({ name: 'signTransaction', args: [{ to: PAYEE }] }))).toEqual({ key: 'eip155:1', next: 9 })
    expect(world.calls.find((each) => each.fn === 'getTransactionCount')?.args).toEqual([PAYER, 'latest'])
  })

  it('is none for a call that signs no transaction, and an error for a chain that cannot be read or another network', async () => {
    expect(await place(chain(), JSON.stringify({ name: 'signMessage', args: [] }))).toBeNull()
    await expect(place(chain({ chainId: () => { throw new Error('down') } }), await operation(chain()))).rejects.toThrow()
    // A count that cannot be read is no number: it is left out, never made up.
    await expect(place(chain({ getTransactionCount: () => { throw new Error('down') } }), await operation(chain()))).resolves.not.toHaveProperty('next')
    await expect(place(chain({ chainId: () => 11155111 }), await operation(chain()))).rejects.toThrow()
  })
})
