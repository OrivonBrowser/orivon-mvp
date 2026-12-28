// The wallet's own build refuses a holding made of coins of both kinds, which is why the planner of core prices none of it.
import { describe, expect, it } from 'vitest'
import { decodeAddress } from '../../../../coin-lib/btc/btc-address.js'
import { buildTransaction } from '../../../../coin-lib/btc/btc-build.js'
import type { BuildDeps, BuildInput } from '../../../../coin-lib/btc/btc-build.js'
import { BIP84, BIP86, funding, ownAddress, ownScript, publicKeyAt } from '../../../../coin-lib/btc/tests/psbt-fixtures.js'

describe('a Bitcoin holding made of coins of both kinds', () => {
  const sats = 30_000
  const segwit = ownAddress(BIP84(0), 'p2wpkh')
  const taproot = ownAddress(BIP86(0), 'p2tr')

  it('is refused by the build, which spends only from addresses of the kind of the one it pays from', async () => {
    // The build the executor calls, not a fake.
    const funded = new Map<string, Uint8Array>()
    const coin = (address: string, path: string, kind: 'p2wpkh' | 'p2tr', salt: number): BuildInput['coins'][number] => {
      const made = funding([{ script: ownScript(path, kind), amount: BigInt(sats) }], salt)
      funded.set(made.txid, made.raw)
      return { txid: made.txid, index: 0, sats, address }
    }
    const coins = [coin(segwit, BIP84(0), 'p2wpkh', 101), coin(taproot, BIP86(0), 'p2tr', 102)]
    const deps: BuildDeps = { publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async (txid) => funded.get(txid) ?? null }
    const input = (chosen: BuildInput['coins']): BuildInput => ({ recipients: [{ script: decodeAddress(ownAddress(BIP84(900), 'p2wpkh'))?.script ?? new Uint8Array(), amount: 20_000n }], data: null, feeRate: 10, coins: chosen })
    expect(await buildTransaction(input(coins), BIP84(0), 'mainnet', deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect((await buildTransaction(input([coins[0] as BuildInput['coins'][number]]), BIP84(0), 'mainnet', deps)).ok).toBe(true)
  })
})
