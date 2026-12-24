import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { TabInteraction } from '../../site-settings/tab-interaction.js'
import { ACTIVATION_MS, takeActivation } from '../marks-signal.js'

describe('takeActivation', () => {
  it('is true once for a recent click or key press, and never without one', () => {
    let at = 1_000
    const input = new TabInteraction<WebContents>(() => at)
    let hear: (event: unknown, input: { type: string }) => void = () => {}
    const page = { on: vi.fn((event: string, listener: typeof hear) => { if (event === 'input-event') hear = listener }) } as unknown as WebContents
    input.watch(page)
    expect(takeActivation(page, input, at)).toBe(false)
    hear(null, { type: 'mouseMove' })
    expect(takeActivation(page, input, at)).toBe(false)
    hear(null, { type: 'mouseDown' })
    expect(takeActivation(page, input, at + ACTIVATION_MS)).toBe(true)
    expect(takeActivation(page, input, at)).toBe(false)
    at += 1
    hear(null, { type: 'keyDown' })
    at += ACTIVATION_MS + 1
    expect(takeActivation(page, input, at)).toBe(false)
  })
})
