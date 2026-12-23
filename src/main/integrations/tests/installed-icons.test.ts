import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../../contracts/index.js'
import { digestOf } from '../icon-vetting.js'
import { createInstalledIcons, withBuiltInRows } from '../installed-icons.js'
import type { FetchedBundle, IntegrationBundles } from '../integration-bundles.js'
import type { PackageNames } from '../package-names.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { listSites, pairedNamesOf } from '../../preinstalled/listed.js'
import { originOf } from '../install-entry-points.js'
import { icoOf, pngOf, svgOf, text } from './icon-fixtures.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, seeded, installed } from './support.js'
import { shippedMarkedRows } from './marked-rows.js'

type Files = Record<string, Uint8Array>

/** Bundles holding `files` for the pinned tree and for the fetched one, answering as the store does: nothing for a missing file or one over the cap. */
function bundlesOver (files: Files, tree: string | null = 'tree-1'): Pick<IntegrationBundles, 'pinnedHash' | 'readFile' | 'readFetched'> & { readonly reads: string[] } {
  const reads: string[] = []
  const read = async (path: string, max: number | undefined): Promise<Uint8Array | undefined> => {
    reads.push(path)
    const bytes = files[path]
    return bytes === undefined || (max !== undefined && bytes.byteLength > max) ? undefined : bytes
  }
  return {
    reads,
    pinnedHash: async () => tree ?? undefined,
    readFile: async (_origin, path, max) => await read(path, max),
    readFetched: async (_bundle, path, max) => await read(path, max)
  }
}

const withIcon = (id: string, name: string, icon: string | undefined): Integration => ({ type: 'search', id, name, url: 'https://search.example/?q=%s', ...(icon === undefined ? {} : { icon }) })
const GOOD = pngOf(32, 32)
const fetched = {} as FetchedBundle

describe('createInstalledIcons.urlsFor', () => {
  /** The build's own rows beside Helios's: the marks they name are the words an installed integration's name may not hold beside an icon of its own. */
  const rows = (...declarations: Integration[]) => seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...shippedMarkedRows(), ...declarations.map((declaration) => installed(declaration, 'search')))

  it('gives an installed integration the data URL of its good icon, once for each id', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'icon.png': GOOD }))
    const urls = await icons.urlsFor(rows(withIcon('a', 'Acme search', 'icon.png')))
    expect([...urls.keys()]).toEqual([`${ORIGIN}#a`])
    expect(urls.get(`${ORIGIN}#a`)).toBe(`data:image/png;base64,${Buffer.from(GOOD).toString('base64')}`)
  })

  it('gives nothing to an integration that names no icon, to a built-in, and when no files are pinned for the site', async () => {
    const files = bundlesOver({ 'icon.png': GOOD })
    expect((await createInstalledIcons(files).urlsFor(rows(withIcon('a', 'Acme', undefined)))).size).toBe(0)
    expect(files.reads).toEqual([])
    expect((await createInstalledIcons(bundlesOver({ 'icon.png': GOOD }, null)).urlsFor(rows(withIcon('a', 'Acme', 'icon.png')))).size).toBe(0)
  })

  it.each([
    ['an SVG with a script', text(svgOf('<script>alert(1)</script>'))],
    ['an SVG that loads an address', text(svgOf('<image href="https://a.example/x.png"/>'))],
    ['a file that is not an image', text('<html>not an icon</html>')],
    ['a bitmap too large to decode', pngOf(50_000, 50_000)],
    ['a file over the size the contract allows', new Uint8Array(INTEGRATION_LIMITS.iconBytes + 1)],
    ['a file that is not there', undefined]
  ])('draws no icon for %s', async (_label, bytes) => {
    const icons = createInstalledIcons(bundlesOver(bytes === undefined ? {} : { 'icon.png': bytes }))
    expect((await icons.urlsFor(rows(withIcon('a', 'Acme search', 'icon.png')))).size).toBe(0)
  })

  it('never draws the mark of a built-in beside an installed integration, byte for byte or re-indented', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/swarm.png', import.meta.url))
    const svg = readFileSync(new URL('../../../renderer/assets/integrations/ens.svg', import.meta.url), 'utf8')
    const icons = createInstalledIcons(bundlesOver({ 'swarm.png': mark, 'ens.svg': text(svg), 'ens-spaced.svg': text(svg.replace(/></g, '>\n  <')) }))
    expect((await icons.urlsFor(rows(withIcon('a', 'Feed', 'swarm.png'), withIcon('b', 'Other feed', 'ens.svg'), withIcon('c', 'Third feed', 'ens-spaced.svg')))).size).toBe(0)
  })

  it('never draws any icon beside the name of a built-in or of a service a mark stands for', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'icon.png': GOOD }))
    for (const name of ['Helios', 'HELIOS', 'Orivon', 'ENS', 'Ethereum']) expect((await icons.urlsFor(rows(withIcon('a', name, 'icon.png')))).size, name).toBe(0)
    // IPFS is a package of the build, not a built-in row: the word of its bundled mark is kept by the names the build ships, which hold it.
    const shipped = async (): Promise<{ readonly names: readonly string[], readonly marks: readonly string[] }> => ({ names: ['Orivon IPFS'], marks: [] })
    expect((await createInstalledIcons(bundlesOver({ 'icon.png': GOOD }), undefined, shipped).urlsFor(rows(withIcon('a', 'IPFS', 'icon.png')))).size, 'IPFS').toBe(0)
    expect((await icons.urlsFor(rows(withIcon('a', 'Heliosphere', 'icon.png')))).size).toBe(1)
  })

  it('never draws a picture one byte from a built-in\'s mark beside a name that only looks like a built-in\'s', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/orivon.png', import.meta.url))
    const changed = new Uint8Array([...mark, 0])
    const icons = createInstalledIcons(bundlesOver({ 'orivon.png': changed }))
    const names = ['\u041erivon', '\u041erivon Connect', 'Orivon Connect', 'H\u0435lios']
    for (const name of names) expect((await icons.urlsFor(rows(withIcon('a', name, 'orivon.png')))).size, name).toBe(0)
    expect((await icons.urlsFor(rows(withIcon('a', 'Orivonlike feed', 'orivon.png')))).size).toBe(1)
  })

  it('draws no picture of a file whose work has no bound', async () => {
    const levels = Array.from({ length: 10 }, (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`).join('')
    const icons = createInstalledIcons(bundlesOver({ 'bomb.svg': text(svgOf(`<defs><g id="g0"><rect width="1" height="1"/></g>${levels}</defs><use href="#g10"/>`)) }))
    expect((await icons.urlsFor(rows(withIcon('a', 'Acme search', 'bomb.svg')))).size).toBe(0)
  })

  it('reads each file of each pinned tree once, and again for a tree pinned later', async () => {
    const files = bundlesOver({ 'icon.png': GOOD })
    const icons = createInstalledIcons(files)
    const list = rows(withIcon('a', 'Acme', 'icon.png'), withIcon('b', 'Beta', 'icon.png'))
    await icons.urlsFor(list)
    await icons.urlsFor(list)
    expect(files.reads).toEqual(['icon.png'])
    let tree = 'tree-1'
    const moving = { ...files, pinnedHash: async () => tree }
    const later = createInstalledIcons(moving)
    await later.urlsFor(list)
    tree = 'tree-2'
    await later.urlsFor(list)
    expect(files.reads.length).toBe(3)
  })

  it('reads again a file that could not be read', async () => {
    const files = bundlesOver({})
    const icons = createInstalledIcons(files)
    const list = rows(withIcon('a', 'Acme', 'icon.png'))
    await icons.urlsFor(list)
    await icons.urlsFor(list)
    expect(files.reads).toEqual(['icon.png', 'icon.png'])
  })

  it('draws no icon, and does not throw, when the files cannot be read', async () => {
    const failing = { ...bundlesOver({ 'icon.png': GOOD }), readFile: vi.fn(async () => { throw new Error('disk gone') }) }
    expect((await createInstalledIcons(failing).urlsFor(rows(withIcon('a', 'Acme', 'icon.png')))).size).toBe(0)
  })

  it('asks for no more bytes than the contract allows', async () => {
    const readFile = vi.fn(async () => GOOD)
    await createInstalledIcons({ ...bundlesOver({}), readFile }).urlsFor(rows(withIcon('a', 'Acme', 'icon.png')))
    expect(readFile).toHaveBeenCalledWith(ORIGIN, 'icon.png', INTEGRATION_LIMITS.iconBytes)
  })

  it('draws an ICO and a plain SVG', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'a.ico': icoOf(pngOf(16, 16)), 'b.svg': text(svgOf()) }))
    expect((await icons.urlsFor(rows(withIcon('a', 'Acme', 'a.ico'), withIcon('b', 'Beta', 'b.svg')))).size).toBe(2)
  })
})

describe('the icons of some rows, asked beside the built-in rows', () => {
  const all = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...shippedMarkedRows(), builtIn('relay', 'tunnel', 'browser', { name: 'Built-in relay', icon: 'nym' }), installed(withIcon('a', 'Nym Search', 'icon.png'), 'search'), installed(withIcon('b', 'Nym Router', 'icon.png'), 'search'), installed(withIcon('c', 'Acme', 'icon.png'), 'search'))
  const own = all.filter((row) => !row.builtIn)

  it('hands the rows asked for and the built-in rows, each once', () => {
    const given = withBuiltInRows(own, all)
    expect(given.map((row) => row.id)).toEqual([...own.map((row) => row.id), ...all.filter((row) => row.builtIn).map((row) => row.id)])
    expect(withBuiltInRows(all, all)).toEqual(all)
    expect(withBuiltInRows([], [])).toEqual([])
  })

  it('draws no icon beside the name of a service a built-in row shows a mark for, whichever rows the caller asks for, while a caller that hands in no built-in row is told nothing of them', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'icon.png': GOOD }))
    expect([...(await icons.urlsFor(withBuiltInRows(own, all))).keys()]).toEqual([`${ORIGIN}#c`])
    expect((await icons.urlsFor(own)).size, 'a caller that hands in no built-in rows').toBe(3)
  })
})

describe('createInstalledIcons.fromFetched', () => {
  const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'))

  it('gives the data URL of the good icon a declaration names, from the files just fetched', async () => {
    const url = await createInstalledIcons(bundlesOver({ 'icon.png': GOOD })).fromFetched(fetched, withIcon('a', 'Acme', 'icon.png'), entries)
    expect(url).toBe(`data:image/png;base64,${Buffer.from(GOOD).toString('base64')}`)
  })

  it('gives nothing for a declaration with no icon, and none for an icon that fails or takes a built-in\'s name', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'icon.png': GOOD, 'bad.svg': text(svgOf('<script/>')), 'big.bin': new Uint8Array(INTEGRATION_LIMITS.iconBytes + 1) }))
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', undefined), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', 'bad.svg'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', 'big.bin'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Helios', 'icon.png'), entries)).toBeUndefined()
  })

  it('gives nothing for a changed copy of a built-in\'s mark beside a lookalike name, and for a file whose work has no bound', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/orivon.png', import.meta.url))
    const levels = Array.from({ length: 10 }, (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`).join('')
    const icons = createInstalledIcons(bundlesOver({ 'orivon.png': new Uint8Array([...mark, 0]), 'bomb.svg': text(svgOf(`<defs><g id="g0"><rect width="1" height="1"/></g>${levels}</defs><use href="#g10"/>`)) }))
    expect(await icons.fromFetched(fetched, withIcon('a', '\u041erivon', 'orivon.png'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Orivon Connect', 'orivon.png'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', 'bomb.svg'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', 'orivon.png'), entries)).toMatch(/^data:image\/png;base64,/)
  })

  it('draws no icon when the file cannot be read', async () => {
    const failing = { ...bundlesOver({}), readFetched: async () => { throw new Error('staging gone') } }
    expect(await createInstalledIcons(failing).fromFetched(fetched, withIcon('a', 'Acme', 'icon.png'), entries)).toBeUndefined()
  })
})

describe('createInstalledIcons.picturesFor', () => {
  const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'))
  const banner = text(svgOf(`<desc>${'x'.repeat(INTEGRATION_LIMITS.iconBytes)}</desc>`))
  const named = (title: string, path: string, origin = ORIGIN): { readonly origin: string, readonly title: string, readonly path: string } => ({ origin, title, path })

  it('gives the data URL of the good picture a package names, by its origin, which may be larger than an icon', async () => {
    const urls = await createInstalledIcons(bundlesOver({ 'banner.svg': banner, 'icon.png': GOOD })).picturesFor([named('Acme prices', 'banner.svg'), named('Other prices', 'icon.png', 'https://other.example')], entries)
    expect([...urls.keys()]).toEqual([ORIGIN, 'https://other.example'])
    expect(urls.get(ORIGIN)).toMatch(/^data:image\/svg\+xml;base64,/)
  })

  it('gives nothing for a picture past the size a package may name, one that fails, or one that is not there', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'huge.bin': new Uint8Array(PACKAGE_LIMITS.pictureBytes + 1), 'bad.svg': text(svgOf('<script/>')) }))
    expect((await icons.picturesFor([named('A', 'huge.bin'), named('B', 'bad.svg', 'https://b.example'), named('C', 'missing.png', 'https://c.example')], entries)).size).toBe(0)
  })

  it('never draws a picture beside the name of a built-in, or one that is a built-in\'s mark', async () => {
    const mark = readFileSync(new URL('../../../renderer/assets/integrations/swarm.png', import.meta.url))
    const icons = createInstalledIcons(bundlesOver({ 'icon.png': GOOD, 'swarm.png': mark }))
    expect((await icons.picturesFor([named('Helios', 'icon.png')], entries)).size).toBe(0)
    expect((await icons.picturesFor([named('Feeds', 'swarm.png')], entries)).size).toBe(0)
    expect((await icons.picturesFor([named('Heliosphere', 'icon.png')], entries)).size).toBe(1)
  })

  it('reads nothing when no files are pinned for the site', async () => {
    const files = bundlesOver({ 'icon.png': GOOD }, null)
    expect((await createInstalledIcons(files).picturesFor([named('Acme', 'icon.png')], entries)).size).toBe(0)
    expect(files.reads).toEqual([])
  })
})

describe('the icon of a package the build lists', () => {
  const LISTED = 'https://trade.orivon.eth'
  const NAME = 'orivon.trade'
  const mark = readFileSync(new URL('../../../renderer/assets/integrations/swarm.png', import.meta.url))
  const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'))
  /** What the profile's record of names and the build's list say: the build pairs `orivon.trade` with `LISTED` only, and each origin of `held` holds the name beside it. */
  const names = (held: Record<string, string>): Pick<PackageNames, 'of' | 'paired'> => ({
    of: (origin) => held[origin] === undefined ? undefined : { origin, name: held[origin], title: 'Trade' },
    paired: (name, origin) => name === NAME && origin === LISTED
  })
  const files = { 'mark.png': mark, 'icon.png': GOOD }

  it('is kept at the origin the list pairs it with, whether it is a built-in\'s mark or beside a name core keeps, and refused from any other origin', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names({ [LISTED]: NAME, [ORIGIN]: 'example.site', [OTHER_ORIGIN]: NAME }))
    const rows = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...shippedMarkedRows(),
      installed(withIcon('a', 'Feed', 'mark.png'), 'search', LISTED), installed(withIcon('b', 'Ethereum', 'icon.png'), 'search', LISTED),
      installed(withIcon('a', 'Feed', 'mark.png'), 'search', ORIGIN), installed(withIcon('b', 'Ethereum', 'icon.png'), 'search', ORIGIN),
      installed(withIcon('a', 'Feed', 'mark.png'), 'search', OTHER_ORIGIN))
    const urls = await icons.urlsFor(rows)
    expect([...urls.keys()].sort()).toEqual([`${LISTED}#a`, `${LISTED}#b`])
  })

  it('is read from the build\'s list and never from a name: the same name held by an origin the list does not pair draws nothing', async () => {
    const rows = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(withIcon('a', 'Feed', 'mark.png'), 'search', ORIGIN))
    expect((await createInstalledIcons(bundlesOver(files), names({ [ORIGIN]: NAME })).urlsFor(rows)).size).toBe(0)
    expect((await createInstalledIcons(bundlesOver(files)).urlsFor(rows)).size).toBe(0)
  })

  it('is kept for a package picture at the paired origin, and refused beside a core name from another origin', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names({ [LISTED]: NAME, [ORIGIN]: 'example.site' }))
    const urls = await icons.picturesFor([{ origin: LISTED, title: 'Helios prices', path: 'mark.png' }, { origin: ORIGIN, title: 'Helios prices', path: 'mark.png' }], entries)
    expect([...urls.keys()]).toEqual([LISTED])
  })

  it('is kept in the question that offers it at the paired origin, and vetted as ever for the same manifest from another origin', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names({}))
    const declaration = withIcon('a', 'Ethereum', 'mark.png')
    expect(await icons.fromFetched(fetched, declaration, entries, { origin: LISTED, name: NAME })).toMatch(/^data:image\/png;base64,/)
    expect(await icons.fromFetched(fetched, declaration, entries, { origin: ORIGIN, name: NAME })).toBeUndefined()
    expect(await icons.fromFetched(fetched, declaration, entries, { origin: LISTED, name: 'example.site' })).toBeUndefined()
    expect(await icons.fromFetched(fetched, declaration, entries)).toBeUndefined()
  })

  it('still draws no icon that fails vetting as an image, at the paired origin too', async () => {
    const icons = createInstalledIcons(bundlesOver({ 'bad.svg': text(svgOf('<script/>')) }), names({}))
    expect(await icons.fromFetched(fetched, withIcon('a', 'Trade', 'bad.svg'), entries, { origin: LISTED, name: NAME })).toBeUndefined()
  })
})

describe('an icon against the packages the build ships', () => {
  const LISTED = 'https://wallet.orivon.eth'
  const NAME = 'orivon.wallet'
  /** A package's own mark, which no core file holds, and the same file one byte longer. */
  const MARK = pngOf(24, 24, [200, 40, 40])
  const CHANGED = new Uint8Array([...MARK, 0])
  const shipped = async (): Promise<{ readonly names: readonly string[], readonly marks: readonly string[] }> => ({ names: ['Bitcoin', 'Ledger', 'Nostr', 'Wallet account'], marks: [digestOf(MARK)] })
  const names: Pick<PackageNames, 'of' | 'paired'> = {
    of: (origin) => origin === LISTED ? { origin, name: NAME, title: 'Wallet' } : undefined,
    paired: (name, origin) => name === NAME && origin === LISTED
  }
  const files = { 'mark.png': MARK, 'changed.png': CHANGED, 'icon.png': GOOD }
  const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'))
  const rows = (...declarations: Integration[]) => seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...declarations.map((declaration) => installed(declaration, 'search')))

  it('draws no mark one byte from a shipped package\'s beside the whole of its name in lookalike letters, and none that is the mark itself', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names, shipped)
    for (const name of ['Ledg\u0435r', 'Bitco\u0456n', 'Bitcoin', 'LEDGER', 'N0str', 'Bltcoin']) expect((await icons.urlsFor(rows(withIcon('a', name, 'changed.png')))).size, name).toBe(0)
    expect((await icons.urlsFor(rows(withIcon('a', 'Acme feed', 'mark.png')))).size).toBe(0)
    expect(await icons.fromFetched(fetched, withIcon('a', 'Ledg\u0435r', 'changed.png'), entries)).toBeUndefined()
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme feed', 'mark.png'), entries)).toBeUndefined()
    expect((await icons.picturesFor([{ origin: ORIGIN, title: 'Ledg\u0435r', path: 'icon.png' }], entries)).size).toBe(0)
  })

  it('draws the icon of a name that only holds a shipped package\'s name when no bundled mark stands for it, and its own icon beside any other name', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names, shipped)
    for (const name of ['Wallet Account Picker', 'Acme feed']) expect((await icons.urlsFor(rows(withIcon('a', name, 'icon.png')))).size, name).toBe(1)
    expect(await icons.fromFetched(fetched, withIcon('a', 'Wallet Account Picker', 'icon.png'), entries)).toMatch(/^data:image\/png;base64,/)
    expect((await icons.picturesFor([{ origin: ORIGIN, title: 'Wallet Account Picker', path: 'icon.png' }], entries)).size).toBe(1)
  })

  it('keeps every package the build lists, whatever name and mark it carries, and refuses the same row from an origin the list does not pair', async () => {
    const listed = listSites(PREINSTALLED_PACKETS, [], [], '').packets.map(({ site }) => ({ origin: originOf(site), name: `orivon.${site.folder}` }))
    expect(listed.length).toBe(PREINSTALLED_PACKETS.length)
    const held = new Map(listed.map(({ origin, name }) => [origin, name]))
    const all: Pick<PackageNames, 'of' | 'paired'> = {
      of: (origin) => held.has(origin) ? { origin, name: held.get(origin) as string, title: 'Package' } : undefined,
      paired: pairedNamesOf(listSites(PREINSTALLED_PACKETS, [], [], '').packets)
    }
    const icons = createInstalledIcons(bundlesOver(files), all, shipped)
    const urls = await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...listed.map(({ origin }) => installed(withIcon('a', 'Bitcoin', 'mark.png'), 'search', origin)), installed(withIcon('a', 'Bitcoin', 'mark.png'), 'search', OTHER_ORIGIN)))
    expect([...urls.keys()].sort()).toEqual(listed.map(({ origin }) => `${origin}#a`).sort())
  })

  it('keeps the package the list pairs with its origin: its own name and its own mark are drawn there, and refused from another origin', async () => {
    const icons = createInstalledIcons(bundlesOver(files), names, shipped)
    const urls = await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(withIcon('a', 'Bitcoin', 'mark.png'), 'search', LISTED), installed(withIcon('a', 'Bitcoin', 'mark.png'), 'search', OTHER_ORIGIN)))
    expect([...urls.keys()]).toEqual([`${LISTED}#a`])
  })
})

describe('an icon against the services the bundled marks stand for', () => {
  /** What the packages the build lists name, as their manifests do: the services a mark stands for are in these names, and no mark is bundled for Helios. */
  const BUILD = ['Orivon Wallet', 'Orivon Bitcoin', 'Orivon Nostr', 'Ledger Live path', 'Nostr (NIP-06)', 'ENS', 'Orivon\'s ENS resolver', 'Helios', 'THORChain', 'Default search', 'Explore']
  const shipped = async (): Promise<{ readonly names: readonly string[], readonly marks: readonly string[] }> => ({ names: BUILD, marks: [] })
  const folder = new URL('../../../renderer/assets/integrations/', import.meta.url)
  const bundled = (name: string): Uint8Array => readFileSync(new URL(name, folder))
  /** A bundled mark and the same file one byte longer, which is no mark the build bundles. */
  const files = { 'ledger.png': new Uint8Array([...bundled('ledger.png'), 0]), 'icon.png': GOOD }
  const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'))
  const rows = (...declarations: Integration[]) => seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), ...declarations.map((declaration) => installed(declaration, 'search')))

  it('draws no icon beside a name that is, or holds as a word, a service the build ships a mark for, in the letters it is written in or in lookalikes of them', async () => {
    const icons = createInstalledIcons(bundlesOver(files), undefined, shipped)
    const taken = ['L\u0435dger', 'L\u0435dger Connect', 'Ledger Connect', 'LEDGER', 'LedgerConnect', 'Bitcoin Price Feed', 'B\u0456tcoin Price Feed', 'Nostr Relay Picker', 'ENS Tools']
    for (const icon of ['ledger.png', 'icon.png']) {
      for (const name of taken) expect((await icons.urlsFor(rows(withIcon('a', name, icon)))).size, `${name} with ${icon}`).toBe(0)
    }
    for (const name of taken) {
      expect(await icons.fromFetched(fetched, withIcon('a', name, 'icon.png'), entries), name).toBeUndefined()
      expect((await icons.picturesFor([{ origin: ORIGIN, title: name, path: 'icon.png' }], entries)).size, name).toBe(0)
    }
  })

  it('draws the icon of a name that only starts like such a service, and of one that is another word', async () => {
    const icons = createInstalledIcons(bundlesOver(files), undefined, shipped)
    for (const name of ['Ledgerlike feed', 'Bitcoins', 'Lens', 'Acme']) expect((await icons.urlsFor(rows(withIcon('a', name, 'ledger.png')))).size, name).toBe(1)
    expect(await icons.fromFetched(fetched, withIcon('a', 'Acme', 'ledger.png'), entries)).toMatch(/^data:image\/png;base64,/)
  })

  it('draws no icon beside a name that holds the service a package carries its own mark for, as a bundled one is read', async () => {
    const own = async (): Promise<{ readonly names: readonly string[], readonly marks: readonly string[], readonly words: readonly string[] }> => ({ names: ['Acme', 'Default feeds', 'Beta'], marks: [], words: ['acme'] })
    const icons = createInstalledIcons(bundlesOver(files), undefined, own)
    for (const name of ['Acme Connect', 'Acm\u0435 Connect', 'ACME']) expect((await icons.urlsFor(rows(withIcon('a', name, 'icon.png')))).size, name).toBe(0)
    for (const name of ['Beta Connect', 'Acmeville']) expect((await icons.urlsFor(rows(withIcon('a', name, 'icon.png')))).size, name).toBe(1)
  })

  it('keeps the own icon of an integration of a service the build bundles a mark for but ships none of', async () => {
    const icons = createInstalledIcons(bundlesOver(files), undefined, shipped)
    for (const name of ['OpenAI-compatible provider', 'Ollama models', 'SQLite Viewer', 'Arweave gateway', 'BitTorrent tracker list', 'Claude tools', 'Gemini notes', 'Anthropic proxy', 'xAI Grok', 'OpenRouter models']) {
      expect((await icons.urlsFor(rows(withIcon('a', name, 'icon.png')))).size, name).toBe(1)
    }
  })
})
