// What the tests of the page share: a row as the host sends one, and a document that builds plain objects which keep their text, children, attributes and listeners, since vitest has no DOM.
import { vi } from 'vitest'
import type { ConnectionRow, ModelOffer, ModelsState } from '../../gui-wire.js'

export const NOW = new Date(2026, 10, 6, 15, 30).getTime()

export const offer = (id: string, name: string, effortLevels: ModelOffer['effortLevels'] = [], description = ''): ModelOffer => ({ id, name, description, effortLevels })

export const row = (id: string, over: Partial<ConnectionRow> = {}): ConnectionRow => ({
  id, kind: 'anthropic', kindLabel: 'Anthropic', name: `Name ${id}`, billing: 'per-request', local: false, on: true,
  choice: { models: [offer('m', 'Model')], defaultModel: 'm', model: null, effort: null, modelListed: true, effortListed: true },
  state: 'connected', reason: '', words: '', calls: 0, inputTokens: 0, outputTokens: 0, ...over
})

export const state = (over: Partial<ModelsState> = {}): ModelsState => ({
  rows: [], moved: { off: [], tied: [] }, kinds: [], canSignIn: true, full: false, paid: false, keysPersist: true, keysLeft: 0, signIn: { status: 'none' }, ...over
})

export class FakeNode {
  children: FakeNode[] = []
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  listeners: Record<string, (event?: unknown) => void> = {}
  className = ''
  textContent = ''
  id = ''
  value = ''
  href = ''
  type = ''
  placeholder = ''
  selectedIndex = 0
  disabled = false
  hidden = false
  onclick: (() => void) | undefined
  constructor (readonly tag: string) {}
  append (...nodes: Array<FakeNode | string>): void { for (const node of nodes) this.children.push(typeof node === 'string' ? Object.assign(new FakeNode('#text'), { textContent: node }) : node) }
  setAttribute (name: string, value: string): void { this.attributes[name] = value }
  addEventListener (name: string, listener: () => void): void { this.listeners[name] = listener }
  focus (): void {}
  all (): FakeNode[] { return [this, ...this.children.flatMap((child) => child.all())] }
  named (tag: string): FakeNode[] { return this.all().filter((node) => node.tag === tag) }
  button (label: string): FakeNode { return this.named('button').find((node) => node.textContent === label) as FakeNode }
  text (): string { return this.all().filter((node) => !node.hidden).map((node) => node.textContent).join(' ') }
}

export function installDocument (): void {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_namespace: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { textContent: text })
  })
}
