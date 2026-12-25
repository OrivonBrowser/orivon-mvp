import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../broker-contracts.js'
import type { FailableFileHandle } from '../../handles/handle-contracts.js'
import { dispatchFs } from '../dispatch/fs.js'
import { createPortRegistry } from '../relay/port-registry.js'
import { createPickerPresses, PICK_PRESS_MS, type PressedPage } from '../picker-press.js'

function setup (assisted = false): { page: EventEmitter, spend: () => boolean, wait: (ms: number) => void } {
  let time = 1_000
  const presses = createPickerPresses(() => time, () => assisted)
  const page = new EventEmitter()
  presses.watch(page as unknown as PressedPage)
  return { page, spend: () => presses.spend(page), wait: (ms) => { time += ms } }
}

describe('the press a file picker needs', () => {
  it('is refused to a page nobody pressed', () => {
    const { page, spend } = setup()
    page.emit('input-event', {}, { type: 'mouseMove' })
    expect(spend()).toBe(false)
  })

  it.each(['input-event', 'before-mouse-event', 'before-input-event'])('is given by a press seen as %s, once', (name) => {
    const { page, spend } = setup()
    page.emit(name, {}, { type: name === 'before-input-event' ? 'keyDown' : 'mouseDown' })
    expect(spend()).toBe(true)
    expect(spend()).toBe(false)
  })

  it('does not outlast a moment, or the document it was made on', () => {
    const old = setup()
    old.page.emit('input-event', {}, { type: 'mouseDown' })
    old.wait(PICK_PRESS_MS + 1)
    expect(old.spend()).toBe(false)

    const left = setup()
    left.page.emit('input-event', {}, { type: 'mouseDown' })
    left.page.emit('did-frame-navigate', {}, 'https://a.example/', 200, 'OK', true)
    expect(left.spend()).toBe(false)
  })

  it('is not asked for while assistive technology is on', () => {
    expect(setup(true).spend()).toBe(true)
  })
})

describe('fs.userSelected without a press', () => {
  it('is refused before the broker is asked', async () => {
    const userSelected = vi.fn()
    const transport = { registry: createPortRegistry<FailableFileHandle>(), spendPress: () => false }
    await expect(dispatchFs({ fs: { userSelected } } as unknown as Broker, 'https://a.example', 'fs.userSelected', {}, transport))
      .rejects.toMatchObject({ code: 'denied' })
    expect(userSelected).not.toHaveBeenCalled()
  })
})
