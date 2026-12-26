import AdmZip from 'adm-zip'
import { mkdirSync, mkdtempSync, readdirSync, statSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readSiteFiles, writeArchive } from '../site-archive-runner.js'

const made: string[] = []
function tempDir (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-site-archive-'))
  made.push(dir)
  return dir
}
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('readSiteFiles', () => {
  it('lists files in order with forward-slash names, and counts their bytes', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'dir', 'deep'), { recursive: true })
    writeFileSync(join(root, 'b.txt'), 'bb')
    writeFileSync(join(root, 'a.txt'), 'a')
    writeFileSync(join(root, 'dir', 'deep', 'ü.txt'), 'xyz')
    const read = await readSiteFiles(root, 1000)
    expect(read).toMatchObject({ ok: true, bytes: 6, skipped: 0 })
    if (read.ok) expect(read.entries.map((entry) => entry.name)).toEqual(['files/a.txt', 'files/b.txt', 'files/dir/deep/ü.txt'])
  })

  it('holds no files for a folder that is not there', async () => {
    expect(await readSiteFiles(join(tempDir(), 'missing'), 1000)).toEqual({ ok: true, entries: [], bytes: 0, skipped: 0 })
  })

  it('leaves out a symbolic link, to a file or to a folder', async () => {
    const root = tempDir()
    const outside = tempDir()
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    writeFileSync(join(root, 'real.txt'), 'r')
    symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'))
    symlinkSync(outside, join(root, 'linked-dir'))
    const read = await readSiteFiles(root, 1000)
    expect(read.ok && read.entries.map((entry) => entry.name)).toEqual(['files/real.txt'])
  })

  it('refuses before reading past the cap', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'a'), 'x'.repeat(10))
    writeFileSync(join(root, 'b'), 'x'.repeat(10))
    expect(await readSiteFiles(root, 15)).toEqual({ ok: false, reason: 'too-large' })
    expect((await readSiteFiles(root, 20)).ok).toBe(true)
  })

  it('skips the path it is told to leave out and a file whose name an archive cannot carry', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'keep.txt'), 'k')
    writeFileSync(join(root, 'old.zip'), 'zzz')
    if (process.platform !== 'win32') writeFileSync(join(root, 'back\\slash'), 'b')
    const read = await readSiteFiles(root, 1000, join(root, 'old.zip'))
    expect(read.ok && read.entries.map((entry) => entry.name)).toEqual(['files/keep.txt'])
    if (process.platform !== 'win32') expect(read.ok && read.skipped).toBe(1)
  })
})

describe('writeArchive', () => {
  it.skipIf(process.platform === 'win32')('makes a file only its owner can read, also over a wider one, since it can hold sign-ins', async () => {
    const dir = tempDir()
    const target = join(dir, 'site.orivon-site.zip')
    writeFileSync(target, 'old', { mode: 0o644 })
    writeFileSync(join(dir, '.site.orivon-site.zip.partial'), 'left over', { mode: 0o644 })
    await writeArchive(target, [{ name: 'orivon-export.json', data: Buffer.from('{}') }])
    expect(statSync(target).mode & 0o777).toBe(0o600)
  })

  it('writes a zip that reads back whole, through a hidden file that is gone afterwards', async () => {
    const dir = tempDir()
    const target = join(dir, 'site.orivon-site.zip')
    await writeArchive(target, [{ name: 'orivon-export.json', data: Buffer.from('{}') }, { name: 'files/ü.txt', data: Buffer.from('héllo') }])
    expect(readdirSync(dir)).toEqual(['site.orivon-site.zip'])
    const zip = new AdmZip(target)
    expect(zip.getEntries().map((entry) => entry.entryName).sort()).toEqual(['files/ü.txt', 'orivon-export.json'])
    expect(zip.readAsText('files/ü.txt')).toBe('héllo')
  })

  it('replaces a file already there', async () => {
    const dir = tempDir()
    const target = join(dir, 'a.zip')
    writeFileSync(target, 'old')
    await writeArchive(target, [{ name: 'orivon-export.json', data: Buffer.from('{}') }])
    expect(new AdmZip(target).getEntries()).toHaveLength(1)
  })

  it('leaves no hidden file when the write fails', async () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'taken'))
    await expect(writeArchive(join(dir, 'taken'), [{ name: 'a', data: Buffer.from('a') }])).rejects.toThrow()
    expect(readdirSync(dir)).toEqual(['taken'])
  })
})
