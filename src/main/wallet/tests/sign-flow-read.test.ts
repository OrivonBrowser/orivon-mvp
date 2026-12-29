// What the sheet says of who read a request: the Crypto that prepared it is asked for the facts, named with its level, and its words (its rows and its chips) are drawn as quoted and
// never as the browser's; the browser's own cautions keep their place ahead of its chips. A Crypto that cannot read leaves the browser's refusal to read and names nobody. An explained
// block is drawn only in the words of the score provider it names. The Crypto's finish is handed the Account's answer and the keys its prepare named.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { encodePlain } from '../../../wallet/plain-wire.js'
import { ownSendPayer } from '../own-send-origin.js'
import { createSendBook } from '../send-book.js'
import type { SendEntry } from '../send-book.js'
import { FIXTURE_CRYPTO_ID, FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import type { Replaced } from './one-path-support.js'
import { ETH_ADDRESS_0, nextSheet, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')

async function ready (options: FixtureOptions = {}): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  const fixture = await walletFixture(options)
  fixture.auto.answer = 'confirm'
  return { fixture, tab: fixture.newTab(1) }
}

const reading = (facts: CryptoFacts, more: Record<string, unknown> = {}): Record<string, unknown> => ({ ok: true, facts, ...more })
const says = (facts: CryptoFacts, more: Record<string, unknown> = {}): Replaced => async () => reading(facts, more)
/** The fixture Crypto with `read` answered as a test says. */
const theirs = (read: Replaced): FixtureOptions => ({ replace: { read } })

/** Gives the installed Crypto the fixture answers with another name and registry row. */
function named (fixture: WalletFixture, name: string): void {
  const cryptos = fixture.providerDeps.cryptos
  const inner = cryptos?.clientFor
  if (cryptos === undefined || inner === undefined) throw new Error('the fixture has no Cryptos')
  Object.assign(cryptos, {
    clientFor: (...args: Parameters<typeof inner>) => {
      const client = inner(...args)
      return client === undefined ? undefined : { ...client, by: { id: 'row-theirs', name } }
    }
  })
}

const levelOf = (fixture: WalletFixture, level: (id: string) => 1 | 2 | 3 | 4 | null): void => {
  Object.assign(fixture.flow, { levelOfRow: level })
}

describe('who the sheet names as the reader of a request', () => {
  it('is the installed Crypto, under the name it gave, with its rows quoted and no level until one is known', async () => {
    const { fixture, tab } = await ready()
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: FIXTURE_CRYPTO_NAME, level: null, quoted: true })
    expect(fixture.sheets[0]?.spec.facts.rows.every((row) => row.payload === true)).toBe(true)
  })

  it('carries the level the person\'s score providers give the row, looked up by its id', async () => {
    const { fixture, tab } = await ready()
    const levelOfRow = vi.fn((_id: string): 1 | 2 | 3 | 4 | null => 3)
    levelOf(fixture, levelOfRow)
    await fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: FIXTURE_CRYPTO_NAME, level: 3, quoted: true })
    expect(levelOfRow).toHaveBeenCalledWith(FIXTURE_CRYPTO_ID)
  })
})

describe('who the signing log names for the words it keeps', () => {
  const facts: CryptoFacts = { headline: 'Sign in to shop.example', rows: [], chips: [] }

  it('is the Crypto that wrote them, by the name the sheet gave it, whether the person confirmed or not', async () => {
    const { fixture, tab } = await ready(theirs(says(facts)))
    named(fixture, 'Orivon Ethereum')
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab }).catch(() => undefined)
    const name = fixture.sheets[0]?.spec.readBy?.name
    expect(name).toBe('Orivon Ethereum (as it names itself)')
    expect(fixture.log.recent().map(({ outcome, headline, readBy }) => ({ outcome, headline, readBy }))).toEqual([
      { outcome: 'rejected', headline: 'Sign in to shop.example', readBy: name },
      { outcome: 'signed', headline: 'Sign in to shop.example', readBy: name }
    ])
  })

  it('is nobody for words that are the browser\'s: a request no Crypto could read, and a private message', async () => {
    const { fixture, tab } = await ready(theirs(async () => ({ ok: false, reason: 'unavailable' })))
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    await fixture.call('NOSTR_0_1', 'nip44Encrypt', ['79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hello'], { tab })
    expect(fixture.log.recent().map((line) => [line.kind, line.headline])).toEqual([['cipher', undefined], ['sign', 'The browser cannot read this request']])
    for (const line of fixture.log.recent()) expect(line).not.toHaveProperty('readBy')
  })
})

describe('the sheet of a request an installed Crypto read', () => {
  const facts: CryptoFacts = { headline: 'Sign something', rows: [{ label: 'To', value: '0xabc' }, { label: 'Amount', value: '1 ETH' }], chips: [{ kind: 'caution', text: 'First time' }] }

  it('names the Crypto and its level, draws every row as the request\'s own, even under a label the shell uses, and keeps its cautions verbatim as its own words, marked quoted', async () => {
    const reads = vi.fn(says(facts))
    const { fixture, tab } = await ready(theirs(reads))
    named(fixture, 'Their Crypto')
    levelOf(fixture, (id) => id === 'row-theirs' ? 2 : null)
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const spec = fixture.sheets[0]?.spec
    expect(spec?.readBy).toEqual({ name: 'Their Crypto', level: 2, quoted: true })
    expect(spec?.facts.headline).toBe('Sign something')
    expect(spec?.facts.rows).toEqual([{ label: 'Asks you to', value: expect.any(String), payload: true }, { label: 'To', value: '0xabc', payload: true }, { label: 'Amount', value: '1 ETH', payload: true }])
    expect(spec?.facts.chips).toEqual([{ kind: 'caution', text: 'First time', quoted: true }])
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('never lets an installed Crypto pass for the browser\'s own: a name that holds the browser\'s is shown with who said it', async () => {
    const { fixture, tab } = await ready(theirs(says(facts)))
    named(fixture, 'Orivon Ethereum')
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Orivon Ethereum (as it names itself)', level: null, quoted: true })
  })

  it('reads the request as it will be signed: the same bytes the Account is asked to sign', async () => {
    const reads = vi.fn(says(facts))
    const { fixture, tab } = await ready(theirs(reads))
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const read = reads.mock.calls[0]?.[0][1] as { scheme: string, path: string, payloadType: string, payload: Uint8Array }
    const signed = fixture.operate.mock.calls[0]?.[1]
    expect(read.payload).toEqual(signed?.payload)
    expect([read.scheme, read.path, read.payloadType]).toEqual([signed?.scheme, signed?.path, signed?.payloadType])
  })

  it('shows the browser\'s refusal to read, severe, and names no reader, when the Crypto cannot read', async () => {
    const { fixture, tab } = await ready(theirs(async () => ({ ok: false, reason: 'unavailable' })))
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

const PAYEE = '0x2222222222222222222222222222222222222222'
const FEES = { nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }
const CAUTIONS = ['Not proven: Orivon could not check this account itself', 'The name changed since it was resolved', 'A new account for this payer']

/** The sheet of the wallet page's own send with `cautions`, read by a Crypto that answers `facts`. */
async function ownSend (cautions: readonly string[], facts: CryptoFacts): Promise<WalletFixture['sheets'][number]['spec']> {
  const TOKEN = 'send-token'
  const book = createSendBook()
  const fixture = await walletFixture({ sends: book, ...theirs(says(facts)) })
  fixture.auto.answer = 'confirm'
  const entry = { kind: 'typed', token: TOKEN, account: PAYEE, asset: { kind: 'ether', chainId: 1 }, amount: 1_000_000_000_000_000_000n, rows: [{ label: 'Paid to', value: 'alice.example' }], cautions } as SendEntry
  book.hold(entry)
  await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [{ to: PAYEE, value: '0xde0b6b3a7640000', ...FEES }], { onBehalfOf: ownSendPayer(TOKEN), background: true })
  return (await nextSheet(fixture)).spec
}

describe('the chips of an installed Crypto and the browser\'s own flags on one sheet', () => {
  it('leave every caution the browser added to an own send on the sheet, ahead of the Crypto\'s chips, which fill only what is left', async () => {
    const spec = await ownSend(CAUTIONS, { headline: 'Sign something', rows: [], chips: FOUR_DANGERS })
    expect(spec.readBy).toMatchObject({ quoted: true })
    expect(spec.facts.chips).toEqual([...CAUTIONS.map((text) => ({ kind: 'caution', text })), AS_THEIRS[0]])
  })

  it('show a caution of the browser once when the Crypto wrote the same words as a chip or a row: the browser\'s chip stands and the Crypto\'s own words keep their place', async () => {
    const [said] = CAUTIONS as [string]
    const spec = await ownSend([said], { headline: 'Sign something', rows: [{ label: 'Details', value: `${said}. Text: "hello"` }], chips: [{ kind: 'caution', text: said }, { kind: 'caution', text: 'Their own word' }] })
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: said }, { kind: 'caution', text: 'Their own word', quoted: true }])
    const theirRows = spec.facts.rows.filter((row) => row.payload === true && row.label !== 'Asks you to')
    expect(theirRows).toEqual([{ label: 'Details', value: 'Text: "hello"', payload: true }])
  })

  it('mark every chip the Crypto answered as its own words, so no chip of it is ever the browser\'s', async () => {
    const { fixture, tab } = await ready(theirs(says({ headline: 'Sign something', rows: [], chips: FOUR_DANGERS })))
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const chips = fixture.sheets[0]?.spec.facts.chips ?? []
    expect(chips).toEqual(AS_THEIRS)
    expect(chips.every((chip) => chip.quoted === true)).toBe(true)
  })

  it('keep the Crypto\'s own title, which the browser writes over with none of its own', async () => {
    const { fixture, tab } = await ready(theirs(says({ headline: 'Sign something', rows: [], chips: [] })))
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.facts.headline).toBe('Sign something')
    expect(fixture.sheets[0]?.spec.facts).not.toHaveProperty('shellHeadline')
  })
})

const SIGNATURE = 'register(string,address,address,bytes32)'
const REGISTER: ScoreFunction = { selector: toFunctionSelector(SIGNATURE), signature: SIGNATURE, params: ['label', 'owner', 'resolver', 'secret'], does: 'Buy {label}.v1.example.eth for good for {owner}', movesValue: true, grantsPower: false }
const REGISTER_DATA = hexToBytes(encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', ETH_ADDRESS_0, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', `0x8c1f${'00'.repeat(28)}02de`] } as never).slice(2))
const CONTRACT = '0x7777777777777777777777777777777777777777'

/** The sheet of a call a Crypto explains in the sentence `words`, under the name of a provider that lists `REGISTER`. */
async function explainedCall (words: string): Promise<{ readonly fixture: WalletFixture, readonly spec: WalletFixture['sheets'][number]['spec'] }> {
  const explained = {
    by: 'Attila',
    signature: 'register(label, owner, resolver, secret)',
    sentence: [{ text: words }, { value: 'qaregister' }, { text: '.v1.example.eth for good for ' }, { value: ETH_ADDRESS_0 }],
    params: REGISTER.params.map((name) => ({ name, value: 'x' })),
    more: 0,
    movesValue: true,
    grantsPower: false
  }
  const facts: CryptoFacts = { headline: 'Contract call to 0x7777...7777', rows: [{ label: 'To', value: '0xabc' }], chips: [] }
  const read: Replaced = async (args) => args[4] === null
    ? reading(facts, { more: true, subjects: [{ role: 'contract', id: `caip10:eip155:1:${CONTRACT}` }] })
    : reading(facts, { explained })
  const fixture = await walletFixture(theirs(read))
  fixture.scores.set(`caip10:eip155:1:${CONTRACT}`, 3)
  fixture.explains.set(`caip10:eip155:1:${CONTRACT}`, [{ by: 'Attila', functions: [REGISTER] }])
  fixture.auto.answer = 'reject'
  await fixture.call('ETH_0_1', 'signTransaction', [{ to: CONTRACT, data: REGISTER_DATA }], { tab: fixture.newTab(1) }).catch(() => undefined)
  return { fixture, spec: (await nextSheet(fixture)).spec }
}

describe('a call the Crypto explains with a score provider\'s words', () => {
  it('draws the block under the provider\'s name, and the title and the rows as the Crypto\'s', async () => {
    const { spec } = await explainedCall('Buy ')
    expect(spec.explained?.by).toBe('Attila')
    expect(spec.facts.headline).toBe('Contract call to 0x7777...7777')
    expect(spec.facts).not.toHaveProperty('shellHeadline')
    expect(spec.readBy).toMatchObject({ quoted: true })
    expect(spec.facts.rows).toContainEqual({ label: 'To', value: '0xabc', payload: true })
  })

  it('draws no block, and reads the request as unreadable, when the words are not the provider\'s', async () => {
    const { spec } = await explainedCall('Receive ')
    expect(spec.explained).toBeUndefined()
    expect(spec.readBy).toBeUndefined()
    expect(spec.risk).toBe('severe')
    expect(spec.facts.headline).toBe('The browser cannot read this request')
  })
})

describe('the finish of an installed Crypto', () => {
  it('is handed the Account\'s answer as it came and the key its prepare named, the one the call is signed under', async () => {
    const finish = vi.fn<Replaced>(async () => ({ ok: true, result: encodePlain('what the Crypto made', 1_024) }))
    const { fixture, tab } = await ready({ replace: { finish } })
    const answer = await fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab })
    const [, , , signature, keys] = finish.mock.calls[0]?.[0] as [string, string, string | null, Uint8Array, Array<{ scheme: string, path: string, publicKey: Uint8Array }>]
    const signed = await fixture.operate.mock.results[0]?.value as { signature: Uint8Array }
    expect(signature).toEqual(signed.signature)
    expect(answer).toBe('what the Crypto made')
    expect(keys).toHaveLength(1)
    const [asked] = fixture.operate.mock.calls[0]?.slice(1) as [{ scheme: string, path: string }]
    expect(keys[0]).toMatchObject({ scheme: asked.scheme, path: asked.path })
    expect(keys[0]?.publicKey).toBeInstanceOf(Uint8Array)
  })
})
