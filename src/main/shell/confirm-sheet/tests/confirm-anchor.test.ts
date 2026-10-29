import { describe, expect, it, vi } from 'vitest'
import { ANCHOR_URL, askConfirmationAnchored, bindAskAnchored, createAskAnchored, type AnchorDeps } from '../confirm-anchor.js'
import type { ConfirmAnswer } from '../confirm-spec.js'
import { SPEC } from './confirm-support.js'

const window = { window: { isDestroyed: () => false } } as never

function setup (overrides: Partial<AnchorDeps> = {}) {
  const opened: unknown[] = []
  const asked: Array<{ tabId: string, resolve: (answer: ConfirmAnswer) => void }> = []
  const deps: AnchorDeps = {
    windows: { focused: () => window },
    isPrivate: () => false,
    open: async (target) => { opened.push(target); return 'anchor-tab' },
    ask: async (_window, tabId) => await new Promise<ConfirmAnswer>((resolve) => { asked.push({ tabId, resolve }) }),
    ...overrides
  }
  return { ask: createAskAnchored(deps), opened, asked }
}

const flush = async (): Promise<void> => { for (let turn = 0; turn < 5; turn++) await Promise.resolve() }

describe('a confirmation with no tab', () => {
  it('opens or focuses the anchor in the window last used and asks there', async () => {
    const { ask, opened, asked } = setup()
    const answer = ask(SPEC, { kind: 'internal' })
    await flush()
    expect(opened).toEqual([window])
    expect(asked.map((entry) => entry.tabId)).toEqual(['anchor-tab'])
    asked[0]?.resolve('confirm')
    await expect(answer).resolves.toBe('confirm')
  })

  it('is cancelled when the anchor tab closes while the sheet waits', async () => {
    const { ask, asked } = setup()
    const answer = ask(SPEC, { kind: 'internal' })
    await flush()
    asked[0]?.resolve('cancelled')
    await expect(answer).resolves.toBe('cancelled')
  })

  it('is cancelled, and opens nothing, when there is no window', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask } = setup({ windows: { focused: () => undefined }, open })
    await expect(ask(SPEC, { kind: 'internal' })).resolves.toBe('cancelled')
    expect(open).not.toHaveBeenCalled()
  })

  it('is cancelled when the anchor cannot be opened', async () => {
    const { ask, asked } = setup({ open: async () => undefined })
    await expect(ask(SPEC, { kind: 'internal' })).resolves.toBe('cancelled')
    expect(asked).toHaveLength(0)
  })

  it('answers unavailable in a private session, and opens and asks nothing anywhere', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const ask = vi.fn(async (): Promise<ConfirmAnswer> => 'confirm')
    const made = setup({ isPrivate: () => true, open, ask })
    await expect(made.ask(SPEC, { kind: 'internal' })).resolves.toBe('unavailable')
    await expect(made.ask(SPEC, { kind: 'integration', principal: 'integration:abc' })).resolves.toBe('unavailable')
    expect(open).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('never signs: only a confirm answer is a yes, whatever else the asker returns', async () => {
    for (const answer of ['reject', 'cancelled'] as const) {
      const { ask } = setup({ ask: async () => answer })
      await expect(ask(SPEC, { kind: 'internal' })).resolves.toBe(answer)
    }
  })

  it('lets one integration wait with one confirmation at a time, without opening a tab for the second', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask, asked } = setup({ open })
    const first = ask(SPEC, { kind: 'integration', principal: 'integration:abc' })
    await flush()
    await expect(ask(SPEC, { kind: 'integration', principal: 'integration:abc' })).resolves.toBe('cancelled')
    expect(open).toHaveBeenCalledTimes(1)
    const other = ask(SPEC, { kind: 'integration', principal: 'integration:def' })
    await flush()
    expect(open).toHaveBeenCalledTimes(2)
    asked[0]?.resolve('reject')
    await first
    const again = ask(SPEC, { kind: 'integration', principal: 'integration:abc' })
    await flush()
    expect(open).toHaveBeenCalledTimes(3)
    asked[1]?.resolve('reject')
    asked[2]?.resolve('reject')
    await Promise.all([other, again])
  })

  it('does not limit the browser\'s own callers to one', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask, asked } = setup({ open })
    const answers = [ask(SPEC, { kind: 'internal' }), ask(SPEC, { kind: 'internal' })]
    await flush()
    expect(asked).toHaveLength(2)
    asked.forEach((entry) => { entry.resolve('reject') })
    await Promise.all(answers)
  })

  it('frees the integration\'s place when the sheet cannot be asked', async () => {
    let fail = true
    const { ask } = setup({ open: async () => { if (fail) throw new Error('no tab'); return undefined } })
    await expect(ask(SPEC, { kind: 'integration', principal: 'integration:abc' })).rejects.toThrow('no tab')
    fail = false
    await expect(ask(SPEC, { kind: 'integration', principal: 'integration:abc' })).resolves.toBe('cancelled')
  })
})

describe('the bound ask', () => {
  it('answers cancelled until the shell binds the real one, and uses it after', async () => {
    bindAskAnchored(undefined)
    await expect(askConfirmationAnchored(SPEC, { kind: 'internal' })).resolves.toBe('cancelled')
    bindAskAnchored(async () => 'confirm')
    await expect(askConfirmationAnchored(SPEC, { kind: 'internal' })).resolves.toBe('confirm')
    bindAskAnchored(undefined)
  })

  it('names the wallet\'s activity page as the anchor', () => {
    expect(ANCHOR_URL).toBe('orivon://wallet/activity')
  })
})
