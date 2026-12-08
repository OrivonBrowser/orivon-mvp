// What the orivon-mark specs share: the fixture pages a Web3site would write, and a reader for what the browser drew. The
// drawing is in a closed shadow root the page cannot reach, so it is read through the debugger's DOM domain, which a person
// inspecting the page uses too, and never through a page script.
import type { Page } from 'playwright'

/** The reading of one drawn element. `null` for a field the drawing does not have. */
export interface FaceReading {
  readonly id: string
  readonly of: string | null
  /** The browser's span inside the element, and whether it holds a root. */
  readonly drawn: boolean
  /** How many children of the element carry a root: one drawing, never two. */
  readonly spans: number
  /** Whether the button wears the class the pulse sets. */
  readonly pulsing: boolean
  readonly mark: string | null
  readonly text: string | null
  readonly warned: boolean
  readonly look: string | null
  readonly tone: string | null
  readonly title: string | null
  readonly name: string | null
  readonly chip: { readonly shown: boolean, readonly text: string, readonly look: string | null } | null
}

interface DomNode {
  readonly nodeId?: number
  readonly nodeType: number
  readonly localName?: string
  readonly nodeValue?: string
  readonly attributes?: readonly string[]
  readonly children?: readonly DomNode[]
  readonly shadowRoots?: readonly DomNode[]
}

const attributeOf = (node: DomNode, name: string): string | null => {
  const list = node.attributes ?? []
  for (let index = 0; index + 1 < list.length; index += 2) if (list[index] === name) return list[index + 1] ?? ''
  return null
}

const hasAttribute = (node: DomNode, name: string): boolean => attributeOf(node, name) !== null

const textOf = (node: DomNode): string => node.nodeType === 3 ? node.nodeValue ?? '' : (node.children ?? []).map(textOf).join('')

function find (node: DomNode, test: (found: DomNode) => boolean, into: DomNode[] = []): DomNode[] {
  if (test(node)) into.push(node)
  for (const child of [...node.children ?? [], ...node.shadowRoots ?? []]) find(child, test, into)
  return into
}

function readHost (host: DomNode): FaceReading {
  const id = attributeOf(host, 'id') ?? ''
  const of = attributeOf(host, 'of')
  const span = (host.children ?? []).find((child) => child.nodeType === 1 && (child.shadowRoots?.length ?? 0) > 0)
  const spans = (host.children ?? []).filter((child) => child.nodeType === 1 && (child.shadowRoots?.length ?? 0) > 0).length
  const none = { id, of, drawn: false, spans, pulsing: false, mark: null, text: null, warned: false, look: null, tone: null, title: null, name: null, chip: null }
  if (span === undefined) return none
  const root = span.shadowRoots![0]!
  const button = find(root, (node) => node.localName === 'button')[0]
  if (button === undefined) return { ...none, drawn: true }
  const chip = find(root, (node) => node.localName === 'span' && (attributeOf(node, 'class') ?? '').includes('web3-mark'))[0]
  const style = attributeOf(button, 'style') ?? ''
  return {
    id, of, drawn: true, spans, pulsing: (attributeOf(button, 'class') ?? '').split(' ').includes('pulsing'), mark: attributeOf(button, 'data-mark'), text: textOf(button), warned: attributeOf(button, 'data-warned') === 'true',
    look: attributeOf(button, 'data-look'), tone: /--tone:\s*(#[0-9a-fA-F]{6})/.exec(style)?.[1] ?? null,
    title: attributeOf(button, 'title'), name: attributeOf(button, 'aria-label'),
    chip: chip === undefined ? null : { shown: !hasAttribute(chip, 'hidden'), text: textOf(chip), look: attributeOf(chip, 'data-look') }
  }
}

/** Every `orivon-mark` of the page, with what the browser drew in it, in document order. */
export async function readFaces (page: Page): Promise<FaceReading[]> {
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: DomNode }
    return find(root, (node) => node.localName === 'orivon-mark').map(readHost)
  } finally {
    await session.detach()
  }
}

/** A font the engine drew text with: its family, and whether it came from a page's `@font-face`. */
export interface FontUse {
  readonly family: string
  readonly custom: boolean
}

/**
 * The fonts the engine drew the text of one thing with, through the debugger's CSS domain: `element` is the page's element
 * with that id, `button` the button the browser drew inside the `orivon-mark` with that id (in a root the page cannot reach).
 */
export async function fontsOf (page: Page, id: string, which: 'element' | 'button'): Promise<FontUse[]> {
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: DomNode }
    const host = find(root, (node) => node.nodeType === 1 && attributeOf(node, 'id') === id)[0]
    const target = which === 'element' ? host : host === undefined ? undefined : find(host, (node) => node.localName === 'button')[0]
    if (target?.nodeId === undefined) return []
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId: target.nodeId }) as unknown as { fonts: Array<{ familyName: string, isCustomFont: boolean }> }
    return fonts.map((font) => ({ family: font.familyName, custom: font.isCustomFont }))
  } finally {
    await session.detach()
  }
}

/**
 * The computed style the engine gives the button the browser drew inside the `orivon-mark` with that id, for the named
 * properties, through the debugger's CSS domain (the page cannot read it). `null` when the element holds no drawn button.
 */
export async function buttonStyleOf (page: Page, id: string, properties: readonly string[]): Promise<Record<string, string> | null> {
  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: DomNode }
    const host = find(root, (node) => node.nodeType === 1 && attributeOf(node, 'id') === id)[0]
    const button = host === undefined ? undefined : find(host, (node) => node.localName === 'button')[0]
    if (button?.nodeId === undefined) return null
    const { computedStyle } = await session.send('CSS.getComputedStyleForNode', { nodeId: button.nodeId }) as unknown as { computedStyle: Array<{ name: string, value: string }> }
    return Object.fromEntries(properties.map((name) => [name, computedStyle.find((entry) => entry.name === name)?.value ?? '']))
  } finally {
    await session.detach()
  }
}

/** Waits until `ready` holds of the page's faces, or the time is up, and returns the last reading. */
export async function facesWhen (page: Page, ready: (faces: FaceReading[]) => boolean, timeoutMs = 15_000): Promise<FaceReading[]> {
  const until = Date.now() + timeoutMs
  let faces = await readFaces(page)
  while (!ready(faces) && Date.now() < until) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 250) })
    faces = await readFaces(page)
  }
  return faces
}

/**
 * The scripts the fixture pages load. A page of an app has a content security policy that allows no inline script, so each is
 * a file of the page's own origin: `/record.js` records each `orivon-mark-change` its elements fire, and `/first.js` defines
 * the tag as a custom element of the page's own before any element is parsed, and `/swallow.js` keeps every click and key from the
 * page's own listeners below it, as a page that wants no mark pressed does.
 */
export const SCRIPT_ROUTES = {
  '/record.js': { type: 'text/javascript', body: `window.__events = [];
document.addEventListener('orivon-mark-change', (event) => { window.__events.push({ id: event.target.id, detail: event.detail }) });` },
  '/first.js': { type: 'text/javascript', body: `customElements.define('orivon-mark', class extends HTMLElement { constructor () { super(); this.internals = this.attachInternals() } })` },
  '/guard.css': { type: 'text/css', body: 'orivon-mark{opacity:0!important;filter:blur(9px)!important;transform:scale(0)!important;visibility:hidden!important}' },
  '/guard.js': { type: 'text/javascript', body: `const host = document.getElementById('guarded'); host.style.setProperty('transform', 'scale(0)', 'important'); host.style.setProperty('opacity', '0', 'important');` },
  '/swallow.js': { type: 'text/javascript', body: `window.__swallowed = [];
for (const type of ['click', 'keydown']) window.addEventListener(type, (event) => { window.__swallowed.push(type + ':' + String(event.isTrusted)); event.stopImmediatePropagation() }, true);` }
} as const

export const pageOf = (title: string, body: string, scripts: readonly string[] = ['/record.js']): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{margin:0;padding:12px;font:14px sans-serif;background:#fff;color:#111}p{margin:8px 0}</style><body>${body}${scripts.map((src) => `<script src="${src}"></script>`).join('')}</body>`
