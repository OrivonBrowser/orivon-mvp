#!/usr/bin/env node
// Writes worker/pack.json, the list of the worker pack's files with their sizes and SHA-256 hashes
// (docs/architecture/capability-api.md section orivon.bare, "The worker pack"). Run it after changing a file under worker/.
// A unit test (test/capabilities/bare-echo-pack.test.ts) recomputes the list and fails when the committed one is stale.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACK_FOLDER = fileURLToPath(new URL('./worker/', import.meta.url))
export const PACK_FORMAT = 'orivon-bare-pack/1'

/** The files of the pack folder, pack.json excepted, in path order. */
function packFiles (folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== 'pack.json')
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/** The text pack.json holds for the files under `folder` now. */
export function packJsonOf (folder = PACK_FOLDER) {
  const files = packFiles(folder).map((path) => {
    const bytes = readFileSync(join(folder, path))
    return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  })
  return `${JSON.stringify({ format: PACK_FORMAT, files }, null, 2)}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(PACK_FOLDER, 'pack.json'), packJsonOf())
  console.log(`wrote ${join(PACK_FOLDER, 'pack.json')}`)
}
