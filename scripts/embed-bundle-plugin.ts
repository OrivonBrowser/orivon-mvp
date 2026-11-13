// Makes a shipped integration's files and their pin when the main build starts, and puts them into the one file of the browser's own code that
// carries them. Fails the build rather than ship the placeholder, or a browser whose carrying file this never saw: an integration with no files
// cannot run.
import { resolve } from 'node:path'
import { normalizePath } from 'vite'
import type { Plugin } from 'vite'

export interface EmbedBundleOptions {
  /** The plugin's name, for the build's messages. */
  readonly name: string
  /** The name the carrying file holds in place of the bundle; it must appear in the file exactly once. */
  readonly placeholder: string
  /** The carrying file, relative to `root`. */
  readonly file: string
  /** The sources the bundle is made from, relative to `root`, watched so a change rebuilds it. */
  readonly sources: readonly string[]
  /** Makes the bundle as an object that becomes JSON text. */
  readonly make: (root: string) => Promise<unknown>
}

export function embedBundle (root: string, { name, placeholder, file, sources, make }: EmbedBundleOptions): Plugin {
  const carrying = normalizePath(resolve(root, file))
  let bundle: Promise<string> | undefined
  let embedded = false
  return {
    name: `orivon:${name}`,
    enforce: 'post',
    buildStart () {
      bundle = undefined
      embedded = false
      for (const source of sources) this.addWatchFile(resolve(root, source))
    },
    async transform (source, id) {
      if (normalizePath(id.split('?')[0] ?? id) !== carrying) return null
      const uses = source.split(placeholder).length - 1
      if (uses !== 1) throw new Error(`${carrying} must name ${placeholder} exactly once, not ${String(uses)} times`)
      bundle ??= make(root).then((made) => JSON.stringify(JSON.stringify(made)))
      const text = await bundle
      embedded = true
      return { code: source.replace(placeholder, () => text), map: null }
    },
    generateBundle (_options, output) {
      const chunks = Object.values(output).filter((each) => each.type === 'chunk')
      if (chunks.some((chunk) => chunk.code.includes(placeholder))) throw new Error(`${placeholder} is left in the build`)
      if (!embedded && chunks.some((chunk) => chunk.isEntry && chunk.name === 'index')) throw new Error(`the browser was built without the files of ${name}: ${carrying} was never transformed`)
    }
  }
}
