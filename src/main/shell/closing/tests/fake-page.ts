import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { WebContents } from 'electron'
import type { TabRecord } from '../../tab-types.js'
import { watchTouch } from '../page-unload.js'

/** How a fake page answers `beforeunload`; `silent` never does. */
export type Answer = 'free' | 'objects' | 'silent'

export class FakePage extends EventEmitter {
  destroyed = false
  crashed = false
  answer: Answer
  readonly close = vi.fn((options?: { waitForBeforeUnload: boolean }) => {
    if (options?.waitForBeforeUnload !== true) { this.destroyed = true; return }
    if (this.answer === 'silent') return
    const proceed = this.answer === 'free'
    queueMicrotask(() => { this.emit('-before-unload-fired', { preventDefault: () => {} }, proceed) })
  })

  readonly mainFrame = { executeJavaScript: vi.fn(async () => undefined) }

  constructor (answer: Answer = 'free') {
    super()
    this.answer = answer
    watchTouch(this.contents)
  }

  get contents (): WebContents { return this as unknown as WebContents }
  isDestroyed (): boolean { return this.destroyed }
  isCrashed (): boolean { return this.crashed }
  press (): void { this.emit('input-event', {}, { type: 'mouseDown' }) }
}

export function fakeRecord (page: FakePage, over: Partial<TabRecord> = {}): TabRecord {
  return { view: { webContents: page.contents }, isDashboardTab: false, internalPage: null, ...over } as unknown as TabRecord
}
