// The committed logic component (test/apps/integrations/component-logic/) as the Worker's dependencies read it: the files of its
// bundle by address, and jco's glue evaluated against the JSPI namespace.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { jspiWebAssembly } from '../../../wasi/tests/support/jspi.js'
import { instantiateFrom } from '../../../wasi-p2/tests/support/component-fixture.js'
import { createOpfsFs } from '../../integration-opfs.js'
import type { IntegrationComponentDeps } from '../../integration-component.js'
import type { ComponentStart } from '../../integration-component-protocol.js'
import type { WitNode, WitValue } from '../../integration-value.js'
import { FakeDirectory } from './fake-opfs.js'

export const FILES = join(import.meta.dirname, '..', '..', '..', '..', '..', 'test', 'apps', 'integrations', 'component-logic', 'files')
export const ORIGIN = 'https://component-logic.eth'
export const CODE = 'CALC_0_1@component-logic.eth'
export const GLUE = `${ORIGIN}/logic/component-logic.p2/component-logic.js`
export const BASE = `${ORIGIN}/logic/component-logic.p2/`

export const START: ComponentStart = { type: 'integration-component', role: 'provider', glue: GLUE, base: BASE, egress: false }

/** The bytes of the file at `url`, read from the committed bundle. */
const fileAt = (url: string): Buffer => readFileSync(join(FILES, new URL(url).pathname))

/** The Worker's dependencies over the committed files; `glue` replaces the glue text a test hand-edits. */
export function componentDeps (glue?: (text: string) => string): IntegrationComponentDeps {
  return {
    wasm: jspiWebAssembly,
    fs: createOpfsFs(new FakeDirectory()),
    fetchText: async (url) => glue === undefined || url !== GLUE ? fileAt(url).toString('utf8') : glue(fileAt(url).toString('utf8')),
    fetchBytes: async (url) => {
      const bytes = fileAt(url)
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
    loadGlue: async (_url, text) => instantiateFrom(text, jspiWebAssembly)
  }
}

export const one = (node: WitNode): WitValue => ({ nodes: [node], root: 0 })
export const integer = (value: number | bigint): WitValue => one({ tag: 'integer', val: BigInt(value) })
export const text = (value: string): WitValue => one({ tag: 'text', val: value })
export const bytes = (value: number[]): WitValue => one({ tag: 'bytes', val: new Uint8Array(value) })
export const integers = (...values: number[]): WitValue => ({
  nodes: [{ tag: 'array-of', val: values.map((_value, index) => index + 1) }, ...values.map((value): WitNode => ({ tag: 'integer', val: BigInt(value) }))],
  root: 0
})
