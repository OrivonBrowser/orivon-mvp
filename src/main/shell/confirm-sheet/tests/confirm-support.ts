// Fakes the tests of this directory share: a window with tabs and an overlay host, a tab's web contents that emits, and
// a tab-slots stand-in that records the asks and ends them as the real one does.
import { EventEmitter } from 'node:events'
import type { SlotAsk, SlotCloseReason } from '../../../overlays/tab-slots.js'
import type { ShellWindow } from '../../window-registry.js'
import type { ConfirmSpec } from '../confirm-spec.js'

export const SPEC: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: { headline: 'Send 0.50 ETH to 0x12..ab', rows: [{ label: 'Network', value: 'Ethereum' }], chips: [] },
  operationScore: 'not rated',
  risk: 'high',
  body: { kind: 'shell' }
}

export class FakeContents extends EventEmitter {
  destroyed = false
  isDestroyed (): boolean { return this.destroyed }
}

export interface FakeWindow {
  readonly window: ShellWindow
  readonly contents: Map<string, FakeContents>
  readonly sent: unknown[]
  readonly prewarmed: string[]
  readonly state: { active: string, tabs: string[], chromeVisible: boolean, fullscreenExits: number, destroyed: boolean }
}

export function fakeWindow (tabs: string[] = ['a'], active = 'a'): FakeWindow {
  const state = { active, tabs, chromeVisible: true, fullscreenExits: 0, destroyed: false }
  const contents = new Map(tabs.map((id) => [id, new FakeContents()]))
  const sent: unknown[] = []
  const prewarmed: string[] = []
  const window = {
    window: { isDestroyed: () => state.destroyed },
    chrome: { getVisible: () => state.chromeVisible },
    tabs: {
      getState: () => ({ activeTabId: state.active, tabs: state.tabs.map((id) => ({ id, url: '', displayUrl: '' })) }),
      liveWebContents: (id: string) => contents.get(id),
      exitHtmlFullscreen: () => { state.fullscreenExits++ }
    },
    overlays: {
      prewarm: (name: string) => { prewarmed.push(name) },
      send: (_name: string, event: unknown) => { sent.push(event) }
    }
  } as unknown as ShellWindow
  return { window, contents, sent, prewarmed, state }
}

export interface RecordedAsk { readonly ask: SlotAsk, done: boolean, cancelled: number }

/** A tab-slots stand-in: every ask is recorded, and ends as the real one ends it (once, with its reason). */
export function fakeSlots (): { asks: RecordedAsk[], request: (ask: SlotAsk) => { cancel: () => void }, end: (recorded: RecordedAsk, reason: SlotCloseReason) => void } {
  const asks: RecordedAsk[] = []
  const end = (recorded: RecordedAsk, reason: SlotCloseReason): void => {
    if (recorded.done) return
    recorded.done = true
    recorded.ask.closed(reason)
  }
  return {
    asks,
    end,
    request: (ask) => {
      const recorded: RecordedAsk = { ask, done: false, cancelled: 0 }
      asks.push(recorded)
      return { cancel: () => { recorded.cancelled++; end(recorded, 'request') } }
    }
  }
}
