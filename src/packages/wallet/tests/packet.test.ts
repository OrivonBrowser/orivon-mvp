// test:changed reads src/wallet/ scripts/build/ src/main/shipped-bundle/ src/main/preinstalled/
import { describe, expect, it } from 'vitest'
import { builtPackets, carriedPackets, preinstalledRecords } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { checkSnapshot } from '../../../main/preinstalled/snapshot.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { pairedNamesOf } from '../../../main/preinstalled/listed.js'
import { LIST_IDS } from '../integration/lists.js'
import { WALLET_PACKET } from '../main/index.js'

/** Bundling the two page scripts takes seconds on a machine under load. */
const BUILD_TIMEOUT_MS = 120_000

describe('the wallet packet as the build makes it', () => {
  it('assembles into a site that declares the Account, the Ethereum and Nostr Cryptos, the links row and the Address lists, carries the pages, the six scripts and the marks of its rows, and hashes as the browser checks it', async () => {
    const [built, ...rest] = await builtPackets(process.cwd(), { packets: [WALLET_PACKET], sites: [] })
    expect(rest).toEqual([])
    expect(built?.store).toBe('wallet')
    expect([...built?.files.keys() ?? []].sort()).toEqual(['/.well-known/orivon.json', '/btc-host.js', '/btc.html', '/eth-host.js', '/eth.html', '/host.js', '/icons/bitcoin.png', '/icons/ethereum.svg', '/icons/ledger.png', '/icons/nostr.png', '/icons/orivon.png', '/index.html', '/links.html', '/links.js', ...LIST_IDS.map((id) => `/lists/${id}.html`), '/lists.js', '/nostr-host.js', '/nostr.html', '/panel.html', '/panel.js'].sort())
    expect(built?.site).toMatchObject({ address: 'wallet.orivon.eth', ids: ['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', 'bitcoin-links', ...LIST_IDS], folder: 'wallet' })
    await expect(checkSnapshot(built!.site, built!.files)).resolves.toBeDefined()
    expect(carriedPackets([built!])).toEqual([{ store: 'wallet', bundleHash: built?.site.bundleHash, namespaces: [], look: built?.look, ...built?.facts }])
    expect(preinstalledRecords([built!]).map((record) => record.fileName)).toEqual(['account', 'crypto-eth', 'crypto-btc', 'crypto-nostr', 'bitcoin-links', ...LIST_IDS].map((id) => `shipped-integrations/preinstalled-wallet-${id}.json`))
  }, BUILD_TIMEOUT_MS)

  it('bundles scripts that name no network API and no browser-main module, with nothing left to load beside them', async () => {
    const [built] = await builtPackets(process.cwd(), { packets: [WALLET_PACKET], sites: [] })
    const decoder = new TextDecoder()
    for (const path of ['/host.js', '/panel.js', '/eth-host.js', '/btc-host.js', '/nostr-host.js', '/links.js', '/lists.js']) {
      const code = decoder.decode(built?.files.get(path))
      expect(code.length, path).toBeGreaterThan(path === '/lists.js' ? 200 : 1000)
      expect(code, path).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|sendBeacon|importScripts|require\(['"]electron/)
      expect(code, path).not.toMatch(/\bimport\s*\(/)
    }
    expect(decoder.decode(built?.files.get('/host.js'))).toContain('ACCOUNT_0_1')
    expect(decoder.decode(built?.files.get('/eth-host.js'))).toContain('CRYPTO_RULES_0_2')
    expect(decoder.decode(built?.files.get('/btc-host.js'))).toContain('CRYPTO_RULES_0_2')
    expect(decoder.decode(built?.files.get('/nostr-host.js'))).toContain('CRYPTO_RULES_0_2')
    expect(decoder.decode(built?.files.get('/lists.js'))).toContain('ADDRESS_LIST_0_1')
  }, BUILD_TIMEOUT_MS)

  it('is paired with its own origin as the package name `orivon.wallet`, and with no other', async () => {
    const [built] = await builtPackets(process.cwd(), { packets: [WALLET_PACKET], sites: [] })
    const paired = pairedNamesOf([{ site: built!.site, read: undefined }])
    expect(paired('orivon.wallet', originOf(built!.site))).toBe(true)
    expect(paired('orivon.wallet', 'https://other.example')).toBe(false)
    expect(paired('orivon.other', originOf(built!.site))).toBe(false)
  }, BUILD_TIMEOUT_MS)
})
