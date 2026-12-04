import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ACCOUNT_DECLARATION, ACCOUNT_DECLARATION_ID, ACCOUNT_DESCRIPTORS, WALLET_ADDRESS, WALLET_PACKAGE_ID, walletManifest } from '../integration/declaration.js'
import { HOST_PAGE, PANEL_PAGE } from '../integration/pages.js'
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

  it('names, in the packet\'s listing, the one id its manifest declares, and a manifest that lists every file it is given but its entry', () => {
    expect(WALLET_PACKET).toMatchObject({ name: 'wallet', address: 'wallet.orivon.eth', ids: ['account'] })
    const manifest = JSON.parse(walletManifest(['index.html', 'panel.html', 'host.js', 'panel.js'])) as { id: string, entry: string, assets: string[], integrations: Array<{ id: string }>, capabilities: object }
    expect(manifest).toMatchObject({ id: 'orivon.wallet', entry: 'index.html', assets: ['panel.html', 'host.js', 'panel.js'], capabilities: {} })
    expect(manifest.integrations.map((each) => each.id)).toEqual(WALLET_PACKET.ids)
  })

  it('serves two documents that load their script from the bundle and nothing from outside it', () => {
    expect(Object.keys(packet.pages).sort()).toEqual(['/index.html', '/panel.html'])
    expect(Object.keys(packet.scripts).sort()).toEqual(['/host.js', '/panel.js'])
    for (const page of [HOST_PAGE, PANEL_PAGE]) {
      expect(page).not.toMatch(/https?:|\/\/[a-z]/i)
      expect(page.match(/<script src="([^"]+)"><\/script>/g)).toHaveLength(1)
    }
  })
})
