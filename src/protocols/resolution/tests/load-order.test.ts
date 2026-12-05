import { describe, expect, it } from 'vitest'
import {
  BUILTIN_ROW_IDS, BUILTIN_ROWS, DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE, ROW_WORDS, badgeOfType, encodeLoadOrder, installedRowName, isLoadOrderText, isRowId, listIndexFor, loadEntryId, loadSlotsOf, loadTableOf, rowNameOf,
  rowTypeOf, moveRow, nudgeRow, parseLoadOrder, setMode
} from '../load-order.js'
import type { InstalledRows, LoadRow, TableSource } from '../load-order.js'
import { GATEWAYS_ROW, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../../../packages/ipfs/integration/declaration.js'

const DEFAULT_TEXT = 'owner:on https:on http:off'
/** An order a build wrote while the IPFS, Swarm, EthFS and Web3 rows were rows the build held itself: the integrations that serve those addresses declare them now. */
const WITH_RETIRED_ROWS = 'owner:on ipfs-node:on swarm-node:on ethfs:on ipfs-gateways:ask web3:on https:on http:off'
/** The rows the IPFS package declares, under the ids the registry gives them (`<origin>#<declaration>@<record>.<row>`): the node and gateway rows are the load order's like any installed row. */
const PACKAGE_ORIGIN = 'https://ipfs.orivon.eth'
const PACKAGE_NODE = `${PACKAGE_ORIGIN}#${IPFS_DECLARATION_ID}@${IPFS_RECORD}.${NODE_ROW}`
const PACKAGE_GATEWAYS = `${PACKAGE_ORIGIN}#${IPFS_DECLARATION_ID}@${IPFS_RECORD}.${GATEWAYS_ROW}`

describe('an order kept from a build that held the IPFS and Swarm nodes as rows of its own', () => {
  it('reads back without those rows, and every other row keeps the mode and the place the person gave it', () => {
    const arranged = 'owner:on ipfs-gateways:on swarm-node:on ethfs:on web3:on ipfs-node:off https:on http:off'
    expect(encodeLoadOrder(parseLoadOrder(arranged) ?? [])).toBe('owner:on https:on http:off')
  })
})

describe('an order kept with the rows of the IPFS package', () => {
  it('reads back as it was written: the node and gateway rows are still the load order\'s, each with the mode and the place the person gave it', () => {
    const arranged = `owner:on ${PACKAGE_GATEWAYS}:on ${PACKAGE_NODE}:off https:on http:off`
    expect(parseLoadOrder(arranged)?.map((row) => row.id)).toEqual(['owner', PACKAGE_GATEWAYS, PACKAGE_NODE, 'https', 'http'])
    expect(encodeLoadOrder(parseLoadOrder(arranged) ?? [])).toBe(arranged)
  })

  it('reads an earlier build\'s words for the two rows as no row, unless the build names the row that took over', () => {
    const earlier = 'owner:on ipfs-node:off swarm-node:on ipfs-gateways:on https:on http:off'
    expect(parseLoadOrder(earlier)?.map((row) => row.id)).toEqual(['owner', 'https', 'http'])
    expect(parseLoadOrder(earlier, new Map([['ipfs-node', PACKAGE_NODE], ['ipfs-gateways', PACKAGE_GATEWAYS]]))?.map((row) => `${row.id}:${row.mode}`)).toEqual(['owner:on', `${PACKAGE_NODE}:off`, `${PACKAGE_GATEWAYS}:on`, 'https:on', 'http:off'])
  })
})

describe('the load order text', () => {
  it('spells the default order, and parses it back', () => {
    expect(encodeLoadOrder(DEFAULT_LOAD_ORDER)).toBe(DEFAULT_TEXT)
    expect(parseLoadOrder(DEFAULT_TEXT)).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('round trips a reordered order with other modes', () => {
    const rows = setMode(moveRow(DEFAULT_LOAD_ORDER, 'http', 1), 'https', 'ask')
    expect(parseLoadOrder(encodeLoadOrder(rows))).toEqual(rows)
    expect(isLoadOrderText(encodeLoadOrder(rows))).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['a row missing', 'owner:on https:on'],
    ['a row twice', `${DEFAULT_TEXT} http:on`],
    ['a row no build has, with a mode that is none', `${DEFAULT_TEXT} extra:maybe`],
    ['an unknown mode', DEFAULT_TEXT.replace('https:on', 'https:maybe')],
    ['owner set to ask', DEFAULT_TEXT.replace('owner:on', 'owner:ask')],
    ['two spaces', DEFAULT_TEXT.replace('owner:on ', 'owner:on  ')],
    ['a trailing space', `${DEFAULT_TEXT} `],
    ['capitals', DEFAULT_TEXT.toUpperCase()],
    ['text far past any order', `${DEFAULT_TEXT} ${'x'.repeat(512)}`]
  ])('refuses %s', (_what, text) => {
    expect(parseLoadOrder(text)).toBeUndefined()
    expect(isLoadOrderText(text)).toBe(false)
  })

  it('leaves out a row no build has any more, the EthFS, Web3 and Swarm node rows among them, whatever its mode, and every row that stands keeps its place and mode', () => {
    expect(parseLoadOrder(WITH_RETIRED_ROWS)).toEqual(DEFAULT_LOAD_ORDER)
    expect(parseLoadOrder(`${DEFAULT_TEXT} extra:on`)).toEqual(DEFAULT_LOAD_ORDER)
    const placed = 'web3:off http:on owner:on ipfs-node:ask swarm-node:on ethfs:off ipfs-gateways:ask https:on'
    expect(encodeLoadOrder(parseLoadOrder(placed) ?? [])).toBe('http:on owner:on https:on')
    expect(parseLoadOrder('ipfs-node:on owner:on swarm-node:on ipfs-gateways:ask https:on http:off ethfs:off')?.find((row) => row.id === 'ethfs')).toBeUndefined()
  })

  it('gains no row for a retired one, and leaves the rows around it where they were', () => {
    expect(encodeLoadOrder(parseLoadOrder('http:off swarm-node:ask owner:on ipfs-node:on ipfs-gateways:ask web3:on https:on') ?? [])).toBe('http:off owner:on https:on')
    expect(encodeLoadOrder(parseLoadOrder('http:off swarm-node:ask ethfs:ask owner:on ipfs-node:on ipfs-gateways:ask https:on') ?? [])).toBe('http:off owner:on https:on')
  })

  it('still refuses an order that lacks a row older than that', () => {
    expect(parseLoadOrder('owner:on https:on')).toBeUndefined()
    expect(parseLoadOrder('owner:on http:off')).toBeUndefined()
  })

  it('says a value that is not text is not an order', () => {
    expect(isLoadOrderText(undefined)).toBe(false)
    expect(isLoadOrderText(['owner:on'])).toBe(false)
  })

  it('names every built-in row once, in the default order', () => {
    expect(BUILTIN_ROWS.map((row) => row.id)).toEqual([...BUILTIN_ROW_IDS])
    expect(DEFAULT_LOAD_ORDER.map((row) => row.id)).toEqual([...BUILTIN_ROW_IDS])
    expect(BUILTIN_ROWS.find((row) => row.id === 'owner')?.modes).toEqual(['on', 'off'])
  })
})

describe('editing the order', () => {
  const ids = (rows: readonly { id: string }[]): string[] => rows.map((row) => row.id)

  it('moves a row to an index, clamped, and leaves the original alone', () => {
    expect(ids(moveRow(DEFAULT_LOAD_ORDER, 'http', 0))).toEqual(['http', 'owner', 'https'])
    expect(ids(moveRow(DEFAULT_LOAD_ORDER, 'owner', 99))).toEqual(['https', 'http', 'owner'])
    expect(ids(DEFAULT_LOAD_ORDER)).toEqual([...BUILTIN_ROW_IDS])
  })

  it('returns the same rows when nothing moves', () => {
    expect(moveRow(DEFAULT_LOAD_ORDER, 'owner', 0)).toBe(DEFAULT_LOAD_ORDER)
    expect(moveRow(DEFAULT_LOAD_ORDER, 'nothing', 2)).toBe(DEFAULT_LOAD_ORDER)
  })

  it('nudges a row one place, and not past either end', () => {
    expect(ids(nudgeRow(DEFAULT_LOAD_ORDER, 'https', -1))).toEqual(['https', 'owner', 'http'])
    expect(ids(nudgeRow(DEFAULT_LOAD_ORDER, 'https', 1))).toEqual(['owner', 'http', 'https'])
    expect(nudgeRow(DEFAULT_LOAD_ORDER, 'owner', -1)).toBe(DEFAULT_LOAD_ORDER)
    expect(nudgeRow(DEFAULT_LOAD_ORDER, 'http', 1)).toBe(DEFAULT_LOAD_ORDER)
  })

  it('nudges a row past the rows of the IPFS package as past any row, one place at a time', () => {
    const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: PACKAGE_NODE, mode: 'on' }, { id: 'swarm-node', mode: 'on' }, { id: PACKAGE_GATEWAYS, mode: 'ask' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }]
    expect(ids(nudgeRow(order, 'swarm-node', -1))).toEqual(['owner', 'swarm-node', PACKAGE_NODE, PACKAGE_GATEWAYS, 'https', 'http'])
    expect(ids(nudgeRow(order, 'swarm-node', 1))).toEqual(['owner', PACKAGE_NODE, PACKAGE_GATEWAYS, 'swarm-node', 'https', 'http'])
    expect(nudgeRow(order, 'owner', -1), 'not past the start').toBe(order)
    expect(nudgeRow(order, 'http', 1), 'not past the end').toBe(order)
    expect(nudgeRow(order, PACKAGE_NODE, -1).map((row) => row.mode), 'a row keeps its mode where it goes').toEqual(['on', 'on', 'on', 'ask', 'on', 'off'])
  })

  it('sets a mode, and refuses one the row does not allow', () => {
    expect(setMode(DEFAULT_LOAD_ORDER, 'http', 'ask').find((row) => row.id === 'http')?.mode).toBe('ask')
    expect(setMode(DEFAULT_LOAD_ORDER, 'owner', 'ask')).toBe(DEFAULT_LOAD_ORDER)
    expect(setMode(DEFAULT_LOAD_ORDER, 'http', 'off')).toBe(DEFAULT_LOAD_ORDER)
  })
})

describe('the one name of the table', () => {
  it('opens the Loading view of the Integrations page', () => {
    expect(LOAD_ORDER_PLACE.url).toBe('orivon://settings/integrations/loading')
    expect(LOAD_ORDER_PLACE.words).toBe('Integrations, under Loading')
  })

  it.each(BUILTIN_ROW_IDS)('words the row %s, with a hint that names the table', (id) => {
    const words = ROW_WORDS[id]
    expect(words.hint).toContain(LOAD_ORDER_PLACE.words)
    expect(words.hint).toContain(`"${words.name}"`)
    expect(words.name.endsWith(words.source)).toBe(true)
    for (const text of Object.values(words)) expect(text.length).toBeGreaterThan(0)
  })

  it('names a row by the table\'s words and anything else by itself, including names an object has', () => {
    expect(rowNameOf('https')).toBe(ROW_WORDS.https.name)
    expect(rowNameOf('swarm-node')).toBe('swarm-node')
    expect(rowNameOf('ens')).toBe('ens')
    expect(rowNameOf('constructor')).toBe('constructor')
  })

  it('gives every built-in row the general reason; a row an integration words carries its own', () => {
    expect(ROW_WORDS.https.yes).toContain('you said yes')
  })

  it('says Ask-row button text that stands alone and never repeats a badge in the row\'s name', () => {
    for (const id of BUILTIN_ROW_IDS) expect(ROW_WORDS[id].offer.endsWith('once')).toBe(true)
  })
})

const INSTALLED = 'https://arweave.example#gather'
const FAST = 'https://fast.example#gateway'
/** The row of the Swarm package: the Swarm reader is an installed-style row, and no row of the build's own. */
const SWARM = 'https://swarm.orivon.eth#swarm@bzz'
const FAST_ROWS: InstalledRows = { [FAST]: { type: 'ipfs', name: 'Fast gateway' }, 'https://bee.example#swarm': { type: 'bzz', name: 'Swarm - Bee' }, [SWARM]: { type: 'bzz', name: 'Swarm node' } }

describe('the words of a row an installed source brought', () => {
  it('puts the record type\'s badge before the declaration\'s name, once', () => {
    expect(installedRowName({ type: 'ipfs', name: 'Fast gateway' })).toBe('IPFS Fast gateway')
    expect(installedRowName({ type: 'ipfs', name: 'Fast IPFS gateway' })).toBe('Fast IPFS gateway')
    expect(installedRowName({ type: 'bzz', name: 'Bee' })).toBe('Swarm Bee')
    expect(badgeOfType('arw')).toBe('Arweave')
    expect(badgeOfType('ddoc')).toBe('DDOC')
  })

  it('names an installed row by its words, a built-in by the table\'s, and anything else by itself', () => {
    expect(rowNameOf(FAST, FAST_ROWS)).toBe('IPFS Fast gateway')
    expect(rowNameOf(FAST)).toBe(FAST)
    expect(rowNameOf('constructor', FAST_ROWS)).toBe('constructor')
  })

  it('types a built-in row by the table and an installed row by what the integration gathers', () => {
    expect(rowTypeOf('https')).toBe('https')
    expect(rowTypeOf(SWARM, FAST_ROWS)).toBe('bzz')
    expect(rowTypeOf(SWARM)).toBeUndefined()
    expect(rowTypeOf('swarm-node', FAST_ROWS)).toBeUndefined()
    expect(rowTypeOf(FAST, FAST_ROWS)).toBe('ipfs')
    expect(rowTypeOf(FAST)).toBeUndefined()
    expect(rowTypeOf('toString', FAST_ROWS)).toBeUndefined()
  })
})

describe('rows an installed source brings', () => {
  it('accepts an installed row id beside the built-in rows, in the order and with the modes the text gives it', () => {
    const text = `owner:on ${INSTALLED}:ask ${SWARM}:on https:on http:off`
    expect(parseLoadOrder(text)).toEqual([
      { id: 'owner', mode: 'on' }, { id: INSTALLED, mode: 'ask' }, { id: SWARM, mode: 'on' }, { id: 'https', mode: 'on' }, { id: 'http', mode: 'off' }
    ])
    expect(encodeLoadOrder(parseLoadOrder(text) ?? [])).toBe(text)
  })

  it('names a source that gathers several record types by the row of each', () => {
    expect(isRowId(`${INSTALLED}@arw`)).toBe(true)
    expect(isRowId(`${INSTALLED}@Arw`)).toBe(false)
  })

  it.each([
    ['an installed row twice', `${DEFAULT_TEXT} ${INSTALLED}:on ${INSTALLED}:off`],
    ['an id with no declaration', `${DEFAULT_TEXT} https://arweave.example:on`],
    ['an id that is not an origin', `${DEFAULT_TEXT} arweave#gather:on`],
    ['an installed row and a built-in missing', `${INSTALLED}:on owner:on`],
    ['a built-in that does not allow the mode', `owner:ask https:on http:off ${INSTALLED}:on`]
  ])('refuses %s', (_what, text) => {
    expect(parseLoadOrder(text)).toBeUndefined()
  })

  it('lets an installed row take any mode, and leaves the others as they are', () => {
    const rows = parseLoadOrder(`${DEFAULT_TEXT} ${INSTALLED}:on`) ?? []
    expect(setMode(rows, INSTALLED, 'ask').at(-1)).toEqual({ id: INSTALLED, mode: 'ask' })
    expect(setMode(rows, 'owner', 'ask')).toBe(rows)
  })
})

describe('the table the registry holds', () => {
  const row = (id: string, key: string, state: string, order: number, builtIn = true): TableSource & { name: string } => ({ id, key, type: 'data-gathering', state, order, builtIn, name: id })
  const builtins = [
    row(loadEntryId('owner'), 'contenthash', 'on', 0), row(loadEntryId('https'), 'https', 'on', 1), row(loadEntryId('http'), 'http', 'off', 2)
  ]

  it('is the default order for the rows a fresh profile holds', () => {
    expect(loadTableOf(builtins).map((each) => each.row)).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('follows the numbers the rows hold, not the order they are listed in, and ignores every other type', () => {
    const shuffled = [...builtins].reverse()
    expect(loadTableOf([...shuffled, { ...row('builtin:helios', 'ETH_NET_0_1_READONLY', 'on', 0), type: 'network-node' }]).map((each) => each.row)).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('names an installed row by its id, and by its id and record type when one source gathers several', () => {
    const alone = loadTableOf([...builtins, row(INSTALLED, 'arw', 'on', 6, false)])
    expect(alone.at(-1)?.row).toEqual({ id: INSTALLED, mode: 'on' })
    const several = loadTableOf([...builtins, row(INSTALLED, 'arw', 'on', 6, false), row(INSTALLED, 'magnet', 'off', 7, false)])
    expect(several.slice(-2).map((each) => each.row)).toEqual([{ id: `${INSTALLED}@arw`, mode: 'on' }, { id: `${INSTALLED}@magnet`, mode: 'off' }])
  })

  it('reads a mode a built-in row does not allow as Off, and leaves out a built-in this module does not define', () => {
    const odd = [row(loadEntryId('owner'), 'contenthash', 'ask', 0), row('builtin:load-torrent', 'magnet', 'on', 1), row('builtin:load-web3', 'web3', 'on', 2), row('builtin:other', 'ipfs', 'on', 3)]
    expect(loadTableOf(odd).map((each) => each.row)).toEqual([{ id: 'owner', mode: 'off' }])
  })

  it('reads an idle row as Off', () => {
    expect(loadTableOf([row(INSTALLED, 'arw', 'idle', 0, false)]).map((each) => each.row)).toEqual([{ id: INSTALLED, mode: 'off' }])
  })
})

describe('the places of the table', () => {
  const row = (id: string, key: string, state: string, order: number, extra: Partial<TableSource> = {}): TableSource & { name: string } => ({ id, key, type: 'data-gathering', state, order, builtIn: true, name: id, ...extra })
  const gap = (key: string, order: number): TableSource & { name: string } => row(`builtin:no-source-${key}`, key, 'off', order, { placeholder: true })
  const sources = [
    row(loadEntryId('owner'), 'contenthash', 'on', 0), gap('arw', 1), row(loadEntryId('https'), 'https', 'on', 2), gap('magnet', 3), row(loadEntryId('http'), 'http', 'off', 4)
  ]
  /** The two rows the IPFS package brings stand in the registry between them: the node early, the gateways late. */
  const packageRows = [row(PACKAGE_NODE, 'ipfs', 'on', 0.5, { builtIn: false }), row(PACKAGE_GATEWAYS, 'ipfs', 'ask', 1.5, { builtIn: false })]
  const ids = (list: ReadonlyArray<{ readonly source: { readonly id: string } }>): string[] => list.map((each) => each.source.id.replace('builtin:', ''))

  it('has no row for a placeholder in the table the walk follows, whatever its state', () => {
    expect(loadTableOf(sources).map((each) => each.row)).toEqual(DEFAULT_LOAD_ORDER)
    expect(loadTableOf(sources.map((each) => each.placeholder === true ? { ...each, state: 'on' } : each)).map((each) => each.row)).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('draws a placeholder where it stands among the rows, as an Off row that names its record type', () => {
    const slots = loadSlotsOf(sources)
    expect(ids(slots)).toEqual(['load-owner', 'no-source-arw', 'load-https', 'no-source-magnet', 'load-http'])
    expect(slots.filter((slot) => slot.gap !== undefined).map((slot) => [slot.row, slot.gap])).toEqual([
      [{ id: 'builtin:no-source-arw', mode: 'off' }, 'arw'], [{ id: 'builtin:no-source-magnet', mode: 'off' }, 'magnet']
    ])
    expect(slots.filter((slot) => slot.gap === undefined).map((slot) => slot.row)).toEqual(DEFAULT_LOAD_ORDER)
  })

  it('draws no placeholder for a type that has a source, an Off one too, and keeps its place for when the source goes', () => {
    const withSource = [...sources, row('https://arweave.example#gather', 'arw', 'off', 3, { builtIn: false })]
    expect(ids(loadSlotsOf(withSource))).not.toContain('no-source-arw')
    expect(ids(loadSlotsOf(withSource))).toContain('no-source-magnet')
    expect(ids(loadSlotsOf(sources))).toContain('no-source-arw')
  })

  it('counts a place for the registry without the placeholders that are not drawn', () => {
    const hidden = [...sources, ...packageRows, row('https://arweave.example#gather', 'arw', 'on', 3, { builtIn: false })].map((each) => each.order >= 3 && each.id !== 'https://arweave.example#gather' ? { ...each, order: each.order + 1 } : each)
    const source = hidden.find((each) => each.id === 'https://arweave.example#gather') as TableSource & { name: string }
    const rest = hidden.filter((each) => each !== source).sort((a, b) => a.order - b.order)
    const placed = (toIndex: number): string[] => {
      const next = listIndexFor(hidden, source, toIndex)
      return [...rest.slice(0, next), source, ...rest.slice(next)].map((each) => each.id.replace('builtin:', '').replace('https://arweave.example#gather', 'ARW'))
    }
    // The drawn rows without the source: owner, node, gateways, https, http; the hidden arw placeholder sits after the node.
    expect(placed(0)[0]).toBe('ARW')
    expect(placed(2)).toEqual(['load-owner', PACKAGE_NODE, 'no-source-arw', 'ARW', PACKAGE_GATEWAYS, 'load-https', 'no-source-magnet', 'load-http'])
    expect(placed(99).at(-1)).toBe('ARW')
    expect(placed(-3)[0]).toBe('ARW')
  })
})

