import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REST_MS, popupButton } from '../chrome/popup-button.js'

function mount (name: () => 'tunnels' | 'web3' = () => 'tunnels'): { fire: (type: string, event?: unknown) => void, press: ReturnType<typeof vi.fn>, prewarm: ReturnType<typeof vi.fn> } {
  const listeners = new Map<string, (event: unknown) => void>()
  const press = vi.fn()
  const prewarm = vi.fn()
  popupButton({ addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.set(type, listener) } } as unknown as HTMLElement, { press, prewarm }, name)
  return { fire: (type, event = { button: 0 }) => { listeners.get(type)?.(event) }, press, prewarm }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('popupButton', () => {
  it('has the popup built once the pointer has rested on the button, before any press', () => {
    const { fire, press, prewarm } = mount()
    fire('pointerenter')
    expect(prewarm).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REST_MS)
    expect(prewarm).toHaveBeenCalledWith('tunnels')
    expect(press).not.toHaveBeenCalled()
  })

  it('builds nothing for a pointer that only crosses the button', () => {
    const { fire, prewarm } = mount()
    fire('pointerenter')
    vi.advanceTimersByTime(REST_MS - 1)
    fire('pointerleave')
    vi.advanceTimersByTime(1000)
    expect(prewarm).not.toHaveBeenCalled()
  })

  it('has it built by the keyboard reaching the button, and by a press no rest came before', () => {
    const { fire, press, prewarm } = mount()
    fire('focus')
    expect(prewarm).toHaveBeenCalledTimes(1)
    fire('pointerdown')
    expect(press).toHaveBeenCalledWith('tunnels')
    expect(prewarm).toHaveBeenCalledTimes(2)
  })

  it('says nothing for another mouse button, and asks which popup it is each time', () => {
    let name: 'tunnels' | 'web3' = 'tunnels'
    const { fire, press, prewarm } = mount(() => name)
    fire('pointerdown', { button: 2 })
    expect(press).not.toHaveBeenCalled()
    expect(prewarm).not.toHaveBeenCalled()
    name = 'web3'
    fire('pointerdown')
    expect(press).toHaveBeenCalledWith('web3')
  })
})
