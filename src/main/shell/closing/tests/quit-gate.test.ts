import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindAskQuestion } from '../../question/ask-question.js'
import type { ShellWindow } from '../../window-registry.js'
import { holdWindowClose, installQuitGate, noteSystemEnding, quitHeld, resetQuitGate, whenPagesAllow } from '../quit-gate.js'
import { FakePage, fakeRecord } from './fake-page.js'

const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
let answers: Array<(label: 'Leave' | 'Stay') => void> = []

beforeEach(() => {
  resetQuitGate()
  answers = []
  bindAskQuestion(async (_target, spec) => await new Promise((resolve) => {
    answers.push((label) => { resolve({ response: spec.buttons.indexOf(label), checkboxChecked: false }) })
  }))
})
afterEach(() => { resetQuitGate() })

function shellWindow (page: FakePage): { shell: ShellWindow, close: ReturnType<typeof vi.fn> } {
  const record = fakeRecord(page)
  const close = vi.fn()
  const shell = { window: { isDestroyed: () => false, isMinimized: () => false, restore: () => {}, focus: () => {}, close }, tabs: { ids: () => ['a'], record: () => record, activateTab: () => {} } }
  return { shell: shell as unknown as ShellWindow, close }
}

const editing = (): FakePage => { const page = new FakePage('objects'); page.press(); return page }

function gate (shells: ShellWindow[]): { quit: ReturnType<typeof vi.fn>, signals: EventEmitter, beforeQuit: () => boolean } {
  const app = new EventEmitter()
  const signals = Object.assign(new EventEmitter(), { platform: 'linux' as NodeJS.Platform })
  const quit = vi.fn()
  installQuitGate({ app: Object.assign(app, { quit }) as never, windows: () => shells, signals: signals as never })
  const beforeQuit = (): boolean => {
    const event = { preventDefault: vi.fn() }
    app.emit('before-quit', event)
    return event.preventDefault.mock.calls.length > 0
  }
  return { quit, signals, beforeQuit }
}

describe('a window closing', () => {
  it('is held while its page is asked, and closed on "Leave"', async () => {
    const { shell, close } = shellWindow(editing())
    const event = { preventDefault: vi.fn() }
    expect(holdWindowClose(event, shell)).toBe(true)
    expect(holdWindowClose(event, shell)).toBe(true)
    await settle()
    expect(answers).toHaveLength(1)
    answers[0]?.('Leave')
    await settle()
    expect(close).toHaveBeenCalledTimes(1)
    expect(holdWindowClose(event, shell)).toBe(false)
  })

  it('stays on "Stay", and is asked again at the next close', async () => {
    const { shell, close } = shellWindow(editing())
    holdWindowClose({ preventDefault: () => {} }, shell)
    await settle()
    answers[0]?.('Stay')
    await settle()
    expect(close).not.toHaveBeenCalled()
    expect(holdWindowClose({ preventDefault: () => {} }, shell)).toBe(true)
  })
})

describe('the browser quitting', () => {
  it('is held for a page with unsaved work and quits again on "Leave"', async () => {
    const { beforeQuit, quit } = gate([shellWindow(editing()).shell])
    expect(beforeQuit()).toBe(true)
    expect(quitHeld()).toBe(true)
    await settle()
    answers[0]?.('Leave')
    await settle()
    expect(quit).toHaveBeenCalledTimes(1)
    expect(beforeQuit()).toBe(false)
    expect(quitHeld()).toBe(false)
  })

  it('is called off by "Stay", and can be asked for again', async () => {
    const { beforeQuit, quit } = gate([shellWindow(editing()).shell])
    beforeQuit()
    await settle()
    answers[0]?.('Stay')
    await settle()
    expect(quit).not.toHaveBeenCalled()
    expect(beforeQuit()).toBe(true)
  })

  it('is not held again once let through, though the person pressed into a page meanwhile', () => {
    const page = new FakePage('objects')
    const { shell } = shellWindow(page)
    const { beforeQuit } = gate([shell])
    expect(beforeQuit()).toBe(false)
    page.press()
    expect(beforeQuit()).toBe(false)
    expect(holdWindowClose({ preventDefault: () => {} }, shell)).toBe(false)
    expect(answers).toHaveLength(0)
  })

  it('is not held when no page has to be asked', () => {
    const { beforeQuit } = gate([shellWindow(new FakePage('objects')).shell])
    expect(beforeQuit()).toBe(false)
  })

  it('never waits for a termination signal or a shutdown', () => {
    const shell = shellWindow(editing()).shell
    const signalled = gate([shell])
    signalled.signals.emit('SIGTERM')
    expect(signalled.quit).toHaveBeenCalledTimes(1)
    expect(signalled.beforeQuit()).toBe(false)
    resetQuitGate()
    const shutdown = gate([shell])
    noteSystemEnding()
    expect(shutdown.beforeQuit()).toBe(false)
    expect(holdWindowClose({ preventDefault: () => {} }, shell)).toBe(false)
  })

  it('runs what waits on it at once when nothing has to be asked, and only after "Leave" otherwise', async () => {
    gate([])
    const at = vi.fn()
    whenPagesAllow(at)
    expect(at).toHaveBeenCalledTimes(1)
    gate([shellWindow(editing()).shell])
    const later = vi.fn()
    whenPagesAllow(later)
    await settle()
    expect(later).not.toHaveBeenCalled()
    answers[0]?.('Leave')
    await settle()
    expect(later).toHaveBeenCalledTimes(1)
  })
})
