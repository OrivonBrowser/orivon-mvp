import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { readPsbt } from '../../../wallet/btc/psbt-inspect.js'
import { swapRefundPath } from '../../../wallet/btc/btc-address-lists.js'
import { BIP84, BIP86, buildPsbt, funding, MASTER_FINGERPRINT, ownScript, publicKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { swapFixture } from '../../../wallet/btc/tests/swap-fixtures.js'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { paymentsFreshBitcoin } from '../bitcoin-own-coins.js'
import { BTC_ADDRESS_0, codeOf, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const outside = hex.decode('0014' + '11'.repeat(20))
const own = (index: number): Uint8Array => ownScript(BIP84(index), 'p2wpkh')

const spend = (index: number, proof: boolean) => ({ script: own(index), amount: 100_000n, path: BIP84(index), fingerprint: MASTER_FINGERPRINT, proof })

/** A payment of 90,000 sats out of one coin of the main address, with its 9,000 sat change coming back. */
function payment (proof: boolean) {
  return buildPsbt([spend(0, proof)], [{ script: outside, amount: 90_000n }, { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }])
}

async function ready (): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  const fixture = await walletFixture()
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
    expect(sheet?.spec.verb).toBe('sign a Bitcoin payment')
    expect(sheet?.spec.risk).toBe('high')
    const shown = `${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`
    expect(shown).toContain('0.0009 BTC')
    expect(shown).toContain('0.00009 BTC comes back to you')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-psbt', outcome: 'signed', path: BIP84(0) })
  })

  it('reads the proof of an input from the network, bound to the read-only code, when the page supplied none', async () => {
    const { fixture, tab } = await ready()
    const made = funding([{ script: own(0), amount: 100_000n }], 1)
    fixture.reply.btc = (fn, args) => fn === 'getTransaction' && args[0] === made.txid ? { raw: made.raw, height: null, confirmations: 0 } : null
    const built = payment(false)
    // The input is the one the made funding pays, so the read finds its proof.
    const bare = buildPsbt([{ ...spend(0, false), txid: made.txid }], [{ script: outside, amount: 90_000n }])
    await fixture.call('BTC_0_1', 'signTransaction', [bare.bytes], { tab })
    expect(fixture.netCalls.filter((entry) => entry.fn === 'getTransaction')).toEqual([{ code: 'BTC_NET_0_1', fn: 'getTransaction' }])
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
    expect(fixture.sheets[0]?.spec.verb).toBe('sign a message')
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

describe('the refund of a swap, which only the browser asks for', () => {
  const internal = async (fixture: WalletFixture, fn: string, args: unknown[], options: { sender?: number, background?: true } = {}): Promise<unknown> =>
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', fn, args, { onBehalfOf: SITE, ...options })

  it('is refused to a page, in both its groups, as for a code nothing defines', async () => {
    const { fixture, tab } = await ready()
    expect(await codeOf(fixture.call('BTC_0_1', 'swapRefundKey', [4], { tab }))).toBe('denied')
    expect(await codeOf(fixture.call('BTC_0_1', 'signSwapRefund', [swapFixture(4).refund(own(0)), 4], { tab }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('answers the key of the swap-refund chain at an index, from the Account', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    expect(await internal(fixture, 'swapRefundKey', [4], { sender: 4 })).toEqual(publicKeyAt(swapRefundPath('mainnet', 4)))
    expect(await codeOf(internal(fixture, 'swapRefundKey', [-1], { sender: 4 }))).toBe('invalid')
  })

  it('is signed after Confirm for the address the call was made for, in words that say what it is, and the finished transaction is final', async () => {
    const { fixture } = await ready()
    const swap = swapFixture(4)
    const signed = await internal(fixture, 'signSwapRefund', [swap.refund(own(0)), 4], { background: true }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const [sheet] = fixture.sheets
    expect(sheet?.anchored).toEqual({ kind: 'internal' })
    expect(sheet?.spec.verb).toBe('take back the coins of a Lightning payment that did not complete')
    expect(sheet?.spec.risk).toBe('medium')
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('Take back 0.0014')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-swap-refund', outcome: 'signed', path: swapRefundPath('mainnet', 4) })
  })

  it('signs nothing the person rejected, and shows no sheet for a refund that pays another address, even one of the same account', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const swap = swapFixture(4)
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(own(1)), 4], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(outside), 4], { sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
    fixture.auto.answer = 'reject'
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(own(0)), 4], { sender: 4 }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is signed for a fresh address of the Account named by its path, in the words of taking coins back, and for no other address', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const swap = swapFixture(4)
    const signed = await internal(fixture, 'signSwapRefund', [swap.refund(own(7)), 4, BIP84(7)], { sender: 4 }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    const [sheet] = fixture.sheets
    expect(sheet?.spec.risk).toBe('medium')
    expect(`${sheet?.spec.facts.headline ?? ''} ${(sheet?.spec.facts.rows ?? []).map((row) => row.value).join(' ')}`).toContain('Take back 0.0014')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', operation: 'btc-swap-refund', outcome: 'signed', path: swapRefundPath('mainnet', 4) })
    fixture.sheets.length = 0
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(outside), 4, BIP84(7)], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(own(8)), 4, BIP84(7)], { sender: 4 }))).toBe('invalid')
    expect(await codeOf(internal(fixture, 'signSwapRefund', [swap.refund(own(7)), 4, 'm/84\'/0\'/0\'/2/7'], { sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
  })

  it('is signed for the address the wallet gave when the refund fell due, from the fresh address through the Crypto to the signer, and the refund pays exactly that address', async () => {
    const { fixture } = await ready()
    fixture.newTab(4)
    const fresh = await paymentsFreshBitcoin(fixture.service)(() => undefined, new AbortController().signal)
    if (!fresh.ok) throw new Error(fresh.reason)
    expect(fresh.path).toBe(BIP84(1))
    const script = decodeAddress(fresh.address)?.script as Uint8Array
    const signed = await internal(fixture, 'signSwapRefund', [swapFixture(4).refund(script), 4, fresh.path], { sender: 4 }) as { txHex: string }
    expect(readSignedBitcoinTransaction(hex.decode(signed.txHex))?.outputs.map((output) => hex.encode(output.script))).toEqual([hex.encode(script)])
    expect(`${fixture.sheets[0]?.spec.facts.headline ?? ''}`).toContain('Take back')
  })

  it('does not hand the refund keys to a payment: the same PSBT asked as a payment signs nothing', async () => {
    const { fixture, tab } = await ready()
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [swapFixture(4).refund(own(0))], { tab }))).toBe('unavailable')
    expect(fixture.log.recent().every((line) => line.outcome !== 'signed')).toBe(true)
  })
})
