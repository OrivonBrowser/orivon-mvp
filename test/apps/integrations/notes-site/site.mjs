// The files of a site whose integration may use a standard with two groups: it defines NOTES_0_1@notes.eth, whose group `read` lists the
// notes and whose group `write` adds one, and offers a page that answers it and records every call it is asked, and a scribe that uses it
// with the person's say (the use is optional). Read from files/, with the hashes the declarations state worked out from the bytes, so they
// cannot drift.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const NOTES_SITE = 'notes.eth'
export const NOTES_CODE = 'NOTES_0_1@notes.eth'
export const SCRIBE_CODE = 'SCRIBE_0_1@notes.eth'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function notesSiteFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site: the standard and the page that answers it, and the standard of the scribe and the page that answers that,
 * which may use the first.
 * @returns {object[]}
 */
export function notesSiteIntegrations () {
  const files = notesSiteFiles()
  return [
    { type: 'standard', id: 'notes-standard', name: 'Notes standard', code: NOTES_CODE, module: 'standards/notes-0-1.json', hash: sha256(files['standards/notes-0-1.json']) },
    { type: 'network-node', id: 'notes', name: 'Notes node', codes: [NOTES_CODE], entry: 'notes.html' },
    { type: 'standard', id: 'scribe-standard', name: 'Scribe standard', code: SCRIBE_CODE, module: 'standards/scribe-0-1.json', hash: sha256(files['standards/scribe-0-1.json']) },
    { type: 'network-node', id: 'scribe', name: 'Scribe node', codes: [SCRIBE_CODE], entry: 'scribe.html', uses: [{ code: NOTES_CODE, optional: true, why: 'It reads your notes and adds to them.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function notesSiteBundle ({ version = '1.0.0' } = {}) {
  const files = notesSiteFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'notes.example',
      name: 'Notes site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [NOTES_CODE, SCRIBE_CODE],
      integrations: notesSiteIntegrations()
    })
  }
}
