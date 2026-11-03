import { bytesToHex, decodeFunctionData, encodeFunctionResult, hexToBytes, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { parseAddress, toChecksumAddress } from '../../sign-payloads/eth-address.js'
import { COMMAND, parseExecute } from '../decoders/universal-router-parse.js'
import { PERMIT2 } from '../eth-known.js'
import { MULTICALL3 } from '../eth-token-calls.js'
import { PINNED_TOKENS } from '../tokens.js'
import {
  decodePermit2Allowance, decodeQuoteBatch, encodeAllowance, encodeApprove, encodeExecute, encodePermit2Allowance, encodePermit2Approve, encodeQuoteBatch, encodeQuotePath, encodeQuoteSingle,
  exactOutputPath, firstWord, inputs, MAX_QUOTES, ROUTER_COMMAND
} from '../uniswap-calls.js'
import { ADDRESS_THIS, FEE_TIERS, isUniswapRouter, MSG_SENDER, UNISWAP_DEPLOYMENTS, uniswapDeployment } from '../uniswap-contracts.js'

const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
const [WETH, USDC, DAI] = [token('WETH'), token('USDC'), token('DAI')]
const OTHER = '0x2222222222222222222222222222222222222222'
const selector = (data: Uint8Array): string => bytesToHex(data.subarray(0, 4))
const hex = (bytes: Uint8Array): `0x${string}` => bytesToHex(bytes)

describe('the pinned Uniswap contracts', () => {
  it('are spelled in EIP-55, name where they came from and are found by chain and in any case', () => {
    for (const deployment of UNISWAP_DEPLOYMENTS) {
      for (const address of [deployment.router, deployment.quoter, ...deployment.olderRouters]) {
        expect(toChecksumAddress(parseAddress(address) as Uint8Array), address).toBe(address)
      }
      expect(deployment.source.length).toBeGreaterThan(8)
      expect(isUniswapRouter(deployment.chainId, deployment.router.toLowerCase())).toBe(true)
      expect(isUniswapRouter(deployment.chainId, deployment.olderRouters[0] ?? '')).toBe(true)
      expect(isUniswapRouter(deployment.chainId, deployment.quoter)).toBe(false)
    }
    expect(uniswapDeployment(1n)?.chainId).toBe(1)
    expect(uniswapDeployment(10)).toBeUndefined()
    expect(isUniswapRouter(10, UNISWAP_DEPLOYMENTS[0]?.router ?? '')).toBe(false)
  })

  it('hold the three pool fees and the two constants a router command may use for a recipient', () => {
    expect(FEE_TIERS).toEqual([500, 3000, 10000])
    expect(MSG_SENDER).toBe('0x0000000000000000000000000000000000000001')
    expect(ADDRESS_THIS).toBe('0x0000000000000000000000000000000000000002')
  })
})

describe('the selectors of the calls, against the published interfaces', () => {
  it.each([
    ['QuoterV2.quoteExactOutputSingle', encodeQuoteSingle(WETH, USDC, 1n, 500), '0xbd21704a'],
    ['QuoterV2.quoteExactOutput', encodeQuotePath(exactOutputPath([WETH, USDC], [500]), 1n), '0x2f80bb1d'],
    ['Multicall3.aggregate3', encodeQuoteBatch(UNISWAP_DEPLOYMENTS[0]?.quoter ?? '', [new Uint8Array(4)]) as Uint8Array, '0x82ad56cb'],
    ['UniversalRouter.execute', encodeExecute([], [], 1n), '0x3593564c'],
    ['ERC20.approve', encodeApprove(OTHER, 1n), '0x095ea7b3'],
    ['ERC20.allowance', encodeAllowance(OTHER, OTHER), '0xdd62ed3e'],
    ['Permit2.approve', encodePermit2Approve(USDC, OTHER, 1n, 1n), '0x87517c45'],
    ['Permit2.allowance', encodePermit2Allowance(OTHER, USDC, OTHER), '0x927da105']
  ])('%s', (_name, data, expected) => {
    expect(selector(data)).toBe(expected)
  })
})

describe('a path', () => {
  it('is each token and, between two, the three bytes of the fee, written from the token out to the token in', () => {
    expect(hex(exactOutputPath([WETH, USDC], [3000]))).toBe(`0x${USDC.slice(2).toLowerCase()}000bb8${WETH.slice(2).toLowerCase()}`)
    expect(exactOutputPath([DAI, WETH, USDC], [500, 10000]).length).toBe(20 + 3 + 20 + 3 + 20)
  })

  it('refuses a path without a fee between two tokens', () => {
    expect(() => exactOutputPath([WETH], [])).toThrow()
    expect(() => exactOutputPath([WETH, USDC], [])).toThrow()
    expect(() => exactOutputPath([WETH, USDC], [500, 500])).toThrow()
  })
})

describe('a batch of quotes', () => {
  const quoter = UNISWAP_DEPLOYMENTS[0]?.quoter ?? ''
  const aggregate = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

  it('asks the quoter for each call, none of which may stop the others', () => {
    const calls = [encodeQuoteSingle(WETH, USDC, 5n, 500), encodeQuoteSingle(WETH, USDC, 5n, 3000)]
    const decoded = decodeFunctionData({ abi: aggregate, data: hex(encodeQuoteBatch(quoter, calls) as Uint8Array) })
    const batch = decoded.args[0] as readonly { target: string, allowFailure: boolean, callData: string }[]
    expect(batch.map((entry) => [entry.target, entry.allowFailure, entry.callData])).toEqual(calls.map((call) => [quoter, true, hex(call)]))
    expect(MULTICALL3).toBe('0xcA11bde05977b3631167028862bE2a173976CA11')
  })

  it('refuses no call, and more calls than the bound', () => {
    expect(encodeQuoteBatch(quoter, [])).toBeNull()
    expect(encodeQuoteBatch(quoter, Array.from({ length: MAX_QUOTES }, () => new Uint8Array(4)))).not.toBeNull()
    expect(encodeQuoteBatch(quoter, Array.from({ length: MAX_QUOTES + 1 }, () => new Uint8Array(4)))).toBeNull()
  })

  it('reads the amount in of each answer, null where a quote failed or answered less than a word, and refuses any other count', () => {
    const word = (value: bigint): `0x${string}` => `0x${value.toString(16).padStart(64, '0')}`
    const answer = hexToBytes(encodeFunctionResult({ abi: aggregate, functionName: 'aggregate3', result: [{ success: true, returnData: `${word(7n)}${'00'.repeat(96)}` }, { success: false, returnData: '0x' }, { success: true, returnData: '0x1234' }] }))
    expect(decodeQuoteBatch(answer, 3)).toEqual([7n, null, null])
    expect(decodeQuoteBatch(answer, 2)).toBeNull()
    expect(decodeQuoteBatch(Uint8Array.from([1, 2, 3]), 1)).toBeNull()
  })
})

describe('execute, read back by the decoder\'s parser as viem reads it', () => {
  const execute = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])
  const path = exactOutputPath([WETH, USDC], [500])
  const tables = [
    ['no command', [], []],
    ['a wrap', [ROUTER_COMMAND.WRAP_ETH], [inputs.wrapEth(ADDRESS_THIS, 10n ** 18n)]],
    ['a swap with a path of one pool', [ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(OTHER, 5n, 6n, path, true)]],
    ['a swap with a path of three pools', [ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(OTHER, 5n, 6n, exactOutputPath([DAI, WETH, USDC, DAI], [500, 3000, 500]), false)]],
    ['wrap, swap and unwrap', [ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.V3_SWAP_EXACT_OUT, ROUTER_COMMAND.UNWRAP_WETH], [inputs.wrapEth(ADDRESS_THIS, 9n), inputs.swapExactOut(MSG_SENDER, 5n, 9n, path, false), inputs.unwrapWeth(MSG_SENDER, 0n)]],
    ['twelve commands', Array.from({ length: 12 }, () => ROUTER_COMMAND.UNWRAP_WETH), Array.from({ length: 12 }, (_, index) => inputs.unwrapWeth(OTHER, BigInt(index)))]
  ] as const

  it.each(tables)('%s', (_name, commands, commandInputs) => {
    const data = encodeExecute(commands, commandInputs, 1_893_456_000n)
    const viem = decodeFunctionData({ abi: execute, data: hex(data) }).args
    expect(viem[0]).toBe(hex(Uint8Array.from(commands)))
    expect(viem[1]).toEqual(commandInputs.map(hex))
    const parsed = parseExecute(data)
    expect(parsed?.commands.map((command) => command.byte)).toEqual([...commands])
    expect(parsed?.deadline).toBe(1_893_456_000n)
  })

  it('reads the fields of each command it builds', () => {
    const parsed = parseExecute(encodeExecute([ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.V3_SWAP_EXACT_OUT, ROUTER_COMMAND.UNWRAP_WETH], [inputs.wrapEth(ADDRESS_THIS, 9n), inputs.swapExactOut(OTHER, 5n, 9n, exactOutputPath([DAI, WETH, USDC], [500, 3000]), true), inputs.unwrapWeth(MSG_SENDER, 4n)], 7n))
    expect(parsed?.commands).toMatchObject([
      { kind: 'wrap', recipient: 'router', amount: 9n, name: 'WRAP_ETH' },
      { kind: 'swap', exact: 'out', recipient: OTHER, amount: 5n, limit: 9n, tokens: [DAI, WETH, USDC], fees: [500, 3000], payerIsUser: true, name: 'V3_SWAP_EXACT_OUT' },
      { kind: 'unwrap', recipient: 'sender', amountMin: 4n, name: 'UNWRAP_WETH' }
    ])
    expect(COMMAND.V3_SWAP_EXACT_OUT).toBe(ROUTER_COMMAND.V3_SWAP_EXACT_OUT)
  })
})

describe('the answers of the allowance reads', () => {
  it('reads a first word and Permit2\'s amount and expiry, and nothing from a short answer', () => {
    expect(firstWord(Uint8Array.from({ length: 32 }, (_, index) => index === 31 ? 9 : 0))).toBe(9n)
    expect(firstWord(new Uint8Array(31))).toBeNull()
    const answer = Uint8Array.from({ length: 96 }, (_, index) => index === 31 ? 5 : index === 63 ? 6 : 0)
    expect(decodePermit2Allowance(answer)).toEqual({ amount: 5n, expiration: 6n })
    expect(decodePermit2Allowance(new Uint8Array(10))).toBeNull()
  })
})
