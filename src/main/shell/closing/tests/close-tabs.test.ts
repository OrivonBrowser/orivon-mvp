import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bindAskQuestion } from '../../question/ask-question.js'
import type { TabRecord } from '../../tab-types.js'
import type { TabManager } from '../../tabs.js'
import { closeAsking } from '../close-tabs.js'
import { FakePage, fakeRecord } from './fake-page.js'

const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

/** What each question was answered with, in order; an unanswered one waits. */
let questions: Array<{ page: unknown, answer: (label: 'Leave' | 'Stay') => void }> = []

beforeEach(() => {
  questions = []
  bindAskQuestion(async (target, spec) => await new Promise((resolve) => {
    questions.push({ page: target.contents, answer: (label) => { resolve({ response: spec.buttons.indexOf(label), checkboxChecked: false }) } })
  }))
})

function strip (pages: Record<string, FakePage>): { tabs: TabManager, open: Map<string, TabRecord>, activated: string[] } {
  const open = new Map(Object.entries(pages).map(([id, page]) => [id, fakeRecord(page)]))
  const activated: string[] = []
  const tabs = { record: (id: string) => open.get(id), discardTab: (id: string) => { open.delete(id) }, activateTab: (id: string) => { activated.push(id) } }
  return { tabs: tabs as unknown as TabManager, open, activated }
}

const touched = (answer: 'free' | 'objects'): FakePage => { const page = new FakePage(answer); page.press(); return page }

describe('closing tabs', () => {
  it('closes an untouched tab at once, without asking its page', () => {
    const page = new FakePage('objects')
    const { tabs, open } = strip({ a: page })
    expect(closeAsking(tabs, ['a'])).toBeUndefined()
    expect(open.size).toBe(0)
    expect(page.close).not.toHaveBeenCalled()
  })

  it('closes the ones that do not object and asks each objector in turn, in front', async () => {
    const { tabs, open, activated } = strip({ a: touched('objects'), b: touched('free'), c: touched('objects') })
    const done = closeAsking(tabs, ['a', 'b', 'c'])
    await settle()
    expect([...open.keys()]).toEqual(['a', 'c'])
    expect(questions).toHaveLength(1)
    expect(activated).toEqual(['a'])
    questions[0]?.answer('Stay')
    await settle()
    expect(activated).toEqual(['a', 'c'])
    questions[1]?.answer('Leave')
    await done
    expect([...open.keys()]).toEqual(['a'])
  })

  it('stacks no second question for a second press, and asks again after "Stay"', async () => {
    const { tabs, open } = strip({ a: touched('objects') })
    const done = closeAsking(tabs, ['a'])
    await settle()
    expect(closeAsking(tabs, ['a'])).toBeUndefined()
    await settle()
    expect(questions).toHaveLength(1)
    questions[0]?.answer('Stay')
    await done
    expect(open.has('a')).toBe(true)
    const again = closeAsking(tabs, ['a'])
    await settle()
    questions[1]?.answer('Leave')
    await again
    expect(open.has('a')).toBe(false)
  })

  it('leaves alone a tab another window took while its page was asked', async () => {
    const { tabs, open } = strip({ a: touched('free') })
    const discard = vi.spyOn(tabs, 'discardTab')
    const done = closeAsking(tabs, ['a'])
    open.delete('a')
    await done
    expect(discard).not.toHaveBeenCalled()
  })
})
