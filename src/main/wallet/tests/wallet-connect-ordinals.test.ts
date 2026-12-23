// The connect question when a shim noted that the page also gets the collectible address (sats-connect's `ordinals`).
import { createDoorAlso } from '../page-door-also.js'
import { describe, expect, it } from 'vitest'
import { createConnectNotes } from '../connect-notes.js'
import { createConnections } from '../connections.js'
import { shortAddress } from '../address-views.js'
import { createWalletConnect } from '../wallet-connect.js'
import { setState } from '../../../integrations/registry-edit.js'
import { applyChoices } from '../site-choice.js'
import { BTC_ADDRESS_0, ETH_ADDRESS_0, SITE, walletFixture } from './wallet-fixture.js'

const ASKED = { unlock: false, autoConnectOn: true }
const BTC_ROWS = [{ code: 'BTC_0_1', group: 'addresses' }]

async function connected () {
  const fixture = await walletFixture()
  const connections = createConnections({ triage: fixture.triage, log: () => {} })
  const notes = createConnectNotes()
  const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections, notes })
  return { ...fixture, connections, notes, connect }
}

describe('what the Bitcoin question says when the page also gets an ordinals address', () => {
  it('is one line for the payment address and one for the Taproot address at the same index', async () => {
    const { connect, notes } = await connected()
    const end = notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const offer = await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED)
    end()

    expect(offer?.lines).toHaveLength(2)
    expect(offer?.lines[0]).toBe(`Payment address: ${shortAddress(BTC_ADDRESS_0)} (Main account)`)
    expect(offer?.lines[1]).toMatch(/^Ordinals address: bc1p/)
    expect(offer?.lines[1]).toContain('(Main account)')
  })

  it('is the single line it always was without a note, and once the note ended', async () => {
    const { connect, notes } = await connected()
    expect((await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED))?.lines).toEqual([`Address: ${shortAddress(BTC_ADDRESS_0)} (Main account)`])
    notes.note(SITE, 'BTC_0_1', ['ordinals'])()
    expect((await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED))?.lines).toEqual([`Address: ${shortAddress(BTC_ADDRESS_0)} (Main account)`])
  })

  it('puts the name of the Crypto that adds an address before its words, and never as the browser\'s own', async () => {
    const { connections, notes, service, triage } = await connected()
    const also = createDoorAlso()
    const connect = createWalletConnect({ service, triage, connections, notes, also })
    also.note(SITE, 'BTC_0_1', 'Orivon', [{ label: 'Checked by Orivon', address: BTC_ADDRESS_0 }])
    expect((await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED))?.lines[1]).toBe(`Orivon (as it names itself) adds Checked by Orivon: ${shortAddress(BTC_ADDRESS_0)}`)
  })

  it('does not change a question for another site, or for the Ethereum code', async () => {
    const { connect, notes } = await connected()
    notes.note('https://other.example', 'BTC_0_1', ['ordinals'])
    notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const offer = await connect.offer(SITE, 'shop.example', [{ code: 'ETH_0_1', group: 'addresses' }], ASKED)
    expect(offer?.lines).toEqual([`Address: ${shortAddress(ETH_ADDRESS_0)} (Main account)`])
    const other = await connect.offer('https://third.example', 'third.example', BTC_ROWS, ASKED)
    expect(other?.lines).toHaveLength(1)
  })

  it('names the site\'s own addresses once it has a separate one, both moved', async () => {
    const { connect, notes, service, triage } = await connected()
    const main = await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED)
    notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const mainPair = (await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED))?.lines
    expect(await applyChoices({ service, triage }, SITE, new Map([['BTC_0_1', { mode: 'separate' }]]), 'Separate for shop')).toBe('ok')
    const separate = (await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED))?.lines

    expect(main?.lines).toHaveLength(1)
    expect(separate).toHaveLength(2)
    expect(separate?.[0]).not.toBe(mainPair?.[0])
    expect(separate?.[1]).not.toBe(mainPair?.[1])
  })

  it('is not drawn when the site chose the Taproot list itself, because both purposes are then one address', async () => {
    const { connect, notes, service, triage } = await connected()
    await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED)
    expect(await applyChoices({ service, triage }, SITE, new Map([['BTC_0_1', { mode: 'main', listId: 'builtin:btc-bip86' }]]), 'x')).toBe('ok')
    notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const offer = await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED)
    expect(offer?.lines).toHaveLength(1)
  })

  it('draws the single address line when the Taproot list is switched off, even with an ordinals note', async () => {
    const { connect, notes, integrations } = await connected()
    expect(integrations.change((entries) => setState(entries, { id: 'builtin:btc-bip86', key: 'BTC_0_1' }, 'off')).ok).toBe(true)
    notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const offer = await connect.offer(SITE, 'shop.example', BTC_ROWS, ASKED)
    expect(offer?.lines).toEqual([`Address: ${shortAddress(BTC_ADDRESS_0)} (Main account)`])
  })
})
