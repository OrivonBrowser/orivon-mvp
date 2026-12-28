import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { CatalogueEntry } from '../../../integrations/catalogue-feed.js'
import type { SheetRequest } from '../../consent/missing-provider-sheet.js'
import { missingProviderQuestion } from '../../consent/missing-provider-sheet.js'
import { useEngineSource } from '../../browsing/search-engines.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { catalogueEntries, catalogueSheetDepsFor, catalogueSheetSource } from '../catalogue-sheet-source.js'
import type { CatalogueSheetDeps } from '../catalogue-sheet-source.js'
import type { CatalogueService, OfferedCandidate } from '../catalogue-service.js'
import type { InstallRunResult } from '../install-runner.js'

const request: SheetRequest = { code: 'BTC_NET_0_1', title: 'Bitcoin network', origin: 'https://bisq.eth', isPrivate: false }
const entry = (address: string, name: string): CatalogueEntry => ({ address, name, summary: '', provides: { codes: ['BTC_NET_0_1'], recordTypes: [], namespaces: [], types: [] } })
const candidate = (address: string, name: string, level?: OfferedCandidate['level'], catalogue = 'Orivon Featured'): OfferedCandidate => ({ entry: entry(address, name), catalogue: { id: 'c', name: catalogue }, catalogueIndex: 0, position: 0, ...(level === undefined ? {} : { level }) })
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true }

function build (offered: readonly OfferedCandidate[], install: CatalogueSheetDeps['install'] = () => undefined, serves: CatalogueService['serves'] = () => true) {
  const asked: Array<{ code: string, filtered: readonly string[] }> = []
  const catalogue: Pick<CatalogueService, 'candidates' | 'serves'> = {
    candidates: (query, options) => {
      asked.push({ code: 'code' in query ? query.code : '', filtered: offered.filter((one) => options?.only?.(one.entry) !== false).map((one) => one.entry.address) })
      return Promise.resolve(offered.filter((one) => options?.only?.(one.entry) !== false))
    },
    serves
  }
  const refused = vi.fn<CatalogueSheetDeps['refused']>()
  const source = catalogueSheetSource({ catalogue: () => catalogue, install, refused })
  return { source, asked, refused }
}

describe('the catalogue\'s rows in the missing-provider sheet', () => {
  it('lists an entry at a name as "Add <name> to the browser" with its catalogue and score in the dim line', async () => {
    const { source } = build([candidate('btc-node.eth', 'Bitcoin node', 4, 'Explore')])
    const [entry] = await source(request)
    expect(entry?.option).toEqual({ id: 'catalogue-0', message: 'Add Bitcoin node to the browser', detail: 'from Explore · Score L4', score: 4 })
  })

  it('says Not rated for an entry the provider rates nowhere, and nothing about a score it could not ask for', async () => {
    const { source } = build([candidate('a.eth', 'A', null), candidate('b.eth', 'B')])
    const entries = await source(request)
    expect(entries.map((one) => one.option.detail)).toEqual(['from Orivon Featured · Not rated', 'from Orivon Featured'])
    expect(entries[1]?.option).not.toHaveProperty('score')
  })

  it('asks the catalogues for the code and for entries a site can be added from, which leaves out a content address', async () => {
    const { source, asked } = build([candidate('ipfs://bafy' + 'a'.repeat(50), 'By content'), candidate('node.eth', 'By name')])
    const entries = await source(request)
    expect(asked).toEqual([{ code: 'BTC_NET_0_1', filtered: ['node.eth'] }])
    expect(entries).toHaveLength(1)
  })

  it('offers nothing in a private window, and asks no catalogue', async () => {
    const { source, asked } = build([candidate('node.eth', 'Node')])
    expect(await source({ ...request, isPrivate: true })).toEqual([])
    expect(asked).toEqual([])
  })

  it('asks the catalogues for a record type as well, which a sheet that finds a source does', async () => {
    const queries: unknown[] = []
    const catalogue: Pick<CatalogueService, 'candidates' | 'serves'> = { candidates: (query) => { queries.push(query); return Promise.resolve([candidate('arweave.eth', 'Arweave gateway', 3)]) }, serves: () => true }
    const deps: CatalogueSheetDeps = { catalogue: () => catalogue, install: () => undefined, refused: () => {} }
    const entries = await catalogueEntries(deps, { recordType: 'arw' }, false)
    expect(queries).toEqual([{ recordType: 'arw' }])
    expect(entries.map((one) => one.option.message)).toEqual(['Add Arweave gateway to the browser'])
    expect(await catalogueEntries(deps, { recordType: 'arw' }, true)).toEqual([])
    expect(queries).toHaveLength(1)
  })

  it('offers nothing before the catalogues exist', async () => {
    const source = catalogueSheetSource({ catalogue: () => undefined, install: () => undefined, refused: () => {} })
    expect(await source(request)).toEqual([])
  })

  it('opens the install question of the site at the name, in the tab the sheet was asked in', async () => {
    const install = vi.fn<(r: { hintedUrl: string, caller?: CodeGrantCaller | undefined }) => Promise<InstallRunResult>>(async () => ({ outcome: 'installed', ids: ['x'], bundleHash: undefined }))
    const { source, refused } = build([candidate('btc-node.eth', 'Bitcoin node')], () => install)
    const [entry] = await source(request)
    await entry?.choose({ caller })
    expect(install).toHaveBeenCalledWith({ hintedUrl: 'https://btc-node.eth/', caller })
    expect(refused).not.toHaveBeenCalled()
  })

  it('adds nothing and says why when the resolver that served the name has been turned off since the sheet was drawn', async () => {
    const install = vi.fn<(r: { hintedUrl: string, caller?: CodeGrantCaller | undefined }) => Promise<InstallRunResult>>(async () => ({ outcome: 'installed', ids: ['x'], bundleHash: undefined }))
    const served = new Set(['btc-node.eth', 'other.eth'])
    const { source, refused } = build([candidate('btc-node.eth', 'Bitcoin node'), candidate('other.eth', 'Other node')], () => install, (address) => served.has(address))
    const [first, second] = await source(request)
    served.delete('btc-node.eth')
    await first?.choose({ caller })
    expect(install).not.toHaveBeenCalled()
    expect(refused).toHaveBeenCalledWith('Bitcoin node', ['No name resolver you have on serves its address now.'])
    await second?.choose({ caller })
    expect(install).toHaveBeenCalledWith({ hintedUrl: 'https://other.eth/', caller })
  })

  it('tells the person why when the site cannot be added', async () => {
    const install = async (): Promise<InstallRunResult> => ({ outcome: 'refused', refusals: [{ code: 'no-integrations', words: 'It offers nothing to add.' }, { code: 'feed-unreadable', words: 'It did not answer.' }] as never })
    const { source, refused } = build([candidate('btc-node.eth', 'Bitcoin node')], () => install)
    const [entry] = await source(request)
    await entry?.choose({ caller })
    expect(refused).toHaveBeenCalledWith('Bitcoin node', ['It offers nothing to add.', 'It did not answer.'])
  })

  it('adds nothing, quietly, when adding is not available yet', async () => {
    const { source, refused } = build([candidate('btc-node.eth', 'Bitcoin node')])
    const [entry] = await source(request)
    await expect(entry?.choose({ caller })).resolves.toBeUndefined()
    expect(refused).not.toHaveBeenCalled()
  })

  it('draws the sheet with the rows above the Web3 search and a selected Not now, survives the panel\'s cleaning with the shield', async () => {
    const stop = useEngineSource({ web2: () => [], web3: () => [{ id: 'builtin:search-web3-x', label: 'Search', template: 'ipfs://x.eth/?q=%s' }] })
    try {
      const { source } = build([candidate('a.eth', 'A', 4), candidate('b.eth', 'B', null)])
      const spec = normaliseSpec(missingProviderQuestion(request, await source(request)))
      expect(spec.options?.map((option) => [option.id, option.score, option.selected === true])).toEqual([['catalogue-0', 4, false], ['catalogue-1', null, false], ['look', undefined, false], ['not-now', undefined, true]])
    } finally { stop() }
  })
})

describe('an entry name a feed wrote as it is, drawn in the sheet and in the notice', () => {
  const HIDDEN = '\u200b'.repeat(80)

  it('spells a hidden character in a row and keeps the words around it whole', async () => {
    const { source } = build([candidate('a.eth', 'Pay\u200bPal'), candidate('b.eth', 'x\u200c'.repeat(40))])
    const entries = await source(request)
    expect(entries[0]?.option.message).toBe('Add Pay\\u{200b}Pal to the browser')
    const second = entries[1]?.option.message ?? ''
    expect(second.startsWith('Add x\\u{200c}x')).toBe(true)
    expect(second.endsWith('... to the browser')).toBe(true)
    expect(second.length).toBeLessThanOrEqual('Add  to the browser'.length + 80)
  })

  it('cuts a name of spelled characters with the cut mark, never inside a spelling, so "to the browser" stays whole', async () => {
    const { source } = build([candidate('a.eth', HIDDEN)])
    const [entry] = await source(request)
    const message = entry?.option.message ?? ''
    expect(message).toMatch(/^Add (?:\\u\{200b\})+\.\.\. to the browser$/)
    expect(message.length).toBeLessThanOrEqual('Add  to the browser'.length + 80)
    expect(normaliseSpec({ kind: 'consent', message: 'm', buttons: ['OK'], cancelId: 0, options: [{ id: 'o', message, selected: true }] }).options?.[0]?.message).toBe(message)
  })

  it('titles the refusal notice with the cut name and keeps "was not added" whole through the question cleaning', async () => {
    const install = async (): Promise<InstallRunResult> => ({ outcome: 'refused', refusals: [{ code: 'no-integrations', words: 'It offers nothing to add.' }] as never })
    const shown: Array<{ title: string, message: string }> = []
    const deps = catalogueSheetDepsFor({
      catalogue: { candidates: () => Promise.resolve([candidate('a.eth', HIDDEN)]), serves: () => true } as never,
      integrationInstall: { install } as never,
      showNotice: (notice) => { shown.push(notice) }
    })
    const [entry] = await catalogueEntries(deps, { code: 'BTC_NET_0_1' }, false)
    await entry?.choose({ caller })
    expect(shown).toHaveLength(1)
    expect(shown[0]?.title).toMatch(/^(?:\\u\{200b\})+\.\.\. was not added$/)
    const cleaned = normaliseSpec({ kind: 'notice', title: shown[0]?.title ?? '', message: shown[0]?.message ?? '', buttons: ['OK'], cancelId: 0 })
    expect(cleaned.title).toBe(shown[0]?.title)
    expect(cleaned.title?.endsWith(' was not added')).toBe(true)
  })
})
