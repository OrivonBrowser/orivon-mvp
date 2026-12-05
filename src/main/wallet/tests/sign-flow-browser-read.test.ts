// A request the browser itself confirmed something of (a call to a contract a name system declared, which it read from the node) is read by the
// browser's decoder, whichever installed Crypto prepared it: the Crypto is not asked to read it, its words and chips are not on the sheet, and no reader is named.
import { describe, expect, it, vi } from 'vitest'
import type { CryptoProvider, ReadResult } from '../../../wallet/crypto.js'
import { REGISTRY } from '../../integrations/tests/name-call-world.js'
import { claimData, HELD_BY, setTextData, worldOf } from './name-call-sheet-support.js'
import { nextSheet, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')
const THEIR_WORDS = { headline: 'Their headline', rows: [{ label: 'To', value: '0xabc' }], chips: [{ kind: 'caution' as const, text: 'Their chip' }] }

/** An installed Crypto of any integration: the build's own prepares and finishes, and `read` is what its integration says. */
const theirs = (read: CryptoProvider['read']): NonNullable<FixtureOptions['cryptos']> => ({
  cryptoFor: (_code, built) => ({ ...(built as CryptoProvider), by: { id: 'row-theirs', name: 'Their Crypto', browser: false }, read })
})
const says = (facts: Extract<ReadResult, { ok: true }>['facts']): CryptoProvider['read'] => async () => ({ ok: true, facts })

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

  it('reads a call that changes a record of a declared name system with the browser\'s decoder, and does not ask the Crypto', async () => {
    const reads = vi.fn(says(THEIR_WORDS))
    const { fixture } = await worldOf({ text: 'https://old.example', options: { cryptos: theirs(reads) } })
    fixture.auto.answer = 'reject'
    const tab = fixture.newTab(1)
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data: setTextData('alice', 'url', 'https://new.example') }], { tab }).catch(() => undefined)
    const { spec } = await nextSheet(fixture)
    expect(spec.facts.headline).toBe('Change the url record of alice.demo')
    expect(spec.readBy).toEqual({ name: 'Orivon', level: null, quoted: false })
    expect(JSON.stringify(spec.facts)).not.toContain('Their')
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
