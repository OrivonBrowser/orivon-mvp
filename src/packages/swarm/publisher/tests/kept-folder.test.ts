import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, MAX_SCAN_FILES, MAX_SCAN_FOLDERS } from '../../../../main/publish-scan/limits.js'
import type { FileAnswer, FolderAnswer, FolderListing, ScanSource } from '../../../../main/publish-scan/types.js'
import { listKept, readKept } from '../kept-folder.js'

type Tree = Readonly<Record<string, readonly FolderListing[] | Uint8Array>>

const file = (name: string, size: number): FolderListing => ({ name, kind: 'file', size })
const folder = (name: string): FolderListing => ({ name, kind: 'folder', size: 0 })

/** A kept folder as the scan reads it: a map from a path to its entries, or to a file's bytes. */
function source (tree: Tree, over: { readonly folder?: (path: string) => FolderAnswer | undefined, readonly file?: (path: string) => FileAnswer | undefined } = {}): ScanSource {
  return {
    async folder (path): Promise<FolderAnswer> {
      const forced = over.folder?.(path)
      if (forced !== undefined) return forced
      const found = tree[path]
      if (found === undefined || found instanceof Uint8Array) return { ok: false, failure: 'not-found' }
      return { ok: true, kind: 'folder', entries: found, more: false }
    },
    async file (path): Promise<FileAnswer> {
      const forced = over.file?.(path)
      if (forced !== undefined) return forced
      const found = tree[path]
      return found instanceof Uint8Array ? { ok: true, bytes: found } : { ok: false, failure: 'not-found' }
    }
  }
}

const signal = new AbortController().signal
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('listing a kept folder', () => {
  const tree: Tree = {
    '': [file('index.html', 5), folder('css'), folder('img')],
    css: [file('site.css', 4)],
    img: [file('a.png', 9), folder('deep')],
    'img/deep': [file('b.png', 2)]
  }

  it('lists every file at its path with its size, in path order', async () => {
    const listed = await listKept(source(tree), signal)
    expect(listed).toEqual({ ok: true, files: [
      { path: 'css/site.css', size: 4 }, { path: 'img/a.png', size: 9 }, { path: 'img/deep/b.png', size: 2 }, { path: 'index.html', size: 5 }
    ] })
  })

  it('says a content id that is one file is not a folder', async () => {
    const lone: ScanSource = { folder: async () => ({ ok: true, kind: 'file', entries: [], more: false }), file: async () => ({ ok: true, bytes: bytes('x') }) }
    const listed = await listKept(lone, signal)
    expect(listed).toMatchObject({ ok: false, why: 'not-a-folder' })
  })

  it('stops with words when a folder cannot be listed, and names none of its paths', async () => {
    const listed = await listKept(source(tree, { folder: (path) => path === 'css' ? { ok: false, failure: 'unavailable' } : undefined }), signal)
    expect(listed).toMatchObject({ ok: false, why: 'unreadable' })
    expect(JSON.stringify(listed)).not.toContain('css')
  })

  it('stops for an entry that is neither a file nor a folder, rather than leaving it out', async () => {
    const listed = await listKept(source({ '': [file('index.html', 1), { name: 'link', kind: 'other', size: 0 }] }), signal)
    expect(listed).toMatchObject({ ok: false, why: 'unreadable' })
  })

  it('stops for a name the archive cannot hold', async () => {
    for (const name of ['a\\b', 'x\ny', '..', 'a?b']) {
      const listed = await listKept(source({ '': [file(name, 1)] }), signal)
      expect(listed, name).toMatchObject({ ok: false, why: 'path' })
    }
  })

  it('stops for a file larger than the browser reads whole', async () => {
    const listed = await listKept(source({ '': [file('movie.mp4', MAX_FILE_BYTES + 1)] }), signal)
    expect(listed).toMatchObject({ ok: false, why: 'file-size' })
  })

  it('stops past the files, folders or depth the scan reads', async () => {
    const many: Tree = { '': Array.from({ length: MAX_SCAN_FILES + 1 }, (_, at) => file(`f${String(at)}`, 1)) }
    expect(await listKept(source(many), signal)).toMatchObject({ ok: false, why: 'count' })
    const wide: Tree = { '': Array.from({ length: MAX_SCAN_FOLDERS + 1 }, (_, at) => folder(`d${String(at)}`)) }
    for (let at = 0; at <= MAX_SCAN_FOLDERS; at += 1) (wide as Record<string, readonly FolderListing[]>)[`d${String(at)}`] = []
    expect(await listKept(source(wide), signal)).toMatchObject({ ok: false, why: 'count' })
    const deep: Record<string, readonly FolderListing[]> = {}
    let path = ''
    for (let level = 0; level < 20; level += 1) {
      deep[path] = [folder('d')]
      path = path === '' ? 'd' : `${path}/d`
    }
    deep[path] = [file('f', 1)]
    expect(await listKept(source(deep), signal)).toMatchObject({ ok: false, why: 'count' })
  })

  it('stops when the host says the folder holds more entries than it listed', async () => {
    const more = source({ '': [file('a', 1)] }, { folder: () => ({ ok: true, kind: 'folder', entries: [file('a', 1)], more: true }) })
    expect(await listKept(more, signal)).toMatchObject({ ok: false, why: 'count' })
  })

  it('throws nothing and says cancelled when the call ended', async () => {
    const gone = new AbortController()
    gone.abort()
    expect(await listKept(source({ '': [file('a', 1)] }), gone.signal)).toMatchObject({ ok: false, why: 'cancelled' })
  })
})

describe('reading a kept folder', () => {
  const files = [{ path: 'a.txt', size: 3 }, { path: 'd/b.txt', size: 4 }]
  const tree: Tree = { 'a.txt': bytes('abc'), 'd/b.txt': bytes('defg') }

  it('answers every file\'s bytes at its path', async () => {
    const read = await readKept(source(tree), files, signal)
    expect(read.ok && read.files.map((each) => [each.path, new TextDecoder().decode(each.bytes)])).toEqual([['a.txt', 'abc'], ['d/b.txt', 'defg']])
  })

  it('stops when a file cannot be read, or reads a different size than it was listed with', async () => {
    expect(await readKept(source(tree, { file: (path) => path === 'd/b.txt' ? { ok: false, failure: 'unavailable' } : undefined }), files, signal)).toMatchObject({ ok: false, why: 'unreadable' })
    expect(await readKept(source({ ...tree, 'a.txt': bytes('abcd') }), files, signal)).toMatchObject({ ok: false, why: 'changed' })
  })

  it('says cancelled when the call ended', async () => {
    const gone = new AbortController()
    gone.abort()
    expect(await readKept(source(tree), files, gone.signal)).toMatchObject({ ok: false, why: 'cancelled' })
  })
})
