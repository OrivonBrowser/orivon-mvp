import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { disarm, onArmChange } from '../views/two-press.js'
import { healthView } from '../views/health.js'
import { needsAttention } from '../model.js'
import type { Place } from '../router.js'
import type { PageContext, Snapshot } from '../types.js'

// The Health view's cards for kept records, drawn without a browser: the elements are plain objects that keep their text, their children and their handlers.
class FakeNode {
  children: Array<FakeNode | string> = []
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  className = ''
  textContent = ''
  onclick: (() => void) | undefined
  constructor (readonly tag: string) {}
  append (...nodes: Array<FakeNode | string>): void { this.children.push(...nodes) }
  replaceChildren (...nodes: Array<FakeNode | string>): void { this.children = nodes }
  setAttribute (name: string, value: string): void { this.attributes[name] = value }
  addEventListener (): void {}
  texts (): string[] {
    return [...this.textContent === '' ? [] : [this.textContent], ...this.children.flatMap((child) => typeof child === 'string' ? [child] : child.texts())]
  }

  findAll (match: (node: FakeNode) => boolean): FakeNode[] {
    return [...match(this) ? [this] : [], ...this.children.flatMap((child) => typeof child === 'string' ? [] : child.findAll(match))]
  }
}

beforeEach(() => { vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag), createTextNode: (text: string) => text }) })
afterEach(() => { disarm(); vi.unstubAllGlobals() })

const NONE = { records: 2, words: '2 records that this version of Orivon cannot read are kept and name no site.', confirm: 'Press again to set them aside. A copy of each of grants.json and installed.json is kept first.' }
const SITE = { origin: 'https://kept.example', records: 1, words: '1 record is kept for this site.', confirm: 'Press again to set it aside.' }
const PLACE = { view: 'health' } as unknown as Place

function drawn (snapshot: Partial<Snapshot>, replies: Record<string, unknown> = {}, isPrivate = false) {
  const asked: Array<{ type: string, body: object }> = []
  const announced: string[] = []
  const said: Array<string | null> = []
  let repaint = (): void => {}
  const ctx = {
    snapshot: { rows: [], groups: [], gaps: [], ...snapshot } as Snapshot,
    isPrivate,
    canFindOne: false,
    canReportProblem: false,
    request: async (type: string, body: object) => { asked.push({ type, body }); return await Promise.resolve(replies[type]) },
    repaint: () => { repaint() },
    refresh: () => {},
    say: (words: string | null) => { said.push(words) },
    announce: (words: string) => { announced.push(words) }
  } as unknown as PageContext
  const root = new FakeNode('div')
  repaint = () => { healthView.render(root as unknown as HTMLElement, PLACE as never, ctx) }
  onArmChange(() => { repaint() })
  repaint()
  const cards = () => root.findAll((node) => node.tag === 'li' && node.className.includes('kept-card'))
  const button = (card: FakeNode) => card.findAll((node) => node.tag === 'button')[0]
  return { root, asked, announced, said, cards, button }
}

describe('the card of the records and rows that name no site', () => {
  it('is drawn before the cards of sites, names no site, says the files it holds, and counts as something to look at', () => {
    const { cards, root } = drawn({ keptNoSite: NONE, kept: [SITE] })
    const [first, second] = cards()
    expect(cards()).toHaveLength(2)
    expect(first?.dataset['kept']).toBe('no site')
    expect(first?.className).toContain('kept-no-site')
    expect(first?.texts()).toContain('Records that name no site')
    expect(first?.texts()).toContain(NONE.words)
    expect(second?.dataset['kept']).toBe(SITE.origin)
    expect(root.texts()).not.toContain('Everything is working.')
    expect(needsAttention({ rows: [], groups: [], gaps: [], keptNoSite: NONE })).toBe(true)
    expect(needsAttention({ rows: [], groups: [], gaps: [] })).toBe(false)
  })

  it('is the only card there is when nothing else is kept, and says what the first press does only after it', () => {
    const view = drawn({ keptNoSite: NONE })
    expect(view.cards()).toHaveLength(1)
    expect(view.cards()[0]?.texts()).not.toContain(NONE.confirm)
    expect(view.button(view.cards()[0] as FakeNode)?.textContent).toBe('Set aside, keeping a copy')
    view.button(view.cards()[0] as FakeNode)?.onclick?.()
    expect(view.cards()[0]?.texts()).toContain(NONE.confirm)
    expect(view.button(view.cards()[0] as FakeNode)?.textContent).toBe('Press again to set aside')
    expect(view.asked).toEqual([])
  })

  it('asks for the set-aside of no site on the second press, never by naming an origin, and says what was set aside and where the copies are', async () => {
    const view = drawn({ keptNoSite: NONE }, { setAsideNoSite: { ok: true, records: 2, copy: 'grants.set-aside-5.json', copies: ['grants.set-aside-5.json', 'installed.set-aside-5.json'] } })
    view.button(view.cards()[0] as FakeNode)?.onclick?.()
    view.button(view.cards()[0] as FakeNode)?.onclick?.()
    await vi.waitFor(() => { expect(view.announced).toHaveLength(1) })
    expect(view.asked).toEqual([{ type: 'setAsideNoSite', body: {} }])
    expect(view.announced[0]).toBe('Set aside 2 records that name no site, and took back what the integrations they held were given. Copies of the files that held them are kept as grants.set-aside-5.json and installed.set-aside-5.json in the integrations folder of your profile.')
  })

  it('asks for a site by its origin, as before, beside it', async () => {
    const view = drawn({ keptNoSite: NONE, kept: [SITE] }, { setAsideKept: { ok: true, records: 1, copy: 'grants.set-aside-5.json', copies: ['grants.set-aside-5.json'] } })
    const card = view.cards()[1] as FakeNode
    view.button(card)?.onclick?.()
    view.button(view.cards()[1] as FakeNode)?.onclick?.()
    await vi.waitFor(() => { expect(view.asked).toHaveLength(1) })
    expect(view.asked).toEqual([{ type: 'setAsideKept', body: { origin: SITE.origin } }])
  })

  it('says why nothing was set aside, and not that something was, when main refuses', async () => {
    const view = drawn({ keptNoSite: NONE }, { setAsideNoSite: { ok: false, reason: 'half-set-aside', detail: 'installed.set-aside-5.json' } })
    view.button(view.cards()[0] as FakeNode)?.onclick?.()
    view.button(view.cards()[0] as FakeNode)?.onclick?.()
    await vi.waitFor(() => { expect(view.said.some((words) => words?.includes('installed.set-aside-5.json') === true)).toBe(true) })
    expect(view.announced).toEqual([])
  })

  it('offers no button in a private window, which sets nothing aside', () => {
    const view = drawn({ keptNoSite: NONE }, {}, true)
    expect(view.button(view.cards()[0] as FakeNode)).toBeUndefined()
    expect(view.cards()[0]?.texts()).toContain('Records are set aside in a normal window.')
  })
})
