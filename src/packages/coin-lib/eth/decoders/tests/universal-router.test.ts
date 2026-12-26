import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, decodeFunctionData, encodeAbiParameters, encodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { decodeEth, readEthPayload } from '../../eth-decoder.js'
import { MAX_FACTS_LINE } from '../../eth-facts.js'
import { PINNED_TOKENS } from '../../tokens.js'
import { encodeExecute, exactOutputPath, inputs, ROUTER_COMMAND } from '../../uniswap-calls.js'
import { UNISWAP_DEPLOYMENTS } from '../../uniswap-contracts.js'
import { COMMAND, MAX_COMMANDS, parseExecute } from '../universal-router-parse.js'

const [DEPLOYMENT] = UNISWAP_DEPLOYMENTS
const ROUTER = DEPLOYMENT?.router ?? ''
const OLD_ROUTER = DEPLOYMENT?.olderRouters[0] ?? ''
const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
const WETH = token('WETH')
const USDC = token('USDC')
const DAI = token('DAI')
const SENDER = '0x0000000000000000000000000000000000000001'
const THIS = '0x0000000000000000000000000000000000000002'
const OUTSIDER = '0x1111111111111111111111111111111111111111'
const ETH_HALF = 51n * 10n ** 16n
const USD_1500 = 1_500_000_000n

const base = { type: 'eip1559', chainId: 1, nonce: 9, gas: 300_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const
const hex = (bytes: Uint8Array): `0x${string}` => bytesToHex(bytes)
const payload = (to: string, data: Uint8Array, value = 0n): Uint8Array =>
  ethPayload('eth-transaction', hexToBytes(serializeTransaction({ ...base, to: to as `0x${string}`, data: hex(data), value } as TransactionSerializable).slice(2)))
const execute = (commands: readonly number[], commandInputs: readonly Uint8Array[], value = 0n, to = ROUTER): Uint8Array => payload(to, encodeExecute(commands, commandInputs, 1_893_456_000n), value)

const ethToUsdc = (recipient = SENDER): { commands: number[], inputs: Uint8Array[] } => ({
  commands: [ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.V3_SWAP_EXACT_OUT, ROUTER_COMMAND.UNWRAP_WETH],
  inputs: [inputs.wrapEth(THIS, ETH_HALF), inputs.swapExactOut(recipient, USD_1500, ETH_HALF, exactOutputPath([WETH, USDC], [500]), false), inputs.unwrapWeth(SENDER, 0n)]
})

const line = (data: Uint8Array): string => {
  const facts = decodeEth(data)
  expect(facts, 'the payload is read').not.toBeNull()
  expect(facts?.length).toBeLessThanOrEqual(MAX_FACTS_LINE)
  expect(facts).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u)
  return facts as string
}

describe('the path of an exact-output swap', () => {
  it('is written from the token that comes out back to the one that goes in', () => {
    const path = exactOutputPath([WETH, USDC], [500])
    expect(hex(path)).toBe(`0x${USDC.slice(2).toLowerCase()}0001f4${WETH.slice(2).toLowerCase()}`)
    expect(hex(exactOutputPath([DAI, WETH, USDC], [3000, 500]))).toBe(`0x${USDC.slice(2).toLowerCase()}0001f4${WETH.slice(2).toLowerCase()}000bb8${DAI.slice(2).toLowerCase()}`)
  })

  it('reads back in the order the swap goes, whichever way the path is written', () => {
    const swaps = ethToUsdc()
    const parsed = parseExecute(encodeExecute(swaps.commands, swaps.inputs, 1n))
    const swap = parsed?.commands[1]
    expect(swap).toMatchObject({ kind: 'swap', exact: 'out', tokens: [WETH, USDC], fees: [500], amount: USD_1500, limit: ETH_HALF, payerIsUser: false })
    const forward = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }, { type: 'bool' }], [SENDER as `0x${string}`, 1n, 2n, `0x${WETH.slice(2)}0001f4${USDC.slice(2)}`, true])
    const exactIn = parseExecute(encodeExecute([COMMAND.V3_SWAP_EXACT_IN], [hexToBytes(forward.slice(2))], 1n))
    expect(exactIn?.commands[0]).toMatchObject({ kind: 'swap', exact: 'in', tokens: [WETH, USDC], fees: [500], amount: 1n, limit: 2n, payerIsUser: true })
  })

  it('reads a V2 path in the order the swap goes for exact input and exact output alike', () => {
    const v2 = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'address[]' }, { type: 'bool' }], [SENDER as `0x${string}`, 5n, 6n, [DAI as `0x${string}`, WETH as `0x${string}`, USDC as `0x${string}`], true])
    for (const type of [COMMAND.V2_SWAP_EXACT_IN, COMMAND.V2_SWAP_EXACT_OUT]) {
      expect(parseExecute(encodeExecute([type], [hexToBytes(v2.slice(2))], 1n))?.commands[0]).toMatchObject({ kind: 'swap', tokens: [DAI, WETH, USDC], fees: [] })
    }
  })
})

describe('a swap of Ether for a token', () => {
  it('reads as the swap the person asked for, naming Uniswap', () => {
    const swaps = ethToUsdc()
    const facts = line(execute(swaps.commands, swaps.inputs, ETH_HALF))
    expect(facts.startsWith('Swap up to 0.51 ETH for 1,500 USDC on Uniswap |')).toBe(true)
    expect(facts).not.toContain('Warning')
    expect(facts).toContain('Steps: WRAP_ETH, V3_SWAP_EXACT_OUT, UNWRAP_WETH')
    expect(facts).toContain(`To: ${ROUTER}`)
    expect(facts).toContain('Sends: 0.51 ETH')
  })

  it('is read for the older router too, and for the form of execute that has no deadline', () => {
    const swaps = ethToUsdc()
    expect(line(execute(swaps.commands, swaps.inputs, ETH_HALF, OLD_ROUTER))).toContain('Swap up to 0.51 ETH for 1,500 USDC on Uniswap')
    const abi = parseAbi(['function execute(bytes commands, bytes[] inputs) payable'])
    const data = hexToBytes(encodeFunctionData({ abi, functionName: 'execute', args: [hex(Uint8Array.from(swaps.commands)), swaps.inputs.map(hex)] }).slice(2))
    const facts = line(payload(ROUTER, data, ETH_HALF))
    expect(facts).toContain('Swap up to 0.51 ETH for 1,500 USDC on Uniswap')
    expect(facts).not.toContain('Deadline')
  })

  it('says when the unused Ether is not given back, and that the cost is all of what was sent', () => {
    const swaps = ethToUsdc()
    const facts = line(execute(swaps.commands.slice(0, 2), swaps.inputs.slice(0, 2), ETH_HALF))
    expect(facts.startsWith('Swap 0.51 ETH for 1,500 USDC on Uniswap')).toBe(true)
    expect(facts).toContain('Warning: The part of the coin sent that the swap does not use is not returned to you')
  })

  it('names a recipient that is neither the caller nor the router, in the headline, a warning and a row', () => {
    const swaps = ethToUsdc(OUTSIDER)
    const facts = line(execute(swaps.commands, swaps.inputs, ETH_HALF))
    expect(facts.startsWith('Swap up to 0.51 ETH for 1,500 USDC to 0x1111...1111 on Uniswap |')).toBe(true)
    expect(facts).toContain('Warning: Pays out to 0x1111...1111: make sure it is yours or meant')
  })

  it('names the recipient of every command, not only the first: a later sweep or transfer that pays someone else is in the headline', () => {
    const swaps = ethToUsdc()
    const sweepInput = hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], ['0x0000000000000000000000000000000000000000', OUTSIDER as `0x${string}`, 0n]).slice(2))
    const transferInput = hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [USDC as `0x${string}`, OUTSIDER as `0x${string}`, 5_000_000n]).slice(2))
    const portionInput = hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [USDC as `0x${string}`, OUTSIDER as `0x${string}`, 25n]).slice(2))
    const facts = line(execute([...swaps.commands, COMMAND.SWEEP, COMMAND.TRANSFER, COMMAND.PAY_PORTION], [...swaps.inputs, sweepInput, transferInput, portionInput], ETH_HALF))
    expect(facts).toContain("Swap up to 0.51 ETH for 1,500 USDC on Uniswap, then send the router's ETH to 0x1111...1111, then send 5 USDC from the router to 0x1111...1111, then send 0.25% of the router's USDC to 0x1111...1111")
    expect(facts).toContain('Warning: Pays out to 0x1111...1111')
  })

  it('shows the allow-revert flag of a command: it may be skipped while the rest runs', () => {
    const swaps = ethToUsdc()
    const flagged = swaps.commands.map((code, index) => index === 1 ? code | 0x80 : code)
    const facts = line(execute(flagged, swaps.inputs, ETH_HALF))
    expect(facts).toContain('(may be skipped)')
    expect(facts).toContain('Warning: A step can fail without stopping the rest of the request')
    expect(facts).toContain('V3_SWAP_EXACT_OUT (may fail)')
  })
})

describe('a swap of a token', () => {
  it('reads the cost as the most the router may take, and names a token the browser does not know by its address', () => {
    const known = encodeExecute([ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(SENDER, 10n ** 18n, 3_000_000_000n, exactOutputPath([USDC, DAI], [500]), true)], 1n)
    expect(line(payload(ROUTER, known))).toContain('Swap up to 3,000 USDC for 1 DAI on Uniswap')
    const stranger = '0x3333333333333333333333333333333333333333'
    const unknown = encodeExecute([ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(SENDER, 77n, 3_000_000_000n, exactOutputPath([USDC, stranger], [500]), true)], 1n)
    const facts = line(payload(ROUTER, unknown))
    expect(facts).toContain('for 77 units of 0x3333...3333')
    expect(facts).toContain('Warning: This token is not one the browser knows')
    expect(facts).toContain(`Unknown token: ${stranger}`)
  })
})

describe('a call that is not read as Uniswap', () => {
  it('stays an unknown contract call when it is sent anywhere but a pinned router', () => {
    const swaps = ethToUsdc()
    const facts = line(execute(swaps.commands, swaps.inputs, ETH_HALF, OUTSIDER))
    expect(facts.startsWith('Contract call (unknown function 0x3593564c) |')).toBe(true)
    expect(facts).not.toContain('Uniswap')
  })

  it('reads a call to the pinned router that is not an execute call as the generic contract call', () => {
    expect(line(payload(ROUTER, Uint8Array.from([0xde, 0xad, 0xbe, 0xef])))).toContain('unknown function 0xdeadbeef')
  })
})

/** What rates a request at the top (`screenEth` of the Crypto's `risk.ts`). */
const severe = (data: Uint8Array): boolean => readEthPayload(data)?.severe === true

describe('a call to the router that is rated at the top', () => {

  it('does so for a command the browser has no reading of, and says which', () => {
    const swaps = ethToUsdc()
    const data = execute([...swaps.commands, 0x10], [...swaps.inputs, new Uint8Array(4)], ETH_HALF)
    expect(severe(data)).toBe(true)
    expect(line(data)).toContain('then run a step the browser cannot read (0x10)')
    expect(severe(execute(swaps.commands, swaps.inputs, ETH_HALF))).toBe(false)
  })

  it('does so for a command byte with the reserved bit set', () => {
    const swaps = ethToUsdc()
    expect(severe(execute(swaps.commands.map((code, index) => index === 0 ? code | 0x40 : code), swaps.inputs, ETH_HALF))).toBe(true)
  })

  it('does so for a request it cannot read in full, instead of reading part of it', () => {
    const swaps = ethToUsdc()
    const good = encodeExecute(swaps.commands, swaps.inputs, 1n)
    const cases: Record<string, Uint8Array> = {
      'a byte after the end': Uint8Array.from([...good, 0]),
      'cut short': good.subarray(0, good.length - 32),
      'an offset moved': (() => { const moved = Uint8Array.from(good); moved[4 + 31] = 0x80; return moved })(),
      'an address word with bits above 160': (() => { const dirty = Uint8Array.from(good); dirty[good.length - 64] = 1; return dirty })(),
      'more commands than the bound': encodeExecute(Array.from({ length: MAX_COMMANDS + 1 }, () => ROUTER_COMMAND.WRAP_ETH), Array.from({ length: MAX_COMMANDS + 1 }, () => inputs.wrapEth(THIS, 1n)), 1n),
      'a path over the hop bound': encodeExecute([ROUTER_COMMAND.V3_SWAP_EXACT_OUT], [inputs.swapExactOut(SENDER, 1n, 2n, exactOutputPath([USDC, WETH, DAI, USDC, WETH, DAI], [500, 500, 500, 500, 500]), true)], 1n),
      'a mismatch between commands and inputs': encodeExecute([ROUTER_COMMAND.WRAP_ETH, ROUTER_COMMAND.UNWRAP_WETH], [inputs.wrapEth(THIS, 1n)], 1n)
    }
    for (const [name, data] of Object.entries(cases)) {
      const reading = readEthPayload(payload(ROUTER, data))
      expect(reading?.severe, name).toBe(true)
      expect(reading?.headline, name).toBe("Call Uniswap's router in a way the browser cannot read")
    }
  })

  it('does so for an allowance with no limit, or for a spender that is not the router', () => {
    const permit = (spender: string, amount: bigint): Uint8Array => hexToBytes(encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }, { type: 'address' }, { type: 'uint256' }, { type: 'bytes' }],
      [USDC as `0x${string}`, amount, 1_893_456_000, 0, spender as `0x${string}`, 1_893_456_000n, hex(new Uint8Array(65))]
    ).slice(2))
    const own = line(execute([COMMAND.PERMIT2_PERMIT], [permit(ROUTER, 10n ** 6n)]))
    expect(own).toContain('On Uniswap, let the router spend up to 1 USDC of yours until 2030-01-01')
    expect(severe(execute([COMMAND.PERMIT2_PERMIT], [permit(ROUTER, 10n ** 6n)]))).toBe(false)
    expect(severe(execute([COMMAND.PERMIT2_PERMIT], [permit(ROUTER, (1n << 160n) - 1n)]))).toBe(true)
    expect(severe(execute([COMMAND.PERMIT2_PERMIT], [permit(OUTSIDER, 10n ** 6n)]))).toBe(true)
    expect(line(execute([COMMAND.PERMIT2_PERMIT], [permit(OUTSIDER, 10n ** 6n)]))).toContain("not Uniswap's router")
  })
})

describe('the calldata the payment writes, read by the decoder', () => {
  it('decodes through the browser back to the amount asked, as viem reads the same bytes', () => {
    const swaps = ethToUsdc()
    const data = encodeExecute(swaps.commands, swaps.inputs, 1_893_456_000n)
    const abi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])
    const viemReads = decodeFunctionData({ abi, data: hex(data) })
    expect(viemReads.args[0]).toBe(hex(Uint8Array.from(swaps.commands)))
    expect(viemReads.args[1]).toEqual(swaps.inputs.map(hex))
    expect(line(payload(ROUTER, data, ETH_HALF))).toContain('for 1,500 USDC')
  })
})

describe('a call built to push the warnings off the sheet, or to leave Ether behind', () => {
  const TEN = 10n * 10n ** 18n
  const STRANGER = '0x3333333333333333333333333333333333333333'
  const addr = (token: string, recipient: string, amount: bigint): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [token as `0x${string}`, recipient as `0x${string}`, amount]).slice(2))
  const flooded = (swapCount: number): Uint8Array => {
    const swap = inputs.swapExactOut(SENDER, 123_456_789_012_345_678_901_234n, 987_654_321_098_765_432_109_876n, exactOutputPath([WETH, STRANGER], [500]), false)
    return execute(
      [...Array.from({ length: swapCount }, () => ROUTER_COMMAND.V3_SWAP_EXACT_OUT | 0x80), COMMAND.SWEEP],
      [...Array.from({ length: swapCount }, () => swap), addr('0x0000000000000000000000000000000000000000', OUTSIDER, 0n)], TEN)
  }

  it('keeps the outsider, the amount sent and the rating when the headline would pass the bound', () => {
    for (const count of [3, 11]) {
      const data = flooded(count)
      const facts = line(data)
      expect(facts.startsWith(`Run ${(count + 1).toString()} steps on Uniswap |`), facts).toBe(true)
      expect(facts).toContain('Pays out to 0x1111...1111')
      expect(facts).toContain('Sends: 10 ETH')
      expect(severe(data)).toBe(true)
    }
  })

  it('says when more Ether was sent than the steps wrap, and that anyone can take the rest', () => {
    const swaps = ethToUsdc()
    const data = execute(swaps.commands, swaps.inputs, TEN)
    expect(line(data)).toContain('Warning: 9.49 ETH stays in the router, where anyone can take it')
    expect(severe(data)).toBe(true)
    const swept = execute([...swaps.commands, COMMAND.SWEEP], [...swaps.inputs, addr('0x0000000000000000000000000000000000000000', SENDER, 0n)], TEN)
    expect(line(swept)).not.toContain('anyone can take it')
  })

  it('keeps the rating when a one-wei payout of the coin is added, since the rest of the Ether still stays for anyone to take', () => {
    const swaps = ethToUsdc()
    const data = execute([...swaps.commands, COMMAND.TRANSFER], [...swaps.inputs, addr('0x0000000000000000000000000000000000000000', SENDER, 1n)], TEN)
    expect(line(data)).toContain('Warning: 9.489999999999999999 ETH stays in the router, where anyone can take it')
    expect(severe(data)).toBe(true)
    const share = execute([...swaps.commands, COMMAND.PAY_PORTION], [...swaps.inputs, addr('0x0000000000000000000000000000000000000000', SENDER, 1n)], TEN)
    expect(severe(share)).toBe(true)
  })

  it('keeps the rating when the coin is paid out to the router itself, which moves nothing out of it', () => {
    const swaps = ethToUsdc()
    const coin = '0x0000000000000000000000000000000000000000'
    for (const router of [ROUTER, OLD_ROUTER]) {
      const swept = execute([...swaps.commands, COMMAND.SWEEP], [...swaps.inputs, addr(coin, THIS, 0n)], TEN, router)
      expect(line(swept)).toContain('Warning: 9.49 ETH stays in the router, where anyone can take it')
      expect(severe(swept)).toBe(true)
      const moved = execute([...swaps.commands, COMMAND.TRANSFER], [...swaps.inputs, addr(coin, THIS, 9_490_000_000_000_000_000n)], TEN, router)
      expect(line(moved)).toContain('Warning: 9.49 ETH stays in the router, where anyone can take it')
      expect(severe(moved)).toBe(true)
      const share = execute([...swaps.commands, COMMAND.PAY_PORTION], [...swaps.inputs, addr(coin, THIS, 10_000n)], TEN, router)
      expect(severe(share)).toBe(true)
    }
  })

  it('rates Ether sent to a call that wraps nothing at the top, whatever else it does', () => {
    const unwrap = execute([ROUTER_COMMAND.UNWRAP_WETH], [inputs.unwrapWeth(SENDER, 0n)], 5n * 10n ** 18n)
    expect(line(unwrap)).toContain('Warning: 5 ETH stays in the router, where anyone can take it')
    expect(severe(unwrap)).toBe(true)
    expect(severe(execute([COMMAND.TRANSFER], [addr('0x0000000000000000000000000000000000000000', SENDER, 1n)], TEN))).toBe(true)
  })

  it('counts a payout of the coin only when it empties the router and cannot be skipped', () => {
    const swaps = ethToUsdc()
    const coin = '0x0000000000000000000000000000000000000000'
    const rest = (command: number, input: Uint8Array): Uint8Array => execute([...swaps.commands, command], [...swaps.inputs, input], TEN)
    expect(severe(rest(COMMAND.SWEEP, addr(coin, SENDER, 0n)))).toBe(false)
    expect(severe(rest(COMMAND.TRANSFER, addr(coin, SENDER, 1n << 255n)))).toBe(false)
    expect(severe(rest(COMMAND.PAY_PORTION, addr(coin, SENDER, 10_000n)))).toBe(false)
    expect(severe(rest(COMMAND.TRANSFER, addr(coin, SENDER, 9n * 10n ** 18n)))).toBe(true)
    expect(severe(rest(COMMAND.PAY_PORTION, addr(coin, SENDER, 5_000n)))).toBe(true)
    expect(severe(rest(COMMAND.SWEEP | 0x80, addr(coin, SENDER, 0n)))).toBe(true)
  })

  it('rates a call with no steps at the top, and shows the Ether an unreadable call carries', () => {
    expect(severe(execute([], [], TEN))).toBe(true)
    const cut = encodeExecute(ethToUsdc().commands, ethToUsdc().inputs, 1n).subarray(0, 100)
    expect(line(payload(ROUTER, cut, TEN))).toContain('Sends: 10 ETH')
  })
})

describe('what a call leaves in the router', () => {
  const FIVE = 5n * 10n ** 18n
  const STRANGER = '0x3333333333333333333333333333333333333333'
  const addr = (token: string, recipient: string, amount: bigint): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [token as `0x${string}`, recipient as `0x${string}`, amount]).slice(2))
  const exactIn = (recipient: string, amount: bigint, from: string, to: string, payerIsUser: boolean): Uint8Array =>
    hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes' }, { type: 'bool' }], [recipient as `0x${string}`, amount, 1n, `0x${from.slice(2)}0001f4${to.slice(2)}`, payerIsUser]).slice(2))
  const stays = (data: Uint8Array, text: string): void => {
    expect(readEthPayload(data)?.warnings.join(' / ')).toContain(text)
    expect(severe(data)).toBe(true)
  }
  const emptied = (data: Uint8Array): void => {
    expect(readEthPayload(data)?.warnings.join(' / ')).not.toContain('anyone can take')
    expect(severe(data)).toBe(false)
  }

  it('counts coin wrapped for the router as still there until a step takes it out', () => {
    stays(execute([COMMAND.WRAP_ETH], [inputs.wrapEth(THIS, FIVE)], FIVE), '5 ETH stays in the router')
    stays(execute([COMMAND.WRAP_ETH, COMMAND.V3_SWAP_EXACT_IN], [inputs.wrapEth(THIS, FIVE), exactIn(SENDER, 10n ** 18n, WETH, USDC, false)], FIVE), '4 ETH stays in the router')
    emptied(execute([COMMAND.WRAP_ETH, COMMAND.V3_SWAP_EXACT_IN], [inputs.wrapEth(THIS, FIVE), exactIn(SENDER, FIVE, WETH, USDC, false)], FIVE))
    emptied(execute([COMMAND.WRAP_ETH, COMMAND.SWEEP], [inputs.wrapEth(THIS, FIVE), addr(WETH, SENDER, 0n)], FIVE))
  })

  it('does not count change as given back by a step that may be skipped', () => {
    const swaps = ethToUsdc()
    const flagged = swaps.commands.map((code, index) => index === 2 ? code | 0x80 : code)
    const data = execute(flagged, swaps.inputs, ETH_HALF)
    expect(line(data)).toContain('unwrap the router\'s WETH and send the coin to you (may be skipped)')
    expect(readEthPayload(data)?.warnings).toContain('The part of the coin sent that the swap does not use is not returned to you')
    stays(data, 'stays in the router')
  })

  it('says that what a swap or a pull leaves there stays, unless a step that cannot be skipped sends it out', () => {
    const swap = exactIn(THIS, 10n ** 18n, DAI, USDC, true)
    const result = 'The result stays in the router, where anyone can take it'
    stays(execute([COMMAND.V3_SWAP_EXACT_IN], [swap]), result)
    stays(execute([COMMAND.V3_SWAP_EXACT_IN, COMMAND.SWEEP], [swap, addr(DAI, SENDER, 0n)]), result)
    stays(execute([COMMAND.V3_SWAP_EXACT_IN, COMMAND.TRANSFER], [swap, addr(USDC, SENDER, 1n)]), result)
    stays(execute([COMMAND.V3_SWAP_EXACT_IN, COMMAND.SWEEP | 0x80], [swap, addr(USDC, SENDER, 0n)]), result)
    stays(execute([COMMAND.PERMIT2_TRANSFER_FROM], [addr(DAI, THIS, 10n ** 18n)]), 'DAI stays in the router, where anyone can take it')
    emptied(execute([COMMAND.V3_SWAP_EXACT_IN, COMMAND.PAY_PORTION, COMMAND.SWEEP], [swap, addr(USDC, STRANGER, 25n), addr(USDC, SENDER, 0n)]))
    emptied(execute([COMMAND.PERMIT2_TRANSFER_FROM, COMMAND.V3_SWAP_EXACT_IN], [addr(DAI, THIS, 10n ** 18n), exactIn(SENDER, 10n ** 18n, DAI, USDC, false)]))
    emptied(execute([COMMAND.V3_SWAP_EXACT_IN, COMMAND.V3_SWAP_EXACT_IN], [swap, exactIn(SENDER, 1n << 255n, USDC, DAI, false)]))
    emptied(execute([COMMAND.V3_SWAP_EXACT_IN, ROUTER_COMMAND.UNWRAP_WETH], [exactIn(THIS, 10n ** 18n, DAI, WETH, true), inputs.unwrapWeth(SENDER, 0n)]))
  })

  it('counts what a step that may be skipped would leave there, and not what it would take out', () => {
    stays(execute([COMMAND.PERMIT2_TRANSFER_FROM | 0x80], [addr(DAI, THIS, 10n ** 18n)]), 'DAI stays in the router, where anyone can take it')
    stays(execute([COMMAND.V3_SWAP_EXACT_IN | 0x80], [exactIn(THIS, 10n ** 18n, DAI, USDC, true)]), 'The result stays in the router')
    emptied(execute([COMMAND.V3_SWAP_EXACT_IN | 0x80, COMMAND.SWEEP], [exactIn(THIS, 10n ** 18n, DAI, USDC, true), addr(USDC, SENDER, 0n)]))
    // Skipped, the unwrap leaves WETH, which is swept; run, it leaves Ether, which is not.
    stays(execute([COMMAND.WRAP_ETH, ROUTER_COMMAND.UNWRAP_WETH | 0x80, COMMAND.SWEEP], [inputs.wrapEth(THIS, FIVE), inputs.unwrapWeth(THIS, 0n), addr(WETH, SENDER, 0n)], FIVE), 'ETH stays in the router')
    stays(execute([COMMAND.WRAP_ETH | 0x80, COMMAND.SWEEP], [inputs.wrapEth(THIS, FIVE), addr('0x0000000000000000000000000000000000000000', SENDER, 0n)], FIVE), 'WETH stays in the router')
  })

  it('takes one amount out once when the coin sent and a token pulled are both there', () => {
    const pulled = addr(WETH, THIS, FIVE)
    stays(execute([COMMAND.WRAP_ETH, COMMAND.PERMIT2_TRANSFER_FROM, COMMAND.V3_SWAP_EXACT_IN], [inputs.wrapEth(THIS, FIVE), pulled, exactIn(SENDER, FIVE, WETH, USDC, false)], FIVE), 'WETH stays in the router')
    emptied(execute([COMMAND.WRAP_ETH, COMMAND.PERMIT2_TRANSFER_FROM, COMMAND.V3_SWAP_EXACT_IN], [inputs.wrapEth(THIS, FIVE), pulled, exactIn(SENDER, 2n * FIVE, WETH, USDC, false)], FIVE))
  })

  it('does not say the router pays when the person does and the amount is the router\'s whole balance', () => {
    const data = execute([COMMAND.V3_SWAP_EXACT_IN], [exactIn(SENDER, 1n << 255n, DAI, USDC, true)])
    const reading = readEthPayload(data)
    expect(reading?.headline).not.toContain('the router holds')
    expect(reading?.warnings).toContain('The amount taken from you is not fixed by this request')
    expect(severe(data)).toBe(true)
  })
})
