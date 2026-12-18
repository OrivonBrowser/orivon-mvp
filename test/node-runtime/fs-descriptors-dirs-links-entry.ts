// Bundled against the shim by ./e2e-fs-descriptors-dirs-links.test.ts into the fixture app's page script: four `fs` calls
// a Node program makes on its own files. `writev` on a descriptor and on a file handle, `opendir` and the `Dir` it
// returns, `closeSync` of a descriptor from `fs.open`, and symbolic links (`symlink`, `readlink`, `lstat`, a read through
// the link, a listing with file types). Node 24 gives the same answers to every case, except the one marked as Orivon's:
// a link leaving the app's files, which Node would follow.

import * as fs from 'fs'
import * as path from 'path'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

export interface FsDescriptorsDirsLinksResults {
  readonly writev?: {
    /** `fs.writev` at the descriptor's cursor, twice, then at a position, then at the cursor again: what each wrote, and the file. */
    readonly descriptor: Outcome<{ cursor: Written, continued: Written, positional: Written, cursorAfterPositional: Written, file: string }>
    /** `FileHandle#writev`: at the cursor and at a position, and the file. */
    readonly handle: Outcome<{ cursor: Written, positional: Written, file: string }>
  }
  readonly opendir?: {
    readonly promise: Outcome<{ isDir: boolean, path: string, entries: Entry[], readAfterEnd: string, closeAfterEnd: string }>
    readonly callback: Outcome<{ isDir: boolean, entries: Entry[] }>
    /** The code each form of `opendir` fails with for a path that is not there. */
    readonly missing: Outcome<{ promise: string, callback: string }>
  }
  readonly closeSync?: Outcome<{
    returned: string, writeAfter: string, closeAfter: string, file: string
  }>
  readonly links?: {
    readonly made: Outcome<{ again: string, targets: Record<string, string> }>
    readonly lstat: Outcome<Record<string, { link: boolean, file: boolean, size: number }>>
    readonly stat: Outcome<{ link: boolean, file: boolean, size: number }>
    readonly reads: Outcome<Record<string, string>>
    readonly folder: Outcome<{ listed: string[], writtenThrough: string }>
    readonly listing: Outcome<Record<string, { link: boolean, file: boolean, directory: boolean }>>
    /** Orivon's: a link that leaves the app's files is made, and reading through it fails like any path outside them. */
    readonly outside: Outcome<{ made: string, read: string }>
  }
  readonly error?: string
}

interface Written { readonly bytesWritten: number, readonly sameBuffers: boolean }
interface Entry { readonly name: string, readonly file: boolean, readonly directory: boolean }

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const codeOf = (error: unknown): string => (error as { code?: string }).code ?? String(error)
const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : 1)

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** The code `step` fails with, or `'no error'`. A call that throws before it returns a promise counts as failing. */
async function failure (step: () => unknown): Promise<string> {
  try { await step(); return 'no error' } catch (error) { return codeOf(error) }
}

async function open (file: string, flags: string): Promise<number> {
  return await new Promise((resolve, reject) => { fs.open(file, flags, (error, fd) => { if (error === null) resolve(fd); else reject(error) }) })
}

/** `fs.writev` of `buffers`, at `position` or, with none, at the descriptor's cursor. */
async function writevCall (fd: number, buffers: NodeJS.ArrayBufferView[], position?: number): Promise<Written> {
  return await new Promise((resolve, reject) => {
    const done = (error: Error | null, bytesWritten: number, returned: readonly NodeJS.ArrayBufferView[]): void => {
      if (error === null) resolve({ bytesWritten, sameBuffers: returned === buffers }); else reject(error)
    }
    if (position === undefined) fs.writev(fd, buffers, done); else fs.writev(fd, buffers, position, done)
  })
}

async function writevOnDescriptor (): Promise<NonNullable<NonNullable<FsDescriptorsDirsLinksResults['writev']>['descriptor']>> {
  await fs.promises.mkdir('writev', { recursive: true })
  const fd = await open('writev/descriptor.bin', 'w+')
  try {
    // A typed array and a DataView are each their own bytes; the views are written in order, as one write.
    const cursor = await writevCall(fd, [encode('ab'), new DataView(encode('cde').buffer)])
    const continued = await writevCall(fd, [encode('f')])
    const positional = await writevCall(fd, [encode('XY'), encode('Z')], 1)
    // A write at a position leaves the cursor where it was, after 'abcdef'.
    const cursorAfterPositional = await writevCall(fd, [encode('g')])
    return { cursor, continued, positional, cursorAfterPositional, file: await fs.promises.readFile('writev/descriptor.bin', 'utf8') }
  } finally {
    await new Promise<void>((resolve) => { fs.close(fd, () => { resolve() }) })
  }
}

async function writevOnHandle (): Promise<NonNullable<NonNullable<FsDescriptorsDirsLinksResults['writev']>['handle']>> {
  await fs.promises.mkdir('writev', { recursive: true })
  const handle = await fs.promises.open('writev/handle.bin', 'w+')
  try {
    const first = [encode('12'), encode('345')]
    const cursor = await handle.writev(first)
    const positional = await handle.writev([encode('X')], 1)
    return {
      cursor: { bytesWritten: cursor.bytesWritten, sameBuffers: cursor.buffers === first },
      positional: { bytesWritten: positional.bytesWritten, sameBuffers: positional.buffers.length === 1 },
      file: await fs.promises.readFile('writev/handle.bin', 'utf8')
    }
  } finally {
    await handle.close()
  }
}

async function entriesOf (dir: fs.Dir): Promise<Entry[]> {
  const entries: Entry[] = []
  for await (const dirent of dir) entries.push({ name: dirent.name, file: dirent.isFile(), directory: dirent.isDirectory() })
  return entries.sort(byName)
}

async function opendirCases (): Promise<NonNullable<FsDescriptorsDirsLinksResults['opendir']>> {
  await fs.promises.mkdir('listed/sub', { recursive: true })
  await fs.promises.writeFile('listed/a.txt', 'a')
  await fs.promises.writeFile('listed/b.txt', 'bb')
  return {
    promise: await attempt(async () => {
      const dir = await fs.promises.opendir('listed')
      const isDir = dir instanceof fs.Dir
      const entries = await entriesOf(dir)
      // The loop closed the Dir when it ended.
      return {
        isDir,
        path: dir.path,
        entries,
        readAfterEnd: await failure(async () => await dir.read()),
        closeAfterEnd: await failure(async () => await dir.close())
      }
    }),
    callback: await attempt(async () => {
      const dir = await new Promise<fs.Dir>((resolve, reject) => { fs.opendir('listed', (error, opened) => { if (error === null) resolve(opened); else reject(error) }) })
      return { isDir: dir instanceof fs.Dir, entries: await entriesOf(dir) }
    }),
    missing: await attempt(async () => ({
      promise: await failure(async () => await fs.promises.opendir('listed/no-such-folder')),
      callback: await new Promise<string>((resolve) => { fs.opendir('listed/no-such-folder', (error) => { resolve(error === null ? 'no error' : codeOf(error)) }) })
    }))
  }
}

/** A descriptor from `fs.open`, closed with `closeSync`: it returns at once, the descriptor is gone, and what was written is on disk. */
async function closeSyncCase (): Promise<NonNullable<FsDescriptorsDirsLinksResults['closeSync']>> {
  await fs.promises.mkdir('closed', { recursive: true })
  const text = encode('written before the close')
  const fd = await open('closed/lock.txt', 'w')
  await new Promise<void>((resolve, reject) => { fs.write(fd, text, 0, text.length, null, (error) => { if (error === null) resolve(); else reject(error) }) })
  const returned = fs.closeSync(fd)
  const writeAfter = await new Promise<string>((resolve) => { fs.write(fd, text, 0, text.length, null, (error) => { resolve(error === null ? 'no error' : codeOf(error)) }) })
  const closeAfter = await failure(() => { fs.closeSync(fd) })
  return { returned: String(returned), writeAfter, closeAfter, file: await fs.promises.readFile('closed/lock.txt', 'utf8') }
}

const listingOf = async (folder: string): Promise<Record<string, { link: boolean, file: boolean, directory: boolean }>> => {
  const listing: Record<string, { link: boolean, file: boolean, directory: boolean }> = {}
  for (const dirent of await fs.promises.readdir(folder, { withFileTypes: true })) {
    listing[dirent.name] = { link: dirent.isSymbolicLink(), file: dirent.isFile(), directory: dirent.isDirectory() }
  }
  return listing
}

async function linkCases (): Promise<NonNullable<FsDescriptorsDirsLinksResults['links']>> {
  await fs.promises.mkdir('links/folder', { recursive: true })
  await fs.promises.writeFile('links/target.txt', 'the target bytes')
  const absolute = path.join(process.cwd(), 'links/target.txt')
  const names = { relative: 'target.txt', callback: 'target.txt', absolute, folder: 'folder' }
  const made = await attempt(async () => {
    await fs.promises.symlink(names.relative, 'links/relative.txt')
    await new Promise<void>((resolve, reject) => { fs.symlink(names.callback, 'links/callback.txt', (error) => { if (error === null) resolve(); else reject(error) }) })
    await fs.promises.symlink(names.absolute, 'links/absolute.txt')
    await fs.promises.symlink(names.folder, 'links/folder-link')
    const targets: Record<string, string> = {}
    targets.relative = await fs.promises.readlink('links/relative.txt')
    targets.callback = await new Promise<string>((resolve, reject) => { fs.readlink('links/callback.txt', (error, target) => { if (error === null) resolve(target); else reject(error) }) })
    targets.absolute = await fs.promises.readlink('links/absolute.txt')
    targets.folder = await fs.promises.readlink('links/folder-link')
    return { again: await failure(async () => await fs.promises.symlink('target.txt', 'links/relative.txt')), targets }
  })
  const shapeOf = (stats: fs.Stats): { link: boolean, file: boolean, size: number } => ({ link: stats.isSymbolicLink(), file: stats.isFile(), size: stats.size })
  return {
    made,
    lstat: await attempt(async () => ({
      relative: shapeOf(await fs.promises.lstat('links/relative.txt')),
      target: shapeOf(await fs.promises.lstat('links/target.txt'))
    })),
    stat: await attempt(async () => shapeOf(await fs.promises.stat('links/relative.txt'))),
    reads: await attempt(async () => ({
      relative: await fs.promises.readFile('links/relative.txt', 'utf8'),
      callback: await fs.promises.readFile('links/callback.txt', 'utf8'),
      absolute: await fs.promises.readFile('links/absolute.txt', 'utf8')
    })),
    folder: await attempt(async () => {
      await fs.promises.writeFile('links/folder/inside.txt', 'in the folder')
      return { listed: await fs.promises.readdir('links/folder-link'), writtenThrough: await fs.promises.readFile('links/folder-link/inside.txt', 'utf8') }
    }),
    listing: await attempt(async () => await listingOf('links')),
    outside: await attempt(async () => {
      await fs.promises.symlink('/etc/hostname', 'links/outside.txt')
      return { made: await fs.promises.readlink('links/outside.txt'), read: await failure(async () => await fs.promises.readFile('links/outside.txt')) }
    })
  }
}

async function run (): Promise<FsDescriptorsDirsLinksResults> {
  return {
    writev: { descriptor: await attempt(writevOnDescriptor), handle: await attempt(writevOnHandle) },
    opendir: await opendirCases(),
    closeSync: await attempt(closeSyncCase),
    links: await linkCases()
  }
}

;(globalThis as unknown as { fsDescriptorsDirsLinksE2e: { run: () => Promise<FsDescriptorsDirsLinksResults> } }).fsDescriptorsDirsLinksE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
