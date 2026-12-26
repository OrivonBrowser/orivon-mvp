import { encodeApprove, encodeDepositWithExpiry, encodeTransfer, encodePermit2 } from '../../../test/support/recorded-coin-bytes.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { readDeposit, readSteps } from '../facilitator-steps.js'
import type { DepositBounds, StepBounds } from '../facilitator-steps.js'
import { PERMIT2 } from '../../trust/payment-pins.js'
import { HOLDING_SELECTORS } from '../../trust/claimed-calls.js'

const ROUTER = '0x1111111254EEB25477B68fb85Ed929f73A960582'
const OTHER = '0x2222222222222222222222222222222222222222'
const ATTACKER = '0x3333333333333333333333333333333333333333'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
const ONE_ETH = 10n ** 18n

const inEther: StepBounds = { from: { code: 'ETH_0_1', asset: 'ETH' }, input: ONE_ETH, contracts: [ROUTER, USDC], signs: 1, until: 1_800_000_000_000 }
const inToken: StepBounds = { from: { code: 'ETH_0_1', asset: 'USDC' }, input: 100_000_000n, contracts: [ROUTER, USDC], signs: 2, until: 1_800_000_000_000 }

const sign = (to: string, value: bigint, data: Uint8Array = new Uint8Array(), overrides: Record<string, unknown> = {}) =>
  ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: value.toString(), data: `0x${bytesToHex(data)}`, ...overrides } })

const reason = (steps: unknown, bounds: StepBounds): string => { const read = readSteps(steps, bounds); return read.ok ? 'ok' : read.reason }

describe('the steps a facilitator may ask the Account to sign', () => {
  it('accepts a call to a contract the quote named that moves at most what the leg takes in, then a wait for the payout', () => {
    const read = readSteps([sign(ROUTER, ONE_ETH, new Uint8Array([1, 2, 3])), { kind: 'wait' }], inEther)
    expect(read).toMatchObject({ ok: true, waits: true })
    if (!read.ok) return
    expect(read.steps).toHaveLength(1)
    expect(read.steps[0]?.to).toBe(ROUTER)
    expect(read.steps[0]?.value).toBe(ONE_ETH)
  })

  it('accepts an approval of the token that goes in to a named spender for at most the leg\'s input, before the call', () => {
    const read = readSteps([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(ROUTER, 0n, new Uint8Array([9]))], inToken)
    expect(read.ok).toBe(true)
  })

  it('refuses the approval a hostile facilitator would ask after naming the token and its router: an unlimited one, one to a stranger, one to the token itself', () => {
    expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 2n ** 256n - 1n)), sign(ROUTER, 0n)], inToken)).toBe('approval-too-high')
    expect(reason([sign(USDC, 0n, encodeApprove(ATTACKER, 100n)), sign(ROUTER, 0n)], inToken)).toBe('approval-spender')
    expect(reason([sign(USDC, 0n, encodeApprove(USDC, 100n)), sign(ROUTER, 0n)], inToken)).toBe('approval-spender')
  })

  it('refuses any other call on a pinned token: a transfer of the token that goes in, an approval of a token that comes out, a call on the coin\'s leg', () => {
    expect(reason([sign(USDC, 0n, encodeTransfer(ATTACKER, 1n)), sign(ROUTER, 0n)], inToken)).toBe('token-call')
    expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 1n))], { ...inEther, signs: 1 })).toBe('token-call')
    expect(reason([sign(USDT, 0n, encodeApprove(ROUTER, 1n))], { ...inEther, contracts: [ROUTER, USDT] })).toBe('token-call')
  })

  it('refuses a contract the quote did not name, a zero address and an address that is not one', () => {
    expect(reason([sign(ATTACKER, 1n)], inEther)).toBe('foreign-contract')
    expect(reason([sign('0x0000000000000000000000000000000000000000', 1n)], inEther)).toBe('foreign-contract')
    expect(reason([sign('router.eth', 1n)], inEther)).toBe('foreign-contract')
  })

  it('refuses more value than the leg takes in, and any value when a token goes in', () => {
    expect(reason([sign(ROUTER, ONE_ETH + 1n)], inEther)).toBe('value-too-high')
    expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 1n)), sign(ROUTER, 1n)], inToken)).toBe('value-too-high')
  })

  it('refuses coin on any request but the last, which is the only one the runner holds unsent', () => {
    const two = { ...inEther, contracts: [ROUTER, OTHER], signs: 2 }
    expect(reason([sign(OTHER, ONE_ETH / 2n), sign(ROUTER, ONE_ETH / 2n)], two)).toBe('early-value')
    expect(reason([sign(OTHER, 1n), sign(ROUTER, 0n)], two)).toBe('early-value')
    expect(reason([sign(OTHER, 0n), sign(ROUTER, ONE_ETH)], two)).toBe('ok')
    expect(reason([sign(ROUTER, ONE_ETH)], inEther)).toBe('ok')
    expect(reason([sign(OTHER, 0n), sign(OTHER, 0n), sign(ROUTER, 1n), { kind: 'wait' }], { ...inEther, contracts: [ROUTER, OTHER], signs: 3 })).toBe('ok')
  })

  describe('on a leg a token goes in, every request but the last', () => {
    const named: StepBounds = { ...inToken, contracts: [ROUTER, USDC, OTHER, USDT] }
    const transferFrom = (from: string, to: string, amount: bigint): Uint8Array => Uint8Array.from(Buffer.from(`23b872dd${from.slice(2).padStart(64, '0')}${to.slice(2).padStart(64, '0')}${amount.toString(16).padStart(64, '0')}`, 'hex'))

    it('is the approval of the token that goes in, for at most the input, and the last request is any call on a named contract', () => {
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(ROUTER, 0n, new Uint8Array([9]))], named)).toBe('ok')
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 0n)), sign(USDC, 0n, encodeApprove(ROUTER, 5n)), sign(ROUTER, 0n, new Uint8Array([9]))], { ...named, signs: 3 })).toBe('ok')
      expect(reason([sign(ROUTER, 0n, new Uint8Array([9]))], { ...named, signs: 1 })).toBe('ok')
    })

    it('is refused when it is a call on a named contract that may pull the token with an allowance it already holds, whatever its calldata', () => {
      expect(reason([sign(ROUTER, 0n, new Uint8Array([9])), sign(ROUTER, 0n, new Uint8Array([9]))], named)).toBe('early-call')
      expect(reason([sign(OTHER, 0n), sign(ROUTER, 0n)], named)).toBe('early-call')
      expect(reason([sign(ROUTER, 0n, encodeDepositWithExpiry(ROUTER, USDC, 100n, '=:ETH.ETH:0xabc', 99n)), sign(ROUTER, 0n)], named)).toBe('early-call')
    })

    it('is refused when it is a transferFrom, on the token or on a named contract', () => {
      expect(reason([sign(USDC, 0n, transferFrom(OTHER, ATTACKER, 1n)), sign(ROUTER, 0n)], named)).toBe('token-call')
      expect(reason([sign(OTHER, 0n, transferFrom(OTHER, ATTACKER, 1n)), sign(ROUTER, 0n)], named)).toBe('token-call')
    })

    it('is refused when it is an approval of another token, or above what the leg takes in', () => {
      expect(reason([sign(USDT, 0n, encodeApprove(ROUTER, 1n)), sign(ROUTER, 0n)], named)).toBe('token-call')
      expect(reason([sign(OTHER, 0n, encodeApprove(ROUTER, 1n)), sign(ROUTER, 0n)], named)).toBe('token-call')
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_001n)), sign(ROUTER, 0n)], named)).toBe('approval-too-high')
    })

    it('is refused when two approvals name two spenders, the last request being one of them as well', () => {
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 1n)), sign(USDC, 0n, encodeApprove(OTHER, 1n)), sign(ROUTER, 0n)], { ...named, signs: 3 })).toBe('approval-spenders')
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(USDC, 0n, encodeApprove(OTHER, 100_000_000n))], named)).toBe('approval-spenders')
      expect(reason([sign(USDC, 0n, encodeApprove(OTHER, 100_000_000n)), sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n))], named)).toBe('approval-spenders')
    })

    it('is accepted when an approval is reset to zero and set for the same spender', () => {
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 0n)), sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(ROUTER, 0n, new Uint8Array([9]))], { ...named, signs: 3 })).toBe('ok')
    })

    it('is refused a second approval above zero for the same spender: what it drew could be drawn again', () => {
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n))], named)).toBe('approval-again')
      expect(reason([sign(USDC, 0n, encodeApprove(ROUTER, 100_000_000n)), sign(USDC, 0n, encodeApprove(ROUTER, 1n)), sign(ROUTER, 0n, new Uint8Array([9]))], { ...named, signs: 3 })).toBe('approval-again')
    })

    it('is not held to this on a leg the coin goes in, where a request before the last moves no coin', () => {
      const two = { ...inEther, contracts: [ROUTER, OTHER], signs: 2 }
      expect(reason([sign(OTHER, 0n, new Uint8Array([9])), sign(ROUTER, ONE_ETH)], two)).toBe('ok')
    })
  })

  it('refuses a request that is not a decimal value, calldata that is not hex or is too long', () => {
    expect(reason([sign(ROUTER, 0n, new Uint8Array(), { value: '0x10' })], inEther)).toBe('bad-value')
    expect(reason([sign(ROUTER, 0n, new Uint8Array(), { value: '-1' })], inEther)).toBe('bad-value')
    expect(reason([sign(ROUTER, 0n, new Uint8Array(), { data: 'zz' })], inEther)).toBe('bad-data')
    expect(reason([sign(ROUTER, 0n, new Uint8Array(4097))], inEther)).toBe('bad-data')
  })

  it('refuses a signature that is not a transaction on the chain of the coin that goes in', () => {
    expect(reason([{ kind: 'sign', standard: 'ETH_0_1', typedData: {} }], inEther)).toBe('not-a-transaction')
    expect(reason([{ kind: 'sign', standard: 'ETH_0_1', request: { message: 'hello' } }], inEther)).toBe('wrong-chain')
    expect(reason([sign(ROUTER, 0n, new Uint8Array(), { chainId: 10 })], inEther)).toBe('wrong-chain')
    expect(reason([{ ...sign(ROUTER, 0n), standard: 'BTC_0_1' }], inEther)).toBe('not-a-transaction')
    expect(reason([sign(ROUTER, 0n)], { ...inEther, from: { code: 'BTC_0_1', asset: 'BTC' } })).toBe('not-a-transaction')
  })

  it('holds the number of signatures to what the quote said, and a wait to the end', () => {
    expect(reason([sign(ROUTER, 0n), sign(ROUTER, 0n)], inEther)).toBe('count')
    expect(reason([], inEther)).toBe('not-steps')
    expect(reason('steps', inEther)).toBe('not-steps')
    expect(reason([{ kind: 'wait' }, sign(ROUTER, 0n)], inEther)).toBe('wait-position')
    expect(reason([sign(ROUTER, 0n), { kind: 'wait' }, { kind: 'wait' }], inEther)).toBe('wait-position')
    expect(reason([{ kind: 'sign', request: undefined }], inEther)).toBe('not-a-transaction')
  })

  it('does not take a deposit-style call on the router for a token call', () => {
    expect(reason([sign(ROUTER, ONE_ETH, encodeDepositWithExpiry(ROUTER, null, ONE_ETH, '=:ETH.ETH:0xabc', 99n))], inEther)).toBe('ok')
  })

  it('refuses any call on Permit2 for a coin, and any call that hands out a right over a holding on a contract the browser does not pin', () => {
    const withPermit2: StepBounds = { ...inEther, contracts: [ROUTER, PERMIT2, OTHER] }
    const selector = (hex: string, tail = 64): Uint8Array => Uint8Array.from(Buffer.from(hex + '00'.repeat(tail), 'hex'))
    expect(reason([sign(PERMIT2, 0n, selector('87517c45', 4 * 32))], withPermit2)).toBe('token-call')
    expect(reason([sign(PERMIT2, 0n, new Uint8Array([1]))], withPermit2)).toBe('token-call')
    expect(reason([sign(PERMIT2, 0n, encodePermit2(USDC, ROUTER, 1n, 1n)), sign(ROUTER, ONE_ETH)], { ...withPermit2, signs: 2 })).toBe('token-call')
    for (const hex of ['095ea7b3', '39509351', 'a22cb465', 'a9059cbb', '23b872dd', 'd505accf', '87517c45']) expect(reason([sign(OTHER, 0n, selector(hex))], withPermit2)).toBe('token-call')
  })

  describe('a token allowed through Permit2', () => {
    const named: StepBounds = { ...inToken, contracts: [ROUTER, USDC, PERMIT2, OTHER, USDT], signs: 3 }
    const SECONDS = BigInt(named.until / 1000)
    const toPermit2 = sign(USDC, 0n, encodeApprove(PERMIT2, 100_000_000n))
    const grant = (token = USDC, spender = ROUTER, amount = 100_000_000n, until = SECONDS) => sign(PERMIT2, 0n, encodePermit2(token, spender, amount, until))
    const swap = sign(ROUTER, 0n, new Uint8Array([9]))

    it('is approved to Permit2, granted to a named spender until the quote ends at the latest, then spent', () => {
      expect(reason([toPermit2, grant(), swap], named)).toBe('ok')
      expect(reason([grant(), swap], { ...named, signs: 2 })).toBe('ok')
      expect(reason([sign(USDC, 0n, encodeApprove(PERMIT2, 0n)), toPermit2, grant(), swap], { ...named, signs: 4 })).toBe('ok')
    })

    it('is refused a grant of another token, above what the leg takes in, or to a spender the quote did not name or that is a token or Permit2', () => {
      expect(reason([toPermit2, grant(USDT), swap], named)).toBe('token-call')
      expect(reason([toPermit2, grant(USDC, ROUTER, 100_000_001n), swap], named)).toBe('approval-too-high')
      for (const spender of [ATTACKER, USDC, USDT, PERMIT2]) expect(reason([toPermit2, grant(USDC, spender), swap], named), spender).toBe('approval-spender')
    })

    it('is refused a grant with no end, or one that ends after the quote', () => {
      expect(reason([toPermit2, grant(USDC, ROUTER, 1n, 2n ** 48n - 1n), swap], named)).toBe('approval-until')
      expect(reason([toPermit2, grant(USDC, ROUTER, 1n, SECONDS + 1n), swap], named)).toBe('approval-until')
    })

    it('is refused a second spender of either kind of approval', () => {
      expect(reason([grant(), grant(USDC, OTHER), swap], named)).toBe('approval-spenders')
      expect(reason([toPermit2, sign(USDC, 0n, encodeApprove(ROUTER, 1n)), swap], named)).toBe('approval-spenders')
    })

    it('is refused a Permit2 approval beside a token approval of another spender, in either order, the last request included: each spender could pull the whole input', () => {
      const toRouter = sign(USDC, 0n, encodeApprove(OTHER, 100_000_000n))
      expect(reason([toRouter, grant(), swap], named)).toBe('approval-spenders')
      expect(reason([grant(), toRouter, swap], named)).toBe('approval-spenders')
      expect(reason([grant(), toRouter], { ...named, signs: 2 })).toBe('approval-spenders')
    })

    it('is refused Permit2 as the last step, and Permit2 as a spender with no grant after it', () => {
      expect(reason([toPermit2, grant()], { ...named, signs: 2 })).toBe('token-call')
      expect(reason([toPermit2, swap], { ...named, signs: 2 })).toBe('permit2-alone')
      expect(reason([swap], { ...named, signs: 1 })).toBe('ok')
      expect(reason([toPermit2], { ...named, signs: 1 })).toBe('permit2-alone')
      expect(reason([grant(), toPermit2, swap], named)).toBe('permit2-alone')
    })

    it('is refused a call on Permit2 that is not exactly its approve, and a contract the quote did not name', () => {
      const exact = encodePermit2(USDC, ROUTER, 1n, SECONDS)
      const dirty = Uint8Array.from(exact)
      dirty[4 + 3 * 32 + 1] = 1
      for (const data of [Uint8Array.from([...exact, 0]), exact.subarray(0, exact.length - 1), dirty, encodeApprove(ROUTER, 1n)]) {
        expect(reason([sign(PERMIT2, 0n, data), swap], { ...named, signs: 2 })).toBe('token-call')
      }
      expect(reason([toPermit2, grant(), swap], { ...named, contracts: [ROUTER, USDC] })).toBe('approval-spender')
      expect(reason([grant(), swap], { ...named, contracts: [ROUTER, USDC], signs: 2 })).toBe('foreign-contract')
    })
  })
})

describe('the deposit of a leg paid in Bitcoin', () => {
  const bounds: DepositBounds = { input: 100_000n, memoBytes: 20, feeRate: 5, now: 1_800_000_000_000 }
  const deposit = (over: Record<string, unknown> = {}) => ({ kind: 'deposit', standard: 'BTC_0_1', to: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', amount: '100000', memo: '=:ETH.ETH:0xabc', ...over })
  const why = (steps: unknown, over: Partial<DepositBounds> = {}): string => { const read = readDeposit(steps, { ...bounds, ...over }); return read.ok ? 'ok' : read.reason }

  it('is one payment of exactly what the leg takes in, then at most a wait, at the higher of the two fee rates', () => {
    expect(readDeposit([deposit({ feeRate: 9, sendBy: bounds.now + 1 }), { kind: 'wait' }], bounds))
      .toEqual({ ok: true, waits: true, deposit: { to: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', memo: '=:ETH.ETH:0xabc', feeRate: 9, sendBy: bounds.now + 1 } })
    expect(readDeposit([deposit({ feeRate: 2 })], bounds)).toMatchObject({ ok: true, waits: false, deposit: { feeRate: 5 } })
  })

  it.each([
    ['more than the leg takes in', { amount: '100001' }, 'deposit-amount'],
    ['less than the leg takes in', { amount: '99999' }, 'deposit-amount'],
    ['to something that is no address', { to: 'pay me' }, 'deposit-address'],
    ['a memo longer than the quote stated', { memo: 'x'.repeat(21) }, 'deposit-memo'],
    ['a memo with a control character', { memo: 'a\n' }, 'deposit-memo'],
    ['a fee rate above what the browser pays', { feeRate: 501 }, 'deposit-rate'],
    ['a time that has passed', { sendBy: 1_800_000_000_000 }, 'deposit-time'],
    ['an Ethereum request beside it', { request: {} }, 'not-deposit'],
    ['another standard', { standard: 'ETH_0_1' }, 'not-deposit']
  ])('is refused %s', (_name, over, reason) => {
    expect(why([deposit(over)])).toBe(reason)
  })

  it('is refused a memo the quote did not state, a second payment and a wait before it', () => {
    expect(why([deposit()], { memoBytes: undefined })).toBe('deposit-memo')
    expect(why([deposit(), deposit()])).toBe('not-deposit')
    expect(why([{ kind: 'wait' }, deposit()])).toBe('wait-position')
    expect(why([sign(ROUTER, 1n)])).toBe('not-deposit')
    expect(why([])).toBe('not-deposit')
  })
})

describe('the calls that hand out or move a holding', () => {
  const selector = (signature: string): string => `0x${bytesToHex(keccak_256(new TextEncoder().encode(signature)).subarray(0, 4))}`
  const signatures = [
    'approve(address,uint256)', 'increaseAllowance(address,uint256)', 'decreaseAllowance(address,uint256)', 'increaseApproval(address,uint256)', 'setApprovalForAll(address,bool)', 'setOperator(address,bool)', 'approve(address,uint256,uint256)', 'authorizeOperator(address)',
    'transfer(address,uint256)', 'transferFrom(address,address,uint256)', 'transfer(address,uint256,uint256)', 'transferFrom(address,address,uint256,uint256)', 'safeTransferFrom(address,address,uint256)', 'safeTransferFrom(address,address,uint256,bytes)', 'safeTransferFrom(address,address,uint256,uint256,bytes)', 'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
    'transferAndCall(address,uint256)', 'transferAndCall(address,uint256,bytes)', 'transferFromAndCall(address,address,uint256)', 'transferFromAndCall(address,address,uint256,bytes)', 'approveAndCall(address,uint256)', 'approveAndCall(address,uint256,bytes)', 'send(address,uint256,bytes)', 'operatorSend(address,address,uint256,bytes,bytes)',
    'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)', 'permit(address,address,uint256,uint256,bool,uint8,bytes32,bytes32)', 'permit(address,address,uint256,uint256,bytes)', 'approve(address,address,uint160,uint48)',
    'permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)', 'permitTransferFrom(((address,uint256),uint256,uint256),(address,uint256),address,bytes)', 'transferFrom(address,address,uint160,address)', 'lockdown((address,address)[])',
    'transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)', 'receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
    'burn(uint256)', 'burnFrom(address,uint256)', 'withdraw(uint256,address,address)', 'redeem(uint256,address,address)'
  ]

  it('are each in the one list, and nothing else is', () => {
    expect([...HOLDING_SELECTORS].sort()).toEqual(signatures.map(selector).sort())
  })

  it('are refused on any contract the quote named, on a leg the coin goes in', () => {
    for (const listed of HOLDING_SELECTORS) {
      expect(reason([sign(OTHER, 0n, hexToBytes(listed.slice(2))), sign(ROUTER, ONE_ETH)], { ...inEther, contracts: [ROUTER, OTHER], signs: 2 }), listed).toBe('token-call')
    }
  })
})
