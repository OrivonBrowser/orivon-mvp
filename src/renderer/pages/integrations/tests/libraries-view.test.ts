import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { disarm, onArmChange } from '../views/two-press.js'
import { librariesView } from '../views/libraries.js'
import { UNUSABLE_WORDS } from '../library-words.js'
import type { LibrariesStatus, LibraryRow } from '../library-words.js'
import type { Place } from '../router.js'
import type { PageContext, Snapshot, TypeInfo } from '../types.js'

// A page without a browser: the elements are plain objects that keep their text, their children and their handlers, which is all the view is read by.
class FakeNode {
  children: Array<FakeNode | string> = []
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  className = ''
  textContent = ''
  title = ''
  onclick: (() => void) | undefined
  constructor (readonly tag: string) {}
  append (...nodes: Array<FakeNode | string>): void { this.children.push(...nodes) }
  replaceChildren (...nodes: Array<FakeNode | string>): void { this.children = nodes }
  setAttribute (name: string, value: string): void { this.attributes[name] = value }
  addEventListener (): void {}
  /** Every piece of text under the node, in order. */
  texts (): string[] {
    return [...this.textContent === '' ? [] : [this.textContent], ...this.children.flatMap((child) => typeof child === 'string' ? [child] : child.texts())]
  }

  find (match: (node: FakeNode) => boolean): FakeNode | undefined {
    if (match(this)) return this
    for (const child of this.children) {
      const found = typeof child === 'string' ? undefined : child.find(match)
      if (found !== undefined) return found
    }
    return undefined
  }
}

beforeEach(() => {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag), createTextNode: (text: string) => text })
})
afterEach(() => {
  disarm()
  vi.unstubAllGlobals()
})

const SNAPSHOT = { rows: [], groups: [], gaps: [] } as Snapshot
const INFO = { type: 'library', label: 'Libraries', blurb: 'Shared code.' } as unknown as TypeInfo
const ROW: LibraryRow = { name: 'sqlite3', version: '3.46.0', sha256: 'ab'.repeat(32), bytes: 1_200_000, sites: 2 }
const PLACE = { view: 'type', type: 'library' } as Place
const OPEN: LibrariesStatus = { blocked: false, full: null, unlisted: { count: 0, bytes: 0 } }

/** Draws the Libraries view against an answer of main, and gives back what it drew and what it asked main for. */
async function drawn (answer: unknown, removal: unknown = { ok: true }): Promise<{ page: FakeNode, asked: Array<{ type: string, body?: object }>, announced: string[], press: (match: (node: FakeNode) => boolean) => void, again: () => Promise<FakeNode> }> {
  const asked: Array<{ type: string, body?: object }> = []
  const announced: string[] = []
  let repaint = (): void => {}
  const ctx = {
    snapshot: SNAPSHOT,
    isPrivate: false,
    request: async (type: string, body?: object) => { asked.push({ type, ...body === undefined ? {} : { body } }); return await Promise.resolve(type === 'libraries' ? answer : removal) },
    repaint: () => { repaint() },
    refresh: () => {},
    say: () => {},
    announce: (words: string) => { announced.push(words) }
  } as unknown as PageContext
  const view = librariesView()
  const root = new FakeNode('div')
  repaint = () => { view.render(root as unknown as HTMLElement, INFO, ctx, PLACE) }
  onArmChange(() => { repaint() })
  view.render(root as unknown as HTMLElement, INFO, ctx, PLACE)
  await vi.waitFor(() => { expect(root.find((node) => node.className.includes('empty-state') || node.tag === 'ul')).toBeDefined() })
  return {
    page: root,
    asked,
    announced,
    press: (match) => { root.find(match)?.onclick?.() },
    again: async () => { await Promise.resolve(); return root }
  }
}

const buttonWith = (words: RegExp) => (node: FakeNode): boolean => node.tag === 'button' && words.test(node.textContent)

describe('a copy that cannot be used', () => {
  it('is marked in words on its own row, so that the person can tell which copy is wrong, and no other row is', async () => {
    const wrong: LibraryRow = { ...ROW, name: 'hasher', sha256: 'cd'.repeat(32), unusable: true }
    const { page } = await drawn({ ok: true, libraries: [ROW, wrong], status: OPEN })
    const rowOf = (name: string) => page.find((node) => node.tag === 'li' && node.texts().includes(name))
    expect(rowOf('hasher 3.46.0')?.texts()).toContain(UNUSABLE_WORDS)
    expect(rowOf('sqlite3 3.46.0')?.texts()).not.toContain(UNUSABLE_WORDS)
    expect(rowOf('hasher 3.46.0')?.find(buttonWith(/^Remove$/))).toBeDefined()
  })
})

describe('the Libraries list as main answers it', () => {
  it('lists the copies main sends, and says nothing is here only when nothing is listed and nothing lies in the folder', async () => {
    const listed = await drawn({ ok: true, libraries: [ROW], status: OPEN })
    expect(listed.page.texts()).toContain('sqlite3 3.46.0')
    expect(listed.page.texts().join(' ')).not.toContain('Nothing here yet')
    const empty = await drawn({ ok: true, libraries: [], status: OPEN })
    expect(empty.page.texts()).toContain('Nothing here yet')
  })

  it('reads the status main sends: a list that cannot be read, or is full, is said in place of "Nothing here yet"', async () => {
    const blocked = await drawn({ ok: true, libraries: [], status: { ...OPEN, blocked: true, unlisted: { count: 3, bytes: 3000 } } })
    expect(blocked.page.texts()).toContain('The list of libraries cannot be read')
    expect(blocked.page.texts().join(' ')).not.toContain('Nothing here yet')
    expect(blocked.page.find(buttonWith(/Remove/))).toBeUndefined()
    const full = await drawn({ ok: true, libraries: [ROW], status: { ...OPEN, full: 'size' } })
    expect(full.page.texts()).toContain('The list of libraries is full')
    expect(full.page.texts()).toContain('sqlite3 3.46.0')
  })

  it('shows the copies in the folder that the list does not show, with their count and size, and never "Nothing here yet" while they lie there', async () => {
    const page = await drawn({ ok: true, libraries: [], status: { ...OPEN, unlisted: { count: 3, bytes: 2_500_000 } } })
    const words = page.page.texts().join(' ')
    expect(words).toContain('3 copies are in the folder and not in the list')
    expect(words).toContain('They take 2.5 MB')
    expect(words).not.toContain('Nothing here yet')
    expect(page.page.find(buttonWith(/^Remove all 3$/))).toBeDefined()
  })

  it('removes the unlisted copies only at the second press, and asks main for exactly that', async () => {
    const page = await drawn({ ok: true, libraries: [ROW], status: { ...OPEN, unlisted: { count: 2, bytes: 5000 } } })
    page.press(buttonWith(/^Remove all 2$/))
    expect(page.asked.filter((each) => each.type === 'removeUnlistedLibraries')).toEqual([])
    const armed = (await page.again()).find(buttonWith(/^Press again to remove 2$/))
    expect(armed).toBeDefined()
    armed?.onclick?.()
    await vi.waitFor(() => { expect(page.asked.filter((each) => each.type === 'removeUnlistedLibraries')).toEqual([{ type: 'removeUnlistedLibraries', body: {} }]) })
  })

  it('says what the removal did, once the second press is answered, or why it did not, and says it for a screen reader too', async () => {
    const pressTwice = async (removal: unknown): Promise<{ page: FakeNode, announced: string[] }> => {
      const page = await drawn({ ok: true, libraries: [ROW], status: { ...OPEN, unlisted: { count: 3, bytes: 5000 } } }, removal)
      page.press(buttonWith(/^Remove all 3$/))
      ;(await page.again()).find(buttonWith(/^Press again to remove 3$/))?.onclick?.()
      await vi.waitFor(() => { expect(page.announced.length).toBe(1) })
      return { page: page.page, announced: page.announced }
    }
    const done = await pressTwice({ ok: true, removed: 3, failed: 0 })
    expect(done.announced).toEqual(['Removed 3 copies that the list did not show.'])
    expect(done.page.texts()).toContain('Removed 3 copies that the list did not show.')
    expect((await pressTwice({ ok: true, removed: 2, failed: 1 })).announced[0]).toContain('1 could not be removed')
    expect((await pressTwice({ ok: false, reason: 'wrong-state' })).announced).toEqual(['The list of libraries cannot be read, so nothing was removed.'])
    expect((await pressTwice({ ok: false, reason: 'not-saved' })).announced).toEqual(['Nothing was removed: the list could not be saved without these copies.'])
  })

  it('says the removal once to a screen reader: the line on the page is for the eyes and is no live region', async () => {
    const page = await drawn({ ok: true, libraries: [ROW], status: { ...OPEN, unlisted: { count: 3, bytes: 5000 } } }, { ok: true, removed: 3, failed: 0 })
    page.press(buttonWith(/^Remove all 3$/))
    ;(await page.again()).find(buttonWith(/^Press again to remove 3$/))?.onclick?.()
    await vi.waitFor(() => { expect(page.page.texts()).toContain('Removed 3 copies that the list did not show.') })
    const line = page.page.find((node) => node.textContent === 'Removed 3 copies that the list did not show.')
    expect(line).toBeDefined()
    expect((line as unknown as { role?: string }).role).toBeUndefined()
    expect(page.announced).toEqual(['Removed 3 copies that the list did not show.'])
  })

  it('clears what the last removal said at the next action on the list, a first press of a Remove included', async () => {
    const page = await drawn({ ok: true, libraries: [ROW], status: { ...OPEN, unlisted: { count: 3, bytes: 5000 } } }, { ok: true, removed: 3, failed: 0 })
    page.press(buttonWith(/^Remove all 3$/))
    ;(await page.again()).find(buttonWith(/^Press again to remove 3$/))?.onclick?.()
    await vi.waitFor(() => { expect(page.page.texts()).toContain('Removed 3 copies that the list did not show.') })
    page.press(buttonWith(/^Remove$/))
    expect(page.page.texts()).not.toContain('Removed 3 copies that the list did not show.')
    expect(page.page.find(buttonWith(/^Press again: a kept site keeps its file$/))).toBeDefined()
  })

  it('offers no removal of the unlisted copies in a private window', async () => {
    const asked: string[] = []
    const ctx = { snapshot: SNAPSHOT, isPrivate: true, request: async (type: string) => { asked.push(type); return await Promise.resolve({ ok: true, libraries: [], status: { ...OPEN, unlisted: { count: 1, bytes: 10 } } }) }, repaint: () => {}, refresh: () => {}, say: () => {} } as unknown as PageContext
    const view = librariesView()
    const root = new FakeNode('div')
    view.render(root as unknown as HTMLElement, INFO, ctx, PLACE)
    await vi.waitFor(() => { expect(asked).toEqual(['libraries']) })
    await Promise.resolve()
    await Promise.resolve()
    view.render(root as unknown as HTMLElement, INFO, ctx, PLACE)
    expect(root.texts()).toContain('One copy is in the folder and not in the list')
    expect(root.find((node) => node.tag === 'button')).toBeUndefined()
  })
})
