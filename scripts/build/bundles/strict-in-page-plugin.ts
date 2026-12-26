import type { Plugin } from 'vite'

/**
 * Makes each function a preload hands to the main world strict there. `contextBridge.executeInMainWorld` sends a
 * function's source text alone, so the strictness of the module it came from is lost, and Rollup drops a nested
 * 'use strict'. A sloppy function can be reached from code it calls, through `.caller` or a stack's CallSite. Such a
 * function says STRICT_IN_PAGE first in its body, which Rollup keeps, and this turns it into a 'use strict' the
 * function's text carries. A function whose parameters have defaults may not say 'use strict' itself, so it is wrapped
 * in one that does.
 */
export const STRICT_IN_PAGE = 'strict in the page'

interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  readonly directive?: string
  readonly id?: { readonly name: string } | null
  readonly params?: ReadonlyArray<{ readonly type: string }>
  readonly body?: { readonly type: string, readonly body: readonly Node[] } | unknown
  readonly async?: boolean
  readonly generator?: boolean
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])

interface Edit { readonly start: number, readonly end: number, readonly text: string }

function editsFor (node: Node, marker: Node): Edit[] {
  if ((node.params ?? []).every((param) => param.type === 'Identifier')) return [{ start: marker.start, end: marker.end, text: "'use strict';" }]
  if (node.type !== 'FunctionDeclaration' || node.id == null || node.async === true || node.generator === true) {
    throw new Error(`'${STRICT_IN_PAGE}' with parameters that are not plain names is supported only in a named function declaration`)
  }
  const name = node.id.name
  return [
    { start: node.start, end: node.start, text: `function ${name} () {\n'use strict';\nreturn (` },
    { start: marker.start, end: marker.end, text: '' },
    { start: node.end, end: node.end, text: ').apply(this, arguments)\n}' }
  ]
}

function markedFunctions (program: unknown): Edit[] {
  const edits: Edit[] = []
  const pending: unknown[] = [program]
  while (pending.length > 0) {
    const value = pending.pop()
    if (Array.isArray(value)) { pending.push(...value); continue }
    if (typeof value !== 'object' || value === null) continue
    const node = value as Node
    if (FUNCTIONS.has(node.type)) {
      const first = (node.body as { body?: readonly Node[] }).body?.[0]
      if (first?.directive === STRICT_IN_PAGE) edits.push(...editsFor(node, first))
    }
    for (const child of Object.values(node)) pending.push(child)
  }
  return edits
}

export function strictInPage (): Plugin {
  return {
    name: 'orivon:strict-in-page',
    renderChunk (code) {
      if (!code.includes(STRICT_IN_PAGE)) return null
      let out = code
      // From the end, so an earlier edit's offsets still hold.
      const edits = markedFunctions(this.parse(code)).sort((a, b) => b.start - a.start || b.end - a.end)
      for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
      if (out.includes(STRICT_IN_PAGE)) throw new Error(`'${STRICT_IN_PAGE}' must be the first statement of a function body`)
      return { code: out, map: null }
    }
  }
}
