import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { PromptingTab } from '../tab-prompts.js'

export type FakeTab = PromptingTab & {
  getType: () => string
  touch: (type: string) => void
  navigate: () => void
  getURL: () => string
  isDestroyed: () => boolean
  readonly mainFrame: WebContents['mainFrame']
  /** An address the tab is still loading: what `getURL()` reads until the document commits. */
  loading?: string
}

/** A tab's webContents as far as prompting cares: the two events it listens
 * for, emitted the way Electron emits them, and the URL it shows. */
export function fakeTab (url = 'https://example.com/', type = 'window'): FakeTab {
  const emitter = new EventEmitter()
  const tab: FakeTab = Object.assign(emitter, {
    touch: (type: string) => { emitter.emit('input-event', {}, { type }) },
    navigate: () => { emitter.emit('did-navigate', {}, url, 200, 'OK') },
    getURL: () => tab.loading ?? url,
    getType: () => type,
    isDestroyed: () => false,
    mainFrame: { url, origin: new URL(url).origin }
  }) as unknown as FakeTab
  return tab
}
