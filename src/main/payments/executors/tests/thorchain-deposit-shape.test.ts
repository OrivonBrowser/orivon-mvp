// What THORChain's UTXO guide asks of a deposit, proved of the wallet's own builder before an executor relies on it: the vault is
// output 0, one data output carries the memo, the change comes last, and every input is the person's.
import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { buildTransaction, MAX_DATA_BYTES } from '../../../../wallet/btc/btc-build.js'
import type { BuildDeps, BuildInput, CoinArg } from '../../../../wallet/btc/btc-build.js'
import { readPsbt, viewInputs, viewOutputs } from '../../../../wallet/btc/psbt-inspect.js'
import { BIP84, funding, ownAddress, ownScript, publicKeyAt } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import type { Funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'

const VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const MEMO = new TextEncoder().encode('=:ETH.USDC-EB48:0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe:12345678901234')

const vault = decodeAddress(VAULT)?.script ?? new Uint8Array()

function wallet (): { deps: BuildDeps, coin: (path: string, sats: number) => CoinArg } {
  const funded = new Map<string, Funding>()
  let salt = 200
  const deps: BuildDeps = {
    publicKey: async (_scheme, path) => { const key = publicKeyAt(path); return key.length === 0 ? null : key },
    getTransaction: async (txid) => funded.get(txid)?.raw ?? null
  }
  const coin = (path: string, sats: number): CoinArg => {
    salt += 1
    const made = funding([{ script: ownScript(path, 'p2wpkh'), amount: BigInt(sats) }], salt)
    funded.set(made.txid, made)
    return { txid: made.txid, index: 0, sats, address: ownAddress(path, 'p2wpkh') }
  }
  return { deps, coin }
}

const deposit = (coins: CoinArg[], sats: number, data: Uint8Array | null = MEMO, feeRate = 12): BuildInput =>
  ({ recipients: [{ script: vault, amount: BigInt(sats) }], data, feeRate, coins })

const isDataScript = (script: Uint8Array): boolean => script[0] === 0x6a

describe('a deposit built by the wallet for THORChain', () => {
  it('puts the vault first, the memo in exactly one data output of no value, and the change last', async () => {
    const w = wallet()
    const coins = [w.coin(BIP84(0), 30_000), w.coin(BIP84(0, 1), 40_000), w.coin(BIP84(0), 60_000)]
    const built = await buildTransaction(deposit(coins, 50_000), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error(`the build failed: ${built.reason}`)
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    const outputs = viewOutputs(tx)
    expect(outputs).toHaveLength(3)
    expect(hex.encode(outputs[0]?.script ?? new Uint8Array())).toBe(hex.encode(vault))
    expect(outputs[0]?.amount).toBe(50_000n)
    expect(outputs.filter((output) => isDataScript(output.script))).toHaveLength(1)
    expect(outputs[1]?.amount).toBe(0n)
    expect(hex.encode(outputs[1]?.script.subarray(2) ?? new Uint8Array())).toBe(hex.encode(MEMO))
    expect(hex.encode(outputs[2]?.script ?? new Uint8Array())).toBe(hex.encode(ownScript(BIP84(0, 1), 'p2wpkh')))
    expect(MEMO.length).toBeLessThanOrEqual(MAX_DATA_BYTES)
  })

  it('keeps the vault first and the data output second when the coins leave no change', async () => {
    const w = wallet()
    const built = await buildTransaction(deposit([w.coin(BIP84(0), 51_500)], 49_000), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error(`the build failed: ${built.reason}`)
    const outputs = viewOutputs(readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>)
    expect(outputs.map((output) => isDataScript(output.script))).toEqual([false, true])
    expect(hex.encode(outputs[0]?.script ?? new Uint8Array())).toBe(hex.encode(vault))
  })

  it('spends only the person\'s own coins, from the receive address or its change address, and refuses a coin of anyone else', async () => {
    const w = wallet()
    const built = await buildTransaction(deposit([w.coin(BIP84(0), 70_000), w.coin(BIP84(0, 1), 70_000)], 100_000), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error(`the build failed: ${built.reason}`)
    const own = new Set([hex.encode(ownScript(BIP84(0), 'p2wpkh')), hex.encode(ownScript(BIP84(0, 1), 'p2wpkh'))])
    const views = viewInputs(readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>)
    expect(views).toHaveLength(2)
    for (const view of views) expect(own.has(hex.encode(view.script ?? new Uint8Array()))).toBe(true)

    const foreign: CoinArg = { ...w.coin(BIP84(7), 90_000) }
    expect((await buildTransaction(deposit([foreign], 50_000), BIP84(0), 'mainnet', w.deps)).ok).toBe(false)
  })

  it('refuses a memo of more than 80 bytes and a deposit that the coins cannot cover', async () => {
    const w = wallet()
    expect((await buildTransaction(deposit([w.coin(BIP84(0), 90_000)], 50_000, new Uint8Array(81).fill(0x41)), BIP84(0), 'mainnet', w.deps)).ok).toBe(false)
    expect((await buildTransaction(deposit([w.coin(BIP84(0), 10_000)], 50_000), BIP84(0), 'mainnet', w.deps)).ok).toBe(false)
  })
})
