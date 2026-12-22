// The bare-echo app's worker pack lists exactly the files under worker/, with their sizes and hashes: a change to the worker
// that is not followed by `node test/apps/bare-echo/write-pack.mjs` fails here, before an end-to-end run reads a stale pack.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PACK_FOLDER, PACK_FORMAT, packJsonOf } from '../apps/bare-echo/write-pack.mjs'
import { parsePack } from '../../src/main/bare/pack.js'
import { LIMITS } from '../../src/contracts/index.js'

describe('the bare-echo worker pack', () => {
  it('is the list its files give now', () => {
    expect(readFileSync(join(PACK_FOLDER, 'pack.json'), 'utf8')).toBe(packJsonOf())
  })

  it('is a pack the host accepts, and lists the entries the manifest names', () => {
    const parsed = parsePack(readFileSync(join(PACK_FOLDER, 'pack.json')), { maxFiles: LIMITS.barePackMaxFiles, maxBytes: LIMITS.barePackMaxBytes })
    expect(parsed.ok).toBe(true)
    const manifest = JSON.parse(readFileSync(join(PACK_FOLDER, '..', '.well-known', 'orivon.json'), 'utf8')) as { assets: string[], capabilities: { bare: { worker: { pack: string, entries: string[] } } } }
    const listed = parsed.ok ? parsed.pack.files.map((file) => file.path) : []
    expect(manifest.capabilities.bare.worker.pack).toBe('worker/')
    for (const entry of manifest.capabilities.bare.worker.entries) expect(listed).toContain(entry)
    // An installed app's pack is read from its pinned bundle, which holds only the files the manifest lists.
    expect([...manifest.assets].sort()).toEqual(['page.js', 'worker/pack.json', ...listed.map((path) => `worker/${path}`)].sort())
    expect(PACK_FORMAT).toBe('orivon-bare-pack/1')
  })
})
