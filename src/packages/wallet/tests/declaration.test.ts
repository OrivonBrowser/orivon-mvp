import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ACCOUNT_DECLARATION, ACCOUNT_DECLARATION_ID, ACCOUNT_DESCRIPTORS, BTC_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION_ID, BTC_READ_CODE, ETH_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION_ID, ETH_READ_CODE, LINKS_DECLARATION, LINKS_DECLARATION_ID, NOSTR_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION_ID, WALLET_ADDRESS, WALLET_PACKAGE_ID, walletManifest } from '../integration/declaration.js'
import { LIST_IDS } from '../integration/lists.js'
import { BTC_HOST_PAGE, ETH_HOST_PAGE, HOST_PAGE, LINKS_PAGE, NOSTR_HOST_PAGE, PANEL_PAGE } from '../integration/pages.js'
import { WALLET_PACKET } from '../main/index.js'
import { packet } from '../packet.js'

describe('the wallet package\'s declaration', () => {
  it('freezes the principal the Account\'s sealed phrases are bound to: a rename of the address or the id loses every one', () => {
    expect(integrationPrincipal(`https://${WALLET_ADDRESS}`, ACCOUNT_DECLARATION_ID)).toBe('integration:https://wallet.orivon.eth#account')
    expect(WALLET_PACKAGE_ID).toBe('orivon.wallet')
  })

  it('declares one page-hosted Account with a panel, `secrets` and nothing that reaches a network, a device or the camera', () => {
    expect(ACCOUNT_DECLARATION).toMatchObject({ type: 'account', hosting: 'page', entry: 'index.html', panel: 'panel.html', capabilities: { secrets: {} } })
    expect(Object.keys(ACCOUNT_DECLARATION.capabilities ?? {})).toEqual(['secrets'])
    expect(ACCOUNT_DECLARATION).not.toHaveProperty('hid')
    expect(ACCOUNT_DECLARATION).not.toHaveProperty('camera')
    expect(ACCOUNT_DECLARATION).not.toHaveProperty('uses')
    expect(ACCOUNT_DESCRIPTORS.every((descriptor) => descriptor.key.held === 'here' && descriptor.key.transport === undefined)).toBe(true)
  })

  it('declares the Ethereum Crypto as a page-hosted Crypto of ETH_0_1 that reads the chain through its read code and holds no network of its own', () => {
    expect(ETH_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: ETH_CRYPTO_DECLARATION_ID, hosting: 'page', entry: 'eth.html', codes: ['ETH_0_1'] })
    expect(ETH_CRYPTO_DECLARATION.uses?.map((use) => use.code)).toEqual([ETH_READ_CODE])
    for (const own of ['net', 'camera', 'capabilities', 'devices']) expect(ETH_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('declares the Bitcoin Crypto as a page-hosted Crypto of BTC_0_1 whose one read is optional, and holds no network of its own', () => {
    expect(BTC_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: BTC_CRYPTO_DECLARATION_ID, hosting: 'page', entry: 'btc.html', codes: ['BTC_0_1'] })
    expect(BTC_CRYPTO_DECLARATION.uses?.map((use) => [use.code, use.optional])).toEqual([[BTC_READ_CODE, true]])
    for (const own of ['net', 'camera', 'capabilities', 'devices']) expect(BTC_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('declares the Nostr Crypto as a page-hosted Crypto of NOSTR_0_1 that uses no code, holds no network and asks for no grant', () => {
    expect(NOSTR_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: NOSTR_CRYPTO_DECLARATION_ID, hosting: 'page', entry: 'nostr.html', codes: ['NOSTR_0_1'] })
    for (const own of ['uses', 'net', 'camera', 'capabilities', 'devices']) expect(NOSTR_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('names, in the packet\'s listing, the ids its manifest declares (the Account, the Ethereum, Bitcoin and Nostr Cryptos, the links row, then the Address lists), and a manifest that lists every file it is given but its entry', () => {
    expect(WALLET_PACKET).toMatchObject({ name: 'wallet', address: 'wallet.orivon.eth' })
    expect(WALLET_PACKET.ids).toEqual(['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', LINKS_DECLARATION_ID, ...LIST_IDS])
    const manifest = JSON.parse(walletManifest(['index.html', 'panel.html', 'eth.html', 'btc.html', 'nostr.html', 'links.html', 'host.js', 'panel.js', 'eth-host.js', 'btc-host.js', 'nostr-host.js', 'links.js'])) as { id: string, entry: string, assets: string[], integrations: Array<{ id: string }>, capabilities: object }
    expect(manifest).toMatchObject({ id: 'orivon.wallet', entry: 'index.html', assets: ['panel.html', 'eth.html', 'btc.html', 'nostr.html', 'links.html', 'host.js', 'panel.js', 'eth-host.js', 'btc-host.js', 'nostr-host.js', 'links.js'], capabilities: {} })
    expect(manifest.integrations.map((each) => each.id)).toEqual(WALLET_PACKET.ids)
  })

  it('declares a page-hosted link-scheme row that opens `bitcoin:` as a payment, and no more than the grant its type carries', () => {
    expect(LINKS_DECLARATION).toMatchObject({ type: 'link-scheme', id: LINKS_DECLARATION_ID, schemes: ['bitcoin'], opens: 'payment', hosting: 'page', entry: 'links.html' })
    expect(Object.keys(LINKS_DECLARATION)).not.toContain('capabilities')
  })

  it('serves the Account\'s two documents, the Ethereum, Bitcoin and Nostr Cryptos\', the links row\'s and a page for each Address list, each loading its script from the bundle and nothing from outside it', () => {
    expect(Object.keys(packet.pages).sort()).toEqual(['/btc.html', '/eth.html', '/index.html', '/links.html', '/nostr.html', '/panel.html', ...LIST_IDS.map((id) => `/lists/${id}.html`)].sort())
    expect(Object.keys(packet.scripts).sort()).toEqual(['/btc-host.js', '/eth-host.js', '/host.js', '/links.js', '/lists.js', '/nostr-host.js', '/panel.js'])
    for (const page of [HOST_PAGE, PANEL_PAGE, ETH_HOST_PAGE, BTC_HOST_PAGE, NOSTR_HOST_PAGE, LINKS_PAGE, ...LIST_IDS.map((id) => packet.pages[`/lists/${id}.html`] as string)]) {
      expect(page).not.toMatch(/https?:|\/\/[a-z]/i)
      expect(page.match(/<script src="([^"]+)"><\/script>/g)).toHaveLength(1)
    }
  })
})
