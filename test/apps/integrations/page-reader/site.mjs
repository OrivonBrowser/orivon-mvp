// The files of a site whose one integration reads a web page through WEB_FETCH_0_1 on its own behalf: the page `reader`, which declares the code in
// its `uses` and answers READ_0_1@page-reader.eth, the standard the site defines. Read from files/, with the hashes the declarations state worked out
// from the bytes, so they cannot drift.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const READER_SITE = 'page-reader.eth'
export const FETCH_CODE = 'WEB_FETCH_0_1'
export const READ_CODE = 'READ_0_1@page-reader.eth'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function pageReaderFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site: the standard it defines and the page that reads.
 * @returns {object[]}
 */
export function pageReaderIntegrations () {
  const files = pageReaderFiles()
  return [
    { type: 'standard', id: 'read-standard', name: 'Read a page standard', code: READ_CODE, module: 'standards/read-0-1.json', hash: sha256(files['standards/read-0-1.json']) },
    { type: 'network-node', id: 'reader', name: 'Page reader', codes: [READ_CODE], entry: 'reader.html', uses: [{ code: FETCH_CODE, why: 'It reads the web pages it is asked for, as text.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function pageReaderBundle ({ version = '1.0.0' } = {}) {
  const files = pageReaderFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'page-reader.example',
      name: 'Page reader',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [READ_CODE],
      integrations: pageReaderIntegrations()
    })
  }
}
