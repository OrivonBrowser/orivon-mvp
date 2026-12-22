// test:changed reads src/main/install/
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withFirstPassWrites } from '../first-pass-writes.js'

const group = vi.hoisted(() => ({ open: false, defers: null as ((path: string) => boolean) | null, settle: null as ((files: number) => void) | null }))

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>(),
  groupNewFiles: (defers: (path: string) => boolean) => {
    group.open = true
    group.defers = defers
    return async () => {
      group.open = false
      return await new Promise<number>((resolve) => { group.settle = resolve })
    }
  }
}))

describe('withFirstPassWrites', () => {
  beforeEach(() => { group.open = false; group.defers = null; group.settle = null })

  it('holds a group open for the pass, closes it after, and answers before the close has ended', async () => {
    const lines: string[] = []
    const answer = await withFirstPassWrites('/profile', async () => { expect(group.open).toBe(true); return 'done' }, (line) => { lines.push(line) })
    expect(answer).toBe('done')
    expect(group.open).toBe(false)
    expect(lines).toEqual([])
    group.settle?.(3)
    await vi.waitFor(() => { expect(lines).toHaveLength(1) })
    expect(lines[0]).toMatch(/^\[preinstalled\] 3 files of the first pass were made durable in \d+ ms$/)
  })

  it('closes the group when the pass throws, and says nothing when no file waited', async () => {
    const lines: string[] = []
    await expect(withFirstPassWrites('/profile', async () => { throw new Error('the pass failed') }, (line) => { lines.push(line) })).rejects.toThrow('the pass failed')
    expect(group.open).toBe(false)
    group.settle?.(0)
    await Promise.resolve()
    expect(lines).toEqual([])
  })

  it('names only the lists the next start can make again', async () => {
    void withFirstPassWrites('/profile', async () => undefined, () => {})
    const at = (name: string): boolean => group.defers?.(join('/profile', 'integrations', name)) === true
    expect(['preinstalled-sites.json', 'releases-owed.json', 'claims-landed.json'].map(at)).toEqual([true, true, true])
    expect(['installed.json', 'builtins.json', 'grants.json', 'package-names.json'].map(at)).toEqual([false, false, false, false])
    expect(group.defers?.(join('/profile', 'identity', 'seed.json'))).toBe(false)
  })

  it('is what the first pass of a start runs in, and no other pass', () => {
    const wiring = readFileSync(fileURLToPath(new URL('../../install/integration-install-subsystem.ts', import.meta.url)), 'utf8')
    expect(wiring.match(/\bwithFirstPassWrites\(/g)).toHaveLength(1)
    expect(wiring).toMatch(/withFirstPassWrites\([^\n]*startPreinstalls\(notForCarried\(listed\.packets\)\)/)
  })
})
