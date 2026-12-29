// A packet's page script runs in a page that has none of Node's globals: one that reads a bare `process`, `Buffer` or `global` at load, and defines none,
// dies before it does anything. Each script of every pre-installed packet is bundled as the build bundles it and run, in a context where those three
// names are missing and every other one the script asks for is a stand-in that answers anything.
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../src/packages/preinstalled.js'
import { buildDataPlugin } from '../bundles/agent-build-data.js'
import { pageScript } from '../bundles/page-script.js'
import { PACKAGES_DIR, packetContent } from '../bundles/preinstalled-sites-bundle.js'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const NODE_ONLY = new Set(['process', 'Buffer', 'global'])

/** Answers any read, call or construction with itself, so a script runs past what only a page would give it. */
function standIn (): unknown {
  const any: unknown = new Proxy(function () {}, {
    get: (_target, key) => key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function * () {} : key === 'then' ? () => any : key === 'prototype' ? Object.prototype : any,
    apply: () => any,
    construct: () => any as object
  })
  return any
}

/** What a page and Node both have, so that a script computes what it would in a page. */
const SHARED = ['URL', 'URLSearchParams', 'TextDecoder', 'AbortController', 'AbortSignal', 'Event', 'EventTarget', 'MessageChannel', 'Blob', 'DOMException', 'Headers', 'Request', 'Response', 'ReadableStream', 'WritableStream', 'TransformStream', 'CompressionStream', 'DecompressionStream', 'WebAssembly', 'atob', 'btoa', 'crypto', 'performance', 'structuredClone']

/** What only a page has and a script may read as a property of `window`, where an absent one is undefined and no ReferenceError names it. */
const PAGE_ONLY = ['document', 'location', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'fetch', 'WebSocket', 'BroadcastChannel', 'Worker']

/** Run inside the context: the text encoder makes arrays of that realm, and the page's own calls, which a vm context lacks, do nothing. */
const PAGE_CALLS = `
globalThis.TextEncoder = class { encode (text = '') { return Uint8Array.from(hostEncode(String(text))) } }
for (const name of ['addEventListener', 'removeEventListener', 'postMessage', 'dispatchEvent', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'requestAnimationFrame']) globalThis[name] = () => 0
`

/** Why `code` cannot load in a page: the Node-only name it reads, or any other error it stops at before its end; undefined when it loads. */
function loadProblem (code: string): string | undefined {
  const supplied = new Map<string, unknown>()
  for (;;) {
    const context: Record<string, unknown> = Object.fromEntries(SHARED.map((name) => [name, (globalThis as Record<string, unknown>)[name]]))
    Object.assign(context, Object.fromEntries(PAGE_ONLY.map((name) => [name, standIn()])), Object.fromEntries(supplied), {
      hostEncode: (text: string) => [...new TextEncoder().encode(text)],
      // What the browser hands an integration's page.
      orivonIntegration: standIn()
    })
    context['window'] = context
    context['self'] = context
    createContext(context)
    runInContext(PAGE_CALLS, context)
    try {
      runInContext(code, context, { timeout: 30_000 })
      return undefined
    } catch (error) {
      const { name, message } = error as Error
      const missing = name === 'ReferenceError' ? /^(\S+) is not defined$/.exec(message)?.[1] : undefined
      if (missing === undefined || supplied.has(missing)) return `${name}: ${message}`
      if (NODE_ONLY.has(missing)) return `reads ${missing}`
      supplied.set(missing, standIn())
    }
  }
}

describe('the page scripts of the pre-installed packets', () => {
  it('are found out when one reads a Node global at load', () => {
    expect(loadProblem('if (process.env.NODE_DEBUG) {}')).toBe('reads process')
    expect(loadProblem('document.title = Buffer.from("a")')).toBe('reads Buffer')
    expect(loadProblem('window.addEventListener("x", () => {}); global.x = 1')).toBe('reads global')
    expect(loadProblem('if (typeof process === "object") process.exit(); const process2 = 1; new BroadcastChannel(location.href).postMessage(1)')).toBeUndefined()
  })

  for (const { name } of PREINSTALLED_PACKETS) {
    it(`${name}: each loads where there is no process, Buffer or global`, async () => {
      const { scripts } = await packetContent(root, PACKAGES_DIR, name)
      const problems: string[] = []
      for (const [path, source] of Object.entries(scripts)) {
        const problem = loadProblem(await pageScript(root, source, 'orivonPacket', [buildDataPlugin(root)]))
        if (problem !== undefined) problems.push(`${path}: ${problem}`)
      }
      expect(problems).toEqual([])
    }, 240_000)
  }
})
