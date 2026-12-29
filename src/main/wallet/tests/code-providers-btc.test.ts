import { schnorr } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { SigHash, Transaction } from '@scure/btc-signer'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { readPsbt } from '../../../packages/coin-lib/btc/psbt-inspect.js'
import { swapRefundPath } from '../../../packages/coin-lib/btc/btc-format.js'
import { BIP84, BIP86, buildPsbt, funding, MASTER_FINGERPRINT, ownAddress, ownScript, publicKeyAt } from '../../../packages/coin-lib/btc/tests/psbt-fixtures.js'
import { swapFixture } from '../../../packages/coin-lib/btc/tests/swap-fixtures.js'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { verifySimple } from '../../../packages/coin-lib/btc/bip322.js'
import { decodeAddress } from '../../../packages/coin-lib/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../packages/coin-lib/btc/btc-signed.js'
import { allocateGroup, MAIN_GROUP_ID, setSiteChoice } from '../../../wallet/address-groups.js'
import { paymentsFreshAddress } from '../fresh-address.js'
import { BTC_ADDRESS_0, codeOf, INTEGRATION, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const paymentsFreshBitcoin = (service: Parameters<typeof paymentsFreshAddress>[0]): ReturnType<typeof paymentsFreshAddress> => paymentsFreshAddress(service, 'BTC_0_1', 'Bitcoin')

afterEach(() => { setProblemNoter(() => undefined) })

const outside = hex.decode('0014' + '11'.repeat(20))
const own = (index: number): Uint8Array => ownScript(BIP84(index), 'p2wpkh')

const spend = (index: number, proof: boolean) => ({ script: own(index), amount: 100_000n, path: BIP84(index), fingerprint: MASTER_FINGERPRINT, proof })

/** A payment of 90,000 sats out of one coin of the main address, with its 9,000 sat change coming back. */
function payment (proof: boolean) {
  return buildPsbt([spend(0, proof)], [{ script: outside, amount: 90_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }])
}

async function ready (): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  const fixture = await walletFixture({})
  fixture.auto.answer = 'confirm'
  return { fixture, tab: fixture.newTab(1) }
}

describe('the addresses of BTC_0_1', () => {
  it('answers the native segwit address of the first account, and the lists a site may choose', async () => {
    const { fixture, tab } = await ready()
    await expect(fixture.call('BTC_0_1', 'getAddresses', [], { tab })).resolves.toEqual([BTC_ADDRESS_0])
    const lists = await fixture.call('BTC_0_1', 'getAddressLists', [], { tab }) as Array<{ id: string, isDefault: boolean }>
    expect(lists.map((list) => list.id)).toEqual(['builtin:btc-bip84', 'builtin:btc-bip86'])
    expect(lists.filter((list) => list.isDefault).map((list) => list.id)).toEqual(['builtin:btc-bip84'])
  })
})

describe('a Bitcoin payment', () => {
  it('is signed after Confirm when the input carries the transaction that proves its amount, with its change shown as the person\'s own', async () => {
    const { fixture, tab } = await ready()
    const built = payment(true)
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [built.bytes], { tab }) as { psbt: Uint8Array, txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const [sheet] = fixture.sheets
    expect(sheet?.spec.verb).toBe('sign with your account')
    expect(sheet?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a Bitcoin payment', payload: true })
    expect(sheet?.spec.risk).toBe('high')
    const shown = `${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`
    expect(shown).toContain('0.0009 BTC')
    expect(shown).toContain('0.00009 BTC comes back to you')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-psbt', outcome: 'signed', path: BIP84(0) })
  })

  it('reads the proof of an input from the network, bound to the read-only code, when the page supplied none', async () => {
    const { fixture, tab } = await ready()
    const made = funding([{ script: own(0), amount: 100_000n }], 1)
    const proof = (fn: string, args: readonly unknown[]): unknown => fn === 'getTransaction' && args[0] === made.txid ? { raw: made.raw, height: null, confirmations: 0 } : null
    fixture.reply.btc = proof
    // The fixture hands a read through the read-only code to its Ethereum node.
    fixture.reply.eth = proof
    const built = payment(false)
    // The input is the one the made funding pays, so the read finds its proof.
    const bare = buildPsbt([{ ...spend(0, false), txid: made.txid }], [{ script: outside, amount: 90_000n }])
    await fixture.call('BTC_0_1', 'signTransaction', [bare.bytes], { tab })
    expect(fixture.netCalls.filter((entry) => entry.fn === 'getTransaction')).toEqual([{ code: 'BTC_NET_0_1_READONLY', fn: 'getTransaction' }])
    expect(readPsbt(built.bytes)).not.toBeNull()
    expect(fixture.sheets[0]?.spec.risk).toBe('high')
  })

  it('is refused by the Account, with the reason on the sheet, when nothing proves the amount of an input', async () => {
    const { fixture, tab } = await ready()
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [payment(false).bytes], { tab }))).toBe('unavailable')
    const [sheet] = fixture.sheets
    expect(sheet?.spec.risk).toBe('severe')
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toMatch(/cannot be checked/)
    expect(sheet?.failures).toHaveLength(1)
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('is refused in words of its own, before any sheet and with the Account asked for nothing, when an input of the person\'s names a hash type the wallet never signs', async () => {
    const noted: Array<{ area?: string, summary: string, code?: string, detail?: string }> = []
    setProblemNoter((problem) => { noted.push(problem); return 'n1' })
    const { fixture, tab } = await ready()
    const naming = (sighashType: number) => buildPsbt([{ ...spend(0, true), sighashType }], [{ script: outside, amount: 90_000n }])
    for (const type of [SigHash.NONE, SigHash.SINGLE_ANYONECANPAY]) {
      const refused = await fixture.call('BTC_0_1', 'signTransaction', [naming(type).bytes], { tab }).then(() => null, (error: unknown) => error as { code: string, message: string })
      expect(refused, String(type)).toMatchObject({ code: 'unavailable', message: 'Fixture Crypto: An input to sign names a hash type this wallet does not sign. It signs SIGHASH_ALL, and Default or All for a Taproot input.' })
    }
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.struck).toEqual([])
    expect(fixture.log.recent().every((line) => line.outcome !== 'signed')).toBe(true)
    // Each refusal leaves a fixed line and a note for a report, with no site, address or amount in them.
    expect(fixture.logs).toHaveLength(2)
    expect(noted.map((problem) => problem.code)).toEqual(['crypto-refused-request', 'crypto-refused-request'])
    expect(JSON.stringify([fixture.logs, noted])).not.toMatch(/shop\.example|bc1|90000|90,000/)
    // The same payment naming ALL is signed after Confirm: only the hash type was in the way.
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [naming(SigHash.ALL).bytes], { tab }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    expect(fixture.sheets).toHaveLength(1)
  })

  it('reads a mix of native segwit and taproot inputs with no proof as unchecked and severe, and the Account signs none of it', async () => {
    const { fixture, tab } = await ready()
    const taproot = { script: ownScript(BIP86(0), 'p2tr'), amount: 5000n, path: BIP86(0), kind: 'p2tr' as const, fingerprint: MASTER_FINGERPRINT }
    const mixed = buildPsbt([spend(0, false), taproot], [{ script: outside, amount: 100_000n }])
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [mixed.bytes], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.spec.risk).toBe('severe')
    expect(`${fixture.sheets[0]?.spec.facts.headline ?? ''} ${(fixture.sheets[0]?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toMatch(/cannot be checked/)
    expect(fixture.operate).toHaveBeenCalledTimes(1)
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('signs a mix whose native segwit input is proven on its taproot input\'s witness amount alone, while the sheet still reads the fee as unchecked and severe', async () => {
    const { fixture, tab } = await ready()
    const taproot = { script: ownScript(BIP86(0), 'p2tr'), amount: 5000n, path: BIP86(0), kind: 'p2tr' as const, fingerprint: MASTER_FINGERPRINT }
    const mixed = buildPsbt([spend(0, true), taproot], [{ script: outside, amount: 100_000n }])
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [mixed.bytes], { tab }) as { psbt: Uint8Array }
    expect(signed.psbt.length).toBeGreaterThan(0)
    expect(`${fixture.sheets[0]?.spec.facts.headline ?? ''} ${(fixture.sheets[0]?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toMatch(/fee cannot be checked/)
    expect(fixture.sheets[0]?.spec.risk).toBe('severe')
  })

  it('builds a transaction from the coins the page lists, reading the keys of the caller\'s own account', async () => {
    const { fixture, tab } = await ready()
    const made = funding([{ script: own(0), amount: 100_000n }], 1)
    const built = await fixture.call('BTC_0_1', 'buildTransaction', [[{ address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amountSats: 50_000 }], 2, [{ txid: made.txid, index: 0, sats: 100_000, address: BTC_ADDRESS_0 }]], { tab }) as { psbt: Uint8Array, feeSats: number }
    expect(built.feeSats).toBeGreaterThan(0)
    expect(fixture.sheets).toEqual([])
  })

  it('signs a message after Confirm and answers the BIP-322 text', async () => {
    const { fixture, tab } = await ready()
    const signature = await fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }) as string
    expect(signature.length).toBeGreaterThan(40)
    expect(fixture.sheets[0]?.spec.verb).toBe('sign with your account')
    expect(fixture.sheets[0]?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'sign a message', payload: true })
    expect(fixture.sheets[0]?.spec.risk).toBe('medium')
    expect(fixture.sheets[0]?.spec.facts.headline).not.toContain('prove it')
    expect(JSON.stringify(fixture.log.recent())).not.toContain('prove it')
  })

  it('logs neither the message nor what the person was shown when the person rejects', async () => {
    const { fixture, tab } = await ready()
    fixture.auto.answer = 'reject'
    expect(await codeOf(fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }))).toBe('denied')
    expect(fixture.log.recent()).toHaveLength(1)
    expect(JSON.stringify(fixture.log.recent())).not.toContain('prove it')
  })
})

describe('a site whose address is a Taproot one', () => {
  const TAPROOT = ownAddress(BIP86(0), 'p2tr')
  const script = ownScript(BIP86(0), 'p2tr')

  async function onTaproot (replace?: Parameters<typeof walletFixture>[0]): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
    const fixture = await walletFixture(replace)
    fixture.auto.answer = 'confirm'
    expect(fixture.triage.edit((state) => setSiteChoice(state, { principal: SITE, code: 'BTC_0_1', groupId: MAIN_GROUP_ID, listId: 'builtin:btc-bip86' }))).toMatchObject({ ok: true })
    const tab = fixture.newTab(1)
    expect(await fixture.call('BTC_0_1', 'getAddresses', [], { tab })).toEqual([TAPROOT])
    return { fixture, tab }
  }
  const coin = { script, amount: 100_000n, path: BIP86(0), kind: 'p2tr' as const, fingerprint: MASTER_FINGERPRINT, proof: true }
  const spending = (): Uint8Array => buildPsbt([coin], [{ script: outside, amount: 90_000n }, { script: ownScript(BIP86(0, 1), 'p2tr'), amount: 9_000n }]).bytes

  it('has a payment signed by the key of that address, under the scheme the key signs with, and counts nothing against the Crypto', async () => {
    const { fixture, tab } = await onTaproot()
    const payment = spending()
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [payment], { tab }) as { psbt: Uint8Array, txHex: string }
    const [witness] = Transaction.fromRaw(hex.decode(signed.txHex), { allowUnknownOutputs: true }).getInput(0).finalScriptWitness ?? []
    const digest = (readPsbt(payment) as Transaction).preimageWitnessV1(0, [script], SigHash.DEFAULT, [100_000n])
    expect(schnorr.verify(witness as Uint8Array, digest, script.subarray(2))).toBe(true)
    expect(`${fixture.sheets[0]?.spec.facts.headline ?? ''} ${(fixture.sheets[0]?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('0.00009 BTC comes back to you')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-psbt', outcome: 'signed', path: BIP86(0), scheme: 'secp256k1-schnorr' })
    expect(fixture.logs).toEqual([])
  })

  it('has a message signed that verifies for that address and no other message', async () => {
    const { fixture, tab } = await onTaproot()
    const signature = await fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }) as string
    const text = (words: string): Uint8Array => new TextEncoder().encode(words)
    expect([verifySimple(TAPROOT, text('prove it'), signature), verifySimple(TAPROOT, text('prove it.'), signature)]).toEqual([true, false])
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-bip322', outcome: 'signed', path: BIP86(0), scheme: 'secp256k1-schnorr' })
  })

  it.each([
    ['the receive key at another index', { scheme: 'secp256k1-schnorr', path: BIP86(1) }],
    ['the change key of the same index', { scheme: 'secp256k1-schnorr', path: BIP86(0, 1) }],
    ['the native segwit key of the same index', { scheme: 'secp256k1-ecdsa', path: BIP84(0) }]
  ])('signs nothing, and draws no sheet, for a Crypto that asks for %s', async (_name, other) => {
    const { fixture, tab } = await onTaproot({ replace: { prepare: async (args, own) => {
      const reply = await own() as { ok: boolean, kind?: string, request?: object }
      return reply.kind === 'sign' && (args[2] as { path: string }).path !== '' ? { ...reply, request: { ...reply.request, ...other } } : reply
    } } })
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [spending()], { tab }))).toBe('unavailable')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('signs nothing, and draws no sheet, when the Account holds a key of another kind at the path under the scheme the Crypto names', async () => {
    const { fixture, tab } = await onTaproot()
    const real = fixture.account.accountGetKey.bind(fixture.account)
    fixture.account.accountGetKey = async (id, request, scope) => request.scheme === 'secp256k1-schnorr' ? { ok: true, publicKey: new Uint8Array(32).fill(9) } : await real(id, request, scope)
    expect(await codeOf(fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }))).toBe('unavailable')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('the refund of a swap, which only the browser asks for', () => {
  const internal = async (fixture: WalletFixture, fn: string, args: unknown[], options: { sender?: number, background?: true } = {}): Promise<unknown> =>
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', fn, args, { onBehalfOf: SITE, ...options })

  it('is refused to a page, in both its groups, as for a code nothing defines', async () => {
    const { fixture, tab } = await ready()
    expect(await codeOf(fixture.call('BTC_0_1', 'legKey', [4], { tab }))).toBe('denied')
    expect(await codeOf(fixture.call('BTC_0_1', 'signLeafSpend', [swapFixture(4).refund(own(0)), 4], { tab }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('answers the key of the swap-refund chain at an index, from the Account', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    expect(await internal(fixture, 'legKey', [4], { sender: 4 })).toEqual(publicKeyAt(swapRefundPath('mainnet', 4)))
    expect(await codeOf(internal(fixture, 'legKey', [-1], { sender: 4 }))).toBe('invalid')
  })

  it('is signed after Confirm for the address the call was made for, in words that say what it is, and the finished transaction is final', async () => {
    const { fixture } = await ready()
    const swap = swapFixture(4)
    const signed = await internal(fixture, 'signLeafSpend', [swap.refund(own(0)), 4], { background: true }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const [sheet] = fixture.sheets
    expect(sheet?.anchored).toEqual({ kind: 'internal' })
    expect(sheet?.spec.verb).toBe('sign with your account')
    expect(sheet?.spec.facts.rows).toContainEqual({ label: 'Asks you to', value: 'take back the coins of a Lightning payment that did not complete', payload: true })
    expect(sheet?.spec.risk).toBe('medium')
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('Take back 0.0014')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-swap-refund', outcome: 'signed', path: swapRefundPath('mainnet', 4) })
  })

  it('signs nothing the person rejected, and shows no sheet for a refund that pays another address, even one of the same account', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const swap = swapFixture(4)
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(own(1)), 4], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(outside), 4], { sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    fixture.auto.answer = 'reject'
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(own(0)), 4], { sender: 4 }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is signed for a fresh address of the Account named by its path, in the words of taking coins back, and for no other address', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const swap = swapFixture(4)
    const signed = await internal(fixture, 'signLeafSpend', [swap.refund(own(7)), 4, BIP84(7)], { sender: 4 }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const [sheet] = fixture.sheets
    expect(sheet?.spec.risk).toBe('medium')
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('Take back 0.0014')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-swap-refund', outcome: 'signed', path: swapRefundPath('mainnet', 4) })
    fixture.sheets.length = 0
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(outside), 4, BIP84(7)], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(own(8)), 4, BIP84(7)], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signLeafSpend', [swap.refund(own(7)), 4, 'm/84\'/0\'/0\'/2/7'], { sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
  })

  it('is signed for the address the wallet gave when the refund fell due, from the fresh address through the Crypto to the signer, and the refund pays exactly that address', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const fresh = await paymentsFreshBitcoin(fixture.service)(() => undefined, new AbortController().signal)
    if (!fresh.ok) throw new Error(fresh.reason)
    expect(fresh.path).toBe(BIP84(1))
    const script = decodeAddress(fresh.address)?.script as Uint8Array
    const signed = await internal(fixture, 'signLeafSpend', [swapFixture(4).refund(script), 4, fresh.path], { sender: 4 }) as { txHex: string }
    expect(readSignedBitcoinTransaction(hex.decode(signed.txHex))?.outputs.map((output) => hex.encode(output.script))).toEqual([hex.encode(script)])
    expect(`${fixture.sheets[0]?.spec.facts.headline ?? ''}`).toContain('Take back')
  })

  it('does not hand the refund keys to a payment: the same PSBT asked as a payment signs nothing', async () => {
    const { fixture, tab } = await ready()
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [swapFixture(4).refund(own(0))], { tab }))).toBe('unavailable')
    expect(fixture.log.recent().every((line) => line.outcome !== 'signed')).toBe(true)
  })
})

describe('a payment spending the coins of an address the wallet took for the person\'s own receiving', () => {
  const internal = async (fixture: WalletFixture, fn: string, args: unknown[]): Promise<unknown> =>
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', fn, args, { onBehalfOf: SITE, sender: 4 })

  /** A payment of 90,000 sats out of the main address's coin and the coin at `index`, with 9,000 sats of change to change 0. */
  const spendingIndex = (index: number) => buildPsbt([spend(0, true), spend(index, true)], [{ script: outside, amount: 190_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }])

  /** A payment out of the coin at `index` alone. */
  const spendingOnly = (index: number) => buildPsbt([spend(index, true)], [{ script: outside, amount: 90_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }])

  async function withRefund (): Promise<{ fixture: WalletFixture, index: number, refunded: ReturnType<typeof spendingIndex> }> {
    const { fixture } = await ready()
    fixture.newTab(4)
    const fresh = await paymentsFreshBitcoin(fixture.service)(() => undefined, new AbortController().signal)
    if (!fresh.ok) throw new Error(fresh.reason)
    expect(fresh.path).toBe(BIP84(1))
    return { fixture, index: 1, refunded: spendingIndex(1) }
  }

  it('signs the main address\'s coin and the refund\'s coin together for the payments, with the index named to the Account and the change shown as the person\'s own', async () => {
    const { fixture, refunded } = await withRefund()
    const signed = await internal(fixture, 'signTransaction', [refunded.bytes]) as { psbt: Uint8Array, txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const done = readPsbt(signed.psbt)
    expect([0, 1].map((at) => done?.getInput(at).finalScriptWitness !== undefined)).toEqual([true, true])
    const job = fixture.signerJobs.filter((made) => made.kind === 'sign').at(-1)
    expect(job).toMatchObject({ ownIndexes: [1] })
    const [sheet] = fixture.sheets
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('0.00009 BTC comes back to you')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-psbt', outcome: 'signed' })
  })

  it('shows an output to the address at a refund\'s index, which the payment names, as coming back to the person', async () => {
    const { fixture } = await withRefund()
    const toRefund = buildPsbt([spend(0, true), spend(1, true)], [{ script: outside, amount: 190_000n }, { script: ownScript(BIP84(1), 'p2wpkh'), amount: 9_000n }])
    await internal(fixture, 'signTransaction', [toRefund.bytes])
    const [sheet] = fixture.sheets
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('0.00009 BTC comes back to you')
  })

  it('names only the indexes an input of the PSBT spends, and none for a payment that spends the main address alone', async () => {
    const { fixture } = await withRefund()
    await internal(fixture, 'signTransaction', [payment(true).bytes])
    expect(fixture.signerJobs.filter((job) => job.kind === 'sign').at(-1)).not.toHaveProperty('ownIndexes')
  })

  it.each([
    ['a page of a site', SITE],
    ['a page of another site', OTHER_SITE],
    ['an integration', INTEGRATION]
  ])('does not sign the refund\'s coin for %s: the Account is asked with no index named, signs nothing of it and leaves the transaction unfinished', async (_who, caller) => {
    const { fixture, refunded } = await withRefund()
    const tab = fixture.newTab(5, caller === INTEGRATION ? SITE : caller)
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [spendingOnly(1).bytes], { caller, tab }))).toBe('unavailable')
    const mixed = await fixture.call('BTC_0_1', 'signTransaction', [refunded.bytes], { caller, tab }) as { psbt: Uint8Array, txHex: string | null }
    expect(mixed.txHex).toBeNull()
    expect([0, 1].map((at) => readPsbt(mixed.psbt)?.getInput(at).finalScriptWitness !== undefined)).toEqual([true, false])
    const jobs = fixture.signerJobs.filter((job) => job.kind === 'sign')
    expect(jobs).toHaveLength(2)
    for (const job of jobs) expect(job).not.toHaveProperty('ownIndexes')
  })

  it('does not take a call that merely carries the payments\' name for the payments', async () => {
    const { fixture, refunded } = await withRefund()
    const tab = fixture.newTab(5)
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [refunded.bytes], { caller: PAYMENTS_PRINCIPAL, tab }))).toBe('denied')
    expect(fixture.signerJobs.filter((job) => job.kind === 'sign')).toEqual([])
  })

  it('does not sign a coin at an index a site holds of its own, even when the state lists that index among the person\'s', async () => {
    const { fixture } = await withRefund()
    expect(fixture.triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const held = fixture.triage.state().groups.find((group) => group.id === 'site')?.indexes['BTC_0_1'] as number
    expect(fixture.triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: [1, held] } } }))).toMatchObject({ ok: true })
    expect(await codeOf(internal(fixture, 'signTransaction', [spendingOnly(held).bytes]))).toBe('unavailable')
    expect(fixture.signerJobs.filter((job) => job.kind === 'sign').at(-1)).not.toHaveProperty('ownIndexes')
    const signed = await internal(fixture, 'signTransaction', [spendingIndex(1).bytes]) as { txHex: string | null }
    expect(signed.txHex).not.toBeNull()
  })

  it('does not sign a coin at an index the wallet did not take for the person\'s own receiving', async () => {
    const { fixture } = await withRefund()
    expect(await codeOf(internal(fixture, 'signTransaction', [spendingOnly(5).bytes]))).toBe('unavailable')
    expect(fixture.signerJobs.filter((job) => job.kind === 'sign').at(-1)).not.toHaveProperty('ownIndexes')
    expect(fixture.log.recent().every((line) => line.outcome !== 'signed')).toBe(true)
  })

  it('builds from the refund\'s coin for the payments, with the change to change 0, and for no page', async () => {
    const { fixture } = await withRefund()
    const refund = await paymentsFreshBitcoin(fixture.service)(() => undefined, new AbortController().signal)
    expect(refund.ok).toBe(true)
    const kept = fixture.service.ownIndexes('BTC_0_1')
    expect(kept).toEqual([1, 2])
    const coins = [
      { txid: 'ab'.repeat(32), index: 0, sats: 100_000, address: BTC_ADDRESS_0 },
      { txid: 'cd'.repeat(32), index: 0, sats: 100_000, address: ownAddress(BIP84(1), 'p2wpkh') }
    ]
    const outputs = [{ address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amountSats: 150_000 }]
    const built = await internal(fixture, 'buildTransaction', [outputs, 2, coins]) as { psbt: Uint8Array, changeAddress: string | null }
    expect(readPsbt(built.psbt)?.inputsLength).toBe(2)
    expect(built.changeAddress).toBe(ownAddress(BIP84(0, 1), 'p2wpkh'))
    const stranger = [{ txid: 'ef'.repeat(32), index: 0, sats: 100_000, address: ownAddress(BIP84(9), 'p2wpkh') }]
    expect(await codeOf(internal(fixture, 'buildTransaction', [outputs, 2, [...coins.slice(0, 1), ...stranger]]))).toBe('invalid')
    const tab = fixture.newTab(5)
    expect(await codeOf(fixture.call('BTC_0_1', 'buildTransaction', [outputs, 2, coins], { tab }))).toBe('invalid')
    expect(await codeOf(fixture.call('BTC_0_1', 'buildTransaction', [[{ ...outputs[0], amountSats: 50_000 }], 2, coins.slice(0, 1)], { tab }))).toBe('resolved')
  })
})
