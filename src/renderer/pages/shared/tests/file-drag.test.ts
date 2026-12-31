import { describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { dragsFile, hasFile, refuseFileDrops } from '../file-drag.js'

function fire (node: FakeNode, type: string, event: Record<string, unknown> = {}): { preventDefault: ReturnType<typeof vi.fn>, stopImmediatePropagation: ReturnType<typeof vi.fn> } {
  const sent = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...event }
  for (const listener of node.listeners.get(type) ?? []) listener(sent)
  return sent
}

describe('hasFile', () => {
  it('is true only for a finished download whose file is still there', () => {
    expect(hasFile({ state: 'completed' })).toBe(true)
    expect(hasFile({ state: 'completed', missing: true })).toBe(false)
    for (const state of ['progressing', 'paused', 'held', 'cancelled', 'interrupted'] as const) expect(hasFile({ state })).toBe(false)
  })
})

describe('dragsFile', () => {
  function row (draggable = true) {
    const el = Object.assign(new FakeNode('li'), { draggable })
    const button = new FakeNode('button')
    const start = vi.fn()
    dragsFile(el as unknown as HTMLElement, { start, except: { contains: (node: unknown) => node === button } })
    return { el, button, start }
  }

  it('asks for the file\'s drag in place of the page\'s own', () => {
    const { el, start } = row()
    fire(el, 'pointerdown', { target: el })
    expect(fire(el, 'dragstart').preventDefault).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('drags nothing from a press on one of the row\'s buttons, and does from the next press beside them', () => {
    const { el, button, start } = row()
    fire(el, 'pointerdown', { target: button })
    expect(fire(el, 'dragstart').preventDefault).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
    fire(el, 'pointerdown', { target: el })
    fire(el, 'dragstart')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('drops the click that ends a drag the system never took over, and no other', () => {
    const { el, button } = row()
    fire(el, 'pointerdown', { target: el })
    expect(fire(el, 'click').stopImmediatePropagation).not.toHaveBeenCalled()
    fire(el, 'pointerdown', { target: el })
    fire(el, 'dragstart')
    expect(fire(el, 'click').stopImmediatePropagation).toHaveBeenCalledTimes(1)
    fire(el, 'pointerdown', { target: el })
    fire(el, 'dragstart')
    fire(el, 'pointerdown', { target: el })
    expect(fire(el, 'click').stopImmediatePropagation).not.toHaveBeenCalled()
    fire(el, 'pointerdown', { target: button })
    fire(el, 'dragstart')
    expect(fire(el, 'click').stopImmediatePropagation).not.toHaveBeenCalled()
  })

  it('leaves a row with no file alone', () => {
    const { el, start } = row(false)
    fire(el, 'pointerdown', { target: el })
    expect(fire(el, 'dragstart').preventDefault).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })
})

describe('refuseFileDrops', () => {
  it('refuses files, and leaves a drag of anything else to the page', () => {
    const page = new FakeNode('document')
    refuseFileDrops(page as unknown as Document)
    const files = { types: ['Files'], dropEffect: 'copy' }
    expect(fire(page, 'dragover', { dataTransfer: files }).preventDefault).toHaveBeenCalledTimes(1)
    expect(files.dropEffect).toBe('none')
    const text = { types: ['text/plain'], dropEffect: 'copy' }
    expect(fire(page, 'dragover', { dataTransfer: text }).preventDefault).not.toHaveBeenCalled()
    expect(text.dropEffect).toBe('copy')
  })
})
