import { appendFileSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import type { BigIntStats } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_ASSET_BYTES } from '../../../broker/policy/bundle-hash.js'
import { MAX_BUNDLE_ENTRIES } from '../../../broker/policy/canonical-path.js'
import { listedFiles } from '../../shipped-bundle/listed-files.js'
import { MAX_FOLDER_BYTES, readFolderFiles, readUnchanged } from '../folder-files.js'

const folders: string[] = []
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

/** A folder holding the given files (by relative path, with a text each). */
function folderOf (files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'orivon-unpacked-'))
  folders.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const onPosix = it.skipIf(process.platform === 'win32')

async function paths (root: string): Promise<string[]> {
  const read = await readFolderFiles(root)
  if (!('files' in read)) throw new Error(`refused: ${read.refused}`)
  return [...read.files.keys()].sort()
}

async function refusal (root: string): Promise<string> {
  const read = await readFolderFiles(root)
  if (!('refused' in read)) throw new Error('not refused')
  return read.refused
}

describe('the files of a folder', () => {
  it('are read by canonical path, with the manifest under its well-known path and the bytes as written', async () => {
    const root = folderOf({ 'index.html': '<!doctype html>', '.well-known/orivon.json': '{"id":"x"}', 'img/logo.png': 'png' })
    const read = await readFolderFiles(root)
    if (!('files' in read)) throw new Error(read.refused)
    expect([...read.files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/img/logo.png', '/index.html'])
    expect(new TextDecoder().decode(read.files.get('/index.html'))).toBe('<!doctype html>')
  })

  it('leave out every name that starts with a dot, but the well-known folder at the top', async () => {
    const root = folderOf({
      'index.html': 'page',
      '.env': 'secret',
      '.DS_Store': 'x',
      '.git/config': 'x',
      'sub/.hidden': 'x',
      'sub/.cache/a.txt': 'x',
      'sub/.well-known/orivon.json': 'x',
      '.well-known/orivon.json': '{}',
      '.well-known/.secret': 'x'
    })
    expect(await paths(root)).toEqual(['/.well-known/orivon.json', '/index.html'])
  })

  it('are named as a request for them would name them: a name is escaped as a URL path escapes it', async () => {
    const root = folderOf({ 'a b.png': 'x', '100%.txt': 'x', 'a+b.js': 'x' })
    expect(await paths(root)).toEqual(['/100%25.txt', '/a%20b.png', '/a+b.js'])
  })

  it('are named by the UTF-8 bytes of a name that is not ASCII, in whichever form of the letter the file system keeps', async () => {
    const [only] = await paths(folderOf({ 'café.js': 'x' }))
    expect(['/caf%C3%A9.js', '/cafe%CC%81.js']).toContain(only)
  })

  onPosix('are named without losing a character a URL would take for its own', async () => {
    const root = folderOf({ 'q?.txt': 'x', 'h#.txt': 'x' })
    expect(await paths(root)).toEqual(['/h%23.txt', '/q%3F.txt'])
  })

  it('hash as the same files do when a site serves them, whatever order the folder lists them in', async () => {
    const manifest = JSON.stringify({ orivonApiVersion: 0, id: 'a.b', name: 'A', version: '1.0.0', entry: 'index.html', assets: ['my app.js'], capabilities: {} })
    const read = await readFolderFiles(folderOf({ '.well-known/orivon.json': manifest, 'index.html': 'page', 'my app.js': 'code', 'extra.txt': 'not listed' }))
    if (!('files' in read)) throw new Error(read.refused)
    const listed = await listedFiles('https://x-12345678.unpacked.invalid', read.files)
    expect(listed.ok && [...listed.listed.keys()].sort()).toEqual(['/.well-known/orivon.json', '/index.html', '/my%20app.js'])
  })

  it('are none, and no refusal, for a folder with nothing in it', async () => {
    const read = await readFolderFiles(folderOf({}))
    expect('files' in read && read.files.size).toBe(0)
  })
})

describe('a folder that is refused', () => {
  it('is named when it is not there or is a file', async () => {
    const root = folderOf({ 'index.html': 'page' })
    expect(await refusal(join(root, 'gone'))).toBe('the folder is not there')
    expect(await refusal(join(root, 'index.html'))).toBe('that is not a folder')
  })

  onPosix('names a link to a file, whatever it points at, and never follows it', async () => {
    const outside = folderOf({ 'secret.txt': 'private' })
    const root = folderOf({ 'index.html': 'page', 'docs/a.txt': 'x' })
    symlinkSync(join(outside, 'secret.txt'), join(root, 'docs', 'link.txt'))
    expect(await refusal(root)).toBe('docs/link.txt is a symbolic link, and a link is never followed')
  })

  onPosix('names a link to a folder', async () => {
    const outside = folderOf({ 'a.txt': 'x' })
    const root = folderOf({ 'index.html': 'page' })
    symlinkSync(outside, join(root, 'assets'), 'dir')
    expect(await refusal(root)).toBe('assets is a symbolic link, and a link is never followed')
  })

  onPosix('names a link at the root of the folder', async () => {
    const real = folderOf({ 'index.html': 'page' })
    const holder = folderOf({})
    symlinkSync(real, join(holder, 'app'), 'dir')
    expect(await refusal(join(holder, 'app'))).toBe('the folder is a symbolic link, and a link is never followed')
  })

  onPosix('leaves a link among the hidden names alone, since nothing under it is read', async () => {
    const outside = folderOf({ 'a.txt': 'x' })
    const root = folderOf({ 'index.html': 'page' })
    symlinkSync(outside, join(root, '.cache'), 'dir')
    expect(await paths(root)).toEqual(['/index.html'])
  })

  onPosix('names a file whose name no site could serve', async () => {
    expect(await refusal(folderOf({ 'index.html': 'page', 'sub/con.txt': 'x' }))).toBe('sub/con.txt has a name no site could serve')
    expect(await refusal(folderOf({ 'a:b.txt': 'x' }))).toBe('a:b.txt has a name no site could serve')
    expect(await refusal(folderOf({ 'back\\slash.txt': 'x' }))).toBe('back\\slash.txt has a name no site could serve')
  })

  onPosix('names the first refused entry in name order, so the same folder is refused for the same one', async () => {
    const root = folderOf({ 'b/x.txt': 'x', 'a/y.txt': 'x' })
    symlinkSync(root, join(root, 'b', 'z'), 'dir')
    symlinkSync(root, join(root, 'a', 'z'), 'dir')
    expect(await refusal(root)).toBe('a/z is a symbolic link, and a link is never followed')
  })

  // Writing and reading back thousands of files outlasts the default 5 s when the whole suite shares the disk.
  it('holds more files than a bundle may', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orivon-unpacked-'))
    folders.push(root)
    for (let i = 0; i <= MAX_BUNDLE_ENTRIES; i += 1) writeFileSync(join(root, `f${String(i)}.txt`), '')
    expect(await refusal(root)).toBe(`the folder holds more than ${String(MAX_BUNDLE_ENTRIES)} files`)
    rmSync(join(root, `f${String(MAX_BUNDLE_ENTRIES)}.txt`))
    expect((await paths(root)).length).toBe(MAX_BUNDLE_ENTRIES)
  }, 30_000)

  onPosix('holds a file larger than an asset may be, which it does not read to find out', async () => {
    const root = folderOf({ 'index.html': 'page', 'big.bin': '' })
    truncateSync(join(root, 'big.bin'), MAX_ASSET_BYTES + 1)
    expect(await refusal(root)).toBe('big.bin is larger than 64 MiB')
  })

  onPosix('holds files that together are more than is read into memory at once', async () => {
    const root = folderOf({})
    const each = MAX_ASSET_BYTES
    for (let i = 0; i <= MAX_FOLDER_BYTES / each; i += 1) {
      writeFileSync(join(root, `part${String(i)}.bin`), '')
      truncateSync(join(root, `part${String(i)}.bin`), each)
    }
    expect(await refusal(root)).toBe('the files of the folder are larger than 512 MiB together')
  })
})

describe('a file that changed between the look at the folder and the read', () => {
  const seen = (path: string): BigIntStats => lstatSync(path, { bigint: true })

  it('is read when it is the same file at the same size', async () => {
    const root = folderOf({ 'a.txt': 'one' })
    await expect(readUnchanged(join(root, 'a.txt'), seen(join(root, 'a.txt')))).resolves.toEqual(new TextEncoder().encode('one'))
  })

  it('is refused when it grew, or another file stands in its place', async () => {
    const root = folderOf({ 'a.txt': 'one', 'b.txt': 'two' })
    const before = seen(join(root, 'a.txt'))
    appendFileSync(join(root, 'a.txt'), ' more')
    await expect(readUnchanged(join(root, 'a.txt'), before)).rejects.toThrow()
    await expect(readUnchanged(join(root, 'b.txt'), before)).rejects.toThrow()
  })

  onPosix('is refused when a link stands where it was', async () => {
    const root = folderOf({ 'a.txt': 'one', 'b.txt': 'two' })
    const before = seen(join(root, 'a.txt'))
    rmSync(join(root, 'a.txt'))
    symlinkSync(join(root, 'b.txt'), join(root, 'a.txt'))
    await expect(readUnchanged(join(root, 'a.txt'), before)).rejects.toThrow()
  })
})
