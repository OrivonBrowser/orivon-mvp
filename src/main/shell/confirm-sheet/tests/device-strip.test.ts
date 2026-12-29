import { describe, expect, it, vi } from 'vitest'
import { GUARD_MS } from '../../question/question-spec.js'
import { cleanDeviceChoice, createDeviceStrips } from '../device-strip.js'

const SPEC = { name: 'Fixture Ledger', items: [{ id: '0', title: 'Nano X', sub: 'USB 2c97:4011' }, { id: '1', title: 'Nano S', sub: 'USB 2c97:1011' }] }

function setup () {
  let at = 1_000
  const send = vi.fn()
  const rearm = vi.fn()
  const cover = { up: true }
  const strips = createDeviceStrips({ now: () => at, send, rearm, ready: () => cover.up })
  return { strips, send, rearm, cover, wait: (ms: number) => { at += ms } }
}

describe('the strip above a panel', () => {
  it('opens once, tells the page and starts Confirm\'s guard over', async () => {
    const { strips, send, rearm } = setup()
    const answer = strips.open('sheet-1', SPEC)
    expect(send).toHaveBeenCalledWith({ type: 'strip', id: 'sheet-1', name: 'Fixture Ledger', items: SPEC.items })
    expect(rearm).toHaveBeenCalledTimes(1)
    expect(strips.isOpen()).toBe(true)
    expect(await strips.open('sheet-1', SPEC)).toBeNull()
    strips.end()
    expect(await answer).toBeNull()
  })

  it('starts the strip\'s own guard over when the window or panel moves', async () => {
    const { strips, wait } = setup()
    const answer = strips.open('sheet-1', SPEC)
    strips.request({ type: 'strip-drawn', id: 'sheet-1' })
    wait(GUARD_MS + 10)
    strips.rearm()
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(strips.isOpen()).toBe(true)
    wait(GUARD_MS + 10)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(await answer).toBe('0')
  })

  it('answers nothing before the wash behind the sheet has drawn', async () => {
    const { strips, cover, wait } = setup()
    const answer = strips.open('sheet-1', SPEC)
    strips.request({ type: 'strip-drawn', id: 'sheet-1' })
    wait(GUARD_MS + 10)
    cover.up = false
    expect(strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })).toBe(true)
    expect(strips.isOpen()).toBe(true)
    cover.up = true
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(await answer).toBe('0')
  })

  it('does not open with no device to connect', async () => {
    const { strips, send } = setup()
    expect(await strips.open('sheet-1', { name: 'x', items: [] })).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('ignores a press before the page reported it drawn, and one inside the guard of that report', async () => {
    const { strips, wait } = setup()
    const answer = strips.open('sheet-1', SPEC)
    expect(strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })).toBe(true)
    expect(strips.isOpen()).toBe(true)
    strips.request({ type: 'strip-drawn', id: 'sheet-1' })
    wait(GUARD_MS - 50)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(strips.isOpen()).toBe(true)
    // The press inside the guard started it over.
    wait(100)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(strips.isOpen()).toBe(true)
    wait(GUARD_MS)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(await answer).toBe('0')
    expect(strips.isOpen()).toBe(false)
  })

  it('holds Connect until the keyboard has been quiet for the guard, and answers Cancel with null once guarded', async () => {
    const { strips, wait } = setup()
    const answer = strips.open('sheet-1', SPEC)
    strips.request({ type: 'strip-drawn', id: 'sheet-1' })
    wait(GUARD_MS + 10)
    strips.key({ key: 'a', type: 'keyDown', isAutoRepeat: false } as never)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '0' })
    expect(strips.isOpen()).toBe(true)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'cancel' })
    expect(await answer).toBeNull()
  })

  it('answers only with a row the strip listed, and only to the sheet it was opened for', async () => {
    const { strips, wait } = setup()
    const answer = strips.open('sheet-1', SPEC)
    strips.request({ type: 'strip-drawn', id: 'sheet-1' })
    wait(GUARD_MS + 10)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '9' })
    strips.request({ type: 'strip-pick', id: 'other', button: 'connect', choice: '0' })
    expect(strips.isOpen()).toBe(true)
    strips.request({ type: 'strip-pick', id: 'sheet-1', button: 'connect', choice: '1' })
    expect(await answer).toBe('1')
  })

  it('tells the page and starts Confirm\'s guard over when it closes', async () => {
    const { strips, send, rearm } = setup()
    const answer = strips.open('sheet-1', SPEC)
    strips.end()
    await answer
    expect(send).toHaveBeenLastCalledWith({ type: 'strip-end', id: 'sheet-1' })
    expect(rearm).toHaveBeenCalledTimes(2)
  })

  it('recognises only its own commands, and nothing that carries more than they name', () => {
    const { strips } = setup()
    expect(strips.request({ type: 'press', id: 'a', button: 'confirm' })).toBe(false)
    expect(strips.request({ type: 'strip-pick', id: 'a', button: 'connect' })).toBe(false)
    expect(strips.request({ type: 'strip-pick', id: 'a', button: 'cancel', choice: '0' })).toBe(false)
    expect(strips.request({ type: 'strip-drawn', id: 'a', extra: 1 })).toBe(false)
    expect(strips.request(null)).toBe(false)
  })
})

describe('cleanDeviceChoice', () => {
  it('cleans what a device\'s firmware wrote, caps the list and keeps the row ids', () => {
    const cleaned = cleanDeviceChoice({ name: 'Ledg‮er', items: Array.from({ length: 9 }, (_v, index) => ({ id: String(index), title: `Nano\n${'x'.repeat(200)}`, sub: 'USB' })) })
    expect(cleaned.name).toBe('Ledg\\u{202e}er')
    expect(cleaned.items).toHaveLength(5)
    expect(cleaned.items[0]?.title.length).toBeLessThanOrEqual(60)
    expect(cleaned.items[0]?.title).not.toContain('\n')
  })
})
