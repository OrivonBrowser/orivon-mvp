import { base64 } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import { readPsbt } from '../../../../coin-lib/btc/psbt-inspect.js'
import { BIP84, BIP86, MASTER_FINGERPRINT, ownScript, publicKeyAt } from '../../../../coin-lib/btc/tests/psbt-fixtures.js'
import { ORIGIN, PAYMENT, ORDINALS, STRANGER, TXID, GIVEN, row, CONNECTED, COINS, allowAll, signed, worldOf, handlerOf, ok, refused, spend, hidden, psbtOf, signedInputsOf } from './support.js'
import type { GivenBitcoin } from './support.js'

describe('what answers without a connection', () => {
  it('answers getInfo with the name Orivon and the methods it serves, with no question and no call', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    const reply = await handle(ORIGIN, { method: 'getInfo' }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { name: 'Orivon', platform: 'web' } })
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers -32601 Method not supported to runes, ordinals, stacks and the rest of wallet_*, and asks nothing', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    for (const method of ['runes_getBalance', 'ord_getInscriptions', 'stx_getAddresses', 'wallet_getAccount', 'wallet_addNetwork']) {
      expect(await handle(ORIGIN, { method, params: {} }, world.tools), method).toEqual({ ok: false, code: -32601, message: 'Method not supported' })
    }
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers -32002 to a request that reads or signs from a page that was never connected, and never starts a connect for it', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    for (const request of [
      { method: 'getBalance' },
      { method: 'signMessage', params: { address: PAYMENT, message: 'hi' } },
      { method: 'signPsbt', params: { psbt: psbtOf([spend()]) } },
      { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 1000 }] } }
    ]) expect(await handle(ORIGIN, request, world.tools), request.method).toEqual(refused(-32002))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })
})

describe('connecting', () => {
  it('asks once for the addresses and the network reads, names the ordinals address in that question, and answers the objects a library reads', async () => {
    const { handle, named } = handlerOf()
    const world = worldOf()
    const reply = await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment', 'ordinals'], message: 'Welcome' } }, world.tools)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1_READONLY'], groups: ['addresses', 'read'] }])
    expect(named).toEqual([[{ label: 'Ordinals address', address: ORDINALS }]])
    expect(world.held.has(row('BTC_NET_0_1', 'broadcast'))).toBe(false)
    expect(world.held.has(row('BTC_0_1', 'sign'))).toBe(false)
    expect(reply).toMatchObject({ ok: true, result: { addresses: [
      { address: PAYMENT, purpose: 'payment', addressType: 'p2wpkh', walletType: 'software', publicKey: GIVEN.addresses[0]?.publicKey },
      { address: ORDINALS, purpose: 'ordinals', addressType: 'p2tr', publicKey: GIVEN.addresses[1]?.publicKey }
    ], network: { bitcoin: { name: 'Mainnet' } } } })
  })

  it('answers only the purposes asked for, yet names both addresses in the question whatever the first request asked for', async () => {
    const { handle, named } = handlerOf()
    const world = worldOf()
    const reply = await handle(ORIGIN, { method: 'getAccounts', params: { purposes: ['payment'] } }, world.tools)
    expect(world.asks).toHaveLength(1)
    expect(named).toEqual([[{ label: 'Ordinals address', address: ORDINALS }]])
    expect(reply).toMatchObject({ ok: true, result: [{ address: PAYMENT, purpose: 'payment' }] })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['ordinals'] } }, world.tools)).toMatchObject({ ok: true, result: { addresses: [{ address: ORDINALS, purpose: 'ordinals' }] } })
    expect(world.asks).toHaveLength(1)
  })

  it('answers wallet_connect with an id, the addresses and the network, and refuses the network of another chain', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_connect' }, world.tools)).toMatchObject({ ok: true, result: { id: PAYMENT, walletType: 'software', network: { bitcoin: { name: 'Mainnet' } }, addresses: [{ purpose: 'payment' }, { purpose: 'ordinals' }] } })
    expect(await handle(ORIGIN, { method: 'wallet_connect', params: { network: 'Testnet' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toHaveLength(1)
  })

  it('refuses a network other than the wallet\'s before it asks, and records no grant', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_connect', params: { network: 'Testnet' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
    expect(world.held.size).toBe(0)
    expect(world.calls).toEqual([])
  })

  it('does not ask again once connected', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toMatchObject({ ok: true })
    expect(world.asks).toEqual([])
  })

  it('answers the standard\'s user rejection when the person declines or allows only part, and gives the address of nothing then', async () => {
    const { handle } = handlerOf()
    const params = { purposes: ['payment'] }
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, worldOf({ ask: () => {} }).tools)).toEqual(refused(-32000))
    const partial = worldOf({ ask: (_codes, _groups, w) => { w.held.add(row('BTC_NET_0_1_READONLY', 'read')) } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, partial.tools)).toEqual(refused(-32000))
    const denied = worldOf({ ask: () => { throw fail('denied', 'no') } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, denied.tools)).toEqual(refused(-32000))
    expect(denied.calls).toEqual([])
  })

  it('answers the rejection and gives nothing when the page stopped waiting during the question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
    expect(world.calls).toEqual([])
  })

  it('refuses to answer addresses the wallet\'s own getAddresses did not give, so a stale or aliased principal answers nothing', async () => {
    const { handle } = handlerOf({ site: { given: async () => ({ ...GIVEN, scripts: [{ ...(GIVEN.scripts[0] as GivenBitcoin['scripts'][number]), publicKey: publicKeyAt(BIP84(9)), path: BIP84(9) }] }), network: async () => 'mainnet' } })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
  })

  it('lets a second request from the same tab join the connect that is open, and asks once', async () => {
    const { handle } = handlerOf()
    let release: () => void = () => {}
    const world = worldOf({ ask: async (codes, groups, w) => { await new Promise<void>((resolve) => { release = resolve }); allowAll(codes, groups, w) } })
    const first = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    const second = handle(ORIGIN, { method: 'wallet_connect' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect(await Promise.all([first, second])).toEqual([expect.objectContaining({ ok: true }), expect.objectContaining({ ok: true })])
    expect(world.asks).toHaveLength(1)
  })

  it('does not let a page that replaced the one before join the connect the first left open', async () => {
    const { handle } = handlerOf()
    // An asker that never settles, as a provider that ignores the end of its call: only a join keyed by the document can keep the next page from waiting on it.
    const before = worldOf({ document: 'one', ask: async () => await new Promise<void>(() => {}) })
    void handle(ORIGIN, { method: 'wallet_connect' }, before.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const after = worldOf({ document: 'two' })
    expect(await handle(ORIGIN, { method: 'wallet_connect' }, after.tools)).toEqual(expect.objectContaining({ ok: true }))
    expect(after.asks).toHaveLength(1)
  })
})

describe('the balance', () => {
  it('sums the payment address\'s coins by confirmation, from the read profile, and reads no other address', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(ok({ confirmed: '70000', unconfirmed: '7000', total: '77000' }))
    expect(world.calls.filter((call) => call.fn === 'getUTXOs')).toEqual([{ code: 'BTC_NET_0_1_READONLY', fn: 'getUTXOs', args: [PAYMENT] }])
    expect(world.asks).toEqual([])
  })

  it('answers -32002 when the read row was taken back', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('BTC_0_1', 'addresses')] })
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(refused(-32002))
  })

  it('leaves no mark for an origin that held nothing, so a page with no grant cannot make the wallet write state', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_disconnect' }, world.tools)).toEqual(ok(null))
    expect(gone).toEqual([])
  })
})

describe('signMessage', () => {
  it('asks to sign once, signs for the payment address and answers the signature, hash, address and protocol', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT.toUpperCase(), message: 'Sign in' } }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { signature: 'c2lnbmVk', address: PAYMENT, protocol: 'BIP322' } })
    expect((reply as { result: { messageHash: string } }).result.messageHash).toMatch(/^[0-9a-f]{64}$/)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1'], groups: ['sign'] }])
    expect(world.calls.at(-1)).toEqual({ code: 'BTC_0_1', fn: 'signMessage', args: ['Sign in'] })
  })

  it('refuses an address the site was not given before any question, and the ordinals address, which this wallet does not sign messages for', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: STRANGER, message: 'x' } }, world.tools)).toEqual(refused(-32002))
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: ORDINALS, message: 'x' } }, world.tools)).toEqual(refused(-32001))
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT, message: 'x', protocol: 'ECDSA' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('answers the rejection when the person declines the sign row', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, ask: () => {} })
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT, message: 'x' } }, world.tools)).toEqual(refused(-32000))
    expect(world.calls.some((call) => call.fn === 'signMessage')).toBe(false)
  })
})

describe('signPsbt', () => {
  it('signs the input the page named and no other input of the person\'s that lists the person\'s key', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] } } }, world.tools)
    expect(reply).toMatchObject({ ok: true })
    const answered = (reply as { result: { psbt: string, txid?: string } }).result
    expect(signedInputsOf(answered.psbt)).toEqual([0])
    expect(answered.txid).toBeUndefined()
    // The page's own key origin of the input it did not sign comes back to it.
    const back = readPsbt(base64.decode(answered.psbt))?.getInput(1).bip32Derivation
    expect(back).toEqual(readPsbt(base64.decode(psbt))?.getInput(1).bip32Derivation)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1'], groups: ['sign'] }])
    expect(world.calls.filter((call) => call.fn === 'broadcastTransaction')).toEqual([])
  })

  it('signs the inputs that pay to a given address when the page named none, and writes the key origin a page did not list', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true }])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt } }, world.tools)
    expect(signedInputsOf((reply as { result: { psbt: string } }).result.psbt)).toEqual([0])
  })

  it('refuses an input named under an address the site was not given, one whose coin is another address\'s and the ordinals address, before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [STRANGER]: [1] } } }, world.tools)).toEqual(refused(-32002))
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [1] } } }, world.tools)).toEqual(refused(-32002))
    const ordinals = psbtOf([{ script: ownScript(BIP86(0), 'p2tr'), amount: 10_000n, proof: true, path: BIP86(0), kind: 'p2tr', fingerprint: MASTER_FINGERPRINT }])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: ordinals, signInputs: { [ORDINALS]: [0] } } }, world.tools)).toEqual(refused(-32001))
    expect(world.asks).toEqual([])
    // Only the wallet's own read of the addresses it gave: no signature was asked for.
    expect(new Set(world.calls.map((call) => call.fn))).toEqual(new Set(['getAddresses']))
  })

  it('refuses an input to sign that names a hash type the wallet never signs, in words of its own, before any question or sheet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    for (const type of [SigHash.NONE, SigHash.SINGLE_ANYONECANPAY]) {
      const psbt = psbtOf([spend({ sighashType: type })])
      for (const params of [{ psbt, signInputs: { [PAYMENT]: [0] } }, { psbt }, { psbt, broadcast: true }]) {
        const reply = await handle(ORIGIN, { method: 'signPsbt', params }, world.tools)
        expect(reply, JSON.stringify(params)).toMatchObject({ ok: false, code: -32001, message: expect.stringContaining('hash type') as unknown as string })
      }
    }
    expect(world.asks).toEqual([])
    expect(world.calls.some((call) => call.fn === 'signTransaction')).toBe(false)
  })

  it('signs the input the page named when only an input it did not name asks for another hash type', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), { ...hidden(), sighashType: SigHash.SINGLE_ANYONECANPAY }])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] } } }, world.tools)
    expect(reply).toMatchObject({ ok: true })
    expect(signedInputsOf((reply as { result: { psbt: string } }).result.psbt)).toEqual([0])
  })

  it('refuses bytes that are not a PSBT and text that is not base64 before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: base64.encode(new Uint8Array([1, 2, 3, 4])) } }, world.tools)).toEqual(refused(-32602))
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: 'not base64!' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('asks for the sign and the broadcast rows in one question, signs, then broadcasts the finished transaction once and answers its id', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), signInputs: { [PAYMENT]: [0] }, broadcast: true } }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { txid: TXID } })
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1'], groups: ['sign', 'broadcast'] }])
    const sent = world.calls.filter((call) => call.fn === 'broadcastTransaction')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.code).toBe('BTC_NET_0_1')
    expect(sent[0]?.args[0]).toBeInstanceOf(Uint8Array)
  })

  it('refuses a broadcast of a PSBT with an input the wallet does not sign that is not finished, before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] }, broadcast: true } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('sends nothing once the page has left or stopped waiting while the sheet was open', async () => {
    const { handle } = handlerOf()
    let left = false
    const world = worldOf({ held: CONNECTED, stillOn: () => !left, call: (code, fn, args) => { if (fn === 'signTransaction') { left = true; return signed(args[0] as Uint8Array) } return undefined } })
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), broadcast: true } }, world.tools)
    expect(reply).toEqual(refused(-32000))
    expect(world.calls.some((call) => call.fn === 'broadcastTransaction')).toBe(false)

    const gone = worldOf({ held: CONNECTED, call: (code, fn, args, w) => { if (fn === 'signTransaction') { w.abandon.abort(); return signed(args[0] as Uint8Array) } return undefined } })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), broadcast: true } }, gone.tools)).toEqual(refused(-32000))
    expect(gone.calls.some((call) => call.fn === 'broadcastTransaction')).toBe(false)
  })

  it('answers the rejection when the person rejects the sheet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: (code, fn) => { if (fn === 'signTransaction') throw fail('denied', 'rejected'); return undefined } })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]) } }, world.tools)).toEqual(refused(-32000))
  })
})

describe('sendTransfer', () => {
  it('builds from the confirmed coins of the payment address at the normal rate, signs and broadcasts, and answers the id', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 40_000 }] } }, world.tools)
    expect(reply).toEqual(ok({ txid: TXID }))
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1'], groups: ['sign', 'broadcast'] }])
    const built = world.calls.find((call) => call.fn === 'buildTransaction')
    expect(built).toEqual({ code: 'BTC_0_1', fn: 'buildTransaction', args: [
      [{ address: STRANGER, amountSats: 40_000 }], 5,
      [{ txid: COINS[0]?.txid, index: 0, sats: 50_000, address: PAYMENT }, { txid: COINS[2]?.txid, index: 0, sats: 20_000, address: PAYMENT }]
    ] })
    expect(world.calls.map((call) => call.fn)).toEqual(['getAddresses', 'getUTXOs', 'estimateFees', 'buildTransaction', 'signTransaction', 'broadcastTransaction'])
  })

  it('builds from no more coins than one transaction can prove, and says so when the amount needs more', async () => {
    const many = Array.from({ length: 60 }, (_, at) => ({ txid: (at + 16).toString(16).padStart(2, '0').repeat(32), index: 0, sats: 20_000, height: 849_000 }))
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: (_code, fn) => (fn === 'getUTXOs' ? many : undefined) })
    await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 40_000 }] } }, world.tools)
    expect((world.calls.find((call) => call.fn === 'buildTransaction')?.args[2] as unknown[]).length).toBe(25)
    const over = worldOf({ held: CONNECTED, call: (_code, fn) => (fn === 'getUTXOs' ? many : undefined) })
    expect(await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 900_000 }] } }, over.tools)).toEqual(refused(-32602))
    expect(over.calls.some((call) => call.fn === 'buildTransaction')).toBe(false)
  })

  it('answers -32602 when the wallet holds no confirmed coin or the payment cannot be built, and sends nothing', async () => {
    const { handle } = handlerOf()
    const empty = worldOf({ held: CONNECTED, call: (code, fn) => (fn === 'getUTXOs' ? [] : undefined) })
    expect(await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 1000 }] } }, empty.tools)).toEqual(refused(-32602))
    const poor = worldOf({ held: CONNECTED, call: (code, fn) => { if (fn === 'buildTransaction') throw fail('invalid', 'insufficient'); return undefined } })
    expect(await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 900_000 }] } }, poor.tools)).toEqual(refused(-32602))
    expect(poor.calls.some((call) => call.fn === 'signTransaction' || call.fn === 'broadcastTransaction')).toBe(false)
  })
})

describe('taking the connection back', () => {
  it('revokes every row the door asked for, and marks the groups so a Level 4 site does not connect itself again', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('BTC_0_1', 'sign'), row('BTC_NET_0_1', 'broadcast')] })
    expect(await handle(ORIGIN, { method: 'wallet_disconnect' }, world.tools)).toEqual(ok(null))
    expect(world.revoked).toEqual(['BTC_0_1/addresses', 'BTC_NET_0_1_READONLY/read', 'BTC_0_1/sign', 'BTC_NET_0_1/broadcast'])
    expect(world.held.size).toBe(0)
    expect(gone).toEqual([ORIGIN])
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(refused(-32002))
  })
})
