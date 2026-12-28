import { describe, expect, it, vi } from 'vitest'
import type { Confirmation } from '../ask-confirmation.js'
import { bindOpenForContents, createOpenForContents, openConfirmationForContents } from '../confirm-for-contents.js'
import { SPEC } from './confirm-support.js'

const confirmation = (): Confirmation => ({ answer: Promise.resolve('confirm'), failed: async () => {}, finish: () => {} })

describe('a confirmation asked by the contents of a page', () => {
  it('is asked on the tab that holds the contents, with the options the caller gave', async () => {
    const pageWindow = {} as never
    const contents = {}
    const open = vi.fn(() => confirmation())
    const ask = createOpenForContents({ windows: { findTab: (found) => found === contents ? { window: pageWindow, tabId: 't7' } : null }, open })
    const signal = new AbortController().signal
    await expect(ask(contents, SPEC, { signal }).answer).resolves.toBe('confirm')
    expect(open).toHaveBeenCalledWith(pageWindow, 't7', SPEC, { signal })
  })

  it('is cancelled, and asks nothing, for contents that are no tab', async () => {
    const open = vi.fn(() => confirmation())
    const ask = createOpenForContents({ windows: { findTab: () => null }, open })
    await expect(ask({}, SPEC).answer).resolves.toBe('cancelled')
    await expect(ask(undefined, SPEC).answer).resolves.toBe('cancelled')
    await expect(ask('t7', SPEC).answer).resolves.toBe('cancelled')
    expect(open).not.toHaveBeenCalled()
  })

  it('is cancelled until the shell binds the real one, and after it lets go', async () => {
    await expect(openConfirmationForContents({}, SPEC).answer).resolves.toBe('cancelled')
    bindOpenForContents(() => confirmation())
    await expect(openConfirmationForContents({}, SPEC).answer).resolves.toBe('confirm')
    bindOpenForContents(undefined)
    await expect(openConfirmationForContents({}, SPEC).answer).resolves.toBe('cancelled')
  })
})
