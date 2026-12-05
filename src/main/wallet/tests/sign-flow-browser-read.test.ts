// A request the browser itself confirmed something of (a call to a contract a name system declared, which it read from the node, or a name change it holds the book entry of) is read by the
// browser's decoder, whichever installed Crypto prepared it: the Crypto is not asked to read it, its words and chips are not on the sheet, and no reader is named.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { describe, expect, it, vi } from 'vitest'
import { NAMES_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { CryptoProvider, ReadResult } from '../../../wallet/crypto.js'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import { REGISTRY } from '../../integrations/tests/name-call-world.js'
import { createNameChangeBook } from '../name-change-book.js'
import { claimData, HELD_BY, worldOf } from './name-call-sheet-support.js'
import { nextSheet, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')
const THEIR_WORDS = { headline: 'Their headline', rows: [{ label: 'To', value: '0xabc' }], chips: [{ kind: 'caution' as const, text: 'Their chip' }] }

/** An installed Crypto of any integration: the build's own prepares and finishes, and `read` is what its integration says. */
const theirs = (read: CryptoProvider['read']): NonNullable<FixtureOptions['cryptos']> => ({
  cryptoFor: (_code, built) => ({ ...(built as CryptoProvider), by: { id: 'row-theirs', name: 'Their Crypto', browser: false }, read })
})
const says = (facts: Extract<ReadResult, { ok: true }>['facts']): CryptoProvider['read'] => async () => ({ ok: true, facts })

const RESOLVER = '0xF29100983E058B709F3D539b0c765937B804AC15'
const NAME = 'site.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const setContenthash = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const encoded = encodeContenthash(`ipns://${KEY}`)
const NEW_HASH: Hex = encoded.ok ? `0x${Buffer.from(encoded.bytes).toString('hex')}` : '0x'
const calldata = encodeFunctionData({ abi: setContenthash, functionName: 'setContenthash', args: [namehash(NAME), NEW_HASH] })
const change = { name: NAME, resolver: RESOLVER, previous: new Uint8Array(0), previousProven: true, published: [] }
const transaction = { to: RESOLVER, data: hexToBytes(calldata.slice(2)), nonce: 7, gas: 80_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

describe('the sheet of a request the browser confirmed something of, prepared by an installed Crypto', () => {
  it('reads a call to a declared name system\'s contract with the browser\'s decoder, and does not ask the Crypto', async () => {
    const reads = vi.fn(says(THEIR_WORDS))
    const { fixture } = await worldOf({ holder: HELD_BY, options: { cryptos: theirs(reads) } })
    fixture.auto.answer = 'reject'
    const tab = fixture.newTab(1)
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data: claimData('alice') }], { tab }).catch(() => undefined)
    const { spec } = await nextSheet(fixture)
    expect(spec.facts.headline).toBe('Register alice.demo')
    expect(spec.readBy).toEqual({ name: 'Orivon', level: null, quoted: false })
    expect(JSON.stringify(spec.facts)).not.toContain('Their')
    expect(reads).not.toHaveBeenCalled()
  })

  it('reads a name change the browser holds with the browser\'s decoder, and does not ask the Crypto', async () => {
    const reads = vi.fn(says(THEIR_WORDS))
    const book = createNameChangeBook()
    const fixture: WalletFixture = await walletFixture({ nameChanges: book, cryptos: theirs(reads) })
    book.hold(SITE, RESOLVER, hexToBytes(calldata.slice(2)), change)
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'signTransaction', [transaction], { onBehalfOf: SITE, sender: 4 })
    const { spec } = fixture.sheets[0] ?? { spec: undefined }
    expect(JSON.stringify(spec?.facts)).toContain(NAME)
    expect(spec?.readBy).toEqual({ name: 'Orivon', level: null, quoted: false })
    expect(JSON.stringify(spec?.facts)).not.toContain('Their')
    expect(reads).not.toHaveBeenCalled()
  })

  it('still reads any other request with the Crypto, named and quoted', async () => {
    const reads = vi.fn(says(THEIR_WORDS))
    const fixture = await walletFixture({ cryptos: theirs(reads) })
    fixture.auto.answer = 'confirm'
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab: fixture.newTab(1) })
    expect(fixture.sheets[0]?.spec.readBy).toEqual({ name: 'Their Crypto', level: null, quoted: true })
    expect(fixture.sheets[0]?.spec.facts.headline).toBe('Their headline')
    expect(reads).toHaveBeenCalledTimes(1)
  })
})
