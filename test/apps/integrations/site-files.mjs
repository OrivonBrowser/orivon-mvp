// What every `site.mjs` of this folder starts from: the files of a site as a map, every file under a folder keyed by its path relative to
// it (forward slashes, no leading slash). The map is what a gateway, an install or a loopback server is handed, so a site is a folder of
// pages and the module only adds what a spec chooses (a table, a manifest, a configuration).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @overload
 * @param {string} root the folder, as a path on this computer
 * @returns {Record<string, string>} path -> the file read as UTF-8 text
 */
/**
 * @overload
 * @param {string} root the folder, as a path on this computer
 * @param {{ bytes: true }} options `bytes`: read each file as bytes, for a site that holds a module or an image
 * @returns {Record<string, Uint8Array<ArrayBuffer>>} path -> the file's bytes
 */
export function siteFiles (root, { bytes = false } = {}) {
  return Object.fromEntries(walk(root).map((path) => [relative(root, path).split('\\').join('/'), bytes ? new Uint8Array(readFileSync(path)) : readFileSync(path, 'utf8')]))
}
