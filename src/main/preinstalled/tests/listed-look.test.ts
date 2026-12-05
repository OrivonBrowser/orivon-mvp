// test:changed reads src/packages/ scripts/build/ src/main/shipped-bundle/ src/main/preinstalled/ src/main/integrations/
// What the build's own look holds: every package it lists, made as the build makes it and read as `readListed` reads it, so a package that goes missing from the look is a red test and never a name left unvetted.
import { beforeAll, describe, expect, it } from 'vitest'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { Integration } from '../../../contracts/index.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { MARK_IDS } from '../../integrations/builtins/marks.js'
import { shippedMarkWords } from '../../integrations/icon-vetting.js'
import type { ShippedLook } from '../../integrations/icon-vetting.js'
import { createInstalledIcons } from '../../integrations/installed-icons.js'
import { builtIn, installed, seeded, ORIGIN } from '../../integrations/tests/support.js'
import { pngOf } from '../../integrations/tests/icon-fixtures.js'
import { manifestOf } from '../../shipped-bundle/listed-files.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { readListed } from '../listed.js'
import type { ListedSite } from '../listed.js'

/** Making every package takes a bundler run each, which takes a minute on a machine under load. */
const BUILD_TIMEOUT_MS = 300_000

/** A file the build fetches (a bundled extension's) is not in a checkout that has not fetched it; a package that needs one cannot be made there, and is named, never skipped silently. */
const NOT_FETCHED = /fetch-bundled-extensions/

interface Made {
  readonly listing: PacketListing
  readonly built: BuiltPacket
}

let made: readonly Made[] = []
let unmade: readonly string[] = []
let look: ShippedLook = { names: [], marks: [] }

const listedOf = ({ built }: Made): ListedSite => ({ site: built.site, read: async () => built.files })

beforeAll(async () => {
  const kept: Made[] = []
  const left: string[] = []
  for (const listing of PREINSTALLED_PACKETS) {
    try {
      const [built] = await builtPackets(process.cwd(), { packets: [listing], sites: [] })
      if (built !== undefined) kept.push({ listing, built })
    } catch (error) {
      if (!NOT_FETCHED.test(error instanceof Error ? error.message : String(error))) throw error
      left.push(listing.name)
    }
  }
  made = kept
  unmade = left
  look = (await readListed(kept.map(listedOf))).look
}, BUILD_TIMEOUT_MS)

/** The names a package's manifest gives itself: the package's and each integration's. */
function namesOf ({ built }: Made): string[] {
  const read = manifestOf(built.files)
  if (!read.ok) throw new Error(read.reason)
  return [read.manifest.name, ...(read.manifest.integrations ?? []).map((declaration) => declaration.name)]
}

describe('the look of the packages the build lists', () => {
  it('holds the manifest name and every integration name of each listed package, so a package that goes missing is red here', async () => {
    expect(made.length + unmade.length).toBe(PREINSTALLED_PACKETS.length)
    expect(made.length, `packages that could not be made here: ${unmade.join(', ')}`).toBeGreaterThan(PREINSTALLED_PACKETS.length / 2)
    for (const each of made) {
      const wanted = namesOf(each)
      expect(wanted.length, each.listing.name).toBeGreaterThan(0)
      const own = (await readListed([listedOf(each)])).look.names
      expect(own, `${each.listing.name}: its own files give the look its names`).toEqual(expect.arrayContaining(wanted))
      expect(look.names, `${each.listing.name}: the build's look holds them`).toEqual(expect.arrayContaining(wanted))
    }
  }, BUILD_TIMEOUT_MS)

  it('holds one mark digest for each icon and picture a listed package ships, in the order the packages are listed', async () => {
    const lengths = await Promise.all(made.map(async (each) => (await readListed([listedOf(each)])).look.marks.length))
    expect(look.marks.length).toBe(lengths.reduce((all, one) => all + one, 0))
  }, BUILD_TIMEOUT_MS)

  it('lacks the names of a listed package whose files are not there, which is what the check above would find', async () => {
    const [first] = made
    expect(first).toBeDefined()
    const without = (await readListed(made.map((each) => each === first ? { site: each.built.site, read: undefined } : listedOf(each)))).look.names
    for (const name of namesOf(first as Made)) if (!made.some((each) => each !== first && namesOf(each).includes(name))) expect(without).not.toContain(name)
  }, BUILD_TIMEOUT_MS)
})

describe('the words an installed integration\'s name may not hold beside an icon of its own', () => {
  /** What the build vetted as a word before its Cryptos and Accounts left core: the services of its own marks, never a bundled mark nothing the build ships names. */
  const BEFORE = ['bitcoin', 'boltz', 'ens', 'ethereum', 'gnosis', 'helios', 'ipfs', 'ledger', 'nostr', 'nym', 'orivon', 'swarm', 'thorchain', 'uniswap']

  it('are those of the build before its services left core that a bundled mark stands for, and no others: renaming a listed name turns this red, never silently drops a word', () => {
    const words = new Set([...MARK_IDS, ...shippedMarkWords(look.names), ...look.words ?? []])
    expect([...words].sort()).toEqual([...BEFORE].sort())
  })

  it('hold the service of the mark a package carries when the package is named for it, and no file named for one of a package\'s integrations', () => {
    expect(look.words).toEqual(['helios'])
  })

  it('hold bitcoin, ledger, nostr and ens by the names the listed packages declare', () => {
    expect(shippedMarkWords(look.names)).toEqual(expect.arrayContaining(['bitcoin', 'ens', 'ledger', 'nostr']))
  })
})

describe('an icon against the real look of the build', () => {
  const own = pngOf(32, 32)
  const declaration = (name: string): Integration => ({ type: 'search', id: 'a', name, url: 'https://search.example/?q=%s', icon: 'icon.png' })
  const drawn = async (name: string): Promise<boolean> => {
    const icons = createInstalledIcons({
      pinnedHash: async () => 'tree-1',
      readFile: async () => own,
      readFetched: async () => own
    }, undefined, async () => look)
    return (await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(declaration(name), 'search', ORIGIN)))).size === 1
  }

  it('draws no icon beside the whole of a listed name, or a name that holds the service a bundled mark stands for that the build ships, in lookalike letters or not', async () => {
    for (const name of ['Lеdger', 'Ledger Connect', 'Ledger', 'Helios Connect', 'Hеlios Connect', 'Bitcoin Price Feed', 'Bіtcoin', 'Nostr Relay Picker', 'ENS Tools', 'Ethereum Gateway', 'IPFS Pin Manager', 'Swarm Feed', 'THORChain Swaps', 'Boltz Client', 'Uniswap Pools', 'Gnosis Chain Explorer', 'Nym Mixer', 'Orivon Notes', 'Helios']) {
      expect(await drawn(name), name).toBe(false)
    }
  }, BUILD_TIMEOUT_MS)

  it('keeps the own icon of a name that only starts like such a service, or that is the service of a mark the build bundles and ships nothing of', async () => {
    for (const name of ['Ledgerlike feed', 'Acme', 'Lens', 'OpenAI-compatible provider', 'Ollama models', 'SQLite Viewer', 'Arweave gateway', 'BitTorrent tracker list', 'Claude tools', 'Gemini notes', 'Anthropic proxy', 'xAI Grok', 'OpenRouter models']) {
      expect(await drawn(name), name).toBe(true)
    }
  }, BUILD_TIMEOUT_MS)
})
