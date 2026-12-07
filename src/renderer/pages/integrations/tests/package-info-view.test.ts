import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_VIEWS } from '../registry.js'
import type { DetailGrant, EntryDetail, PackageAnswer, PackageDetail, PageContext, Snapshot } from '../types.js'
import { installDocument, Node } from './fake-dom.js'

beforeEach(installDocument)
afterEach(() => { PAGE_VIEWS.package.leave?.(); vi.unstubAllGlobals() })

const SNAPSHOT: Snapshot = { rows: [], groups: [], gaps: [] }
const grant = (id: string, extra: Partial<DetailGrant> = {}): DetailGrant => ({ id, words: `Words of ${id}`, icon: 'code-network', risk: 0, optional: false, on: true, ...extra })
const entry = (id: string, grants: DetailGrant[] = [], codes: string[] = []): EntryDetail => ({ id, name: id, grants, provides: codes.length === 0 ? [] : [{ label: 'Codes', values: codes }] } as unknown as EntryDetail)

const IPFS: PackageDetail = {
  name: 'orivon.ipfs', title: 'IPFS', builtIn: true, verified: false, mark: 'ipfs', hasGui: true, summary: 'Fetches and serves content by its id.', description: 'Runs on this computer.\n\nChecks every block.',
  members: [{ type: 'network-node', name: 'IPFS node', entry: 'node' }, { type: 'protocol', name: 'ipfs:// and ipns://', alwaysOn: true }]
}
const SHELF: PackageDetail = {
  name: 'com.example.shelf', title: 'Shelf', builtIn: false, verified: true, origin: 'https://shelf.example', site: 'shelf.example', hasGui: false, homepage: 'https://shelf.example/about',
  description: '<b>Bold</b> words', members: [{ type: 'search', name: 'Shelf finder', entry: 'finder' }]
}

interface Requested { type: string, body?: object }

function open (name: string, answers: Record<string, PackageAnswer>, entries: Record<string, EntryDetail | 'fail'> = {}): { root: Node, requests: Requested[], repaint: ReturnType<typeof vi.fn>, navigate: ReturnType<typeof vi.fn>, openPage: ReturnType<typeof vi.fn>, again: () => void } {
  const root = new Node('div')
  const requests: Requested[] = []
  const repaint = vi.fn()
  const navigate = vi.fn()
  const openPage = vi.fn()
  const ctx = {
    snapshot: SNAPSHOT,
    repaint,
    navigate,
    openPage,
    request: async (type: string, body?: object): Promise<unknown> => {
      requests.push({ type, ...(body === undefined ? {} : { body }) })
      if (type === 'package') return answers[(body as { name: string }).name]
      const found = entries[(body as { id: string }).id]
      if (found === 'fail') throw new Error('no answer')
      return found === undefined ? { ok: false, reason: 'unknown-entry' } : { ok: true, entry: found }
    }
  } as unknown as PageContext
  const again = (): void => { PAGE_VIEWS.package.render(root as unknown as HTMLElement, { view: 'package', name }, ctx) }
  again()
  return { root, requests, repaint, navigate, openPage, again }
}

const loaded = async (page: ReturnType<typeof open>): Promise<void> => {
  await vi.waitFor(() => { expect(page.repaint).toHaveBeenCalled() })
  page.again()
}

describe('the Info page of a package', () => {
  it('says it is reading the package until the answer arrives, and asks for the package and each integration that has a page', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    expect(page.root.text()).toBe('Reading the package...')
    await loaded(page)
    expect(page.requests).toEqual([{ type: 'package', body: { name: 'orivon.ipfs' } }, { type: 'entry', body: { id: 'node' } }])
  })

  it('draws the hero: the title, the name, "Built in", and Open GUI to the package\'s own address', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(page)
    expect(page.root.all('pwo-htitle')[0]?.textContent).toBe('IPFS')
    expect(page.root.all('pwo-hmeta')[0]?.nodes().find((node) => node.tag === 'code')?.textContent).toBe('orivon.ipfs')
    expect(page.root.all('pwo-origin')[0]?.text()).toBe('Built in')
    const play = page.root.all('pwo-play')[0]
    expect(play?.href).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(play?.attrs['aria-label']).toBe('Open GUI of IPFS')
    expect(page.root.all('pwo-verified')).toHaveLength(0)
  })

  it('says "Built in" and no more of where a package comes from when the build carries it, though a site offers it and its name is the site\'s own', async () => {
    const CARRIED: PackageDetail = { ...IPFS, builtIn: false, carried: true, verified: true, origin: 'https://ipfs.orivon.eth', site: 'ipfs.orivon.eth' }
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: CARRIED } }, { node: entry('node') })
    await loaded(page)
    expect(page.root.all('pwo-origin')[0]?.text()).toBe('Built in')
    expect(page.root.all('pwo-verified')).toHaveLength(0)
    expect(page.root.all('pwo-stats')[0]?.text()).toContain('Built in')
    expect(page.root.all('pwo-stats')[0]?.text()).not.toContain('Installed')
    expect(page.root.all('pwo-stats')[0]?.text()).not.toContain('Verified name')
    expect(page.root.all('pwo-dl')[0]?.text()).toContain('SourceBuilt in')
  })

  it('opens the package\'s page through main when Open GUI is pressed, never by letting the page follow the address', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(page)
    const play = page.root.all('pwo-play')[0]
    expect(play?.click().prevented).toBe(true)
    expect(page.openPage).toHaveBeenCalledTimes(1)
    expect(page.openPage).toHaveBeenCalledWith('package-gui', '/GUI/orivon.ipfs')
  })

  it('draws the package\'s Web3 mark in the hero as its card does, before its name, and none for a package with none', async () => {
    const marked = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: { ...IPFS, levelMark: { level: 2, by: 'Attila' } } } }, { node: entry('node') })
    await loaded(marked)
    const meta = marked.root.all('pwo-hmeta')[0]
    expect((meta?.children[0] as Node).className).toBe('pwo-wm')
    expect(meta?.all('web3-mark').map((mark) => mark.attrs['aria-label'])).toEqual(['Integration level 2 (Web2.5), judged by Attila'])
    PAGE_VIEWS.package.leave?.()
    const plain = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(plain)
    expect(plain.root.all('web3-mark')).toHaveLength(0)
    expect(plain.root.all('pwo-hmeta')[0]?.all('pwo-wm').map((slot) => slot.hidden)).toEqual([true])
  })

  it('draws the summary and the description as text, one paragraph for each line, and no Open GUI for a package with no page', async () => {
    const page = open('com.example.shelf', { 'com.example.shelf': { ok: true, package: { ...SHELF, summary: 'One shelf' } } }, { finder: entry('finder') })
    await loaded(page)
    expect(page.root.all('pwo-lead')[0]?.textContent).toBe('One shelf')
    expect(page.root.all('pwo-txt').map((each) => each.textContent)).toEqual(['<b>Bold</b> words'])
    expect(page.root.all('pwo-play')).toHaveLength(0)
    expect(page.root.nodes().some((node) => node.tag === 'b' && node.textContent === 'Bold')).toBe(false)
  })

  it('says where an installed package comes from, with the verified mark and the site\'s Web3 Score when there is one, and links the homepage', async () => {
    const page = open('com.example.shelf', { 'com.example.shelf': { ok: true, package: SHELF, level: { level: 3, by: 'Attila' } } }, { finder: entry('finder') })
    await loaded(page)
    expect(page.root.all('pwo-origin')[0]?.text()).toBe('From shelf.example Verified name')
    expect(page.root.all('pwo-origin')[0]?.nodes().find((node) => node.tag === 'a')?.href).toBe('https://shelf.example/')
    expect(page.root.all('pwo-verified')).toHaveLength(1)
    expect(page.root.all('pwo-level')[0]?.textContent).toBe('Web3 Score L3 · Attila')
    expect(page.root.all('origin-link').map((each) => each.href)).toContain('https://shelf.example/about')
  })

  it('draws the grants of its integrations read-only: a state badge for each, never a switch', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node', [grant('network'), grant('files', { optional: true, on: false })]) })
    await loaded(page)
    const states = page.root.all('grant-state').map((each) => each.textContent)
    expect(states).toEqual(['Required', 'Off'])
    expect(page.root.all('switch')).toHaveLength(0)
    expect(page.root.nodes().filter((node) => node.tag === 'button' && node.attrs['role'] === 'switch')).toHaveLength(0)
  })

  it('says it holds no grants when none of its integrations does, and which integrations could not be read', async () => {
    const quiet = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(quiet)
    expect(quiet.root.text()).toContain('It holds no grants.')
    PAGE_VIEWS.package.leave?.()
    const unread = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: 'fail' })
    await loaded(unread)
    expect(unread.root.text()).toContain('1 integration could not be read')
  })

  it('draws its integrations by type: a row that opens the integration\'s page, and a protocol the browser always serves that opens nothing', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node', [], ['IPFS_0_1']) })
    await loaded(page)
    const groups = page.root.all('pwo-grp')
    expect(groups.map((group) => group.all('pwo-gl')[0]?.text())).toEqual(['Nodes1', 'Protocols1'])
    const linked = page.root.all('pwo-irow').filter((row) => row.tag === 'a')
    expect(linked.map((row) => row.href)).toEqual(['/integrations/entry/node'])
    expect(linked[0]?.text()).toContain('IPFS_0_1')
    expect(linked[0]?.click().prevented).toBe(true)
    expect(page.navigate).toHaveBeenCalledWith('/integrations/entry/node')
    const always = page.root.all('pwo-irow').find((row) => row.tag === 'div') as Node
    expect(always.text()).toContain('Always on')
    expect(always.listeners['click']).toBeUndefined()
    expect(groups.flatMap((group) => group.all('pwo-glink')).map((link) => link.href)).toEqual(['/integrations/type/network-node', '/integrations/type/protocol'])
  })

  it('draws each integration\'s own Web3 mark beside its name, hidden for one that wears none, and none for a protocol the browser always serves', async () => {
    const mixed: PackageDetail = {
      ...IPFS,
      members: [
        { type: 'network-node', name: 'IPFS node', entry: 'node', levelMark: { level: 4, by: 'Attila' } },
        { type: 'network-node', name: 'IPFS gateways', entry: 'gateways', levelMark: { level: null, why: 'asking' } },
        { type: 'network-node', name: 'Plain', entry: 'plain' },
        { type: 'protocol', name: 'ipfs:// and ipns://', alwaysOn: true }
      ]
    }
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: mixed } }, { node: entry('node'), gateways: entry('gateways'), plain: entry('plain') })
    await loaded(page)
    const rows = page.root.all('pwo-irow')
    const slotsOf = (row: Node | undefined): Node[] => row?.all('pwo-mm') ?? []
    expect(rows).toHaveLength(4)
    expect(slotsOf(rows[0]).map((slot) => slot.all('web3-mark').map((mark) => mark.attrs['aria-label']))).toEqual([['Integration level 4 (Web3), judged by Attila']])
    expect(slotsOf(rows[1]).map((slot) => slot.all('web3-mark').map((mark) => (mark.attrs['aria-label'] ?? '').startsWith('No Web3 Score provider has judged')))).toEqual([[true]])
    expect(slotsOf(rows[2]).map((slot) => slot.hidden)).toEqual([true])
    expect(slotsOf(rows[3])).toHaveLength(0)
    // The chip stands in the line of the name, in front of the codes.
    const line = rows[0]?.all('pwo-itn')[0]
    expect(line?.children.map((child) => (child as Node).className)).toEqual(['', 'pwo-mm'])
    expect((line?.children[0] as Node).textContent).toBe('IPFS node')
  })

  it('shows a mark that lands on the integration\'s chip where it stands, and draws nothing again', async () => {
    const answers: Record<string, PackageAnswer> = { 'orivon.ipfs': { ok: true, package: { ...IPFS, members: [{ type: 'network-node', name: 'IPFS node', entry: 'node', levelMark: { level: null, why: 'asking' } }] } } }
    const page = open('orivon.ipfs', answers, { node: entry('node') })
    await loaded(page)
    const slot = page.root.all('pwo-irow')[0]?.all('pwo-mm')[0] as Node
    const hero = page.root.all('pwo-hmeta')[0]?.all('pwo-wm')[0] as Node
    expect(slot.all('web3-mark')[0]?.attrs['aria-label']).toContain('No Web3 Score provider has judged')
    expect(hero.hidden).toBe(true)
    const drawn = page.repaint.mock.calls.length
    answers['orivon.ipfs'] = { ok: true, package: { ...IPFS, levelMark: { level: 4, by: 'Attila' }, members: [{ type: 'network-node', name: 'IPFS node', entry: 'node', levelMark: { level: 4, by: 'Attila' } }] } }
    PAGE_VIEWS.package.remark?.(SNAPSHOT)
    await vi.waitFor(() => { expect(slot.all('web3-mark')[0]?.attrs['aria-label']).toBe('Integration level 4 (Web3), judged by Attila') })
    expect(hero.all('web3-mark').map((mark) => mark.attrs['aria-label'])).toEqual(['Integration level 4 (Web3), judged by Attila'])
    expect(hero.hidden).toBe(false)
    expect(page.repaint).toHaveBeenCalledTimes(drawn)
  })

  it('lists the codes of its integrations and the link a site writes to open its page, in the details', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node', [], ['IPFS_0_1', 'IPFS_0_2']) })
    await loaded(page)
    expect(page.root.all('pwo-cd').map((each) => each.textContent)).toEqual(['IPFS_0_1', 'IPFS_0_2'])
    expect(page.root.all('pwo-dl')[0]?.text()).toContain('orvint://GUI/orivon.ipfs')
  })

  it('says a valid name nothing holds is not installed and links to the page that lists what the catalogues offer for it', async () => {
    const page = open('com.example.nothing', { 'com.example.nothing': { ok: false, reason: 'not-installed' } })
    await loaded(page)
    expect(page.root.text()).toContain('Package not installed')
    expect(page.root.text()).toContain('com.example.nothing')
    expect(page.root.all('pwo-glink')[0]?.href).toBe('orivon://integrations/GUI/com.example.nothing')
    expect(page.root.all('pwo-hero')).toHaveLength(0)
    expect(page.root.all('pwo-glink')[0]?.click().prevented).toBe(true)
    expect(page.openPage).toHaveBeenCalledWith('package-gui', '/GUI/com.example.nothing')
  })

  it('says packages are not available when main cannot say, and when the request fails', async () => {
    const cannot = open('orivon.ipfs', { 'orivon.ipfs': { ok: false, reason: 'unavailable' } })
    await loaded(cannot)
    expect(cannot.root.text()).toBe('Packages are not available here.')
    PAGE_VIEWS.package.leave?.()
    const root = new Node('div')
    const repaint = vi.fn()
    const ctx = { snapshot: SNAPSHOT, repaint, navigate: vi.fn(), request: async (): Promise<never> => { throw new Error('gone') } } as unknown as PageContext
    PAGE_VIEWS.package.render(root as unknown as HTMLElement, { view: 'package', name: 'orivon.ipfs' }, ctx)
    await vi.waitFor(() => { expect(repaint).toHaveBeenCalled() })
    PAGE_VIEWS.package.render(root as unknown as HTMLElement, { view: 'package', name: 'orivon.ipfs' }, ctx)
    expect(root.text()).toBe('Packages are not available here.')
  })

  it('keeps the page it drew while the registry is read again, and reads once for a snapshot', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(page)
    const before = page.requests.length
    page.again()
    expect(page.requests).toHaveLength(before)
    expect(page.root.all('pwo-htitle')).toHaveLength(1)
  })

  it('reads the package again when a verdict lands, and is drawn again only when its words changed, not for a mark', async () => {
    const answers: Record<string, PackageAnswer> = { 'orivon.ipfs': { ok: true, package: IPFS } }
    const page = open('orivon.ipfs', answers, { node: entry('node') })
    await loaded(page)
    const before = page.requests.length
    expect(PAGE_VIEWS.package.remark?.(SNAPSHOT)).toBe(true)
    await vi.waitFor(() => { expect(page.requests.length).toBeGreaterThan(before) })
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(page.repaint).toHaveBeenCalledTimes(1)
    answers['orivon.ipfs'] = { ok: true, package: { ...IPFS, levelMark: { level: 2, by: 'Attila' } } }
    PAGE_VIEWS.package.remark?.(SNAPSHOT)
    await vi.waitFor(() => { expect(page.requests.length).toBeGreaterThanOrEqual(before + 4) })
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(page.repaint).toHaveBeenCalledTimes(1)
    answers['orivon.ipfs'] = { ok: true, package: { ...IPFS, summary: 'New words' } }
    PAGE_VIEWS.package.remark?.(SNAPSHOT)
    await vi.waitFor(() => { expect(page.repaint).toHaveBeenCalledTimes(2) })
  })

  it('forgets what it read when it is left', async () => {
    const page = open('orivon.ipfs', { 'orivon.ipfs': { ok: true, package: IPFS } }, { node: entry('node') })
    await loaded(page)
    PAGE_VIEWS.package.leave?.()
    page.again()
    expect(page.root.text()).toBe('Reading the package...')
  })
})

describe('the browser extensions a package carries', () => {
  const WITH: PackageDetail = { ...SHELF, carries: [{ id: 'blocker', name: 'Blocker', added: false }, { id: 'other', name: 'Other', added: true }] }

  /** The page of `SHELF` with the answers of `package` and `addCarried`, and the calls the page made to main and to its own context. */
  function carrying (answer: unknown) {
    const root = new Node('div')
    const requests: Requested[] = []
    const repaint = vi.fn()
    const refresh = vi.fn()
    const ctx = {
      snapshot: SNAPSHOT,
      repaint,
      refresh,
      navigate: vi.fn(),
      openPage: vi.fn(),
      request: async (type: string, body?: object): Promise<unknown> => {
        requests.push({ type, ...(body === undefined ? {} : { body }) })
        if (type === 'package') return { ok: true, package: WITH }
        if (type === 'addCarried') return answer
        return { ok: false, reason: 'unknown-entry' }
      }
    } as unknown as PageContext
    const again = (): void => { PAGE_VIEWS.package.render(root as unknown as HTMLElement, { view: 'package', name: 'com.example.shelf' }, ctx) }
    again()
    return { root, requests, repaint, refresh, again }
  }

  it('are listed with Add for the one the browser does not hold and "Added" for the one it does', async () => {
    const page = carrying({ ok: true })
    await vi.waitFor(() => { expect(page.repaint).toHaveBeenCalled() })
    page.again()
    const rows = page.root.all('pwo-irow').filter((row) => row.text().includes('Browser extension'))
    expect(rows.map((row) => row.text())).toEqual(['BlockerBrowser extensionAdd', 'OtherBrowser extensionAdded'])
    const buttons = page.root.nodes().filter((node) => node.tag === 'button' && node.textContent === 'Add')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]?.dataset['focus']).toBe('info:add:blocker')
    expect(page.root.text()).toContain('Added')
  })

  it('are all a package that holds no integration shows: no list of integrations, "0 integrations" in its details, and the card of what it carries', async () => {
    const EMPTY: PackageDetail = { name: 'orivon.fresh', title: 'Fresh', builtIn: false, verified: true, origin: 'https://fresh.orivon.eth', site: 'fresh.orivon.eth', carried: true, hasGui: false, members: [], carries: [{ id: 'blocker', name: 'Blocker', added: false }] }
    const page = open('orivon.fresh', { 'orivon.fresh': { ok: true, package: EMPTY } })
    await loaded(page)
    expect(page.root.text()).not.toContain('Integrations in this package')
    expect(page.root.text()).toContain('0 integrations')
    expect(page.root.text()).toContain('Browser extensions')
    expect(page.root.nodes().filter((node) => node.tag === 'button' && node.textContent === 'Add')).toHaveLength(1)
  })

  it('draw no card for a package that carries none', async () => {
    const page = open('com.example.shelf', { 'com.example.shelf': { ok: true, package: SHELF } }, { finder: entry('finder') })
    await loaded(page)
    expect(page.root.text()).not.toContain('Browser extensions')
  })

  it('are added by pressing Add: main is asked with the package and the declaration, and the page is read again', async () => {
    const page = carrying({ ok: true })
    await vi.waitFor(() => { expect(page.repaint).toHaveBeenCalled() })
    page.again()
    page.root.nodes().find((node) => node.tag === 'button' && node.textContent === 'Add')?.click()
    await vi.waitFor(() => { expect(page.refresh).toHaveBeenCalledTimes(1) })
    expect(page.requests.filter((request) => request.type === 'addCarried')).toEqual([{ type: 'addCarried', body: { name: 'com.example.shelf', id: 'blocker' } }])
  })

  it('say why when main refused, and when it could not be asked', async () => {
    const refused = carrying({ ok: false, reason: 'failed', detail: 'The file is not the one the site pinned.' })
    await vi.waitFor(() => { expect(refused.repaint).toHaveBeenCalled() })
    refused.again()
    refused.root.nodes().find((node) => node.tag === 'button' && node.textContent === 'Add')?.click()
    await vi.waitFor(() => { expect(refused.refresh).toHaveBeenCalled() })
    refused.again()
    expect(refused.root.text()).toContain('The file is not the one the site pinned.')
  })
})
