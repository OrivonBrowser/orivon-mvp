// What a build writes to `dist/`: the files of the site that are not source, copied as they stand, and the script the bundler made of the entry.
// Pure, so the bounds and the clash between the two are asked the same way by the build and by the tests.
import { MAX_BUILD_OUTPUT_BYTES, MAX_BUILD_OUTPUT_FILES, OUTPUT_FOLDER, SITE_FILE } from './bounds.js'
import type { SiteFile } from './protocol.js'

/** Files a site with an entry leaves out of `dist/`: they are bundled when something imports them, and are never served on their own. */
const SOURCE = /\.(?:js|jsx|mjs|ts|tsx)$/

const encoder = new TextEncoder()

/** The files of the site's folder a build starts from: everything but the build's own output and the file that says how to build. */
export const sourcesOf = (files: readonly SiteFile[]): SiteFile[] =>
  files.filter((file) => file.path !== SITE_FILE && !file.path.startsWith(`${OUTPUT_FOLDER}/`))

/** The files copied to `dist/` as they stand. */
export const copiedFiles = (sources: readonly SiteFile[], hasEntry: boolean): SiteFile[] =>
  sources.filter((file) => !hasEntry || !SOURCE.test(file.path))

export type OutputBound = 'files' | 'bytes'

export type OutputPlan =
  | { readonly ok: true, readonly files: readonly SiteFile[], readonly bytes: number }
  | { readonly ok: false, readonly reason: 'clash' | OutputBound, readonly words: string }

/** The files of `dist/` that `copied` and `made` give together, or the bound or the clash that stops it. */
export function planOutput (copied: readonly SiteFile[], made: readonly SiteFile[]): OutputPlan {
  const files = [...copied]
  for (const file of made) {
    if (files.some((each) => each.path === file.path)) {
      return { ok: false, reason: 'clash', words: `The build would write ${OUTPUT_FOLDER}/${file.path} twice: the entry makes it and a file of the site has the same name. Rename one of them.` }
    }
    files.push(file)
  }
  if (files.length > MAX_BUILD_OUTPUT_FILES) {
    return { ok: false, reason: 'files', words: `The build would write ${String(files.length)} files, and a build may write at most ${String(MAX_BUILD_OUTPUT_FILES)}. Nothing was written. Remove files from the site, or import fewer.` }
  }
  const bytes = files.reduce((sum, file) => sum + encoder.encode(file.text).length, 0)
  if (bytes > MAX_BUILD_OUTPUT_BYTES) {
    return { ok: false, reason: 'bytes', words: `The build would write ${String(bytes)} bytes, and a build may write at most ${String(MAX_BUILD_OUTPUT_BYTES)}. Nothing was written. Make the site smaller.` }
  }
  return { ok: true, files, bytes }
}
