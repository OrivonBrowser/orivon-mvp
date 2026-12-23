// test:changed reads src/main/integrations/ src/renderer/assets/integrations/
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { BUILTIN_MARK_FILES } from '../../../main/integrations/builtins/mark-digests.js'
import { digestOf, vetIcon } from '../../../main/integrations/icon-vetting.js'
import { createInstalledIcons } from '../../../main/integrations/installed-icons.js'
import { builtIn, installed, seeded } from '../../../main/integrations/tests/support.js'
import { ROOT } from '../../tests/privilege-scan.js'
import { WALLET_ADDRESS, WALLET_PACKAGE_ID, walletManifest } from '../integration/declaration.js'
import { MARK_PATHS } from '../integration/marks.js'
import { packet } from '../packet.js'

const ORIGIN = `https://${WALLET_ADDRESS}`

/** The mark each row of the wallet wore as a built-in row: a coin's for its Crypto and its lists, Ledger's for its path, Orivon's for the rows that are Orivon's own. */
const WEARS: Readonly<Record<string, string>> = {
  account: 'icons/orivon.png',
  'crypto-eth': 'icons/ethereum.svg',
  'crypto-btc': 'icons/bitcoin.png',
  'crypto-nostr': 'icons/nostr.png',
  'bitcoin-links': 'icons/orivon.png',
  'eth-metamask': 'icons/ethereum.svg',
  'eth-ledger-live': 'icons/ledger.png',
  'eth-legacy': 'icons/ethereum.svg',
  'btc-bip84': 'icons/bitcoin.png',
  'btc-bip86': 'icons/bitcoin.png',
  'btc-bip84-testnet': 'icons/bitcoin.png',
  'btc-bip86-testnet': 'icons/bitcoin.png',
  'btc-bip84-regtest': 'icons/bitcoin.png',
  'btc-bip86-regtest': 'icons/bitcoin.png',
  'nostr-nip06': 'icons/nostr.png',
  transfer: 'icons/orivon.png'
}

const served = Object.keys(packet.pages).concat(Object.keys(packet.scripts), Object.keys(packet.files ?? {})).map((path) => path.slice(1))
const manifest = JSON.parse(walletManifest(served)) as { integrations: Integration[], assets: string[] }
const bytesOf = (path: string): Uint8Array => new Uint8Array(readFileSync(join(ROOT, (packet.files ?? {})[`/${path}`] as string)))

describe('the marks of the wallet package\'s rows', () => {
  it('are named by every declaration of the manifest: each row wears the mark it wore as a built-in row', () => {
    expect(Object.fromEntries(manifest.integrations.map((declaration) => [declaration.id, declaration.icon]))).toEqual(WEARS)
  })

  it('are files the packet carries from the package\'s own folder, listed in the manifest, and no others', () => {
    expect([...MARK_PATHS].sort()).toEqual([...new Set(Object.values(WEARS))].sort())
    expect(Object.keys(packet.files ?? {}).sort()).toEqual(MARK_PATHS.map((path) => `/${path}`).sort())
    for (const source of Object.values(packet.files ?? {})) expect(existsSync(join(ROOT, source)), source).toBe(true)
    expect(manifest.assets).toEqual(expect.arrayContaining([...MARK_PATHS]))
  })

  it('are the files the build bundles for the services, and the browser draws each of them by its content', () => {
    for (const path of MARK_PATHS) {
      const bytes = bytesOf(path)
      expect(digestOf(bytes), path).toBe(BUILTIN_MARK_FILES[path.split('/').pop() as string])
      expect(vetIcon(bytes).ok, path).toBe(true)
    }
  })

  /** What a row of each type is kept under in the registry: the code it answers, the scheme it reads, or the one key of a payment or an Account. */
  const keyOf = (declaration: Integration): string => 'codes' in declaration && declaration.codes !== undefined ? declaration.codes[0] as string : 'schemes' in declaration ? declaration.schemes[0] as string : declaration.type === 'payment' ? 'payment' : 'account'

  const drawnFor = async (origin: string, held: Record<string, string>): Promise<Map<string, string>> => {
    const icons = createInstalledIcons({
      pinnedHash: async () => 'tree-1',
      readFile: async (_origin, path) => bytesOf(path),
      readFetched: async (_bundle, path) => bytesOf(path)
    }, {
      of: (asked) => held[asked] === undefined ? undefined : { origin: asked, name: held[asked] as string, title: 'Orivon Wallet' },
      paired: (name, asked) => name === WALLET_PACKAGE_ID && asked === ORIGIN
    })
    const drawn = new Map<string, string>()
    for (const declaration of manifest.integrations) {
      const [url] = (await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(declaration, keyOf(declaration), origin)))).values()
      if (url !== undefined) drawn.set(declaration.id, url)
    }
    return drawn
  }

  it('are drawn beside every row of the package while the build lists it, each as the file of its row', async () => {
    const drawn = await drawnFor(ORIGIN, { [ORIGIN]: WALLET_PACKAGE_ID })
    expect([...drawn.keys()]).toEqual(Object.keys(WEARS))
    for (const [id, path] of Object.entries(WEARS)) {
      const type = path.endsWith('.svg') ? 'image/svg+xml' : 'image/png'
      expect(drawn.get(id), id).toBe(`data:${type};base64,${Buffer.from(bytesOf(path)).toString('base64')}`)
    }
  })

  it('are refused beside the same rows from any other site: the files are the build\'s own marks, and an added copy is vetted as ever', async () => {
    expect((await drawnFor('https://other.example', { 'https://other.example': WALLET_PACKAGE_ID })).size).toBe(0)
  })
})
