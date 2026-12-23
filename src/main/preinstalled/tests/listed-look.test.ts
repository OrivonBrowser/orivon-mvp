// test:changed reads src/packages/ scripts/build/ src/main/shipped-bundle/ src/main/preinstalled/ src/main/integrations/
// What the build's own look holds: every package it lists, made as the build makes it, embedded as the build embeds it and read as `readListed` reads it from that payload alone, so a package that goes missing from the look is a red test and never a name left unvetted, and one whose files fail at run time keeps its place.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { builtPackets, carriedPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { Integration } from '../../../contracts/index.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { shippedMarkWords } from '../../integrations/icon-vetting.js'
import type { ShippedLook } from '../../integrations/icon-vetting.js'
import { createInstalledIcons } from '../../integrations/installed-icons.js'
import { builtIn, installed, seeded, ORIGIN } from '../../integrations/tests/support.js'
import { pngOf } from '../../integrations/tests/icon-fixtures.js'
import { shippedMarkIds, shippedMarkedRows } from '../../integrations/tests/marked-rows.js'
import { manifestOf } from '../../shipped-bundle/listed-files.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { packetsRead } from '../embedded.js'
import { listSites, readListed } from '../listed.js'
import type { ListedSite } from '../listed.js'
import type { EmbeddedPacket } from '../store.js'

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

/** A package as a test hands it in: its files, and no look, so its look is read from them. */
const listedOf = ({ built }: Made): ListedSite => ({ site: built.site, read: async () => built.files })

/** What a run holds of the payload the build embeds: the packets as `carriedPackets` makes them, written as JSON text into the main build and read back by the payload's own readers. */
const embeddedOf = (some: readonly Made[]): readonly EmbeddedPacket[] => packetsRead(JSON.parse(JSON.stringify(carriedPackets(some.map((each) => each.built)))))

/** The packages as a run lists them from what the build embedded, with `files` standing for the packet store: the look, declarations and blocks are the payload's whatever `files` give. */
const listedFromPayload = (some: readonly Made[], files: string): readonly ListedSite[] =>
  listSites(some.map((each) => each.listing), [], embeddedOf(some), files).packets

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
  look = (await readListed(listedFromPayload(kept, '/nowhere'))).look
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

  it('is the look the files of each package give: what the build embedded is what a run would read from the checked files', async () => {
    for (const each of made) {
      const [embedded] = listedFromPayload([each], '/nowhere')
      const own = (await readListed([listedOf(each)])).look
      expect((await readListed([embedded as ListedSite])).look, each.listing.name).toEqual(own)
    }
  }, BUILD_TIMEOUT_MS)

  it('is the declarations and `package` blocks the files of each package give: what the build embedded is what a run would read from the checked files, and an ordinary start reads none', async () => {
    for (const each of made) {
      const [embedded] = listedFromPayload([each], '/nowhere')
      const own = await readListed([listedOf(each)])
      expect(own.declarations.length, `${each.listing.name}: its files declare the ids its listing names`).toBeGreaterThan(0)
      const lines: string[] = []
      const fromBuild = await readListed([embedded as ListedSite], (line) => { lines.push(line) })
      expect(fromBuild.declarations, each.listing.name).toEqual(own.declarations)
      expect(fromBuild.blocks, each.listing.name).toEqual(own.blocks)
      expect(lines, `${each.listing.name}: the store is '/nowhere', and nothing of it was opened`).toEqual([])
    }
  }, BUILD_TIMEOUT_MS)

  it('keeps the place of a package whose files are missing, differ from their hash or cannot be read, so it is never left out of the look, its declarations or its block', async () => {
    for (const each of made) {
      const [embedded] = listedFromPayload([each], '/nowhere')
      const whole = await readListed([listedOf(each)])
      const own = whole.look
      const broken: ListedSite[] = [
        embedded as ListedSite,
        { ...embedded as ListedSite, read: undefined },
        { ...embedded as ListedSite, read: async () => new Map() },
        { ...embedded as ListedSite, read: async () => { throw new Error('unreadable') } },
        { ...embedded as ListedSite, site: { ...each.built.site, bundleHash: `sha256:${'0'.repeat(64)}` }, read: async () => each.built.files }
      ]
      for (const one of broken) {
        const read = await readListed([one])
        expect(read.look, each.listing.name).toEqual(own)
        expect(read.declarations, each.listing.name).toEqual(whole.declarations)
        expect(read.blocks, each.listing.name).toEqual(whole.blocks)
      }
    }
  }, BUILD_TIMEOUT_MS)
})

describe('the words an installed integration\'s name may not hold beside an icon of its own', () => {
  /** The services of the marks the build ships, those of a package it carries included: never a bundled mark nothing the build ships names. */
  const WORDS = ['bitcoin', 'boltz', 'claude', 'ens', 'ethereum', 'helios', 'ipfs', 'ledger', 'nostr', 'nym', 'orivon', 'swarm', 'thorchain', 'uniswap']

  it('are the services that a mark the build ships stands for, and no others: renaming a listed name turns this red, never silently drops a word', () => {
    const words = new Set([...shippedMarkIds(), ...shippedMarkWords(look.names), ...look.words ?? []])
    expect([...words].sort()).toEqual([...WORDS].sort())
  })

  it('hold the service of the mark a package carries when the package is named for it (Helios, Claude, Nym, the payment packages\' own marks, and the wallet package\'s Orivon mark), and no file named for one of a package\'s integrations', () => {
    expect(look.words).toEqual(['helios', 'orivon', 'boltz', 'claude', 'thorchain', 'uniswap', 'nym'])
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
    return (await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...shippedMarkedRows(), installed(declaration(name), 'search', ORIGIN)))).size === 1
  }

  it('draws no icon beside "Ledger Live" or a name that holds it when the wallet package\'s files are missing, even for a near-copy of the Ledger mark', async () => {
    expect(made.some((each) => namesOf(each).includes('Ledger Live path')), 'the wallet package lists the "Ledger Live path" list').toBe(true)
    const damaged = (await readListed(listedFromPayload(made, '/nowhere/packet-store'))).look
    expect(damaged.names).toContain('Ledger Live path')
    const copy = new Uint8Array([...readFileSync(new URL('../../../renderer/assets/integrations/ledger.png', import.meta.url)), 0])
    const icons = createInstalledIcons({ pinnedHash: async () => 'tree-1', readFile: async () => copy, readFetched: async () => copy }, undefined, async () => damaged)
    for (const name of ['Ledger Live', 'Ledger Live Pro', 'L\u0435dger Live']) {
      expect((await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...shippedMarkedRows(), installed({ type: 'search', id: 'a', name, url: 'https://search.example/?q=%s', icon: 'icon.png' }, 'search', ORIGIN)))).size, name).toBe(0)
    }
  }, BUILD_TIMEOUT_MS)

  it('draws no icon beside the whole of a listed name, or a name that holds the service a bundled mark stands for that the build ships, in lookalike letters or not', async () => {
    for (const name of ['Lеdger', 'Ledger Connect', 'Ledger', 'Helios Connect', 'Hеlios Connect', 'Bitcoin Price Feed', 'Bіtcoin', 'Nostr Relay Picker', 'ENS Tools', 'Ethereum Gateway', 'IPFS Pin Manager', 'Swarm Feed', 'THORChain Swaps', 'Boltz Client', 'Uniswap Pools', 'Nym Mixer', 'Orivon Notes', 'Helios']) {
      expect(await drawn(name), name).toBe(false)
    }
  }, BUILD_TIMEOUT_MS)

  it('draws no icon beside "Claude tools" by somebody else: the Claude package protects its name, as every package the build carries does', async () => {
    for (const name of ['Claude tools', 'Cl\u0430ude tools']) expect(await drawn(name), name).toBe(false)
  }, BUILD_TIMEOUT_MS)

  it('keeps the own icon of a name that only starts like such a service, or that is the service of a mark the build bundles and ships nothing of', async () => {
    for (const name of ['Ledgerlike feed', 'Acme', 'Lens', 'OpenAI-compatible provider', 'Ollama models', 'SQLite Viewer', 'Arweave gateway', 'BitTorrent tracker list', 'Gemini notes', 'Anthropic proxy', 'xAI Grok', 'OpenRouter models']) {
      expect(await drawn(name), name).toBe(true)
    }
  }, BUILD_TIMEOUT_MS)
})
