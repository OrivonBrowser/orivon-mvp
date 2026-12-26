import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from './fake-dom.js'
import type { FakeElement } from './fake-dom.js'

const A = 'a'.repeat(32)

afterEach(() => { vi.unstubAllGlobals() })

/** A list showing one action on tab 7, drawn. */
async function shown (values: object, attributes: Record<string, string> = {}): Promise<{
  p: ReturnType<typeof page>
  button: FakeElement
  badge: () => FakeElement | undefined
  redraw: (next: object) => Promise<void>
}> {
  const p = page()
  const list = p.list(attributes)
  const state = (next: object): object => ({ activeTabId: 7, actions: [{ id: A, letter: 'U', tabs: {}, ...next }] })
  await p.answer(state(values))
  p.draw()
  const button = p.buttons(list)[0]!
  return {
    p,
    button,
    badge: () => button.children.find((child) => child.className === 'badge'),
    redraw: async (next) => {
      p.change()
      await p.answer(state(next))
      p.draw()
    }
  }
}

describe('the values a button shows', () => {
  it("are the tab's own badge and title over the general ones", async () => {
    const { button, badge } = await shown({ text: '', title: 'every tab', tabs: { 7: { text: '3', title: 'this tab' } } })
    expect([button.title, badge()?.textContent]).toEqual(['this tab', '3'])
  })

  it('are the general ones where the tab has none, or an undefined one, and on a tab with nothing of its own', async () => {
    for (const tabs of [{ 7: { text: undefined, title: undefined } }, {}, { 8: { text: '1' } }]) {
      const { button, badge } = await shown({ text: '9', title: 'every tab', tabs })
      expect([button.title, badge()?.textContent]).toEqual(['every tab', '9'])
      vi.unstubAllGlobals()
    }
  })

  it('have no badge on a tab that cleared its own', async () => {
    const { badge } = await shown({ text: '9', title: 't', tabs: { 7: { text: '' } } })
    expect(badge()).toBeUndefined()
  })

  it("are the general ones alone when there is no tab, whatever the tabs hold", async () => {
    const p = page()
    const list = p.list()
    await p.answer({ actions: [{ id: A, letter: 'U', title: 'all', tabs: { '-1': { title: 'no' } } }] })
    p.draw()
    expect(p.buttons(list)[0]!.title).toBe('all')
  })

  it('give the button its tooltip and name, "" and the letter with no title', async () => {
    const { button, redraw } = await shown({ title: 'Blocker', text: '5' })
    expect([button.title, button.getAttribute('aria-label')]).toEqual(['Blocker', 'Blocker'])
    await redraw({})
    expect([button.title, button.getAttribute('aria-label')]).toEqual(['', 'U'])
  })
})

describe('the badge', () => {
  it('is one child, made once, updated after, and removed with its text', async () => {
    const { button, badge, redraw } = await shown({ text: '1' })
    const first = badge()!
    expect([first.getAttribute('part'), first.style.color, first.style.backgroundColor]).toEqual(['badge', '#fff', ''])
    await redraw({ text: 'a long badge text' })
    expect(badge()).toBe(first)
    expect(first.textContent).toBe('a long badge text')
    expect(button.children).toHaveLength(1)
    await redraw({ text: '' })
    expect(button.children).toHaveLength(0)
  })

  it("takes the extension's colour, as CSS writes it or as four numbers, and drops it when it is unset", async () => {
    const { badge, redraw } = await shown({ text: '1', color: '#c00' })
    expect(badge()!.style.backgroundColor).toBe('#c00')
    await redraw({ text: '1', color: [0, 128, 0, 255] })
    expect(badge()!.style.backgroundColor).toBe('rgba(0, 128, 0, 1)')
    await redraw({ text: '1' })
    expect(badge()!.style.backgroundColor).toBe('')
    await redraw({ text: '1', color: '#333', tabs: { 7: { color: '#444' } } })
    expect(badge()!.style.backgroundColor).toBe('#444')
  })

  it('has white text, and black on a colour too light for white', async () => {
    const { p, badge, redraw } = await shown({ text: '1', color: 'rgb(255, 0, 0)' })
    expect(badge()!.style.color).toBe('#fff')
    p.colours.set('yellow', 'rgb(255, 255, 0)')
    await redraw({ text: '1', color: 'yellow' })
    expect(badge()!.style.color).toBe('#000')
  })
})

describe('the icon', () => {
  it('is addressed by extension, size, tab, session and the time of its last change', async () => {
    const { p } = await shown({}, { partition: 'persist:work' })
    expect(p.images.at(-1)!.src).toBe(`crx://extension-icon/${A}/18/2?tabId=7&partition=persist%3Awork`)
    vi.unstubAllGlobals()
    const changed = await shown({ iconModified: 5, tabs: { 7: { iconModified: 9 } } })
    expect(changed.p.images.at(-1)!.src).toBe(`crx://extension-icon/${A}/18/2?tabId=7&partition=_self&t=9`)
  })

  it('is set once loaded, and a failed one leaves the letter tile alone', async () => {
    const { p, button, redraw } = await shown({ title: 'Blocker' })
    expect(button.style.backgroundImage).toBe('')
    p.images.at(-1)!.onload!()
    expect(button.style.backgroundImage).toContain('crx://')
    await redraw({ title: 'Blocker', iconModified: 2 })
    p.images.at(-1)!.onerror!()
    expect([button.style.backgroundImage, button.classList.contains('no-icon'), button.getAttribute('data-letter')]).toEqual(['', true, 'U'])
    await redraw({ iconModified: 3 })
    p.images.at(-1)!.onload!()
    expect([button.classList.contains('no-icon'), button.getAttribute('data-letter'), button.classList.contains('action')]).toEqual([false, null, true])
  })

  it("uses the title's first character when there is no letter, and none when there is neither", async () => {
    const named = await shown({ letter: '', title: 'zap' })
    named.p.images.at(-1)!.onerror!()
    expect(named.button.getAttribute('data-letter')).toBe('z')
    vi.unstubAllGlobals()
    const unnamed = await shown({ letter: '' })
    unnamed.p.images.at(-1)!.onerror!()
    expect([unnamed.button.classList.contains('no-icon'), unnamed.button.getAttribute('data-letter')]).toEqual([true, null])
  })

  it('ignores a load that a newer redraw overtook, or that ends after the button left', async () => {
    const { p, button, redraw } = await shown({})
    const old = p.images.at(-1)!
    await redraw({ iconModified: 2 })
    old.onload!()
    expect(button.style.backgroundImage).toBe('')
    button.remove()
    p.images.at(-1)!.onload!()
    expect(button.style.backgroundImage).toBe('')
  })
})

describe('redraws', () => {
  it('wait for one animation frame per button, and every state redraws', async () => {
    const { p, redraw } = await shown({})
    p.change()
    await p.answer({ actions: [{ id: A, letter: 'U', tabs: {} }] })
    p.change()
    await p.answer({ actions: [{ id: A, letter: 'U', title: 'last', tabs: {} }] })
    expect(p.frames.size).toBe(1)
    p.draw()
    const before = p.images.length
    await redraw({})
    expect(p.images).toHaveLength(before + 1)
  })

  it('are cancelled when the button leaves', async () => {
    const { p } = await shown({})
    p.change()
    await p.answer({ actions: [{ id: A, letter: 'U', tabs: {} }] })
    p.change()
    await p.answer({ actions: [] })
    expect(p.frames.size).toBe(0)
  })
})

describe("the icon's size", () => {
  const asked = (p: ReturnType<typeof page>): string => p.images.at(-1)!.src.split('/')[4]!

  it('is the drawn side times the scale of the screen, rounded up', async () => {
    for (const [ratio, size] of [[1, '18'], [1.25, '23'], [1.5, '27'], [2, '36']] as const) {
      const p = page()
      p.rescale(ratio)
      p.list()
      await p.answer({ activeTabId: 7, actions: [{ id: A, letter: 'U', tabs: {} }] })
      p.draw()
      expect(asked(p)).toBe(size)
      vi.unstubAllGlobals()
    }
  })

  it('is asked again each time the scale changes', async () => {
    const { p } = await shown({})
    for (const [ratio, size] of [[2, '36'], [1, '18']] as const) {
      p.rescale(ratio)
      p.draw()
      expect(asked(p)).toBe(size)
    }
  })
})
