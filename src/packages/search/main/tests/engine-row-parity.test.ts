// test:changed reads src/integrations/ src/main/integrations/ src/main/browsing/ src/main/preinstalled/ scripts/build/
import { describe, expect, it } from 'vitest'
import type { SearchIntegration } from '../../../../contracts/index.js'
import { seeded } from '../../../../integrations/tests/fixtures.js'
import { listedFiles } from '../../../../main/shipped-bundle/listed-files.js'
import { searchFactsOf, servedBy, web2EnginesOf, web3EnginesOf } from '../../../../main/integrations/builtins/search.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { assemblePacket, builtPackets } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { ipfsClaims } from '../../../ipfs/integration/tests/host-world.test-helpers.js'
import { SEARCH_ENGINES } from '../../integration/engines.js'
import { SEARCH_PACKET } from '../index.js'
import { packet } from '../../packet.js'
import { SEARCH_SITE, searchPacketRows } from './engine-rows.js'

/** The schemes served once the IPFS package is installed: https and the two its reader claims, which Explore's address is under. */
const serves = servedBy(new Set(ipfsClaims().map((claim) => claim.scheme)))

/** The ten engines the browser lists: their name, keyword, mode and addresses, which the packet must declare exactly. */
const TODAY: ReadonlyArray<readonly [id: string, name: string, keyword: string | undefined, mode: 'web3' | 'web2', url: string, suggest: string | undefined]> = [
  ['orivon-search', 'Orivon Search', undefined, 'web3', 'ipfs://search.orivon.eth/?q=%s', undefined],
  ['explore', 'Explore', undefined, 'web3', 'ipfs://explore.orivonstack.eth/#/search?q=%s', undefined],
  ['duckduckgo', 'DuckDuckGo', 'ddg', 'web2', 'https://duckduckgo.com/?q=%s', 'https://duckduckgo.com/ac/?q=%s&type=list'],
  ['startpage', 'Startpage', 'sp', 'web2', 'https://www.startpage.com/do/search?q=%s', 'https://www.startpage.com/osuggestions?q=%s'],
  ['brave', 'Brave Search', 'brave', 'web2', 'https://search.brave.com/search?q=%s', undefined],
  ['ecosia', 'Ecosia', 'eco', 'web2', 'https://www.ecosia.org/search?q=%s', 'https://ac.ecosia.org/autocomplete?q=%s&type=list'],
  ['qwant', 'Qwant', 'qw', 'web2', 'https://www.qwant.com/?q=%s', 'https://api.qwant.com/v3/suggest?q=%s'],
  ['mojeek', 'Mojeek', 'mj', 'web2', 'https://www.mojeek.com/search?q=%s', undefined],
  ['bing', 'Bing', 'bing', 'web2', 'https://www.bing.com/search?q=%s', 'https://api.bing.com/osjson.aspx?query=%s'],
  ['google', 'Google', 'g', 'web2', 'https://www.google.com/search?q=%s', 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s']
]

const decoder = new TextDecoder()

describe('the search package\'s site', () => {
  it('declares the ten engines the browser lists, in the order a new profile lists them, each as a search integration naming an icon file of the site', () => {
    expect(SEARCH_ENGINES.map(({ id, name, keyword, mode, url, suggest }) => [id, name, keyword, mode, url, suggest])).toEqual(TODAY.map((row) => [...row]))
    for (const engine of SEARCH_ENGINES) expect(engine.icon, engine.id).toMatch(new RegExp(`^icons/${engine.id}\\.(?:svg|png)$`))
  })

  it('is listed as the name search-engines.orivon.eth with every engine\'s id, and the account that controls orivon.eth as its publisher', () => {
    expect(SEARCH_PACKET).toEqual({ name: 'search', address: 'search-engines.orivon.eth', ids: TODAY.map(([id]) => id), optional: ['orivon-search'], later: ['orivon-search'], starts: { 'orivon-search': { aheadOf: 'explore' } }, findsProviders: 'explore', publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(originOf(SEARCH_PACKET)).toBe(SEARCH_SITE)
  })

  it('assembles, declares every listed id, is the package orivon.search, and holds the icon of every engine as a file the manifest lists', async () => {
    const [built, ...rest] = await builtPackets(process.cwd(), { packets: [SEARCH_PACKET], sites: [] })
    expect(rest).toEqual([])
    expect(built?.store).toBe('search')
    const files = built?.files as ReadonlyMap<string, Uint8Array>
    const manifest = JSON.parse(decoder.decode(files.get('/.well-known/orivon.json'))) as { id: string, entry: string, package?: { summary?: string }, integrations: SearchIntegration[] }
    expect(manifest.id).toBe('orivon.search')
    expect(manifest.package?.summary).toBe('The search engines the address bar can use, Orivon Search among them.')
    expect(manifest.integrations.map((each) => each.id)).toEqual(SEARCH_PACKET.ids)
    expect(manifest.integrations).toEqual(SEARCH_ENGINES)
    for (const engine of SEARCH_ENGINES) expect(files.has(`/${engine.icon ?? 'none'}`), engine.id).toBe(true)
    expect([...files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/index.html', ...SEARCH_ENGINES.map((engine) => `/${engine.icon ?? ''}`)].sort())
  }, 60_000)

  it('carries each icon as the bytes of the file it came from: an SVG as text and a PNG decoded from its data URL', async () => {
    const built = await assemblePacket(SEARCH_PACKET, packet, {})
    for (const engine of SEARCH_ENGINES) {
      const bytes = built.files.get(`/${engine.icon ?? ''}`) as Uint8Array
      if (engine.icon?.endsWith('.png') === true) expect([...bytes.slice(0, 8)], engine.id).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      else expect(decoder.decode(bytes), engine.id).toMatch(/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/)
    }
  })

  it('reads as a site the loader accepts: its manifest passes the loader\'s own reading of a site\'s files', async () => {
    const built = await assemblePacket(SEARCH_PACKET, packet, {})
    const read = await listedFiles(SEARCH_SITE, built.files)
    expect(read.ok).toBe(true)
  })
})

describe('the engines of the site, once added', () => {
  const rows = (): ReturnType<typeof seeded> => seeded(...searchPacketRows())

  it('are search rows of the site\'s origin under their own ids, the Web3 ones open in their mode, Orivon Search first, and the eight others in theirs', () => {
    const entries = rows()
    expect(entries.map((row) => row.id)).toEqual(TODAY.map(([id]) => `${SEARCH_SITE}#${id}`))
    expect(web3EnginesOf(entries, serves).map((engine) => engine.label)).toEqual(['Orivon Search', 'Explore'])
    expect(web2EnginesOf(entries, serves).map((engine) => engine.label)).toEqual(TODAY.slice(2).map(([, name]) => name))
  })

  it('tell the page the mode and the address of each engine, the same as an engine of any site', () => {
    for (const row of rows()) {
      const declaration = row.declaration as SearchIntegration
      expect(searchFactsOf(row, serves)).toEqual({ mode: declaration.mode ?? 'web2', engine: row.id, address: declaration.url })
    }
  })
})
