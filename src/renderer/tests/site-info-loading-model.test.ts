import { describe, expect, it } from 'vitest'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import type { LoadedFrom } from '../../main/verifier/name-evidence.js'
import type { SiteLoading } from '../../main/browsing/site-loading.js'
import { choiceNote, failedLines, FAILED_SHOWN, hasSecondSource, introText, loadFromRadios, nameWithoutScheme, ORDER_RADIO } from '../site-info/loading-model.js'
import { GATEWAYS_ROW, IPFS_DECLARATION, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../../packages/ipfs/integration/declaration.js'

// The words and the radios of the Load from page; the DOM is covered by test/sites/e2e-site-info-load-from.test.ts.

/** The IPFS package's node row, as the registry names it and as the page is told its words: an installed row, worded by the package's declaration. */
const NODE = `https://ipfs.orivon.eth#${IPFS_DECLARATION_ID}@${IPFS_RECORD}.${NODE_ROW}`
const declaredNode = IPFS_DECLARATION.type === 'protocol' ? IPFS_DECLARATION.loadRows?.find((row) => row.id === NODE_ROW) : undefined
/** The registry names a row of a declaration by the source its declaration words for it (`installedRowsOf`), so the package's two rows read differently. */
const PACKAGE_ROWS = { [NODE]: { type: 'ipfs' as const, name: declaredNode?.source ?? '', site: 'ipfs.orivon.eth', ...(declaredNode?.source === undefined ? {} : { source: declaredNode.source }), ...(declaredNode?.note === undefined ? {} : { note: declaredNode.note }), ...(declaredNode?.offer === undefined ? {} : { offer: declaredNode.offer }) } }

// The Swarm reader is the row of the Swarm package, an installed-style row, so a page knows its name from the installed rows.
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const SWARM_INSTALLED: InstalledRows = { [SWARM_ROW]: { type: 'bzz', name: 'Swarm node', source: "Orivon's Swarm node" } }

const loaded = (overrides: Partial<LoadedFrom> = {}): LoadedFrom => ({ row: NODE, name: 'IPFS node', text: 'x', tone: 'ok', record: 'Site Owner Default record', failed: [], faulty: [], ...overrides })
const loading = (overrides: Partial<SiteLoading> = {}): SiteLoading => ({
  choice: null,
  crossCheck: false,
  candidates: [
    { row: NODE, record: 'ipfs', checks: 'verified', off: false },
    { row: SWARM_ROW, record: 'bzz', checks: 'verified', off: false },
    { row: 'https', record: 'https', checks: 'unchecked', off: true },
    { row: 'http', record: 'http', checks: 'unprotected', off: true }
  ],
  installed: PACKAGE_ROWS,
  ...overrides
})

describe('the Load from page words', () => {
  it('points to the load order table by the place the table is in, never by a name written here', () => {
    expect(ORDER_RADIO).toBe(`Your order in ${LOAD_ORDER_PLACE.short}`)
    for (const heading of ['https://pick.eth', 'ipfs://pick.eth', 'bzz://pick.eth', 'pick.eth']) expect(nameWithoutScheme(heading)).toBe('pick.eth')
    expect(introText('pick.eth')).toBe(`Where Orivon loads pick.eth from. Only this site changes; the order for every site is in ${LOAD_ORDER_PLACE.short}.`)
  })

  it('lights the person\'s order when there is no choice, and the chosen row otherwise', () => {
    expect(loadFromRadios(loading()).map((radio) => radio.checked)).toEqual([true, false, false, false, false])
    const chosen = loadFromRadios(loading({ choice: SWARM_ROW }))
    expect(chosen.filter((radio) => radio.checked).map((radio) => radio.row)).toEqual([SWARM_ROW])
  })

  it('labels a row by its type and its source, with the record and what the check proves', () => {
    const [, ipfs, , https, http] = loadFromRadios(loading())
    expect(ipfs?.label).toBe("IPFS · Orivon's IPFS node")
    expect(ipfs?.detail).toEqual({ record: 'its content.ipfs record', checks: 'verified', tone: 'ok' })
    expect(https?.detail).toMatchObject({ checks: 'not checked', tone: 'warn' })
    expect(http?.detail).toMatchObject({ checks: 'unprotected', tone: 'danger' })
  })

  it('tells the two rows one integration brings apart, each by the source its declaration worded', () => {
    const gateways = IPFS_DECLARATION.type === 'protocol' ? IPFS_DECLARATION.loadRows?.find((row) => row.id === GATEWAYS_ROW) : undefined
    const GATEWAYS = `https://ipfs.orivon.eth#${IPFS_DECLARATION_ID}@${IPFS_RECORD}.${GATEWAYS_ROW}`
    const installed = { ...PACKAGE_ROWS, [GATEWAYS]: { type: 'ipfs' as const, name: gateways?.source ?? '', site: 'ipfs.orivon.eth', source: gateways?.source ?? '', note: gateways?.note ?? '' } }
    const radios = loadFromRadios(loading({ candidates: [{ row: NODE, record: 'ipfs', checks: 'verified', off: false }, { row: GATEWAYS, record: 'ipfs', checks: 'verified', off: true }], installed }))
    expect(radios.map((radio) => radio.label)).toEqual([ORDER_RADIO, "IPFS · Orivon's IPFS node", 'IPFS · Public gateways (off in your order)'])
  })

  it('labels a row an installed integration brought by its type and the name its declaration gave, and notes a choice of it in the same words', () => {
    const MIRROR = 'https://source.example#mirror'
    const installed = { [MIRROR]: { type: 'ipfs' as const, name: 'Example mirror' } }
    const radios = loadFromRadios(loading({ choice: MIRROR, candidates: [{ row: MIRROR, record: 'ipfs', checks: 'verified', off: false }, { row: 'https://source.example#unlisted', record: 'ipfs', checks: 'verified', off: true }], installed }))
    expect(radios.map((radio) => radio.label)).toEqual([ORDER_RADIO, 'IPFS · Example mirror', 'https://source.example#unlisted (off in your order)'])
    expect(radios[1]?.checked).toBe(true)
    expect(choiceNote(loaded({ row: NODE }), MIRROR, installed)).toBe('You chose IPFS Example mirror for this site')
    expect(choiceNote(loaded({ row: MIRROR }), MIRROR, installed)).toBe('You chose this source for this site')
  })

  it("names the owner's own record the way the Loaded from block does", () => {
    const [, only] = loadFromRadios(loading({ candidates: [{ row: NODE, record: 'contenthash', checks: 'verified', off: false }] }))
    expect(only?.detail?.record).toBe('Site Owner Default record')
  })

  it('marks a row that is off in the order, which can still be chosen for this site', () => {
    const radios = loadFromRadios(loading())
    expect(radios[1]?.label).not.toContain('off in your order')
    expect(radios[3]?.label).toContain('(off in your order)')
    expect(radios[3]?.row).toBe('https')
  })

  it('needs two sources that can load the site before a second one can be compared', () => {
    expect(hasSecondSource(loading())).toBe(true)
    expect(hasSecondSource(loading({ candidates: [{ row: SWARM_ROW, record: 'bzz', checks: 'verified', off: false }] }))).toBe(false)
    const oneOn = loading({ candidates: [{ row: NODE, record: 'ipfs', checks: 'verified', off: false }, { row: 'https', record: 'https', checks: 'unchecked', off: true }] })
    expect(hasSecondSource(oneOn)).toBe(false)
    expect(hasSecondSource({ ...oneOn, choice: 'https' })).toBe(true)
  })
})

describe('the Loaded from block words', () => {
  it('says nothing of a choice the person has not made', () => {
    expect(choiceNote(loaded(), null)).toBeUndefined()
  })

  it('says the person chose the source that loaded the page, and names the source they chose when another loaded it', () => {
    expect(choiceNote(loaded({ row: SWARM_ROW }), SWARM_ROW, SWARM_INSTALLED)).toBe('You chose this source for this site')
    expect(choiceNote(loaded({ row: NODE }), SWARM_ROW, SWARM_INSTALLED)).toBe("You chose Orivon's Swarm node for this site")
  })

  it('shows the first failed sources, marks those that sent bad data, and counts the rest', () => {
    const failed = ['a could not load it: x', 'b sent data that failed its check', 'c could not load it: y', 'd could not load it: z', 'e could not load it: w']
    const shown = failedLines(loaded({ failed, faulty: [failed[1] as string] }))
    expect(shown.lines).toHaveLength(FAILED_SHOWN)
    expect(shown.lines.map((line) => line.fault)).toEqual([false, true, false])
    expect(shown.more).toBe(2)
    expect(failedLines(loaded())).toEqual({ lines: [], more: 0 })
  })
})
