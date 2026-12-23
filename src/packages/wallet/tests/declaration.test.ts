import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { originAllowsPanel } from '../../../main/integration-host/account-panel.js'
import { ACCOUNT_DECLARATION, ACCOUNT_DECLARATION_ID, ACCOUNT_DESCRIPTORS, BTC_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION_ID, BTC_PRICE_CODE, BTC_READ_CODE, ETH_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION_ID, ETH_READ_CODE, LINKS_DECLARATION, LINKS_DECLARATION_ID, NOSTR_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION_ID, WALLET_ADDRESS, WALLET_PACKAGE_ID, walletManifest } from '../integration/declaration.js'
import { LIST_IDS } from '../integration/lists.js'
import { HOST_PAGE, PANEL_PAGE } from '../integration/pages.js'
import { PREINSTALLED_PACKETS } from '../../preinstalled.js'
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

  it('declares the Ethereum Crypto as a Crypto run as a Worker, of ETH_0_1 that reads the chain through its read code and a price by an optional one, sends nothing, and holds no network of its own', () => {
    expect(ETH_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: ETH_CRYPTO_DECLARATION_ID, hosting: 'worker', entry: 'eth-host.js', codes: ['ETH_0_1'] })
    expect(ETH_CRYPTO_DECLARATION.uses?.map((use) => [use.code, use.optional])).toEqual([[ETH_READ_CODE, undefined], ['SEPOLIA_NET_0_1_READONLY', true], ['HOODI_NET_0_1_READONLY', true], ['ETH_PRICE_0_1', true]])
    expect(ETH_CRYPTO_DECLARATION.sends).toEqual([
      { code: 'ETH_0_1', node: 'ETH_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes' },
      { code: 'ETH_0_1', node: 'SEPOLIA_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes', assets: ['ETH@sepolia', 'USDC@sepolia'] }
    ])
    for (const own of ['net', 'camera', 'capabilities', 'devices']) expect(ETH_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('declares the Bitcoin Crypto as a Crypto run as a Worker, of BTC_0_1 whose codes are all optional, and holds no network of its own', () => {
    expect(BTC_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: BTC_CRYPTO_DECLARATION_ID, hosting: 'worker', entry: 'btc-host.js', codes: ['BTC_0_1'] })
    expect(BTC_CRYPTO_DECLARATION.uses?.map((use) => [use.code, use.optional])).toEqual([[BTC_READ_CODE, true], [BTC_PRICE_CODE, true]])
    expect(BTC_CRYPTO_DECLARATION.sends).toEqual([{ code: 'BTC_0_1', node: 'BTC_NET_0_1', fn: 'broadcastTransaction', takes: 'bytes' }])
    expect(BTC_CRYPTO_DECLARATION.assets).toEqual([{ code: 'BTC_0_1', asset: 'BTC', title: 'Bitcoin', decimals: 8, coinType: 0 }])
    for (const own of ['net', 'camera', 'capabilities', 'devices']) expect(BTC_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('declares the Nostr Crypto as a Crypto run as a Worker, of NOSTR_0_1 that uses no code, holds no network and asks for no grant', () => {
    expect(NOSTR_CRYPTO_DECLARATION).toMatchObject({ type: 'crypto', id: NOSTR_CRYPTO_DECLARATION_ID, hosting: 'worker', entry: 'nostr-host.js', codes: ['NOSTR_0_1'] })
    for (const own of ['uses', 'net', 'camera', 'capabilities', 'devices']) expect(NOSTR_CRYPTO_DECLARATION).not.toHaveProperty(own)
  })

  it('leaves the Account its panel, where the recovery phrase is shown: no declaration of the manifest uses a code that can send', () => {
    const { integrations } = JSON.parse(walletManifest([])) as { integrations: Integration[] }
    expect(originAllowsPanel(ACCOUNT_DECLARATION, integrations, true)).toBe(true)
    const sending = integrations.map((each) => each.id === ETH_CRYPTO_DECLARATION_ID ? { ...each, uses: [...each.uses ?? [], { code: 'ETH_NET_0_1', optional: true, why: 'Sends.' }] } as Integration : each)
    expect(originAllowsPanel(ACCOUNT_DECLARATION, sending, true)).toBe(false)
  })

  it('names, in the packet\'s listing, the ids its manifest declares (the Account, the Ethereum, Bitcoin and Nostr Cryptos, the links row, then the Address lists and the transfer), and a manifest that lists every file it is given but its entry', () => {
    expect(WALLET_PACKET).toMatchObject({ name: 'wallet', address: 'wallet.orivon.eth' })
    expect(WALLET_PACKET.ids).toEqual(['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', LINKS_DECLARATION_ID, ...LIST_IDS, 'transfer'])
    const manifest = JSON.parse(walletManifest(['index.html', 'panel.html', 'host.js', 'panel.js', 'eth-host.js', 'btc-host.js', 'nostr-host.js', 'links.js', 'transfer.js'])) as { id: string, entry: string, assets: string[], integrations: Array<{ id: string }>, capabilities: object }
    expect(manifest).toMatchObject({ id: 'orivon.wallet', entry: 'index.html', assets: ['panel.html', 'host.js', 'panel.js', 'eth-host.js', 'btc-host.js', 'nostr-host.js', 'links.js', 'transfer.js'], capabilities: {} })
    expect(manifest.integrations.map((each) => each.id)).toEqual(WALLET_PACKET.ids)
  })

  it('declares a link-scheme row run as a Worker that opens `bitcoin:` as a payment, and no more than the grant its type carries', () => {
    expect(LINKS_DECLARATION).toMatchObject({ type: 'link-scheme', id: LINKS_DECLARATION_ID, schemes: ['bitcoin'], opens: 'payment', hosting: 'worker', entry: 'links.js' })
    expect(Object.keys(LINKS_DECLARATION)).not.toContain('capabilities')
  })

  it('serves the Account\'s two documents each loading its script from the bundle and nothing from outside it, and no page for what runs as a Worker or is data', () => {
    expect(Object.keys(packet.pages).sort()).toEqual(['/index.html', '/panel.html'])
    expect(Object.keys(packet.scripts).sort()).toEqual(['/btc-host.js', '/eth-host.js', '/host.js', '/links.js', '/nostr-host.js', '/panel.js', '/transfer.js'])
    for (const page of [HOST_PAGE, PANEL_PAGE]) {
      expect(page).not.toMatch(/https?:|\/\/[a-z]/i)
      expect(page.match(/<script src="([^"]+)"><\/script>/g)).toHaveLength(1)
    }
  })
})

describe('where the plain transfer stands among the facilitators of a new profile', () => {
  it('is added before every swap service\'s, since facilitators are asked in the order their rows were added', () => {
    const paying = PREINSTALLED_PACKETS.filter((each) => each === WALLET_PACKET || ['boltz', 'thorchain', 'uniswap'].includes(each.name))
    expect(paying[0]).toBe(WALLET_PACKET)
    expect(paying).toHaveLength(4)
  })
})
