// Makes a shipped integration's files and their pin when the main build starts, and puts them into the one file of the browser's own code that
// carries them. Fails the build rather than ship the placeholder, or a browser whose carrying file this never saw: an integration with no files
// cannot run. Beside the build it writes `shipped-integrations/<name>.json`, the id a provider is asked about that integration under, so a
// release reads the id of what it ships instead of working it out.
import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import type { Plugin } from 'vite'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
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

export interface EmbedBundleOptions extends Pick<EmbedPayloadOptions<EmbeddedBundle>, 'name' | 'placeholder' | 'file' | 'sources' | 'make'> {
  /** The id the integration's declaration has inside the bundle: with the bundle's hash it names the integration to a provider. */
  readonly declarationId: string
}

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
export function embedBundle (root: string, { name, placeholder, file, sources, declarationId, make }: EmbedBundleOptions): Plugin {
  return embedPayload(root, {
    name,
    placeholder,
    file,
    sources,
    make,
    emit: (bundle) => shippedRecordFiles([shippedRecord(name, declarationId, bundle)])
  })
}

/** Puts what `make` returns, as JSON text, in the one file that carries it, and fails the build rather than ship the placeholder or a browser that never saw the file. */
export function embedPayload<T> (root: string, { name, placeholder, file, sources, make, emit, carried, written }: EmbedPayloadOptions<T>): Plugin {
  const carrying = normalizePath(resolve(root, file))
  let payload: Promise<T> | undefined
  let embedded = false
  return {
    name: `orivon:${name}`,
    enforce: 'post',
    buildStart () {
      payload = undefined
      embedded = false
      for (const source of sources) this.addWatchFile(resolve(root, source))
    },
    async transform (source, id) {
      if (normalizePath(id.split('?')[0] ?? id) !== carrying) return null
      const uses = source.split(placeholder).length - 1
      if (uses !== 1) throw new Error(`${carrying} must name ${placeholder} exactly once, not ${String(uses)} times`)
      payload ??= make(root)
      const made = await payload
      const text = JSON.stringify(JSON.stringify(carried === undefined ? made : carried(made)))
      embedded = true
      return { code: source.replace(placeholder, () => text), map: null }
    },
    async generateBundle (_options, output) {
      const chunks = Object.values(output).filter((each) => each.type === 'chunk')
      if (chunks.some((chunk) => chunk.code.includes(placeholder))) throw new Error(`${placeholder} is left in the build`)
      if (!embedded && chunks.some((chunk) => chunk.isEntry && chunk.name === 'index')) throw new Error(`the browser was built without the files of ${name}: ${carrying} was never transformed`)
      if (embedded && payload !== undefined) {
        for (const { fileName, source } of emit(await payload)) this.emitFile({ type: 'asset', fileName, source })
      }
    },
    async writeBundle (options) {
      if (!embedded || payload === undefined || written === undefined) return
      if (options.dir === undefined) throw new Error(`${name}: the build wrote no output folder to check what it carries against`)
      await written(options.dir, await payload)
    }
  }
}
