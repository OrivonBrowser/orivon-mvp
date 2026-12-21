// Makes a shipped integration's files and their pin when the main build starts, and puts them into the one file of the browser's own code that
// carries them. Fails the build rather than ship the placeholder, or a browser whose carrying file this never saw: an integration with no files
// cannot run. Beside the build it writes `shipped-integrations/<name>.json`, the id a provider is asked about that integration under, so a
// release reads the id of what it ships instead of working it out.
import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import type { Plugin } from 'vite'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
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
  /** What a caller reads of the payload without parsing it: each entry's name in the carrying file, which it must hold exactly once, and the text it becomes. Made from the same payload as `carried`, so the two cannot differ. */
  readonly apart?: readonly { readonly placeholder: string, readonly of: (payload: T) => string }[]
  /** Runs once the build has written its output to `outDir`, over the payload `emit` wrote from; a throw fails the build, so a file that did not land as made is not shipped. */
  readonly written?: (outDir: string, payload: T) => void | Promise<void>
}

export interface EmbedBundleOptions extends Pick<EmbedPayloadOptions<EmbeddedBundle>, 'name' | 'placeholder' | 'file' | 'sources' | 'make'> {
  /** The id the integration's declaration has inside the bundle: with the bundle's hash it names the integration to a provider. */
  readonly declarationId: string
  /** The name the carrying file holds in place of the bundle's hash, which is read without the bundle. */
  readonly hashPlaceholder: string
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
export function shippedRecord (name: string, declarationId: string, bundle: Pick<EmbeddedBundle, 'origin' | 'bundleHash'>): ShippedIntegrationRecord {
  const id = integrationIdOf({ kind: 'pinned', bundleHash: bundle.bundleHash, declarationId })
  if (id === undefined) throw new Error(`${name}: the bundle hash ${bundle.bundleHash} and the declaration id ${declarationId} name no integration`)
  return { name, id, declarationId, origin: bundle.origin, bundleHash: bundle.bundleHash }
}

/** The files the build writes into the main build's output for `records`, one each. */
export const shippedRecordFiles = (records: readonly ShippedIntegrationRecord[]): readonly { readonly fileName: string, readonly source: string }[] =>
  records.map((record) => ({ fileName: `${SHIPPED_INTEGRATIONS_DIR}/${record.name}.json`, source: `${JSON.stringify(record, null, 2)}\n` }))

/** `embedPayload` for a shipped integration's bundle: the record beside the build says the id a provider is asked about it under. */
export function embedBundle (root: string, { name, placeholder, hashPlaceholder, file, sources, declarationId, make }: EmbedBundleOptions): Plugin {
  return embedPayload(root, {
    name,
    placeholder,
    file,
    sources,
    make,
    apart: [{ placeholder: hashPlaceholder, of: (bundle) => bundle.bundleHash }],
    emit: (bundle) => shippedRecordFiles([shippedRecord(name, declarationId, bundle)])
  })
}

/** Puts what `make` returns, as JSON text, in the one file that carries it, and fails the build rather than ship the placeholder or a browser that never saw the file. */
export function embedPayload<T> (root: string, { name, placeholder, file, sources, make, emit, carried, apart = [], written }: EmbedPayloadOptions<T>): Plugin {
  const carrying = normalizePath(resolve(root, file))
  let payload: Promise<T> | undefined
  let embedded = false
  let stored: { readonly fileName: string, readonly source: string } | undefined
  const names = [placeholder, ...apart.map((each) => each.placeholder)]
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
      for (const each of names) {
        const uses = source.split(each).length - 1
        if (uses !== 1) throw new Error(`${carrying} must name ${each} exactly once, not ${String(uses)} times`)
      }
      payload ??= make(root)
      const made = await payload
      const json = JSON.stringify(carried === undefined ? made : carried(made))
      if (json.length > INLINE_LIMIT) stored = { fileName: `${EMBEDDED_DIR}/${name}.json`, source: json }
      const text = JSON.stringify(stored === undefined ? json : storedPayload(stored.fileName, json))
      embedded = true
      // The values read apart go in first: the payload's own text may hold any name.
      const withApart = apart.reduce((code, { placeholder: each, of }) => code.replace(each, () => JSON.stringify(of(made))), source)
      return { code: withApart.replace(placeholder, () => text), map: null }
    },
    async generateBundle (_options, output) {
      const chunks = Object.values(output).filter((each) => each.type === 'chunk')
      const left = names.find((each) => chunks.some((chunk) => chunk.code.includes(each)))
      if (left !== undefined) throw new Error(`${left} is left in the build`)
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
