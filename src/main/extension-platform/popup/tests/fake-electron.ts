// A popup's surroundings without a browser: its view, its window and the app's windows, so that focus, size and window
// events are set by the test.
import { EventEmitter } from 'node:events'
import type { PopupHost, PopupRequest } from '../../types.js'

export class FakePage extends EventEmitter {
  private gone = false
  focused = false
  closed = 0
  crashed = false
  devTools = false
  loaded: string[] = []
  load: () => Promise<void> = async () => {}
  measure: () => Promise<unknown> = async () => ({ width: 0, height: 0 })
  isDestroyed (): boolean { return this.gone }
  isCrashed (): boolean { return this.crashed }
  isDevToolsOpened (): boolean { return this.devTools }
  closeDevTools (): void { this.devTools = false }
  isFocused (): boolean { return this.focused }
  focus (): void { this.focused = true }
  close (): void { this.closed += 1; this.die() }
  die (): void { this.gone = true; this.emit('destroyed') }
  async loadURL (url: string): Promise<void> { this.loaded.push(url); await this.load() }
  async executeJavaScript (): Promise<unknown> { return await this.measure() }
}

export class FakeView {
  static made: FakeView[] = []
  static nextPage: ((page: FakePage) => void) | undefined
  readonly webContents = new FakePage()
  readonly children: unknown[] = []
  background = ''
  radius = 0
  bounds = { x: 0, y: 0, width: 0, height: 0 }
  constructor (readonly options: { webPreferences: Record<string, unknown> }) {
    FakeView.made.push(this)
    FakeView.nextPage?.(this.webContents)
  }

  setBackgroundColor (color: string): void { this.background = color }
  setBorderRadius (radius: number): void { this.radius = radius }
  setBounds (bounds: FakeView['bounds']): void { this.bounds = bounds }
}

export class FakeWindow extends EventEmitter {
  destroyed = false
  focused = true
  readonly content: { children: unknown[], addChildView: (view: unknown) => void, removeChildView: (view: unknown) => void } = {
    children: [],
    addChildView: (view) => { this.content.children.push(view) },
    removeChildView: (view) => { this.content.children = this.content.children.filter((child) => child !== view) }
  }

  get contentView (): FakeWindow['content'] {
    if (this.destroyed) throw new Error('Object has been destroyed')
    return this.content
  }

  isDestroyed (): boolean { return this.destroyed }
  isFocused (): boolean { return this.focused }
  end (): void { this.destroyed = true; this.emit('closed') }
}

export const app = { windows: [] as FakeWindow[], dark: false }

export const electronFake = {
  WebContentsView: FakeView,
  BaseWindow: { getAllWindows: () => app.windows },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { get shouldUseDarkColors () { return app.dark } }
}

export function resetFakes (): void {
  FakeView.made = []
  FakeView.nextPage = undefined
  app.windows = []
  app.dark = false
}

export function fakeHost (extra: Partial<PopupHost> = {}): PopupHost & { calls: string[], placed: Array<{ width: number, height: number }> } {
  const calls: string[] = []
  const placed: Array<{ width: number, height: number }> = []
  return {
    calls,
    placed,
    mount: () => { calls.push('mount') },
    unmount: () => { calls.push('unmount') },
    place: (_parent, _view, placement) => { calls.push('place'); placed.push(placement.size) },
    ...extra
  }
}

export function request (parent: FakeWindow, popupHost: PopupHost, alignment?: string): PopupRequest {
  return {
    session: {} as PopupRequest['session'],
    extensionId: 'a'.repeat(32),
    url: 'chrome-extension://aaaa/popup.html',
    parent: parent as unknown as PopupRequest['parent'],
    anchorRect: { x: 100, y: 20, width: 30, height: 30 },
    alignment,
    popupHost
  }
}

export const turn = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }
export const settle = async (): Promise<void> => { await turn(); await turn() }
export const later = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

export function pageOf (popup: { webContents: unknown }): FakePage {
  return popup.webContents as FakePage
}
