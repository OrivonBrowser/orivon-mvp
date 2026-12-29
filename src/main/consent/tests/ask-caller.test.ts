import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { AskOptions } from '../../shell/question/ask-question.js'

// ask-caller.ts reaches the question panel and the navigation hold, which import electron at module scope.
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation: vi.fn() }))

const { askQuestion } = await import('../../shell/question/ask-question.js')
const { askCaller, tabIdOf, watchCaller } = await import('../ask-caller.js')

class Contents extends EventEmitter {
  destroyed = false
  isDestroyed (): boolean { return this.destroyed }
}
const tab = (contents: unknown) => ({ window: () => undefined, stillOn: () => true, contents: () => contents })

describe('watchCaller', () => {
  it('aborts when the tab shows a new page, and when its contents go', () => {
    const navigated = new Contents()
    const left = watchCaller(tab(navigated))
    expect(left.signal.aborted).toBe(false)
    navigated.emit('did-navigate')
    expect(left.signal.aborted).toBe(true)

    const closed = new Contents()
    const gone = watchCaller(tab(closed))
    closed.emit('destroyed')
    expect(gone.signal.aborted).toBe(true)
  })

  it('aborts when a failed load puts an error page in the place of the page, and not for a load that left it there', () => {
    const contents = Object.assign(new Contents(), { getURL: () => 'https://gone.example/' })
    const watch = watchCaller(tab(contents))
    contents.emit('did-fail-provisional-load', {}, -105, '', 'https://elsewhere.example/', true)
    expect(watch.signal.aborted).toBe(false)
    contents.emit('did-fail-provisional-load', {}, -105, '', 'https://gone.example/', true)
    expect(watch.signal.aborted).toBe(true)
    watch.dispose()
    expect(contents.listenerCount('did-fail-provisional-load')).toBe(0)
  })

  it('with the origin the question is about, ends for a new page of another origin and not for a new page of the same', () => {
    const contents = new Contents()
    let now = 'https://pick.eth'
    const caller = { window: () => undefined, stillOn: (origin: string) => origin === now, contents: () => contents }
    const watch = watchCaller(caller, 'https://pick.eth')
    contents.emit('did-navigate')
    expect(watch.signal.aborted).toBe(false)
    now = 'https://other.eth'
    contents.emit('did-navigate')
    expect(watch.signal.aborted).toBe(true)
    watch.dispose()
    expect(contents.listenerCount('did-navigate')).toBe(0)
  })

  it('with the origin, still ends when the contents go', () => {
    const contents = new Contents()
    const watch = watchCaller({ window: () => undefined, stillOn: () => true, contents: () => contents }, 'https://pick.eth')
    contents.emit('destroyed')
    expect(watch.signal.aborted).toBe(true)
  })

  it('is already aborted for contents that were destroyed before the question was asked', () => {
    const contents = new Contents()
    contents.destroyed = true
    expect(watchCaller(tab(contents)).signal.aborted).toBe(true)
  })

  it('stops listening on dispose, so a page that left later aborts nothing', () => {
    const contents = new Contents()
    const left = watchCaller(tab(contents))
    left.dispose()
    expect(contents.listenerCount('did-navigate')).toBe(0)
    expect(contents.listenerCount('destroyed')).toBe(0)
    contents.emit('did-navigate')
    expect(left.signal.aborted).toBe(false)
  })

  it('never ends for a caller with no tab known, or contents that cannot be watched', () => {
    expect(watchCaller(undefined).signal.aborted).toBe(false)
    expect(watchCaller(tab(undefined)).signal.aborted).toBe(false)
    const plain = watchCaller(tab({}))
    expect(plain.signal.aborted).toBe(false)
    expect(() => { plain.dispose() }).not.toThrow()
  })
})

describe('tabIdOf', () => {
  it('is the web contents id of the calling tab, and undefined for a caller that names none', () => {
    expect(tabIdOf(tab({ id: 7 }))).toBe(7)
    expect(tabIdOf(tab({}))).toBeUndefined()
    expect(tabIdOf(tab({ id: '7' }))).toBeUndefined()
    expect(tabIdOf(tab(undefined))).toBeUndefined()
    expect(tabIdOf({ window: () => undefined, stillOn: () => true })).toBeUndefined()
    expect(tabIdOf(undefined)).toBeUndefined()
  })
})

describe('askCaller', () => {
  const page = tab({})

  async function optionsFor (caller: Parameters<typeof askCaller>[0], signal?: AbortSignal, follow?: AskOptions['follow']): Promise<AskOptions | undefined> {
    vi.mocked(askQuestion).mockReset().mockResolvedValue({ response: 1, checkboxChecked: false })
    await askCaller(caller, { kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1 }, signal, follow)
    return vi.mocked(askQuestion).mock.calls[0]?.[2]
  }

  it('ends the question when the tab commits another page, for a caller that does not withdraw it itself', async () => {
    expect((await optionsFor(page))?.endOnNavigation).toBe(true)
  })

  it('leaves it to a caller that withdraws it itself, whose page may not have committed yet', async () => {
    expect((await optionsFor({ ...page, signal: new AbortController().signal }))?.endOnNavigation).toBeUndefined()
    expect((await optionsFor({ ...page, unheld: true }))?.endOnNavigation).toBeUndefined()
  })

  it('still ends it on another page when the asker gives a signal or a way to change the question', async () => {
    const { signal } = new AbortController()
    const follow = (): (() => void) => () => {}
    expect(await optionsFor(page, signal, follow)).toEqual({ endOnNavigation: true, signal, follow })
  })
})
