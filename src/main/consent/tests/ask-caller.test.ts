import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

// ask-caller.ts reaches the question panel and the navigation hold, which import electron at module scope.
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation: vi.fn() }))

const { watchCaller } = await import('../ask-caller.js')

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
