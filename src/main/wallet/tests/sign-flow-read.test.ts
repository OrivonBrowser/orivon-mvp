// What the sheet says of who read a request: the Crypto that prepared it is asked for the facts, named with its level, and an integration's words
// are drawn as quoted and never as the shell's. A Crypto that cannot read leaves the browser's refusal to read and names nobody. The Crypto's
// finish is handed the keys the answer was asked for and its own refusal of an answer the wallet's check cleared strikes no Account.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CryptoProvider, ReadResult } from '../../../wallet/crypto.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MNEMONIC_ACCOUNT_ID } from '../builtins.js'
import { codeOf, walletFixture } from './wallet-fixture.js'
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
  it('names that Crypto as the reader, in the browser\'s own words, with no level until one is known', async () => {
    const { fixture, tab } = await ready()
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Orivon Ethereum', level: null, quoted: false })
    expect(fixture.sheets[0]?.spec.facts.rows.every((row) => row.payload !== true)).toBe(true)
  })

  it('names the level the person\'s score providers give the row, looked up by its id', async () => {
    const { fixture, tab } = await ready()
    const levelOfRow = vi.fn((_id: string): 1 | 2 | 3 | 4 | null => 3)
    ;(fixture.flow as unknown as { levelOfRow?: typeof levelOfRow }).levelOfRow = levelOfRow
    await fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }], { tab })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Orivon Nostr', level: 3, quoted: false })
    expect(levelOfRow).toHaveBeenCalledWith('builtin:orivon-nostr')
  })
})

describe('the sheet of a request an installed Crypto read', () => {
  const facts = { headline: 'Sign something', rows: [{ label: 'To', value: '0xabc' }, { label: 'Amount', value: '1 ETH' }], chips: [{ kind: 'caution' as const, text: 'First time' }] }

  it('names the Crypto and its level, draws every row as the request\'s own, even under a label the shell uses, and keeps its cautions', async () => {
    const reads = vi.fn(says(facts))
    const { fixture, tab } = await ready({ cryptos: theirs(reads) })
    ;(fixture.flow as unknown as { levelOfRow?: (id: string) => 1 | 2 | 3 | 4 | null }).levelOfRow = (id) => id === 'row-theirs' ? 2 : null
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    const spec = fixture.sheets[0]?.spec
    expect(spec?.readBy).toEqual({ name: 'Their Crypto', level: 2, quoted: true })
    expect(spec?.facts.headline).toBe('Sign something')
    expect(spec?.facts.rows).toEqual([{ label: 'To', value: '0xabc', payload: true }, { label: 'Amount', value: '1 ETH', payload: true }])
    expect(spec?.facts.chips).toEqual([{ kind: 'caution', text: 'First time' }])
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
    const row = fixture.flow.entryOf(MNEMONIC_ACCOUNT_ID) as IntegrationEntry
    vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: 'integration:https://acct.example#keys' } as IntegrationEntry)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(fixture.sheets[0]?.failures).toEqual(['The account could not complete this request (failed).'])
  })
})
