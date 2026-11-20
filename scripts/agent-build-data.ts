// What the build worker of the built-in AI agent is made from besides its own sources: the bundler's WebAssembly module (gzipped), the files of the curated
// set, and the bundler's JavaScript with the two places that could reach a network cut out. Read from node_modules when the agent's bundle is made, and
// checked against the pins in src/builtin-agent/build/ before a byte is embedded, so a package that moved stops the build.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Plugin } from 'vite'
import { noteEmbeddedPackage } from './licence-notices-plugin.js'
import { CURATED_SET } from '../src/builtin-agent/build/curated-set.js'
import { ESBUILD_LIBRARY } from '../src/builtin-agent/build/esbuild-module.js'

export const BUILD_DATA_MODULE = 'virtual:orivon-agent-build-data'
export const BUNDLER_SOURCE = 'esbuild-wasm/esm/browser.js'

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

const packageFile = (root: string, name: string, file: string): string => resolve(root, 'node_modules', name, file)

/** The bundler's module, gzipped and written as base64, after its bytes are shown to be the pinned ones. */
export function esbuildWasmPacked (root: string): string {
  const bytes = readFileSync(packageFile(root, 'esbuild-wasm', 'esbuild.wasm'))
  if (sha256(bytes) !== ESBUILD_LIBRARY.sha256) {
    throw new Error(`node_modules/esbuild-wasm/esbuild.wasm is not the module ${ESBUILD_LIBRARY.id}@${ESBUILD_LIBRARY.version} pins: update src/builtin-agent/build/esbuild-module.ts with the new hash`)
  }
  return gzipSync(bytes, { level: 9 }).toString('base64')
}

/** The text of every file of the curated set, by specifier, after each is shown to hash to its pin. */
export function curatedTexts (root: string): Record<string, string> {
  const texts: Record<string, string> = {}
  for (const each of CURATED_SET) {
    const text = readFileSync(packageFile(root, each.package, each.file), 'utf8')
    if (sha256(text) !== each.sha256) {
      throw new Error(`node_modules/${each.package}/${each.file} is not the file ${each.specifier} pins: update src/builtin-agent/build/curated-set.ts with its new hash`)
    }
    texts[each.specifier] = text
  }
  return texts
}

/** The two spans of the bundler's browser build that start a worker of its own and download its module. The build worker is the thread it runs in, and is handed the module compiled. */
const WORKER_BRANCH = { from: '  if (useWorker) {\n    let blob = new Blob([', to: '    worker = new Worker(URL.createObjectURL(blob));\n  } else {\n', by: '  if (useWorker) throw new Error("the bundler runs in the build worker itself");\n  {\n' }
const DOWNLOAD = { from: '        const res = await fetch(wasm);\n', to: '        return result.instance;\n', by: '        throw new Error("the bundler\'s module must be handed over compiled");\n' }

function cutSpan (code: string, span: { from: string, to: string, by: string }): string {
  const start = code.indexOf(span.from)
  if (start < 0 || code.indexOf(span.from, start + 1) >= 0) throw new Error(`${BUNDLER_SOURCE} no longer has exactly one span starting ${JSON.stringify(span.from.slice(0, 40))}: the bundler was updated, so its cuts must be read again`)
  const end = code.indexOf(span.to, start)
  if (end < 0) throw new Error(`${BUNDLER_SOURCE} no longer ends the span that starts ${JSON.stringify(span.from.slice(0, 40))}: the bundler was updated, so its cuts must be read again`)
  return code.slice(0, start) + span.by + code.slice(end + span.to.length)
}

/** What the worker may not be able to say, and so the bundler's source must not hold once cut. */
export const REACHES = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'new Worker', 'SharedWorker', 'RTCPeerConnection', 'WebTransport']

/** The bundler's browser source without its own worker and its own download, which the build worker has no use for and the bundle test forbids it to name. */
export function cutBundlerSource (code: string): string {
  const cut = cutSpan(cutSpan(code, WORKER_BRANCH), DOWNLOAD)
  const left = REACHES.filter((reach) => cut.includes(reach))
  if (left.length > 0) throw new Error(`${BUNDLER_SOURCE} still names ${left.join(', ')} after its cuts: the bundler was updated, so its cuts must be read again`)
  return cut
}

/** A Vite plugin that hands the worker its data as the module the worker imports, and cuts the bundler's source as it is read. */
export function buildDataPlugin (root: string): Plugin {
  const resolved = `\0${BUILD_DATA_MODULE}`
  return {
    name: 'orivon:agent-build-data',
    enforce: 'pre',
    resolveId: (id) => id === BUILD_DATA_MODULE ? resolved : null,
    load (id) {
      if (id !== resolved) return null
      // The curated files go in as text, not as modules, so the notices plugin cannot see their packages.
      for (const each of CURATED_SET) noteEmbeddedPackage(resolve(root, 'node_modules', each.package))
      return `export const ESBUILD_WASM_GZ_BASE64 = ${JSON.stringify(esbuildWasmPacked(root))}\nexport const CURATED_SOURCES = ${JSON.stringify(curatedTexts(root))}\n`
    },
    transform (code, id) {
      return id.split('?')[0]?.replace(/\\/g, '/').endsWith(`/node_modules/${BUNDLER_SOURCE}`) === true ? { code: cutBundlerSource(code), map: null } : null
    }
  }
}
