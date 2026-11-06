// The files of a site whose integrations stream: it defines STREAM_0_1@streams.eth and PIPE_0_1@streams.eth, offers two copies of a page that
// answers the first (`a` and `b`, which a spec orders to see the router fall back from one to the other) and a page, `pipe`, that answers the
// second from the first. Read from files/, with the hashes the declarations state worked out from the bytes, so they cannot drift.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const STREAM_SITE = 'streams.eth'
export const STREAM_CODE = 'STREAM_0_1@streams.eth'
export const PIPE_CODE = 'PIPE_0_1@streams.eth'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function streamSiteFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site: the two standards, the two copies of the page that answers STREAM_0_1, and the page that pipes it.
 * @returns {object[]}
 */
export function streamSiteIntegrations () {
  const files = streamSiteFiles()
  const standard = (id, name, code, path) => ({ type: 'standard', id, name, code, module: path, hash: sha256(files[path]) })
  return [
    standard('stream-standard', 'Number streams standard', STREAM_CODE, 'standards/stream-0-1.json'),
    standard('pipe-standard', 'Number pipes standard', PIPE_CODE, 'standards/pipe-0-1.json'),
    { type: 'network-node', id: 'a', name: 'Streams A', codes: [STREAM_CODE], entry: 'a.html' },
    { type: 'network-node', id: 'b', name: 'Streams B', codes: [STREAM_CODE], entry: 'b.html' },
    { type: 'network-node', id: 'pipe', name: 'Pipe', codes: [PIPE_CODE], entry: 'pipe.html', uses: [{ code: STREAM_CODE, why: 'It pipes the numbers of that code.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function streamSiteBundle ({ version = '1.0.0' } = {}) {
  const files = streamSiteFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'streams.example',
      name: 'Streams site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [STREAM_CODE, PIPE_CODE],
      integrations: streamSiteIntegrations()
    })
  }
}
