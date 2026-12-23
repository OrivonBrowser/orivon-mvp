// Makes a payload when the main build starts, and puts it into the one file of the browser's own code that carries it. Fails the build rather than
// ship the placeholder, or a browser whose carrying file this never saw. It also names the record the build writes beside itself for each
// integration it ships (`shipped-integrations/<name>.json`): the id a provider is asked about it under, so a release reads the id of what it
// ships instead of working it out.
import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import type { Plugin } from 'vite'
import { EMBEDDED_DIR, storedPayload } from '../../../src/main/shipped-bundle/stored-payload.js'
import { integrationIdOf } from '../../../src/trust/integration-subject.js'

/** What `embedPayload` needs of anything it carries: the carrying file, and what the build writes beside the browser for it. */
export interface EmbedPayloadOptions<T> {
  /** The plugin's name, for the build's messages. */
  readonly name: string
  /** The name the carrying file holds in place of the payload; it must appear in the file exactly once. */
  readonly placeholder: string
  /** The carrying file, relative to `root`. */
  readonly file: string
  /** The sources the payload is made from, relative to `root`, watched so a change rebuilds it. */
  readonly sources: readonly string[]
  /** Makes the payload, which becomes JSON text in the carrying file. */
  readonly make: (root: string) => Promise<T>
  /** The files the build writes into the main build's output beside the code, by name, for what `make` returned. */
  readonly emit: (payload: T) => readonly { readonly fileName: string, readonly source: string | Uint8Array }[]
  /** What of the payload goes into the carrying file, when that is less than what `emit` writes; the whole payload when absent. */
  readonly carried?: (payload: T) => unknown
  /** Runs once the build has written its output to `outDir`, over the payload `emit` wrote from; a throw fails the build, so a file that did not land as made is not shipped. */
  readonly written?: (outDir: string, payload: T) => void | Promise<void>
}

/**
 * A payload whose JSON text is longer than this many characters is written to a file beside the build (`embedded/<name>.json`) and not into
 * the code: V8 reads and compiles the whole of the main chunk at every start, whether or not anything reads the payload. The code then
 * carries the file's path and digest (`storedPayload`), and the file is read when the payload is first needed.
 */
export const INLINE_LIMIT = 1024 * 1024

/** Where the build writes what a provider needs to name a shipped integration, relative to the main build's output. */
export const SHIPPED_INTEGRATIONS_DIR = 'shipped-integrations'

/** What `shipped-integrations/<name>.json` holds. */
export interface ShippedIntegrationRecord {
  readonly name: string
  /** The identifier the providers are asked about this integration under. */
  readonly id: string
  readonly declarationId: string
  readonly origin: string
  readonly bundleHash: string
}

/** The record of one shipped bundle, or throws when its hash and declaration id name no integration. */
export function shippedRecord (name: string, declarationId: string, bundle: { readonly origin: string, readonly bundleHash: string }): ShippedIntegrationRecord {
  const id = integrationIdOf({ kind: 'pinned', bundleHash: bundle.bundleHash, declarationId })
  if (id === undefined) throw new Error(`${name}: the bundle hash ${bundle.bundleHash} and the declaration id ${declarationId} name no integration`)
  return { name, id, declarationId, origin: bundle.origin, bundleHash: bundle.bundleHash }
}

/** The files the build writes into the main build's output for `records`, one each. */
export const shippedRecordFiles = (records: readonly ShippedIntegrationRecord[]): readonly { readonly fileName: string, readonly source: string }[] =>
  records.map((record) => ({ fileName: `${SHIPPED_INTEGRATIONS_DIR}/${record.name}.json`, source: `${JSON.stringify(record, null, 2)}\n` }))

/** Puts what `make` returns, as JSON text, in the one file that carries it, and fails the build rather than ship the placeholder or a browser that never saw the file. */
export function embedPayload<T> (root: string, { name, placeholder, file, sources, make, emit, carried, written }: EmbedPayloadOptions<T>): Plugin {
  const carrying = normalizePath(resolve(root, file))
  let payload: Promise<T> | undefined
  let embedded = false
  let stored: { readonly fileName: string, readonly source: string } | undefined
  return {
    name: `orivon:${name}`,
    enforce: 'post',
    buildStart () {
      payload = undefined
      embedded = false
      stored = undefined
      for (const source of sources) this.addWatchFile(resolve(root, source))
    },
    async transform (source, id) {
      if (normalizePath(id.split('?')[0] ?? id) !== carrying) return null
      const uses = source.split(placeholder).length - 1
      if (uses !== 1) throw new Error(`${carrying} must name ${placeholder} exactly once, not ${String(uses)} times`)
      payload ??= make(root)
      const made = await payload
      const json = JSON.stringify(carried === undefined ? made : carried(made))
      if (json.length > INLINE_LIMIT) stored = { fileName: `${EMBEDDED_DIR}/${name}.json`, source: json }
      const text = JSON.stringify(stored === undefined ? json : storedPayload(stored.fileName, json))
      embedded = true
      return { code: source.replace(placeholder, () => text), map: null }
    },
    async generateBundle (_options, output) {
      const chunks = Object.values(output).filter((each) => each.type === 'chunk')
      if (chunks.some((chunk) => chunk.code.includes(placeholder))) throw new Error(`${placeholder} is left in the build`)
      if (!embedded && chunks.some((chunk) => chunk.isEntry && chunk.name === 'index')) throw new Error(`the browser was built without the files of ${name}: ${carrying} was never transformed`)
      if (embedded && payload !== undefined) {
        for (const { fileName, source } of [...emit(await payload), ...(stored === undefined ? [] : [stored])]) this.emitFile({ type: 'asset', fileName, source })
      }
    },
    async writeBundle (options) {
      if (!embedded || payload === undefined || written === undefined) return
      if (options.dir === undefined) throw new Error(`${name}: the build wrote no output folder to check what it carries against`)
      await written(options.dir, await payload)
    }
  }
}
