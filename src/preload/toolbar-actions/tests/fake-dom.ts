// The little of a page that the toolbar's elements use, and a main process that answers when a test says so.
import { vi } from 'vitest'
import type { ToolbarPress, ToolbarState } from '../../../main/extension-platform/messages.js'
import { installToolbarElements } from '../elements.js'
import type { ToolbarBridge } from '../elements.js'

export class FakeElement {
  readonly attributes = new Map<string, string>()
  readonly children: FakeElement[] = []
  readonly listeners = new Map<string, Array<(event: unknown) => void>>()
  parent: FakeElement | null = null
  root: FakeElement | null = null
  textContent = ''
  title = ''
  type = ''
  /** True for the two ends of the tree a test treats as in the page. */
  attached = false
  readonly style = { backgroundImage: '', color: '', backgroundColor: '' }
  constructor (readonly tagName: string = '') {}

  get id (): string { return this.attributes.get('id') ?? '' }
  set id (value: string) { this.attributes.set('id', value) }
  get className (): string { return this.attributes.get('class') ?? '' }
  set className (value: string) { this.attributes.set('class', value) }
  get classList (): { add: (name: string) => void, remove: (name: string) => void, contains: (name: string) => boolean } {
    const names = (): string[] => this.className.split(' ').filter((name) => name !== '')
    return {
      add: (name) => { if (!names().includes(name)) this.className = [...names(), name].join(' ') },
      remove: (name) => { this.className = names().filter((each) => each !== name).join(' ') },
      contains: (name) => names().includes(name)
    }
  }

  get isConnected (): boolean { return this.attached || (this.parent?.isConnected ?? false) }
  get firstElementChild (): FakeElement | null { return this.children[0] ?? null }
  get nextElementSibling (): FakeElement | null {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }

  getAttribute (name: string): string | null { return this.attributes.get(name) ?? null }
  setAttribute (name: string, value: string): void { this.change(name, value) }
  removeAttribute (name: string): void { this.change(name, null) }
  private change (name: string, value: string | null): void {
    const before = this.getAttribute(name)
    if (value === null) this.attributes.delete(name)
    else this.attributes.set(name, value)
    const made = this.constructor as { observedAttributes?: string[] }
    if (made.observedAttributes?.includes(name) === true && (before !== null || value !== null)) {
      (this as unknown as { attributeChangedCallback: (n: string, a: string | null, b: string | null) => void }).attributeChangedCallback(name, before, value)
    }
  }

  readonly moves: string[] = []
  insertBefore (child: FakeElement, before: FakeElement | null): void {
    this.moves.push(child.id)
    child.remove()
    child.parent = this
    const at = before === null ? this.children.length : this.children.indexOf(before)
    this.children.splice(at, 0, child)
  }

  appendChild (child: FakeElement): void {
    child.remove()
    child.parent = this
    this.children.push(child)
  }

  remove (): void {
    if (this.parent === null) return
    this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }

  attachShadow (): FakeElement {
    this.root = new FakeElement('#shadow-root')
    this.root.attached = true
    return this.root
  }

  addEventListener (type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  fire (type: string, event: object = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }

  getBoundingClientRect (): { left: number, top: number, width: number, height: number } { return { left: 10, top: 20, width: 32, height: 30 } }
}

export interface FakeImage { src: string, onload?: () => void, onerror?: () => void }

export type ListElement = FakeElement & {
  partition: string | null
  tab: number | null
  alignment: string
  connectedCallback: () => void
  disconnectedCallback: () => void
}

interface Question { session: string, answer: (state: unknown) => void, fail: (error: Error) => void }

export const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

export function page (install: typeof installToolbarElements = installToolbarElements): {
  list: (attributes?: Record<string, string>) => ListElement
  buttons: (list: ListElement) => FakeElement[]
  questions: Question[]
  calls: Array<[string, string]>
  presses: Array<[string, ToolbarPress]>
  images: FakeImage[]
  frames: Map<number, () => void>
  draw: () => void
  change: () => void
  answer: (state: unknown, at?: number) => Promise<void>
  defined: Map<string, new () => ListElement>
  colours: Map<string, string>
  /** Moves the page to a screen of another scale. */
  rescale: (ratio: number) => void
} {
  const defined = new Map<string, new () => ListElement>()
  const questions: Question[] = []
  const calls: Array<[string, string]> = []
  const presses: Array<[string, ToolbarPress]> = []
  const images: FakeImage[] = []
  const frames = new Map<number, () => void>()
  // What a computed style would answer for a colour a test wrote by name.
  const colours = new Map<string, string>()
  let frame = 0
  let changed: () => void = () => {}
  let scales: Array<{ query: string, run: () => void }> = []
  vi.stubGlobal('devicePixelRatio', 1)
  vi.stubGlobal('matchMedia', (query: string) => ({
    addEventListener: (_type: string, run: () => void) => { scales.push({ query, run }) }
  }))
  vi.stubGlobal('HTMLElement', FakeElement)
  vi.stubGlobal('document', { createElement: (name: string) => new FakeElement(name) })
  vi.stubGlobal('customElements', { define: (name: string, made: new () => ListElement) => { defined.set(name, made) } })
  vi.stubGlobal('Image', class { src = ''; constructor () { images.push(this) } })
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.set(++frame, run); return frame })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('getComputedStyle', (element: FakeElement) => ({ backgroundColor: colours.get(element.style.backgroundColor) ?? element.style.backgroundColor }))
  const bridge: ToolbarBridge = {
    state: async (session) => await new Promise((resolve, reject) => { questions.push({ session, answer: resolve, fail: reject }) }),
    press: async (session, press) => { presses.push([session, press]) },
    watch: async (session) => { calls.push(['watch', session]) },
    unwatch: async (session) => { calls.push(['unwatch', session]) },
    onChanged: (listener) => { changed = listener }
  }
  install(bridge, { ownSession: '_self', iconHost: 'extension-icon', style: '.action {}' })
  return {
    defined,
    questions,
    calls,
    presses,
    images,
    frames,
    colours,
    list: (attributes = {}) => {
      const Made = defined.get('browser-action-list')!
      const list = new Made()
      for (const [name, value] of Object.entries(attributes)) list.setAttribute(name, value)
      list.attached = true
      list.connectedCallback()
      return list
    },
    buttons: (list) => list.root!.children.filter((child) => child.tagName === 'button'),
    draw: () => {
      const waiting = [...frames.values()]
      frames.clear()
      for (const run of waiting) run()
    },
    change: () => { changed() },
    rescale: (ratio) => {
      // Only a query that named the old scale sees it change, and it was asked for once.
      const left = `(resolution: ${devicePixelRatio}dppx)`
      vi.stubGlobal('devicePixelRatio', ratio)
      const due = scales.filter((each) => each.query === left)
      scales = scales.filter((each) => each.query !== left)
      for (const each of due) each.run()
    },
    answer: async (state: ToolbarState | unknown, at = questions.length - 1) => {
      questions[at]!.answer(state)
      await settle()
    }
  }
}
