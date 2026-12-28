// There is no DOM under vitest: a document that builds elements and keeps what was set on them is enough to read a view back. `installDocument` stubs it
// for one test; the caller restores it with `vi.unstubAllGlobals`.
import { vi } from 'vitest'

export class Node {
  readonly children: Array<Node | string> = []
  readonly attrs: Record<string, string> = {}
  readonly dataset: Record<string, string> = {}
  readonly classes = new Set<string>()
  readonly classList = {
    add: (name: string): void => { this.classes.add(name) },
    toggle: (name: string, force?: boolean): void => { if (force ?? !this.classes.has(name)) this.classes.add(name); else this.classes.delete(name) },
    remove: (name: string): void => { this.classes.delete(name) }
  }
  readonly styles: Record<string, string> = {}
  readonly style = { setProperty: (name: string, value: string): void => { this.styles[name] = value }, removeProperty: (name: string): void => { delete this.styles[name] }, width: '', left: '' }
  className = ''
  href = ''
  title = ''
  src = ''
  type = ''
  textContent = ''
  hidden = false
  tabIndex = 0
  scrollLeft = 0
  isConnected = true
  onclick: ((event: unknown) => void) | undefined
  readonly listeners: Record<string, Array<(event: unknown) => void>> = {}
  constructor (readonly tag: string) {}
  get lastElementChild (): Node | null { return [...this.children].reverse().find((child): child is Node => child instanceof Node) ?? null }
  append (...nodes: Array<Node | string>): void { this.children.push(...nodes) }
  replaceChildren (...nodes: Array<Node | string>): void { this.children.length = 0; this.children.push(...nodes) }
  setAttribute (name: string, value: string): void { this.attrs[name] = value }
  getAttribute (name: string): string | null { return this.attrs[name] ?? null }
  removeAttribute (name: string): void { delete this.attrs[name] }
  addEventListener (type: string, listener: (event: unknown) => void): void { (this.listeners[type] ??= []).push(listener) }
  querySelector (): null { return null }
  nodes (): Node[] { return this.children.flatMap((child) => child instanceof Node ? [child, ...child.nodes()] : []) }
  all (className: string): Node[] { return this.nodes().filter((node) => node.className.split(' ').includes(className)) }
  text (): string { return this.children.map((child) => child instanceof Node ? child.text() : child).join('') + this.textContent }
  /** Presses the control: what was added as a listener for a click runs with an event that only says it was not default-prevented. */
  click (): { prevented: boolean } {
    const event = { prevented: false, preventDefault (): void { event.prevented = true } }
    for (const listener of this.listeners['click'] ?? []) listener(event)
    this.onclick?.(event)
    return event
  }
}

export function installDocument (): void {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new Node(tag),
    createElementNS: (_ns: string, tag: string) => new Node(tag),
    createTextNode: (text: string) => text
  })
}
