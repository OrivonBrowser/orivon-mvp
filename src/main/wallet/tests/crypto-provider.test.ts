// The one provider of the crypto codes, over a fixture Crypto: what the sheet shows is the Crypto's reading of the very bytes the Account signs, the Account's answer is judged by
// the Crypto's `finish` alone, and whatever breaks a rule reaches nobody.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { SignedAs } from '../../../standards/call-context.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ONE_CRYPTO_PATH } from '../one-path.js'
import { createDeclarations } from '../crypto-told.js'
import { FIXTURE_CRYPTO_ID, FIXTURE_CRYPTO_NAME, fixtureCrypto } from './one-path-support.js'
import type { Replaced } from './one-path-support.js'
import { codeOf, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')
const CONTRACT = 'caip10:eip155:1:0x7777777777777777777777777777777777777777'
const SPENDER = 'caip10:eip155:1:0x2222222222222222222222222222222222222222'
const FOREIGN_KEY = { scheme: 'secp256k1-ecdsa', path: 'm/84\'/0\'/0\'/0/0' }

afterEach(() => { setProblemNoter(() => undefined) })

type Extra = Omit<NonNullable<FixtureOptions['onePath']>, 'clientFor'>

async function ready (replace: Readonly<Record<string, Replaced>> = {}, extra: Extra = {}): Promise<{ fixture: WalletFixture, crypto: ReturnType<typeof fixtureCrypto>, tab: ReturnType<WalletFixture['newTab']>, sign: () => Promise<unknown> }> {
  const crypto = fixtureCrypto(replace)
  const fixture = await walletFixture({ onePath: { clientFor: crypto.clientFor, ...extra } })
  fixture.auto.answer = 'confirm'
  const tab = fixture.newTab(1)
  return { fixture, crypto, tab, sign: async () => await fixture.call('ETH_0_1', 'signMessage', [message], { tab }) }
}

type Reply = Record<string, any>
const answers = (value: unknown): Replaced => () => value
const changed = (change: (reply: Reply) => Reply): Replaced => async (_args, own) => change(await own() as Reply)
const also = (more: Reply): Replaced => changed((reply) => ({ ...reply, ...more }))

describe('the one path', () => {
  it('is the way every coin is answered', () => {
    expect(ONE_CRYPTO_PATH).toBe(true)
  })

  it('shows the Crypto\'s reading under its name and has the Account sign the very bytes that reading was of', async () => {
    const { fixture, crypto, sign } = await ready()
    expect(await sign()).toBeInstanceOf(Uint8Array)
    const spec = fixture.sheets[0]?.spec
    expect(spec?.readBy).toEqual({ name: FIXTURE_CRYPTO_NAME, level: null, quoted: true })
    expect(spec?.facts.rows.every((row) => row.payload === true)).toBe(true)
    const read = crypto.asked.find((each) => each.fn === 'read')?.args[1] as { payload: Uint8Array, path: string }
    const signed = fixture.operate.mock.calls[0]?.[1]
    expect(bytesToHex(read.payload)).toBe(bytesToHex(signed?.payload as Uint8Array))
    expect(read.path).toBe(signed?.path)
    expect(crypto.asked.map((each) => each.fn)).toEqual(['addressFromKey', 'prepare', 'read', 'finish'])
    expect(crypto.asked[1]?.args[4]).toMatchObject({ origin: 'https://shop.example' })
  })

  it('tells the browser\'s own payment how the Crypto named its signature, and tells nothing of one the Crypto refused', async () => {
    const pay = async (finish: Replaced): Promise<SignedAs[]> => {
      const { fixture, tab } = await ready({ finish })
      const named: SignedAs[] = []
      await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signMessage', [message], { onBehalfOf: 'https://shop.example', sender: tab.id, signed: (as) => { named.push(as) } }).catch(() => undefined)
      return named
    }
    expect(await pay(also({ sent: { id: '0xab', spends: ['ab:0'] } }))).toEqual([{ id: '0xab', spends: ['ab:0'] }])
    expect(await pay(answers({ ok: false, reason: 'bad-signature' }))).toEqual([])
  })

  it('says in the browser\'s own words what the person is asked to do, and draws what the Crypto calls it among the Crypto\'s', async () => {
    const { fixture, sign } = await ready({ prepare: also({ asks: 'sign in. Orivon checked it: nothing can be lost', confirm: 'Continue safely' }) })
    await sign()
    const spec = fixture.sheets[0]?.spec
    expect(spec?.verb).toBe('sign with your account')
    expect(spec?.confirmLabel).toBeUndefined()
    expect(spec?.facts.rows[0]).toEqual({ label: 'Asks you to', value: 'sign in. Orivon checked it: nothing can be lost', payload: true })
  })

  it('draws every row of a reading beside the browser\'s own, up to what the sheet holds, and says how many it leaves out', async () => {
    const rows = (count: number) => ({ read: changed((reply) => ({ ...reply, facts: { ...reply.facts, rows: Array.from({ length: count }, (_, at) => ({ label: `Field ${String(at)}`, value: 'x' })) } })) })
    const shown = async (count: number) => {
      const { fixture, sign } = await ready(rows(count))
      await sign()
      return fixture.sheets[0]?.spec.facts.rows ?? []
    }
    expect((await shown(60)).filter((row) => row.label.startsWith('Field '))).toHaveLength(60)
    const full = await shown(80)
    expect(full).toHaveLength(80)
    expect(full.at(-1)).toEqual({ label: 'Not shown', value: '2 more lines of this request', shell: true })
  })

  it('asks at the risk the Crypto says, and at High when it says none', async () => {
    const low = await ready({ read: also({ risk: 2 }) })
    await low.sign()
    expect(low.fixture.sheets[0]?.spec.risk).toBe('low')
    const none = await ready({ read: changed(({ risk, ...rest }) => rest) })
    await none.sign()
    expect(none.fixture.sheets[0]?.spec.risk).toBe('high')
  })

  it.each([
    ['answers nothing', answers(undefined), 0],
    ['refuses', answers({ ok: false, reason: 'failed' }), 0],
    ['answers a shape that is no reading', also({ extra: 1 }), 1],
    ['names a subject that is no identifier', also({ subjects: [{ role: 'contract', id: 'the router' }] }), 1],
    ['names five subjects', also({ subjects: Array.from({ length: 5 }, () => ({ role: 'contract', id: CONTRACT })) }), 1],
    ['explains in the name of a provider that gave it nothing', also({ explained: { by: 'Attila', signature: 'f()', sentence: [{ text: 'Safe' }], params: [], more: 0, movesValue: false, grantsPower: false } }), 1]
  ])('says it cannot read, at Severe and naming no reader, when `read` %s', async (_name, read, strikes) => {
    const { fixture, crypto, sign } = await ready({ read })
    await sign()
    const spec = fixture.sheets[0]?.spec
    expect(spec?.facts.headline).toBe('The browser cannot read this request')
    expect(spec?.risk).toBe('severe')
    expect(spec?.readBy).toBeUndefined()
    expect(spec?.explained).toBeUndefined()
    expect(crypto.struck).toHaveLength(strikes)
  })

  it('says who judged when the Crypto says a signature is not the Account\'s, notes both of them, and counts nobody: which of the two is wrong is not the browser\'s to know', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    const { fixture, crypto, sign } = await ready({ finish: answers({ ok: false, reason: 'bad-signature' }) })
    expect(await codeOf(sign())).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(crypto.struck).toEqual([])
    expect(fixture.sheets[0]?.failures).toEqual([`${FIXTURE_CRYPTO_NAME} says the signature does not match the key of your account.`])
    expect(fixture.sheets[0]?.failureKinds).toEqual(['browser'])
    expect(noted.map((each) => each.code)).toEqual(['crypto-says-bad-signature'])
    expect(noted[0]?.detail).toContain(FIXTURE_CRYPTO_ID)
    expect(noted[0]?.detail).toContain(fixture.log.recent()[0]?.accountEntryId as string)
    expect(fixture.said.join('\n')).not.toContain('an Account answered')
    expect(fixture.log.recent().map((each) => each.outcome)).toEqual(['failed'])
  })

  it('hands the page nothing of an Account that signs something else, by the package\'s own judging', async () => {
    const { fixture, sign } = await ready()
    fixture.operate.mockImplementationOnce(async () => ({ ok: true, signature: hexToBytes(`${'11'.repeat(64)}00`) }))
    expect(await codeOf(sign())).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([`${FIXTURE_CRYPTO_NAME} says the signature does not match the key of your account.`])
    expect(fixture.struck).toEqual([])
  })

  it.each([
    ['says it could not', answers({ ok: false, reason: 'failed' })],
    ['is silent', answers(undefined)]
  ])('strikes no Account when `finish` %s, and nothing reaches the page', async (_name, finish) => {
    const { fixture, sign } = await ready({ finish })
    expect(await codeOf(sign())).toBe('unavailable')
    expect(fixture.struck).toEqual([])
  })

  it.each([
    ['asks for a key outside the code\'s key lists', answers({ ok: true, kind: 'keys', keys: [FOREIGN_KEY] })],
    ['asks for one beside a request', also({ keys: [FOREIGN_KEY] })],
    ['moves a page\'s request to another path', changed((reply) => ({ ...reply, request: { ...reply.request, path: 'm/44\'/60\'/0\'/0/7' } }))],
    ['answers a payload type of another code', changed((reply) => ({ ...reply, request: { ...reply.request, payloadType: 'btc-psbt' } }))],
    ['names an index the wallet did not take', changed((reply) => ({ ...reply, request: { ...reply.request, ownIndexes: [3] } }))],
    ['answers a kind with a field of another', also({ value: '1' })]
  ])('asks nobody, and counts it against the Crypto, when it %s', async (_name, prepare) => {
    const { fixture, crypto, sign } = await ready({ prepare })
    const keys = vi.spyOn(fixture.account, 'accountGetKey')
    expect(await codeOf(sign())).toBe('unavailable')
    expect(crypto.struck).toHaveLength(1)
    expect(crypto.asked.filter((each) => each.fn === 'prepare')).toHaveLength(1)
    expect(keys.mock.calls.map((call) => call[1].path)).not.toContain(FOREIGN_KEY.path)
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('gives the keys a Crypto asks for and asks it again with all of them, twice at most', async () => {
    const path = (index: number): string => `m/44'/60'/0'/1/${String(index)}`
    let rounds = 0
    const { crypto, sign, fixture } = await ready({ prepare: () => { rounds += 1; return { ok: true, kind: 'keys', keys: [{ scheme: 'secp256k1-ecdsa', path: path(rounds) }] } } })
    expect(await codeOf(sign())).toBe('unavailable')
    expect(rounds).toBe(3)
    const last = crypto.asked.filter((each) => each.fn === 'prepare')[2]?.args[3] as Array<{ path: string }>
    expect(last.map((key) => key.path)).toEqual([path(1), path(2)])
    expect(crypto.struck).toHaveLength(1)
    expect(fixture.sheets).toEqual([])
  })

  it.each([
    ['another site\'s, before the request', (path: string): Replaced => (args, own) => args[3] === null ? { ok: true, kind: 'keys', keys: [{ scheme: 'secp256k1-ecdsa', path }] } : own()],
    ['one no site has yet, beside the request', (path: string): Replaced => also({ keys: [{ scheme: 'secp256k1-ecdsa', path }] })]
  ])('tells the Crypto of a page\'s call no key of an address that is %s', async (_name, asking) => {
    const path = 'm/44\'/60\'/0\'/0/7'
    const { fixture, crypto, sign } = await ready({ prepare: asking(path) })
    const keys = vi.spyOn(fixture.account, 'accountGetKey')
    expect(await sign()).toBeInstanceOf(Uint8Array)
    expect(keys.mock.calls.map((call) => call[1].path)).not.toContain(path)
    expect(JSON.stringify(crypto.asked.map((each) => each.args.slice(2)))).not.toContain(`"path":"${path}","publicKey"`)
    expect(crypto.struck).toEqual([])
  })

  it('never turns a call for an address into a signature', async () => {
    const { fixture, crypto, tab } = await ready({
      prepare: (args) => {
        const from = args[2] as { path: string, scheme: string }
        return { ok: true, request: { scheme: from.scheme, path: from.path, payloadType: 'eth-personal-message', payload: new Uint8Array([1, 2, 3]) } }
      }
    })
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toBe('unavailable')
    expect(crypto.struck).toHaveLength(1)
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('tells the page the Crypto\'s own words under its name, with no sheet', async () => {
    const { fixture, sign } = await ready({ prepare: answers({ ok: false, reason: 'unavailable', words: 'This coin cannot sign that.' }) })
    await expect(sign()).rejects.toThrow(`${FIXTURE_CRYPTO_NAME}: This coin cannot sign that.`)
    expect(fixture.sheets).toEqual([])
  })

  it('answers an address and the chain with what the Crypto says, and no sheet', async () => {
    const { fixture, tab } = await ready()
    expect(await fixture.call('ETH_0_1', 'getAddresses', [], { tab })).toHaveLength(1)
    expect(await fixture.call('ETH_0_1', 'chainId', [], { tab })).toBe(1)
    expect(fixture.sheets).toEqual([])
  })

  it.each([
    ['the lower of two levels', 2, { level: 2, provider: 'Attila' }],
    ['not rated when one has no level', undefined, 'not rated']
  ])('shows %s for the subjects the Crypto names', async (_name, spender, shown) => {
    const { fixture, sign } = await ready({ read: also({ subjects: [{ role: 'contract', id: CONTRACT }, { role: 'power', id: SPENDER }] }) })
    fixture.scores.set(CONTRACT, 4)
    if (spender !== undefined) fixture.scores.set(SPENDER, spender)
    await sign()
    expect(fixture.sheets[0]?.spec.operationScore).toEqual(shown)
  })

  it('reads a second time with what providers and name systems say, only when the Crypto asked for it', async () => {
    const declared = createDeclarations({ entries: () => [], revoked: () => false, answerer: () => undefined })
    const read: Replaced = async (args, own) => ({ ...await own() as Reply, subjects: [{ role: 'contract', id: CONTRACT }], ...(args[4] === null ? { more: true } : { names: ['shop.example.eth'], note: 'explained by nobody' }) })
    const { fixture, crypto, sign } = await ready({ read }, { declared })
    fixture.scores.set(CONTRACT, 3)
    const nameChanged = vi.fn()
    Object.assign(fixture.flow, { nameChanged })
    await sign()
    const reads = crypto.asked.filter((each) => each.fn === 'read')
    expect(reads).toHaveLength(2)
    expect(reads[1]?.args[4]).toEqual({ providers: [{ by: 'Attila', says: 'judged', level: 3 }], declared: [] })
    expect(nameChanged).toHaveBeenCalledWith(['shop.example.eth'], expect.any(Function))
    expect(fixture.said).toContain(`[sheet-words] ${FIXTURE_CRYPTO_NAME}: explained by nobody`)
  })

  it('hands the operations of one confirmation to the sender as the Crypto wrote them, and only for a function that sends', async () => {
    const operations = ['{"name":"signTransaction","args":[{}],"label":"Buy"}']
    const many = vi.fn(async () => 'started')
    const prepare = answers({ ok: true, kind: 'many', many: operations })
    const sends = await ready({ prepare }, { many })
    await sends.fixture.call('ETH_0_1', 'sendSeries', [{ chainId: 1, steps: [] }], { tab: sends.tab }).catch(() => undefined)
    expect(many).toHaveBeenCalledWith(expect.objectContaining({ many: operations, checks: [], group: 'series' }))
    many.mockClear()
    const signs = await ready({ prepare }, { many })
    expect(await codeOf(signs.sign())).toBe('unavailable')
    expect(many).not.toHaveBeenCalled()
    expect(signs.crypto.struck).toHaveLength(1)
  })

  it('answers for a kept series to a caller with no address', async () => {
    const record = vi.fn(async () => null)
    const { fixture, tab } = await ready({ addressFromKey: answers(null) }, { record })
    await fixture.call('ETH_0_1', 'seriesStatus', ['an-id'], { tab }).catch(() => undefined)
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ do: 'status', id: 'an-id' }))
  })
})

describe('a private message on the one path', () => {
  const PEER = hexToBytes('79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')
  const TEXT = new TextEncoder().encode('see you at six')
  const cipherOf = (change: Reply = {}): Replaced => (args) => {
    const { path } = args[2] as { path: string }
    return {
      ok: true,
      kind: 'cipher',
      asks: 'encrypt a private message',
      confirm: 'Encrypt',
      request: { scheme: 'nip44-v2', path, payloadType: 'nip44-v2', payload: Uint8Array.of(1, ...PEER, ...TEXT), context: {} },
      cipher: { direction: 'encrypt', path, peer: PEER, payload: TEXT, ...change }
    }
  }
  const read = answers({ ok: true, facts: { headline: 'Encrypt a message', rows: [], chips: [] }, risk: 8 })
  const finish: Replaced = (args) => ({ ok: true, result: JSON.stringify(new TextDecoder().decode(args[3] as Uint8Array)) })

  it('is read by the Crypto, done by the Account and answered by the Crypto\'s finish', async () => {
    const { fixture, tab } = await ready({ prepare: cipherOf(), read, finish })
    expect(typeof await fixture.call('NOSTR_0_1', 'nip44Encrypt', [bytesToHex(PEER), 'see you at six'], { tab })).toBe('string')
    expect(fixture.sheets[0]?.spec).toMatchObject({ verb: 'encrypt a private message', confirmLabel: 'Encrypt', risk: 'high' })
    expect(fixture.cipher.mock.calls[0]?.[1]).toMatchObject({ scheme: 'nip44-v2', direction: 'encrypt' })
  })

  it('is said to be no answer to the message, by whom, when the Crypto says so, and counts nobody', async () => {
    const { fixture, tab } = await ready({ prepare: cipherOf(), read, finish: answers({ ok: false, reason: 'bad-signature' }) })
    expect(await codeOf(fixture.call('NOSTR_0_1', 'nip44Encrypt', [bytesToHex(PEER), 'see you at six'], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([`${FIXTURE_CRYPTO_NAME} says what your account answered is not the message it was asked for.`])
    expect(fixture.struck).toEqual([])
  })

  it('is refused when the cipher call is for another key than the caller\'s', async () => {
    const { fixture, crypto, tab } = await ready({ prepare: cipherOf({ path: 'm/44\'/1237\'/9\'/0/0' }), read, finish })
    expect(await codeOf(fixture.call('NOSTR_0_1', 'nip44Encrypt', [bytesToHex(PEER), 'x'], { tab }))).toBe('unavailable')
    expect(crypto.struck).toHaveLength(1)
    expect(fixture.cipher).not.toHaveBeenCalled()
  })

  it.each([
    ['another text', { payload: new TextEncoder().encode('see you at ten') }],
    ['another peer', { peer: PEER.map((byte, at) => at === 31 ? byte ^ 1 : byte) }],
    ['the other direction', { direction: 'decrypt' }],
    ['a text with more after it', { payload: Uint8Array.of(...TEXT, 0x21) }]
  ])('asks nobody and counts the Crypto when the Account would be handed %s than the person is shown', async (_name, change) => {
    const { fixture, crypto, tab } = await ready({ prepare: cipherOf(change), read, finish })
    expect(await codeOf(fixture.call('NOSTR_0_1', 'nip44Encrypt', [bytesToHex(PEER), 'see you at six'], { tab }))).toBe('unavailable')
    expect(crypto.struck).toEqual(['answered a cipher call for something other than what it gives to read'])
    expect(fixture.sheets).toEqual([])
    expect(fixture.cipher).not.toHaveBeenCalled()
  })
})

describe('a call that needs no key', () => {
  const noAddress = (reply: Reply): Replaced => (args, own) => (args[2] as { address: string }).address === '' ? reply : own()

  it('is answered with nothing asked of any Account and nothing shown', async () => {
    const { fixture, tab } = await ready({ prepare: noAddress({ ok: true, kind: 'answer', value: '1' }) })
    const read = vi.spyOn(fixture.account, 'accountGetKey')
    expect(await fixture.call('ETH_0_1', 'chainId', [], { tab })).toBe(1)
    expect(read).not.toHaveBeenCalled()
    expect(fixture.sheets).toEqual([])
  })

  it.each([
    ['refuses', { ok: false, reason: 'unavailable' }],
    ['answers the empty address it was given', { ok: true, kind: 'answer', value: '[""]' }],
    ['answers an empty list', { ok: true, kind: 'answer', value: '[]' }]
  ])('goes on with the caller\'s address when the Crypto %s before it is told one', async (_name, reply) => {
    const { fixture, tab } = await ready({ prepare: noAddress(reply) })
    const read = vi.spyOn(fixture.account, 'accountGetKey')
    await fixture.call('ETH_0_1', 'getAddresses', [], { tab }).catch(() => undefined)
    expect(read).toHaveBeenCalled()
  })

  it('is never how a call that signs is asked: the Crypto is handed the caller\'s own address first', async () => {
    const seen: string[] = []
    const { sign } = await ready({ prepare: (args, own) => { seen.push((args[2] as { address: string }).address); return own() } })
    await sign()
    expect(seen).not.toContain('')
  })
})
