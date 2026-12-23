import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../../wallet/account.js'
import { BTC_PSBT, signBtcPayload, type BtcSigner } from '../../sign-payloads/btc.js'
import { decodeAddress, dustLimit, encodeAddress } from '../btc-address.js'
import { buildableCoins, buildTransaction, dataScriptOf, MAX_PROOF_READS, type BuildDeps, type BuildInput, type CoinArg } from '../btc-build.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../btc-paths.js'
import { derivationsOf, MAX_PSBT_INPUTS, readPsbt, viewInputs, viewOutputs } from '../psbt-inspect.js'
import { BIP84, BIP86, funding, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt, type Funding } from './psbt-fixtures.js'

const OUT = ownAddress(BIP84(900), 'p2wpkh')

interface Wallet {
  readonly deps: BuildDeps
  readonly asked: string[]
  readonly read: string[]
}

/** Coins at own addresses, each the output of a funding transaction the fake network can return. */
function wallet (extra: Partial<BuildDeps> = {}, replies: Map<string, Uint8Array | null> = new Map()): Wallet & { coin: (path: string, sats: number, kind?: 'p2wpkh' | 'p2tr', salt?: number) => CoinArg, funded: Map<string, Funding> } {
  const asked: string[] = []
  const read: string[] = []
  const funded = new Map<string, Funding>()
  const deps: BuildDeps = {
    publicKey: async (_scheme, path) => { asked.push(path); const key = publicKeyAt(path); return key.length === 0 ? null : key },
    getTransaction: async (txid) => { read.push(txid); return replies.has(txid) ? replies.get(txid) ?? null : funded.get(txid)?.raw ?? null },
    ...extra
  }
  let salt = 100
  const coin = (path: string, sats: number, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', given = salt += 1): CoinArg => {
    const made = funding([{ script: ownScript(path, kind), amount: BigInt(sats) }], given)
    funded.set(made.txid, made)
    return { txid: made.txid, index: 0, sats, address: ownAddress(path, kind) }
  }
  return { deps, asked, read, coin, funded }
}

const pay = (address: string, sats: number): BuildInput['recipients'][number] => ({ script: decodeAddress(address)?.script ?? new Uint8Array(), amount: BigInt(sats) })
const input = (coins: CoinArg[], recipients = [pay(OUT, 50_000)], feeRate = 10, data: Uint8Array | null = null): BuildInput => ({ recipients, data, feeRate, coins })

describe('building a payment', () => {
  it('spends enough coins, pays the recipient, sends change to the next internal key and pays the asked rate', async () => {
    const w = wallet()
    const coins = [w.coin(BIP84(0), 30_000), w.coin(BIP84(0, 1), 40_000), w.coin(BIP84(0), 60_000)]
    const built = await buildTransaction(input(coins), BIP84(0), 'mainnet', w.deps)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    const views = viewInputs(tx)
    const outputs = viewOutputs(tx)
    const spent = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n)
    expect(views.every((view) => view.proof === 'previous-transaction')).toBe(true)
    expect(outputs[0]).toMatchObject({ amount: 50_000n })
    expect(hex.encode(outputs[0]?.script ?? new Uint8Array())).toBe(hex.encode(decodeAddress(OUT)?.script ?? new Uint8Array()))
    expect(outputs).toHaveLength(2)
    expect(hex.encode(outputs[1]?.script ?? new Uint8Array())).toBe(hex.encode(ownScript(BIP84(0, 1), 'p2wpkh')))
    expect(BigInt(built.feeSats) + BigInt(built.changeSats) + 50_000n).toBe(spent)
    expect(outputs[1]?.amount).toBe(BigInt(built.changeSats))
    expect(built.changeAddress).toBe(ownAddress(BIP84(0, 1), 'p2wpkh'))
    const vsize = Math.ceil((built.feeSats) / 10)
    expect(vsize).toBeGreaterThan(100)
    expect(vsize).toBeLessThan(260)
  })

  it('lists, for every input and the change output, the key it comes from with a zero fingerprint', async () => {
    const w = wallet()
    const built = await buildTransaction(input([w.coin(BIP84(3), 100_000)]), BIP84(3), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    expect(derivationsOf(tx.getInput(0)).ecdsa).toMatchObject([{ fingerprint: 0, path: BIP84(3) }])
    expect(tx.getOutput(1).bip32Derivation).toBeDefined()
    expect(derivationsOf(tx.getInput(0)).ecdsa[0]?.publicKey).toEqual(publicKeyAt(BIP84(3)))
  })

  it('signals replacement and signs and finalizes through the signer, end to end', async () => {
    const w = wallet()
    const built = await buildTransaction(input([w.coin(BIP84(0), 100_000)]), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    expect(tx.getInput(0).sequence).toBe(0xfffffffd)
    const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path) }
    const request: SignRequest = { scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: BTC_PSBT, payload: built.psbt, context: { chain: 'bitcoin', network: 'mainnet' } }
    const signed = signBtcPayload(request, signer)
    expect(signed.ok).toBe(true)
  })

  it('builds for taproot without reading any previous transaction, and the signer signs it with the path algorithm', async () => {
    const w = wallet()
    const coin = w.coin(BIP86(0), 100_000, 'p2tr')
    const built = await buildTransaction(input([coin]), BIP86(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    expect(w.read).toEqual([])
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    expect(viewInputs(tx)[0]).toMatchObject({ proof: 'taproot-commitment', kind: 'p2tr' })
    expect(derivationsOf(tx.getInput(0)).taproot).toMatchObject([{ fingerprint: 0, path: BIP86(0) }])
    const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path) }
    expect(signBtcPayload({ scheme: SCHNORR_SCHEME, path: BIP86(0), payloadType: BTC_PSBT, payload: built.psbt, context: {} }, signer).ok).toBe(true)
  })

  it('builds for testnet and regtest addresses with the coin type of those networks', async () => {
    const w = wallet()
    const path = BIP84(0, 0, 1)
    const coin = w.coin(path, 100_000)
    const testnetCoin = { ...coin, address: ownAddress(path, 'p2wpkh', 'testnet') }
    const to = ownAddress(BIP84(900, 0, 1), 'p2wpkh', 'testnet')
    const built = await buildTransaction(input([testnetCoin], [pay(to, 40_000)]), path, 'testnet', w.deps)
    expect(built.ok).toBe(true)
    if (built.ok) expect(built.changeAddress).toBe(ownAddress(BIP84(0, 1, 1), 'p2wpkh', 'testnet'))
    expect((await buildTransaction(input([testnetCoin], [pay(to, 40_000)]), path, 'mainnet', w.deps)).ok).toBe(false)
  })

  it('adds a data output of at most 80 bytes and lets the fee cover it', async () => {
    const w = wallet()
    const coins = [w.coin(BIP84(0), 100_000)]
    const small = await buildTransaction(input(coins, [pay(OUT, 50_000)], 10, new TextEncoder().encode('hello')), BIP84(0), 'mainnet', w.deps)
    const none = await buildTransaction(input(coins), BIP84(0), 'mainnet', w.deps)
    if (!small.ok || !none.ok) throw new Error('build failed')
    expect(small.feeSats).toBeGreaterThan(none.feeSats)
    const tx = readPsbt(small.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    expect(hex.encode(viewOutputs(tx)[1]?.script ?? new Uint8Array())).toBe('6a0568656c6c6f')
    expect(hex.encode(dataScriptOf(new Uint8Array(76)))).toMatch(/^6a4c4c/)
    expect(dataScriptOf(new Uint8Array(75))[1]).toBe(75)
    const tooBig = await buildTransaction(input(coins, [pay(OUT, 50_000)], 10, new Uint8Array(81)), BIP84(0), 'mainnet', w.deps)
    expect(tooBig).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})

describe('change', () => {
  it('goes to the internal address at the index of the site\'s own, whatever else the coins use', async () => {
    const w = wallet()
    const built = await buildTransaction(input([w.coin(BIP84(4, 1), 100_000)]), BIP84(4), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    expect(built.changeAddress).toBe(ownAddress(BIP84(4, 1), 'p2wpkh'))
  })

  it('is left out when what remains would be dust, and the fee takes it', async () => {
    const w = wallet()
    const coins = [w.coin(BIP84(0), 51_300)]
    const built = await buildTransaction(input(coins, [pay(OUT, 50_000)]), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    expect(built.changeSats).toBe(0)
    expect(built.changeAddress).toBeNull()
    expect(built.feeSats).toBe(1_300)
    expect(readPsbt(built.psbt)?.outputsLength).toBe(1)
  })
})

describe('what it refuses', () => {
  it('refuses when the coins do not cover the payment and the fee', async () => {
    const w = wallet()
    expect(await buildTransaction(input([w.coin(BIP84(0), 50_100)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'insufficient' })
  })

  it('refuses a coin whose address is not one of the account keys, one of another kind and one of another network', async () => {
    const w = wallet()
    const mine = w.coin(BIP84(0), 100_000)
    const strangerCoin = { ...mine, address: OUT }
    const taproot = w.coin(BIP86(0), 100_000, 'p2tr')
    const testnet = { ...mine, address: ownAddress(BIP84(0), 'p2wpkh', 'testnet') }
    for (const coins of [[mine, strangerCoin], [mine, taproot], [testnet]]) {
      expect(await buildTransaction(input(coins), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
  })

  it('refuses a coin at another index of the same account, and accepts one at a high index of the site\'s own', async () => {
    const w = wallet()
    expect(await buildTransaction(input([w.coin(BIP84(2), 100_000)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(w.asked.length).toBeLessThanOrEqual(2)
    const high = wallet()
    expect((await buildTransaction(input([high.coin(BIP84(70), 100_000)]), BIP84(70), 'mainnet', high.deps)).ok).toBe(true)
    const change = wallet()
    expect((await buildTransaction(input([change.coin(BIP84(70, 1), 100_000)]), BIP84(70), 'mainnet', change.deps)).ok).toBe(true)
  })

  it('refuses with unavailable when the Account or the network read rejects', async () => {
    const w = wallet({ publicKey: async () => { throw new Error('locked') } })
    expect(await buildTransaction(input([w.coin(BIP84(0), 100_000)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('leaves an input unproven, without failing the build, when the read rejects, and reads one transaction once', async () => {
    const failing = wallet({ getTransaction: async () => { throw new Error('offline') } })
    const built = await buildTransaction(input([failing.coin(BIP84(0), 100_000)]), BIP84(0), 'mainnet', failing.deps)
    expect(built.ok).toBe(true)
    const w = wallet()
    const made = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 30_000n }, { script: ownScript(BIP84(0), 'p2wpkh'), amount: 30_000n }, { script: ownScript(BIP84(0), 'p2wpkh'), amount: 30_000n }], 7)
    w.funded.set(made.txid, made)
    const coins = [0, 1, 2].map((index) => ({ txid: made.txid, index, sats: 30_000, address: ownAddress(BIP84(0), 'p2wpkh') }))
    const spent = await buildTransaction(input(coins, [pay(OUT, 80_000)]), BIP84(0), 'mainnet', w.deps)
    expect(spent.ok).toBe(true)
    expect(w.read).toEqual([made.txid])
  })

  it('refuses arguments that make no sense', async () => {
    const w = wallet()
    const coin = w.coin(BIP84(0), 100_000)
    const good = input([coin])
    const cases: BuildInput[] = [
      { ...good, recipients: [] },
      { ...good, recipients: [pay(OUT, dustLimit(decodeAddress(OUT)?.script ?? new Uint8Array()) - 1)] },
      { ...good, feeRate: 0 },
      { ...good, feeRate: 6000 },
      { ...good, feeRate: Number.NaN },
      { ...good, coins: [] },
      { ...good, coins: [coin, coin] },
      { ...good, coins: [{ ...coin, txid: 'zz' }] },
      { ...good, coins: [{ ...coin, sats: 0 }] },
      { ...good, coins: [{ ...coin, index: -1 }] },
      { ...good, coins: [{ ...coin, sats: 1.5 }] }
    ]
    for (const [at, bad] of cases.entries()) expect(await buildTransaction(bad, BIP84(0), 'mainnet', w.deps), String(at)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await buildTransaction(good, "m/44'/60'/0'/0/0", 'mainnet', w.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('is unavailable when the Account will not give the change key', async () => {
    const w = wallet({ publicKey: async (_scheme, path) => (path.includes('/1/') ? null : publicKeyAt(path)) })
    expect(await buildTransaction(input([w.coin(BIP84(0), 100_000)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('coins at the receive addresses the caller was given beside its own', () => {
  const asked = (w: ReturnType<typeof wallet>, path: string): boolean => w.asked.includes(path)

  it('spends them with the main address\'s coins, keeps the change at change 0, and reads the keys of the extra indexes only when a coin is not at the caller\'s own two addresses', async () => {
    const w = wallet({ ownIndexes: [1, 4] })
    const alone = await buildTransaction(input([w.coin(BIP84(0), 100_000)]), BIP84(0), 'mainnet', w.deps)
    expect(alone.ok).toBe(true)
    expect(asked(w, BIP84(1)) || asked(w, BIP84(4))).toBe(false)
    const coins = [w.coin(BIP84(0), 30_000), w.coin(BIP84(4), 40_000), w.coin(BIP84(1), 80_000)]
    const built = await buildTransaction(input(coins, [pay(OUT, 120_000)]), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    const tx = readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>
    expect(tx.inputsLength).toBe(3)
    expect(derivationsOf(tx.getInput(1)).ecdsa).toMatchObject([{ path: BIP84(4) }])
    expect(derivationsOf(tx.getInput(2)).ecdsa).toMatchObject([{ path: BIP84(1) }])
    expect(built.changeAddress).toBe(ownAddress(BIP84(0, 1), 'p2wpkh'))
  })

  it('signs through the signer once the request names the indexes, and not without them', async () => {
    const w = wallet({ ownIndexes: [3] })
    const built = await buildTransaction(input([w.coin(BIP84(0), 40_000), w.coin(BIP84(3), 80_000)], [pay(OUT, 100_000)]), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } }
    const request: SignRequest = { scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: BTC_PSBT, payload: built.psbt, context: { chain: 'bitcoin', network: 'mainnet' } }
    const without = signBtcPayload(request, signer)
    expect(without.ok && readPsbt(without.signature)?.getInput(1).finalScriptWitness).toBeFalsy()
    const named = signBtcPayload({ ...request, ownIndexes: [3] }, signer)
    expect(named.ok && readPsbt(named.signature)?.getInput(1).finalScriptWitness).toBeTruthy()
  })

  it('refuses a coin at an index the caller was not given, at the change address of a given index, and any coin when the caller was given none', async () => {
    const w = wallet({ ownIndexes: [1] })
    expect(await buildTransaction(input([w.coin(BIP84(2), 100_000)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await buildTransaction(input([w.coin(BIP84(1, 1), 100_000)]), BIP84(0), 'mainnet', w.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    const none = wallet()
    expect(await buildTransaction(input([none.coin(BIP84(1), 100_000)]), BIP84(0), 'mainnet', none.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
    const empty = wallet({ ownIndexes: [] })
    expect(await buildTransaction(input([empty.coin(BIP84(1), 100_000)]), BIP84(0), 'mainnet', empty.deps)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('reads a malformed list of indexes as none', async () => {
    for (const ownIndexes of [[-1], [1.5], [2 ** 31], Array.from({ length: 101 }, (_, at) => at + 1)]) {
      const w = wallet({ ownIndexes })
      expect(await buildTransaction(input([w.coin(BIP84(1), 100_000)]), BIP84(0), 'mainnet', w.deps), JSON.stringify(ownIndexes).slice(0, 30)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
  })

  it('builds taproot coins at the given indexes with the path algorithm', async () => {
    const w = wallet({ ownIndexes: [2] })
    const built = await buildTransaction(input([w.coin(BIP86(2), 100_000, 'p2tr')]), BIP86(0), 'mainnet', w.deps)
    expect(built.ok).toBe(true)
  })
})

describe('the proof of each amount', () => {
  it('reads the previous transaction of each segwit input, at most the cap, and keeps only one that proves the input', async () => {
    const replies = new Map<string, Uint8Array | null>()
    const w = wallet({}, replies)
    const coin = w.coin(BIP84(0), 100_000)
    const other = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 99_000n }], 7)
    replies.set(coin.txid, other.raw)
    const built = await buildTransaction(input([coin]), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    expect(viewInputs(readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>)[0]).toMatchObject({ proof: 'none', amount: null })
    expect(w.read).toEqual([coin.txid])
  })

  it('leaves the rest unproven when more inputs are spent than it will read', async () => {
    const w = wallet()
    const coins = Array.from({ length: MAX_PROOF_READS + 5 }, (_, at) => w.coin(BIP84(0), 1_000, 'p2wpkh', 1000 + at))
    const built = await buildTransaction(input(coins, [pay(OUT, 25_000)], 1), BIP84(0), 'mainnet', w.deps)
    if (!built.ok) throw new Error('build failed')
    const proofs = viewInputs(readPsbt(built.psbt) as NonNullable<ReturnType<typeof readPsbt>>).map((view) => view.proof)
    expect(w.read.length).toBeLessThanOrEqual(MAX_PROOF_READS)
    expect(proofs.filter((proof) => proof === 'previous-transaction').length).toBeLessThanOrEqual(MAX_PROOF_READS)
  })
})

describe('the encoding of the addresses used here', () => {
  it('matches the published first receiving address', () => {
    expect(encodeAddress(ownScript(BIP84(0), 'p2wpkh'), 'mainnet')).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu')
  })
})

describe('the coins one payment can be built from', () => {
  const txidOf = (n: number): string => n.toString(16).padStart(64, '0')
  const coinOf = (n: number, sats: number, txid = txidOf(n), index = 0): CoinArg => ({ txid, index, sats, address: 'bc1qsomewhere' })

  it('are all of them while one build can prove and fit them, the largest first', () => {
    const coins = [coinOf(1, 500), coinOf(2, 9_000), coinOf(3, 70)]
    expect(buildableCoins(coins).map((coin) => coin.sats)).toEqual([9_000, 500, 70])
    expect(buildableCoins([])).toEqual([])
  })

  it('keep the largest coins of at most as many funding transactions as one build reads the proof of, when each coin has a transaction of its own', () => {
    const coins = Array.from({ length: MAX_PROOF_READS + 5 }, (_, at) => coinOf(at, 1_000 + at))
    const kept = buildableCoins(coins)
    expect(kept).toHaveLength(MAX_PROOF_READS)
    expect(kept.map((coin) => coin.sats)).toEqual(coins.slice(5).map((coin) => coin.sats).reverse())
    expect(new Set(kept.map((coin) => coin.txid)).size).toBe(MAX_PROOF_READS)
  })

  it('count a funding transaction once for all the coins it funds, so a batch payout does not use up the proofs', () => {
    const shared = txidOf(900)
    const coins = [...Array.from({ length: 10 }, (_, at) => coinOf(0, 10 + at, shared, at)), ...Array.from({ length: MAX_PROOF_READS }, (_, at) => coinOf(at + 1, 5_000 + at))]
    const kept = buildableCoins(coins)
    expect(new Set(kept.map((coin) => coin.txid)).size).toBeLessThanOrEqual(MAX_PROOF_READS)
    expect(kept.some((coin) => coin.txid === shared)).toBe(false)
    expect(buildableCoins([...coins.slice(0, 10), ...coins.slice(10, 10 + MAX_PROOF_READS - 1)]).filter((coin) => coin.txid === shared)).toHaveLength(10)
  })

  it('are at most as many as one transaction has inputs', () => {
    const coins = Array.from({ length: MAX_PSBT_INPUTS + 20 }, (_, at) => coinOf(0, 1_000 + at, txidOf(1 + (at % 3)), at))
    const kept = buildableCoins(coins)
    expect(kept).toHaveLength(MAX_PSBT_INPUTS)
    expect(Math.min(...kept.map((coin) => coin.sats))).toBe(1_020)
  })

  it('are the same coins whatever order they come in', () => {
    const coins = Array.from({ length: MAX_PROOF_READS + 5 }, (_, at) => coinOf(at, 1_000 + (at % 7)))
    expect(buildableCoins([...coins].reverse())).toEqual(buildableCoins(coins))
  })
})
