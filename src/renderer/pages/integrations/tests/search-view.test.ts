import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Place } from '../router.js'
import type { IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { searchView } from '../views/search.js'
import { Node, installDocument } from './fake-dom.js'

const row = (engine: string, mode: 'web3' | 'web2', extra: Partial<IntegrationRow> = {}, address?: string): IntegrationRow => ({
  id: mode === 'web3' ? `builtin:search-web3-${engine}` : `builtin:search-${engine}`, key: 'search', type: 'search', name: engine.toUpperCase(), builtIn: true, state: 'on', order: 0, isDefault: false,
  health: { status: 'working' }, privateWindows: true, search: { mode, engine, ...(address === undefined ? {} : { address }) }, ...extra
})

const EXPLORE = row('explore', 'web3', {}, 'ipfs://explore.example.eth/#/search?q=%s')
const DUCK = row('duckduckgo', 'web2', {}, 'https://duckduckgo.com/?q=%s')
const BRAVE = row('brave', 'web2', {}, 'https://search.brave.com/search?q=%s')
const INFO = { type: 'search', label: 'Search', blurb: 'Engines.' } as unknown as TypeInfo
const PLACE = { view: 'type', type: 'search' } as Place

type Handler = (() => void) | undefined
const radios = (root: Node): Node[] => root.nodes().filter((node) => node.tag === 'input' && node.type === 'radio')
const checkedOf = (root: Node, group: string): string[] => radios(root).filter((node) => (node as unknown as { name: string }).name === group && (node as unknown as { checked: boolean }).checked).map((node) => node.attrs['aria-label'] ?? '')
const pick = (input: Node): void => { (input as unknown as { checked: boolean }).checked = true; ((input as unknown as { onchange: Handler }).onchange)?.() }
const labelled = (root: Node, words: string): Node => radios(root).find((node) => (node.attrs['aria-label'] ?? '').startsWith(words)) as Node

/** A page with the settings of main held in `values`, a registry of `rows` and the requests the page sent. */
async function opened (rows: IntegrationRow[], values: Record<string, unknown>, refuse = false): Promise<{ root: Node, sent: object[], said: Array<string | null>, repaints: () => number, held: Record<string, unknown> }> {
  const held = { ...values }
  const sent: object[] = []
  const said: Array<string | null> = []
  let repaints = 0
  const bridge = {
    request: async (_domain: string, command: { type: string, key?: string, value?: unknown }) => {
      sent.push(command)
      if (command.type === 'get') return await Promise.resolve({ values: held })
      if (refuse) return await Promise.resolve({ ok: false, reason: 'invalid-value' })
      held[command.key as string] = command.value
      return await Promise.resolve({ ok: true })
    },
    onEvent: () => () => {}
  }
  vi.stubGlobal('window', { orivonInternal: bridge })
  const root = new Node('div')
  const snapshot = { rows, groups: [], gaps: [] } as Snapshot
  const ctx: PageContext = {
    snapshot, isPrivate: false,
    repaint: () => { repaints += 1; searchView.render(root as unknown as HTMLElement, INFO, ctx, PLACE) },
    say: (words: string | null) => { said.push(words) }
  } as unknown as PageContext
  searchView.render(root as unknown as HTMLElement, INFO, ctx, PLACE)
  await vi.waitFor(() => { expect(root.all('search-page')).toHaveLength(1) })
  return { root, sent, said, repaints: () => repaints, held }
}

beforeEach(() => { installDocument() })
afterEach(() => {
  searchView.leave?.()
  vi.unstubAllGlobals()
})

describe('the Search page', () => {
  it('draws the path, the switch and the two panels, the one of the mode in use lit', async () => {
    const { root } = await opened([EXPLORE, DUCK, BRAVE], { 'search.mode': 'web3', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    expect(root.all('path-strip')).toHaveLength(1)
    expect(root.all('seg')).toHaveLength(1)
    expect(root.all('engine-panel').map((panel) => panel.className)).toEqual(['engine-panel used', 'engine-panel'])
    expect(root.all('engine-panel-status').map((node) => node.text())).toEqual(['Used now', 'Used when you switch to Web2'])
    expect(root.all('engine-foot')[0]?.text()).toBe('Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other.')
  })

  it('checks the mode in use and the engine each mode has, and draws every engine a radio of its mode\'s group', async () => {
    const { root } = await opened([EXPLORE, DUCK, BRAVE], { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'brave', 'search.customUrl': '' })
    expect(checkedOf(root, 'search-mode')).toEqual(['Address bar searches the Web2'])
    expect(checkedOf(root, 'search-web3')).toEqual(['EXPLORE as the Web3 search engine, the default'])
    expect(checkedOf(root, 'search-web2')).toEqual(['BRAVE as the Web2 search engine, the default'])
    expect(radios(root).filter((node) => (node as unknown as { name: string }).name === 'search-web2')).toHaveLength(3)
    expect(root.all('row-name').map((node) => node.text())).toEqual(['EXPLORE', 'DUCKDUCKGO', 'BRAVE', 'Your search address'])
    expect(root.all('engine-chip').map((node) => node.text())).toEqual(['Default', 'Default'])
  })

  it('shows each engine as a row of the list, with the words under its name', async () => {
    const { root } = await opened([EXPLORE, DUCK], { 'search.mode': 'web3', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    expect(root.all('irow')).toHaveLength(2)
    expect(root.all('engine-small').map((node) => node.text())).toEqual(['Searches ipfs://explore.example.eth', 'duckduckgo.com', 'Your own https address, with %s where your words go'])
  })

  it('sends the mode through Settings\' request, and nothing else', async () => {
    const { root, sent, held } = await opened([EXPLORE, DUCK], { 'search.mode': 'web3', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    pick(labelled(root, 'Address bar searches the Web2'))
    await vi.waitFor(() => { expect(held['search.mode']).toBe('web2') })
    expect(sent.filter((command) => (command as { type: string }).type === 'set')).toEqual([{ type: 'set', key: 'search.mode', value: 'web2' }])
    await vi.waitFor(() => { expect(checkedOf(root, 'search-mode')).toEqual(['Address bar searches the Web2']) })
  })

  it('sends an engine for its own mode and leaves the mode and the other engine as they are', async () => {
    const { root, sent } = await opened([EXPLORE, DUCK, BRAVE], { 'search.mode': 'web3', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    pick(labelled(root, 'BRAVE as the Web2'))
    await vi.waitFor(() => { expect(checkedOf(root, 'search-web2')).toEqual(['BRAVE as the Web2 search engine, the default']) })
    expect(sent.filter((command) => (command as { type: string }).type === 'set')).toEqual([{ type: 'set', key: 'search.engine', value: 'brave' }])
    expect(checkedOf(root, 'search-mode')).toEqual(['Address bar searches the Web3'])
    expect(checkedOf(root, 'search-web3')).toHaveLength(1)
  })

  it('cannot choose an engine that is off, and says it is off', async () => {
    const { root } = await opened([EXPLORE, { ...DUCK, state: 'off' }, BRAVE], { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    expect((labelled(root, 'DUCKDUCKGO') as unknown as { disabled: boolean }).disabled).toBe(true)
    expect(checkedOf(root, 'search-web2')).toEqual(['BRAVE as the Web2 search engine, the default'])
    expect(root.all('engine-chip').map((node) => node.text())).toEqual(['Default', 'Off', 'Default'])
  })

  it('says a choice main refused, and draws what main holds', async () => {
    const { root, said, repaints } = await opened([EXPLORE, DUCK, BRAVE], { 'search.mode': 'web3', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' }, true)
    const before = repaints()
    pick(labelled(root, 'BRAVE as the Web2'))
    await vi.waitFor(() => { expect(said).toContain('Orivon did not take that choice.') })
    expect(repaints()).toBeGreaterThan(before)
    expect(checkedOf(root, 'search-web2')).toEqual(['DUCKDUCKGO as the Web2 search engine, the default'])
  })

  it('asks for a person\'s own address once it is chosen, and sends it trimmed when they are done', async () => {
    const { root, sent } = await opened([EXPLORE, DUCK], { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'duckduckgo', 'search.customUrl': '' })
    expect(root.all('engine-custom')).toHaveLength(0)
    pick(labelled(root, 'Your search address'))
    await vi.waitFor(() => { expect(root.all('engine-custom')).toHaveLength(1) })
    expect(sent).toContainEqual({ type: 'set', key: 'search.engine', value: 'custom' })
    expect(root.all('engine-custom-help')[0]?.text()).toBe('It must start with https:// and have %s where your words go.')
    const field = root.all('engine-custom-input')[0] as Node
    ;(field as unknown as { value: string }).value = '  https://s.example/?q=%s  '
    ;(field.listeners['change'] ?? []).forEach((listener) => { listener({}) })
    await vi.waitFor(() => { expect(sent).toContainEqual({ type: 'set', key: 'search.customUrl', value: 'https://s.example/?q=%s' }) })
  })

  it('warns while an address is typed that a search cannot go to, and says Settings\' words when main refuses it', async () => {
    const { root } = await opened([EXPLORE, DUCK], { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'custom', 'search.customUrl': '' }, true)
    const field = root.all('engine-custom-input')[0] as Node
    ;(field as unknown as { value: string }).value = 'search.example/?q=%s'
    ;(field.listeners['input'] ?? []).forEach((listener) => { listener({}) })
    expect(root.all('engine-custom-problem')[0]?.text()).toBe('It must start with https://')
    expect(field.attrs['aria-invalid']).toBe('true')
    ;(field.listeners['change'] ?? []).forEach((listener) => { listener({}) })
    await vi.waitFor(() => { expect(root.all('engine-custom-problem')[0]?.text()).toBe('That is not an address this can search with. It must start with https:// and contain %s where the search goes.') })
  })

  it('reads the path of a search from what Settings holds', async () => {
    const { root } = await opened([EXPLORE, DUCK, BRAVE], { 'search.mode': 'web2', 'search.web3Engine': 'explore', 'search.engine': 'brave', 'search.customUrl': '' })
    expect(root.all('path-strip')[0]?.attrs['aria-label']).toBe('Path of a request: You type uniswap, searched on the Web2 with BRAVE, which opens https://search.brave.com/search?q=uniswap.')
  })

  it('says its settings could not be read, never a guess, and keeps nothing after it is left', async () => {
    const root = new Node('div')
    vi.stubGlobal('window', { orivonInternal: { request: async () => await Promise.resolve({}), onEvent: () => () => {} } })
    const ctx = { snapshot: { rows: [EXPLORE], groups: [], gaps: [] }, repaint: () => { searchView.render(root as unknown as HTMLElement, INFO, ctx, PLACE) }, say: () => {} } as unknown as PageContext
    searchView.render(root as unknown as HTMLElement, INFO, ctx, PLACE)
    expect(root.text()).toBe('Reading your search settings...')
    await vi.waitFor(() => { expect(root.text()).toBe('Your search settings could not be read.') })
    expect(root.all('engine-panel')).toHaveLength(0)
    searchView.leave?.()
  })
})
