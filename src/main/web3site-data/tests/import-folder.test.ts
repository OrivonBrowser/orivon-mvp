import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_IMPORT_BYTES, MAX_IMPORT_ENTRIES, copyImportFolder, nameProblem, walkImportFolder } from '../import-folder.js'

const made: string[] = []
function tempDir (): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-import-folder-'))
  made.push(dir)
  return dir
}
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('walkImportFolder', () => {
  it('lists files and folders in order, empty folders included, with forward slashes', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'b.txt'), 'bb')
    mkdirSync(join(root, 'sub', 'deep'), { recursive: true })
    mkdirSync(join(root, 'empty'))
    writeFileSync(join(root, 'sub', 'a.txt'), 'a')
    const walked = await walkImportFolder(root)
    expect(walked).toEqual({ ok: true, folder: { files: [{ relative: 'b.txt', size: 2 }, { relative: 'sub/a.txt', size: 1 }], folders: ['empty', 'sub', 'sub/deep'], bytes: 3 } })
  })

  it('refuses a symbolic link, named by its path in the folder', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'sub'))
    writeFileSync(join(root, 'real.txt'), 'x')
    symlinkSync(join(root, 'real.txt'), join(root, 'sub', 'link.txt'))
    expect(await walkImportFolder(root)).toEqual({ ok: false, reason: 'link', name: 'sub/link.txt' })
  })

  it('refuses a link to a folder without following it', async () => {
    const root = tempDir()
    const elsewhere = tempDir()
    writeFileSync(join(elsewhere, 'secret.txt'), 's')
    symlinkSync(elsewhere, join(root, 'out'))
    expect(await walkImportFolder(root)).toEqual({ ok: false, reason: 'link', name: 'out' })
  })

  it.skipIf(process.platform === 'win32')('refuses a pipe', async () => {
    const root = tempDir()
    expect(spawnSync('mkfifo', [join(root, 'pipe')]).status).toBe(0)
    expect(await walkImportFolder(root)).toEqual({ ok: false, reason: 'special', name: 'pipe' })
  })

  it('refuses more than 50 000 entries, counting folders', async () => {
    const root = tempDir()
    for (let i = 0; i < MAX_IMPORT_ENTRIES; i += 1) writeFileSync(join(root, `f${String(i)}`), '')
    expect((await walkImportFolder(root)).ok).toBe(true)
    writeFileSync(join(root, 'one-more'), '')
    expect(await walkImportFolder(root)).toEqual({ ok: false, reason: 'too-many' })
  }, 60_000)

  it('refuses more than 1 GiB of files', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'big'), '')
    truncateSync(join(root, 'big'), MAX_IMPORT_BYTES)
    expect((await walkImportFolder(root)).ok).toBe(true)
    writeFileSync(join(root, 'one-byte'), 'x')
    expect(await walkImportFolder(root)).toEqual({ ok: false, reason: 'too-large' })
  })

  it('refuses a name the host cannot hold', async () => {
    const root = tempDir()
    writeFileSync(join(root, 'ok.txt'), '')
    mkdirSync(join(root, 'sub'))
    writeFileSync(join(root, 'sub', 'aux.txt'), '')
    expect(await walkImportFolder(root, { platform: 'win32' })).toEqual({ ok: false, reason: 'name', name: 'sub/aux.txt' })
    expect((await walkImportFolder(root, { platform: 'linux' })).ok).toBe(true)
  })

  it('refuses a superscript device name inside the folder', async () => {
    const root = tempDir()
    mkdirSync(join(root, 'sub'))
    writeFileSync(join(root, 'sub', 'LPT\u00b2.txt'), '')
    expect(await walkImportFolder(root, { platform: 'win32' })).toEqual({ ok: false, reason: 'name', name: 'sub/LPT\u00b2.txt' })
    expect((await walkImportFolder(root, { platform: 'linux' })).ok).toBe(true)
  })

  it('says unreadable for a folder that is not there', async () => {
    expect(await walkImportFolder(join(tempDir(), 'missing'))).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('nameProblem', () => {
  it.each(['', '.', '..', 'a\nb', 'a\u0000b'])('refuses %j anywhere', (name) => {
    expect(nameProblem(name, 'linux')).toBe(true)
  })
  it.each(['CON', 'nul.txt', 'a:b', 'a?b', 'a|b', 'trailing.', 'trailing '])('refuses %j on Windows only', (name) => {
    expect(nameProblem(name, 'win32')).toBe(true)
    expect(nameProblem(name, 'linux')).toBe(false)
  })
  it.each(['COM\u00b9', 'com\u00b2.txt', 'LPT\u00b3', 'lpt\u00b9.log', 'CONIN$', 'conout$.txt'])('refuses the device name %j on Windows only', (name) => {
    expect(nameProblem(name, 'win32')).toBe(true)
    expect(nameProblem(name, 'linux')).toBe(false)
  })
  it.each(['COM0', 'COM\u2074', 'COM\u00b9a', 'LPT', 'CONIN', 'conin$x', 'CONSOLE'])('keeps %j, which is no device', (name) => {
    expect(nameProblem(name, 'win32')).toBe(false)
  })
  it('keeps non-ASCII names', () => {
    expect(nameProblem('résumé-日本語.txt', 'win32')).toBe(false)
  })
})

describe('copyImportFolder', () => {
  it('copies the files and the empty folders and counts the bytes', async () => {
    const root = tempDir()
    const target = tempDir()
    mkdirSync(join(root, 'sub'))
    mkdirSync(join(root, 'empty'))
    writeFileSync(join(root, 'sub', 'a.txt'), 'hello')
    const walked = await walkImportFolder(root)
    if (!walked.ok) throw new Error('walk failed')
    expect(await copyImportFolder(root, walked.folder, target)).toBe(5)
    expect(readFileSync(join(target, 'sub', 'a.txt'), 'utf8')).toBe('hello')
    expect((await walkImportFolder(target)).ok && true).toBe(true)
  })

  it('stops when a file became a link after the walk', async () => {
    const root = tempDir()
    const target = tempDir()
    writeFileSync(join(root, 'a.txt'), 'x')
    writeFileSync(join(root, 'outside'), 'secret')
    const walked = await walkImportFolder(root)
    if (!walked.ok) throw new Error('walk failed')
    rmSync(join(root, 'a.txt'))
    symlinkSync(join(root, 'outside'), join(root, 'a.txt'))
    await expect(copyImportFolder(root, walked.folder, target)).rejects.toThrow('no longer a plain file')
  })
})
