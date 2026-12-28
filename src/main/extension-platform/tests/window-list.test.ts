// Which window of a session is current, and which changes of focus are told.
import { describe, expect, it, vi } from 'vitest'
import { contentsById, FakeTab, FakeWindow } from './fakes.js'

vi.mock('electron', () => ({ webContents: { fromId: (id: number) => contentsById.get(id) } }))

const { createTabRecord } = await import('../tab-record.js')

const session = {}

function setup () {
  const record = createTabRecord(session as never, {})
  const told: unknown[] = []
  record.on('window-focused', (window) => { told.push(window) })
  const add = (window: any = new FakeWindow()): { tab: any, window: any } => {
    const tab = new FakeTab(session) as any
    record.add(tab, window)
    return { tab, window }
  }
  return { record, told, add }
}

describe('the current window', () => {
  it('stays the last focused one while it is open, though it holds no tab: there is none then', () => {
    const { record, add } = setup()
    add()
    const b = add()
    b.window.emit('focus')
    record.remove(b.tab)
    expect(record.currentWindow()).toBeUndefined()
    add(b.window)
    expect(record.currentWindow()).toBe(b.window)
  })

  it('gives way to the one used before only once the last focused one has closed', () => {
    const { record, add } = setup()
    const a = add()
    const b = add()
    b.window.emit('focus')
    record.remove(b.tab)
    b.window.destroy()
    expect(record.currentWindow()).toBe(a.window)
  })

  it('is a window that already has the focus when its first tab is recorded', () => {
    const { record, told, add } = setup()
    add()
    const b = new FakeWindow()
    b.focused = true
    add(b)
    expect(record.currentWindow()).toBe(b)
    expect(told).toEqual([b])
  })

  it('is a window that regained its first tab while it has the focus', () => {
    const { record, add } = setup()
    add()
    const b = add()
    record.remove(b.tab)
    b.window.focused = true
    add(b.window)
    expect(record.currentWindow()).toBe(b.window)
  })
})

describe('telling of a change of focus', () => {
  it('tells of a known window that holds no tab at that moment', () => {
    const { record, told, add } = setup()
    const a = add()
    const b = add()
    record.remove(b.tab)
    b.window.emit('focus')
    expect(told).toEqual([b.window])
    expect(record.currentWindow()).toBeUndefined()
    a.window.emit('focus')
    expect(told).toEqual([b.window, a.window])
  })

  it('leaves only the first window ever recorded without the event', () => {
    const { told, add } = setup()
    const a = add()
    a.window.emit('focus')
    expect(told).toEqual([])
    a.window.destroy()
    const b = add()
    b.window.emit('focus')
    expect(told).toEqual([b.window])
  })

  it('says nothing of a first window that has the focus already', () => {
    const { told, add } = setup()
    const a = new FakeWindow()
    a.focused = true
    add(a)
    expect(told).toEqual([])
  })
})
