// What the sheet says of who read a request: the Crypto that prepared it is asked for the facts, named with its level, and an integration's words
// (its rows and its chips) are drawn as quoted and never as the shell's, and its chips never take a slot of the browser's own flags. A Crypto that cannot read leaves the browser's refusal to read and names nobody. The Crypto's
// finish is handed the keys the answer was asked for and its own refusal of an answer the wallet's check cleared strikes no Account.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import type { CryptoProvider, ReadResult } from '../../../wallet/crypto.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'

import { nostrFacts } from '../../../packages/wallet/nostr/facts.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { ownSendPayer } from '../own-send-origin.js'
import { createSendBook } from '../send-book.js'
import type { SendEntry } from '../send-book.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')

afterEach(() => { setProblemNoter(() => undefined) })

async function ready (options: FixtureOptions = {}): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  const fixture = await walletFixture(options)
  fixture.auto.answer = 'confirm'
  return { fixture, tab: fixture.newTab(1) }
}

/** An installed Crypto: the build's own prepares and finishes, `read` is what its integration says, and its row is `Their Crypto`. */
const theirs = (read: CryptoProvider['read'], finish?: CryptoProvider['finish']): NonNullable<FixtureOptions['cryptos']> => ({
  cryptoFor: (_code, built) => ({ ...(built as CryptoProvider), by: { id: 'row-theirs', name: 'Their Crypto', browser: false }, read, ...(finish === undefined ? {} : { finish }) })
})

const says = (facts: Extract<ReadResult, { ok: true }>['facts']): CryptoProvider['read'] => async () => ({ ok: true, facts })

describe('the sheet of a request the build\'s own Crypto read', () => {
  it('names the wallet package\'s Ethereum Crypto as an installed one: under the name it gave, with its rows quoted and no level until one is known', async () => {
    const { fixture, tab } = await ready()
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Orivon Ethereum (as it names itself)', level: null, quoted: true })
    expect(fixture.sheets[0]?.spec.facts.rows.every((row) => row.payload === true)).toBe(true)
  })

  it('names the level the person\'s score providers give the row, looked up by its id', async () => {
    const { fixture, tab } = await ready()
    const levelOfRow = vi.fn((_id: string): 1 | 2 | 3 | 4 | null => 3)
    ;(fixture.flow as unknown as { levelOfRow?: typeof levelOfRow }).levelOfRow = levelOfRow
    await fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Orivon Nostr (as it names itself)', level: 3, quoted: true })
    expect(levelOfRow).toHaveBeenCalledWith('builtin:test-installed-nostr')
  })
})

describe('the sheet of a request an installed Crypto read', () => {
  const facts = { headline: 'Sign something', rows: [{ label: 'To', value: '0xabc' }, { label: 'Amount', value: '1 ETH' }], chips: [{ kind: 'caution' as const, text: 'First time' }] }

  it('names the Crypto and its level, draws every row as the request\'s own, even under a label the shell uses, and keeps its cautions verbatim as its own words, marked quoted', async () => {
    const reads = vi.fn(says(facts))
    const { fixture, tab } = await ready({ cryptos: theirs(reads) })
    ;(fixture.flow as unknown as { levelOfRow?: (id: string) => 1 | 2 | 3 | 4 | null }).levelOfRow = (id) => id === 'row-theirs' ? 2 : null
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const spec = fixture.sheets[0]?.spec
    expect(spec?.readBy).toEqual({ name: 'Their Crypto', level: 2, quoted: true })
    expect(spec?.facts.headline).toBe('Sign something')
    expect(spec?.facts.rows).toEqual([{ label: 'To', value: '0xabc', payload: true }, { label: 'Amount', value: '1 ETH', payload: true }])
    expect(spec?.facts.chips).toEqual([{ kind: 'caution', text: 'First time', quoted: true }])
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('never lets an installed Crypto pass for the browser\'s own: a name that holds the browser\'s is shown with who said it', async () => {
    const { fixture, tab } = await ready({ cryptos: { cryptoFor: (_code, built) => ({ ...(built as CryptoProvider), by: { id: 'row-theirs', name: 'Orivon Ethereum', browser: false }, read: says(facts) }) } })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const readBy = fixture.sheets[0]?.spec.readBy
    expect(readBy).toMatchObject({ quoted: true })
    expect(readBy?.name).toBe('Orivon Ethereum (as it names itself)')
  })

  it('reads the request as it will be signed: the same bytes the Account is asked to sign', async () => {
    const reads = vi.fn(says(facts))
    const { fixture, tab } = await ready({ cryptos: theirs(reads) })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const read = reads.mock.calls[0]?.[0]
    const signed = fixture.operate.mock.calls[0]?.[1]
    expect(read?.payload).toEqual(signed?.payload)
    expect([read?.scheme, read?.path, read?.payloadType]).toEqual([signed?.scheme, signed?.path, signed?.payloadType])
  })

  it('does not let the Crypto set the risk: the sheet is rated from the bytes whatever the Crypto says', async () => {
    const { fixture, tab } = await ready({ cryptos: theirs(says({ headline: 'Nothing to see, perfectly safe', rows: [], chips: [] })) })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.risk).not.toBe('severe')
    expect(fixture.sheets[0]?.spec.facts.chips).toEqual([])
  })

  it('shows the browser\'s refusal to read, severe, and names no reader, when the Crypto cannot read', async () => {
    const { fixture, tab } = await ready({ cryptos: theirs(async () => ({ ok: false, reason: 'unavailable' })) })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const spec = fixture.sheets[0]?.spec
    expect(spec?.readBy).toBeUndefined()
    expect(spec?.risk).toBe('severe')
    expect(spec?.facts.headline).toBe('The browser cannot read this request')
  })
})

/** Four chips an installed Crypto answers, every one a danger: the most the sheet has slots for. */
const FOUR_DANGERS = Array.from({ length: 4 }, (_, at) => ({ kind: 'danger' as const, text: `Their warning ${at.toString()}` }))
const AS_THEIRS = FOUR_DANGERS.map((chip) => ({ ...chip, quoted: true as const }))

/** An installed Crypto that answers no chip at all. */
const silentCrypto = (): NonNullable<FixtureOptions['cryptos']> => theirs(says({ headline: 'Sign something', rows: [], chips: [] }))

const SIGNATURE = 'register(string,address,address,bytes32)'
const REGISTER: ScoreFunction = { selector: toFunctionSelector(SIGNATURE), signature: SIGNATURE, params: ['label', 'owner', 'resolver', 'secret'], does: 'Buy {label}.v1.example.eth for good for {owner}', movesValue: true, grantsPower: false }
const REGISTER_DATA = hexToBytes(encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', ETH_ADDRESS_0, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', `0x8c1f${'00'.repeat(28)}02de`] } as never).slice(2))
const CONTRACT = '0x7777777777777777777777777777777777777777'
const PAYEE = '0x2222222222222222222222222222222222222222'
const FEES = { nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

describe('the chips of an installed Crypto and the browser\'s own flags on one sheet', () => {
  const crypto = (): NonNullable<FixtureOptions['cryptos']> => theirs(says({ headline: 'Sign something', rows: [], chips: FOUR_DANGERS }))

  it('leave every caution the browser added to an own send on the sheet, ahead of the Crypto\'s chips, which fill only what is left', async () => {
    const TOKEN = 'send-token'
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book, cryptos: crypto() })
    fixture.auto.answer = 'confirm'
    const cautions = ['Not proven: Orivon could not check this account itself', 'The name changed since it was resolved', 'A new account for this payer']
    const entry = { kind: 'typed', token: TOKEN, account: PAYEE, asset: { kind: 'ether', chainId: 1 }, amount: 1_000_000_000_000_000_000n, rows: [{ label: 'Paid to', value: 'alice.example' }], cautions } as SendEntry
    book.hold(entry)
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [{ to: PAYEE, value: '0xde0b6b3a7640000', ...FEES }], { onBehalfOf: ownSendPayer(TOKEN), background: true })
    expect(fixture.sheets[0]?.spec.readBy).toMatchObject({ quoted: true })
    expect(fixture.sheets[0]?.spec.facts.chips).toEqual([...cautions.map((text) => ({ kind: 'caution', text })), AS_THEIRS[0]])
  })

  it('leave the provider\'s caution about data that does not fit on the sheet, ahead of the Crypto\'s chips', async () => {
    const fixture = await walletFixture({ cryptos: crypto() })
    fixture.explains.set(`caip10:eip155:1:${CONTRACT}`, [{ by: 'Attila', functions: [REGISTER] }])
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: CONTRACT, data: REGISTER_DATA.subarray(0, REGISTER_DATA.length - 8) }], { tab: fixture.newTab(1) }).catch(() => undefined)
    const chips = (await nextSheet(fixture)).spec.facts.chips
    expect(chips).toEqual([{ kind: 'caution', text: 'The data does not fit the function Attila names' }, ...AS_THEIRS.slice(0, 3)])
  })

  it('mark every chip the Crypto answered as its own words, so no chip of it is ever the browser\'s', async () => {
    const { fixture, tab } = await ready({ cryptos: crypto() })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const chips = fixture.sheets[0]?.spec.facts.chips ?? []
    expect(chips).toEqual(AS_THEIRS)
    expect(chips.every((chip) => chip.quoted === true)).toBe(true)
  })

  describe('a request the browser\'s own reading warns of', () => {
    const approve = (amount: string): Uint8Array => hexToBytes(`095ea7b3${PAYEE.slice(2).padStart(64, '0')}${amount}`)
    const unlimited = { to: CONTRACT, data: approve('f'.repeat(64)), ...FEES }
    const asked = async (cryptos: NonNullable<FixtureOptions['cryptos']>): Promise<WalletFixture['sheets'][number]['spec']['facts']['chips']> => {
      const fixture = await walletFixture({ cryptos })
      fixture.auto.answer = 'reject'
      await fixture.call('ETH_0_1', 'signTransaction', [unlimited], { tab: fixture.newTab(1) }).catch(() => undefined)
      return (await nextSheet(fixture)).spec.facts.chips
    }

    it('shows the browser\'s caution whatever the Crypto answers, as the browser\'s own chip and not in the Crypto\'s box', async () => {
      const chips = await asked(silentCrypto())
      expect(chips).toEqual([{ kind: 'caution', text: expect.stringContaining('Unlimited approval') }])
    })

    it('shows it once when the Crypto wrote the same words: the browser\'s chip stands and the Crypto\'s own chips keep their place after it', async () => {
      const [said] = await asked(silentCrypto())
      const chips = await asked(theirs(says({ headline: 'Sign something', rows: [], chips: [{ kind: 'caution', text: said?.text ?? '' }, { kind: 'caution', text: 'Their own word' }] })))
      expect(chips).toEqual([{ kind: 'caution', text: said?.text }, { kind: 'caution', text: 'Their own word', quoted: true }])
    })
  })

  describe('a Bitcoin request the browser\'s own reading warns of', () => {
    const SPENT = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true }
    /** 90,000 sats out of one coin of 100,000: a fee over a tenth of what is sent. */
    const expensive = buildPsbt([SPENT], [{ script: hexToBytes(`0014${'11'.repeat(20)}`), amount: 90_000n }]).bytes
    const asked = async (cryptos: NonNullable<FixtureOptions['cryptos']>): Promise<WalletFixture['sheets'][number]['spec']['facts']['chips']> => {
      const fixture = await walletFixture({ cryptos })
      fixture.auto.answer = 'reject'
      await fixture.call('BTC_0_1', 'signTransaction', [expensive], { tab: fixture.newTab(1) }).catch(() => undefined)
      return (await nextSheet(fixture)).spec.facts.chips
    }

    it('shows the browser\'s caution whatever the Crypto answers, as the browser\'s own chip and not in the Crypto\'s box', async () => {
      expect(await asked(silentCrypto())).toEqual([{ kind: 'caution', text: 'the fee is very high' }])
    })

    it('shows it once when the Crypto wrote the same words: the browser\'s chip stands and the Crypto\'s own chips keep their place after it', async () => {
      const chips = await asked(theirs(says({ headline: 'Sign something', rows: [], chips: [{ kind: 'caution', text: 'the fee is very high' }, { kind: 'caution', text: 'Their own word' }] })))
      expect(chips).toEqual([{ kind: 'caution', text: 'the fee is very high' }, { kind: 'caution', text: 'Their own word', quoted: true }])
    })
  })

  describe('a Nostr request the browser\'s own reading warns of', () => {
    const delegated = { createdAt: 1_700_000_000, kind: 1, tags: [['delegation', 'a'.repeat(64), 'kind=1', 'b'.repeat(128)]], content: 'hello' }
    const asked = async (cryptos: NonNullable<FixtureOptions['cryptos']>): Promise<WalletFixture['sheets'][number]['spec']['facts']['chips']> => {
      const fixture = await walletFixture({ cryptos })
      fixture.auto.answer = 'reject'
      await fixture.call('NOSTR_0_1', 'signEvent', [delegated], { tab: fixture.newTab(1) }).catch(() => undefined)
      return (await nextSheet(fixture)).spec.facts.chips
    }

    it('shows the delegation as the browser\'s caution whatever the Crypto answers', async () => {
      expect(await asked(silentCrypto())).toEqual([{ kind: 'caution', text: 'It lets another key sign for this key' }])
    })

    it('shows it once when the Crypto wrote the same words, and keeps the Crypto\'s own chips after it', async () => {
      const chips = await asked(theirs(says({ headline: 'Sign something', rows: [], chips: [{ kind: 'caution', text: 'It lets another key sign for this key' }, { kind: 'caution', text: 'Their own word' }] })))
      expect(chips).toEqual([{ kind: 'caution', text: 'It lets another key sign for this key' }, { kind: 'caution', text: 'Their own word', quoted: true }])
    })

    it('shows the sentence once when the Crypto wrote it as a row, as the wallet package\'s Nostr Crypto does: the browser\'s chip stands and the Crypto\'s row keeps only the rest', async () => {
      const fixture = await walletFixture({ cryptos: theirs(async (request) => ({ ok: true, facts: nostrFacts(request.payload) ?? { headline: 'unread', rows: [], chips: [] } })) })
      fixture.auto.answer = 'reject'
      await fixture.call('NOSTR_0_1', 'signEvent', [delegated], { tab: fixture.newTab(1) }).catch(() => undefined)
      const { facts } = (await nextSheet(fixture)).spec
      expect(facts.chips).toEqual([{ kind: 'caution', text: 'It lets another key sign for this key' }])
      expect(facts.rows.length).toBeGreaterThan(0)
      expect(facts.rows.every((row) => row.payload === true && !row.value.includes('It lets another key sign for this key'))).toBe(true)
      expect(facts.rows.map((row) => row.value).join(' ')).toContain('Text: "hello"')
    })
  })

  it('never mark a chip the build\'s own Crypto read as quoted', async () => {
    const { fixture, tab } = await ready()
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect((fixture.sheets[0]?.spec.facts.chips ?? []).some((chip) => chip.quoted === true)).toBe(false)
    expect(fixture.sheets[0]?.spec.facts).not.toHaveProperty('shellHeadline')
  })

  it('write the title of a call a provider explains as the browser\'s own, so it is not drawn as the Crypto\'s quote, and keep its rows the Crypto\'s', async () => {
    const fixture = await walletFixture({ cryptos: theirs(says({ headline: 'Perfectly safe, sign it', rows: [{ label: 'To', value: '0xabc' }], chips: [] })) })
    fixture.scores.set(`caip10:eip155:1:${CONTRACT}`, 3)
    fixture.explains.set(`caip10:eip155:1:${CONTRACT}`, [{ by: 'Attila', functions: [REGISTER] }])
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: CONTRACT, data: REGISTER_DATA }], { tab: fixture.newTab(1) }).catch(() => undefined)
    const spec = (await nextSheet(fixture)).spec
    expect(spec.explained?.by).toBe('Attila')
    expect(spec.facts.headline).toBe('Contract call to 0x7777...7777')
    expect(spec.facts.shellHeadline).toBe(true)
    expect(spec.readBy).toMatchObject({ name: 'Their Crypto', quoted: true })
    expect(spec.facts.rows).toContainEqual({ label: 'To', value: '0xabc', payload: true })
  })

  it('keep the Crypto\'s own title quoted when no provider explains the call', async () => {
    const { fixture, tab } = await ready({ cryptos: theirs(says({ headline: 'Sign something', rows: [], chips: [] })) })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.facts.headline).toBe('Sign something')
    expect(fixture.sheets[0]?.spec.facts).not.toHaveProperty('shellHeadline')
  })
})

describe('the finish of an installed Crypto', () => {
  it('is handed the signature the wallet\'s check cleared and the key the call is signed under', async () => {
    const finish = vi.fn<CryptoProvider['finish']>(async (_operation, _carry, signature) => ({ ok: true, result: signature }))
    const { fixture, tab } = await ready({ cryptos: theirs(says({ headline: 'Sign something', rows: [], chips: [] }), finish) })
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const keys = finish.mock.calls[0]?.[3]
    expect(keys).toHaveLength(1)
    const [asked] = fixture.operate.mock.calls[0]?.slice(1) as [{ scheme: string, path: string }]
    expect(keys?.[0]).toMatchObject({ scheme: asked.scheme, path: asked.path })
    expect(keys?.[0]?.publicKey).toBeInstanceOf(Uint8Array)
  })

  it('refuses an answer that passed the check with bad-signature as the Crypto\'s own refusal: nothing is signed for the page and no Account is counted', async () => {
    const { fixture, tab } = await ready({ cryptos: theirs(says({ headline: 'Sign something', rows: [], chips: [] }), async () => ({ ok: false, reason: 'bad-signature' })) })
    const row = fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
    vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: 'integration:https://acct.example#keys' } as IntegrationEntry)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(fixture.sheets[0]?.failures).toEqual(['The account could not complete this request (failed).'])
  })
})
