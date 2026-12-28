import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { PAGE_VIEWS } from '../registry.js'
import type { EntryDetail, IntegrationRow, PackageCard, PageContext, Snapshot } from '../types.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the page back.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { PAGE_VIEWS.entry.leave?.(); vi.unstubAllGlobals() })

const ID = 'https://site.example#desk'
const row = (extra: Partial<IntegrationRow> = {}): IntegrationRow =>
  ({ id: ID, key: 'BTC_PRICE_0_1', type: 'network-node', name: 'Price desk', builtIn: false, site: 'site.example', state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra })

const DETAIL = {
  id: ID,
  name: 'Price desk',
  type: 'network-node',
  builtIn: false,
  origin: 'https://site.example',
  site: 'site.example',
  chips: ['Network node', 'BTC_PRICE_0_1'],
  about: 'Reaches a network for your sites.',
  provides: [{ label: 'Codes', values: ['BTC_PRICE_0_1'] }],
  verification: { verified: true, words: 'Verified implementation · 12 tests passed at install' },
  connection: 'Integration not rated',
  health: { status: 'working' },
  canRestart: false,
  grants: [],
  uses: [],
  budgets: [],
  usedBy: [{ site: 'app.example', grantedAt: Date.UTC(2026, 9, 3, 12) }],
  update: { hash: 'abcdef0123456789', installedAt: Date.UTC(2026, 9, 3, 12) },
  privateWindows: { settable: true, allowed: false, words: 'It runs there as a copy.' },
  removable: true
} as unknown as EntryDetail

const PACKAGE: PackageCard = { name: 'com.example.pricedesk', title: 'Price desk', builtIn: false, verified: false, hasGui: false, hasPicture: true, members: [{ type: 'network-node', name: 'Price desk', entry: ID }] }

interface Page {
  readonly root: FakeNode
  readonly ctx: PageContext
  readonly repaint: ReturnType<typeof vi.fn>
  readonly navigate: ReturnType<typeof vi.fn>
  readonly draw: () => void
}

function open (options: { rows?: IntegrationRow[], cards?: PackageCard[], next?: PackageCard[], picture?: string, answer?: unknown, /** Told each request of the page. */ asked?: unknown[] } = {}): Page {
  const root = new FakeNode('div')
  const repaint = vi.fn()
  const navigate = vi.fn()
  const rows = options.rows ?? [row()]
  const snapshot: Snapshot = { rows, groups: [], gaps: [] }
  let picture: string | undefined
  const feed = {
    cards: options.cards ?? [],
    icons: {},
    // With `next`, the first read of the packages finds those cards in place of the ones the page opened with, after main answered, as it does.
    refresh: async () => {
      if (options.next === undefined || feed.cards === options.next) return false
      await Promise.resolve()
      feed.cards = options.next
      return true
    },
    pictureOf: () => picture,
    loadPicture: async () => {
      if (options.picture === undefined) return false
      // The picture comes after the hero is drawn, as it does from main.
      await Promise.resolve()
      for (const node of root.querySelectorAll('.pwo-pic')) (node as unknown as { isConnected: boolean }).isConnected = true
      picture = options.picture
      return true
    }
  }
  const ctx = {
    snapshot,
    isPrivate: false,
    repaint,
    navigate,
    announce: () => {},
    say: () => {},
    refresh: () => {},
    packages: feed,
    request: async (type: string, body?: unknown) => {
      options.asked?.push([type, body])
      return type === 'entry' ? (options.answer ?? { ok: true, entry: DETAIL }) : undefined
    }
  } as unknown as PageContext
  const draw = (): void => { PAGE_VIEWS.entry.render(root as unknown as HTMLElement, { view: 'entry', id: ID }, ctx) }
  draw()
  return { root, ctx, repaint, navigate, draw }
}

const loaded = async (page: Page): Promise<void> => {
  await vi.waitFor(() => { expect(page.repaint).toHaveBeenCalled() })
  page.draw()
}

const hrefOf = (node: FakeNode | null | undefined): string | undefined => (node as unknown as { href?: string } | null | undefined)?.href
/** Presses a link the way the page's handler hears it: the default of the click is prevented, so the page moves itself. */
const press = (node: FakeNode | null | undefined): void => { (node as unknown as { onclick: (event: unknown) => void }).onclick({ preventDefault: () => {} }) }
const chipsOf = (page: Page): FakeNode[] => page.root.querySelectorAll('.pwe-chip')
const titlesIn = (page: Page, column: string): string[] => (page.root.querySelector(column)?.querySelectorAll('.entry-section-title') ?? []).map((title) => title.textContent)

describe('an integration\'s page', () => {
  it('draws the hero with the name before the detail arrives, and the cards when it has', async () => {
    const page = open()
    expect(page.root.querySelector('.pwo-htitle')?.textContent).toBe('Price desk')
    expect(page.root.querySelector('.pwe-cols')).toBeNull()
    await loaded(page)
    expect(page.root.querySelector('.pwe-cols')).not.toBeNull()
  })

  it('says where it comes from, its type, its codes and the install verdict, as chips in that order', async () => {
    const page = open()
    await loaded(page)
    expect(chipsOf(page).map((chip) => chip.textContent)).toEqual(['From site.example', 'Network node', 'BTC_PRICE_0_1', 'Verified implementation'])
    expect(page.root.querySelectorAll('.badge').map((chip) => chip.textContent)).toEqual(['Network node', 'BTC_PRICE_0_1', 'Verified implementation'])
    expect(hrefOf(page.root.querySelector('.entry-origin')?.querySelector('.origin-link'))).toBe('https://site.example')
  })

  it('says a row that came with the browser did, in the chip that would say it is verified', async () => {
    const page = open({ answer: { ok: true, entry: { ...DETAIL, verification: { verified: false, words: 'Came with this browser', carried: true } } } })
    await loaded(page)
    expect(page.root.querySelectorAll('.badge').map((chip) => chip.textContent)).toEqual(['Network node', 'BTC_PRICE_0_1', 'Came with this browser'])
    expect(page.root.querySelector('.verified-chip')).toBeNull()
  })

  it('says Built in for a built-in, with no site', async () => {
    const page = open({ rows: [row({ builtIn: true })], answer: { ok: true, entry: { ...DETAIL, builtIn: true, origin: undefined, site: undefined, verification: undefined } } })
    await loaded(page)
    expect(chipsOf(page).map((chip) => chip.textContent)).toEqual(['Built in', 'Network node', 'BTC_PRICE_0_1'])
  })

  it('names the package that holds it as a chip that opens the package\'s Info page, and has none when no package does', async () => {
    const page = open({ cards: [PACKAGE] })
    await loaded(page)
    const part = page.root.querySelector('.pwe-package')
    expect(part?.textContent).toBe('Part of the Price desk package')
    expect(hrefOf(part)).toBe('/integrations/package/com.example.pricedesk')
    press(part)
    expect(page.navigate).toHaveBeenCalledWith('/integrations/package/com.example.pricedesk')

    PAGE_VIEWS.entry.leave?.()
    const alone = open()
    await loaded(alone)
    expect(alone.root.querySelector('.pwe-package')).toBeNull()
  })

  it('colours the hero as the package\'s card is coloured', async () => {
    const page = open({ cards: [PACKAGE] })
    expect(page.root.querySelector('.pwe-hero')?.style.props.get('--tint')).toMatch(/^hsl\(/)
  })

  it('puts the package\'s picture in the hero when it arrives, without drawing the page again', async () => {
    const page = open({ cards: [PACKAGE], picture: 'data:image/png;base64,AAAA' })
    await vi.waitFor(() => { expect(page.root.querySelector('.pwo-pic')?.querySelector('.pwo-picture')).not.toBeNull() })
    expect((page.root.querySelector('.pwo-picture') as unknown as { src: string }).src).toBe('data:image/png;base64,AAAA')
  })

  it('puts what it is, provides, may do and uses in the wide column, and how it is doing, who uses it and what can be done to it in the narrow one', async () => {
    const page = open()
    await loaded(page)
    expect(titlesIn(page, '.pwe-main')).toEqual(['What it does', 'What it provides'])
    expect(titlesIn(page, '.pwe-side')).toEqual(['Health', 'Used by', 'Updates', 'Private windows', 'Actions'])
  })

  it('draws what it provides as a line with a glyph for each, and the verdict and rating beside theirs', async () => {
    const page = open()
    await loaded(page)
    expect(page.root.querySelectorAll('.provided').map((line) => line.textContent)).toEqual(['CodesBTC_PRICE_0_1'])
    expect(page.root.querySelector('.verification')?.textContent).toBe('Verified implementation · 12 tests passed at install')
    expect(page.root.querySelector('.connection')?.textContent).toBe('Integration not rated')
    expect(page.root.querySelectorAll('.pwo-tg')).toHaveLength(3)
  })

  it('draws an Allow beside a permission that is gone and may be given back, which asks main for it, and Required beside one it holds', async () => {
    const asked: unknown[] = []
    const program = { id: 'capability:native.run', words: 'Run Tool, a program on this computer', detail: 'It runs as you.\ntool --serve', icon: 'native.run', risk: 10, optional: false }
    const page = open({ asked, answer: { ok: true, entry: { ...DETAIL, grants: [{ ...program, on: false, allow: true }] } } })
    await loaded(page)
    const row = page.root.querySelector('.row-list')
    expect(row?.querySelector('.row-detail')?.textContent).toBe('It runs as you.\ntool --serve')
    const allow = row?.querySelector('.btn')
    expect(allow?.textContent).toBe('Allow')
    expect(row?.querySelector('.grant-state')?.textContent).toBe('Off')
    press(allow)
    expect(asked).toContainEqual(['setGrant', { id: ID, grant: 'capability:native.run', on: true }])

    PAGE_VIEWS.entry.leave?.()
    const held = open({ answer: { ok: true, entry: { ...DETAIL, grants: [{ ...program, on: true }] } } })
    await loaded(held)
    expect(held.root.querySelector('.row-list')?.querySelector('.btn')).toBeNull()
    expect(held.root.querySelector('.row-list')?.querySelector('.grant-state')?.textContent).toBe('Required')
  })

  it('says the sites that use it as a chip each, with the day they were allowed', async () => {
    const page = open()
    await loaded(page)
    expect(page.root.querySelector('.pwe-used')?.querySelectorAll('.entry-site').map((site) => site.textContent)).toEqual(['app.example' + 'allowed 3 Oct 2026'])
  })

  it('says after the day a site was allowed that none of what it holds serves, when the standard of every grant it holds that this integration answers is off', async () => {
    const page = open({ answer: { ok: true, entry: { ...DETAIL, usedBy: [{ site: 'app.example', grantedAt: Date.UTC(2026, 9, 3, 12), standardOff: true }, { site: 'live.example', grantedAt: Date.UTC(2026, 9, 3, 12) }] } } })
    await loaded(page)
    const sites = page.root.querySelector('.pwe-used')?.querySelectorAll('.entry-site') ?? []
    expect(sites.map((site) => site.textContent)).toEqual(['app.example' + 'allowed 3 Oct 2026' + 'Off in Standards', 'live.example' + 'allowed 3 Oct 2026'])
    expect(sites.map((site) => site.querySelector('.use-standard-off') !== null)).toEqual([true, false])
  })

  it('leaves out a turned-off banner until Orivon turned it off, and says why then', async () => {
    const quiet = open()
    await loaded(quiet)
    expect(quiet.root.querySelector('.entry-turned-off')).toBeNull()
    PAGE_VIEWS.entry.leave?.()
    const off = open({ answer: { ok: true, entry: { ...DETAIL, turnedOffByOrivon: 'It sent addresses away.' } } })
    await loaded(off)
    expect(off.root.querySelector('.entry-turned-off')?.textContent).toBe('Turned off by Orivon: It sent addresses away.')
  })

  it('is drawn again when the card of its package changes, and not when only a card\'s Web3 mark does or another package\'s card changes', async () => {
    const marked = open({ cards: [PACKAGE], next: [{ ...PACKAGE, levelMark: { level: 3, by: 'Attila' } }, { ...PACKAGE, name: 'com.example.other', title: 'Other', members: [] }] })
    await loaded(marked)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(marked.repaint).toHaveBeenCalledTimes(1)
    PAGE_VIEWS.entry.leave?.()
    const renamed = open({ cards: [PACKAGE], next: [{ ...PACKAGE, title: 'Price desk pro' }] })
    await vi.waitFor(() => { expect(renamed.repaint).toHaveBeenCalledTimes(2) })
  })

  it('says it is not found for an integration the registry does not hold', () => {
    const page = open({ rows: [] })
    expect(page.root.querySelector('.type-title')?.textContent).toBe('Integration not found')
  })
})

describe('the link at the right of the line of the link back', () => {
  it('opens the list of the integration\'s type, with the type\'s glyph', () => {
    const page = open()
    const link = PAGE_VIEWS.entry.crumb?.({ view: 'entry', id: ID }, page.ctx) as unknown as FakeNode
    expect(link.textContent).toBe('All integrations of this kind')
    expect(hrefOf(link)).toBe('/integrations/type/network-node')
    expect(link.kids[0]?.classes.has('icon')).toBe(true)
    press(link)
    expect(page.navigate).toHaveBeenCalledWith('/integrations/type/network-node')
  })

  it('is not drawn for an integration the registry does not hold', () => {
    const page = open({ rows: [] })
    expect(PAGE_VIEWS.entry.crumb?.({ view: 'entry', id: ID }, page.ctx)).toBeNull()
  })
})
