// A person who deletes a site must not keep its Swarm chunks or the floors of its feeds on disk, so the package deletes the files an earlier build kept in the profile when it starts,
// through its door: every chunk file whichever salt named it, with its side files, and no other file. The deletion itself, over a real directory, is `../move/tests/swarm-chunk-sweep.test.ts`.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerSwarmPackage } from '../index.js'
import type { SwarmPackageDeps } from '../index.js'
import { swarmChunkFile } from '../move/swarm-chunk-files.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
vi.mock('../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: () => undefined }))

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** A profile folder whose verifier folder holds the chunk files of two salts, with their side files, and a file that is not theirs. */
const profileWithEarlierFiles = (): { readonly folder: string, readonly directory: string } => {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-start-'))
  folders.push(folder)
  const directory = join(folder, 'verifier')
  mkdirSync(directory, { recursive: true })
  const earlier = [swarmChunkFile('ab'.repeat(32)), swarmChunkFile('cd'.repeat(32))]
  for (const name of [...earlier, ...earlier.map((file) => `${file}-wal`), 'swarm-feed-indexes.json', 'checkpoint.json']) writeFileSync(join(directory, name), 'x')
  return { folder, directory }
}

const start = (folder: string | undefined, isPrivate = false): void => {
  const integrations: SwarmPackageDeps['integrations'] = { entries: () => [], change: () => ({ ok: true, entries: [] }) as never, onChange: () => () => {}, revocationOf: () => undefined }
  registerSwarmPackage({ isPrivate, publish: () => {}, folder, broker: () => undefined, integrations })
}

describe('the package at its start', () => {
  it('deletes every Swarm chunk file an earlier build kept, whatever salt named it, and the list of followed feeds, and leaves every other file', async () => {
    const { folder, directory } = profileWithEarlierFiles()
    start(folder)
    await vi.waitFor(() => { expect(readdirSync(directory).filter((name) => name.startsWith('swarm-chunks-') || name.startsWith('swarm-feed-indexes'))).toEqual([]) })
    expect(existsSync(join(directory, 'checkpoint.json'))).toBe(true)
  })

  it('deletes them in a private session as well', async () => {
    const { folder, directory } = profileWithEarlierFiles()
    start(folder, true)
    await vi.waitFor(() => { expect(readdirSync(directory)).toEqual(['checkpoint.json']) })
  })

  it('deletes nothing and fails nowhere when no profile folder is given', () => {
    expect(() => { start(undefined) }).not.toThrow()
  })
})
