// Bundled against the shim by ./e2e-fs-descriptors-dirs-links.test.ts into the fixture app's page script: four `fs` calls
// a Node program makes on its own files. `writev` on a descriptor and on a file handle, `opendir` and the `Dir` it
// returns, `closeSync` of a descriptor from `fs.open`, and symbolic links (`symlink`, `readlink`, `lstat`, a read through
// the link, a listing with file types). Node 24 gives the same answers to every case, except the one marked as Orivon's:
// a link leaving the app's files, which Node would follow. A run works in a folder of its own, so one repeated after a
// reload does not meet the files of the one before (a link cannot be made twice).

import * as fs from 'fs'
import * as path from 'path'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

export interface FsDescriptorsDirsLinksResults {
  /** The folder of the app's files this run worked in. */
  readonly root?: string
  readonly writev?: {
    /**
     * `fs.writev` at the descriptor's cursor, twice, then at a position, then at the cursor again: what each wrote, and the
     * file. Then the views that are not a whole `Uint8Array` (a `Uint16Array`, a `subarray` and a `DataView` that start inside
     * their buffer), written to a file of their own.
     */
    readonly descriptor: Outcome<{ cursor: Written, continued: Written, positional: Written, cursorAfterPositional: Written, file: string, views: Written, viewsFile: string }>
    /** `FileHandle#writev`: at the cursor, at a position, and at the cursor again, and the file. */
    readonly handle: Outcome<{ cursor: Written, positional: Written, cursorAfterPositional: Written, file: string }>
  }
  readonly opendir?: {
    readonly promise: Outcome<{ isDir: boolean, path: string, entries: Entry[], readAfterEnd: string, closeAfterEnd: string }>
    readonly callback: Outcome<{ isDir: boolean, entries: Entry[] }>
    /** The code each form of `opendir` fails with for a path that is not there. */
    readonly missing: Outcome<{ promise: string, callback: string }>
  }
  readonly closeSync?: Outcome<{
    returned: string, pendingWrite: string, writeAfter: string, closeAfter: string, file: string
  }>
  readonly links?: {
    readonly made: Outcome<{ again: string, overFile: string, targets: Record<string, string> }>
    readonly lstat: Outcome<Record<string, { link: boolean, file: boolean, size: number }>>
    readonly stat: Outcome<{ link: boolean, file: boolean, size: number }>
    readonly reads: Outcome<Record<string, string>>
    readonly folder: Outcome<{ listed: string[], writtenThrough: string }>
    readonly listing: Outcome<Record<string, { link: boolean, file: boolean, directory: boolean }>>
    /**
     * Orivon's: a link that leaves the app's files is made, and reading through it fails like any path outside them. Three
     * links that name a file there (by an absolute path, by `..` out of the link's folder, and by more `..` than there are
     * folders), and a link to a parent folder: a file under it is read, and a path that climbs out through it is refused.
     */
    readonly outside: Outcome<{
      absolute: LinkRead, relative: LinkRead, tooDeep: LinkRead, parent: { inside: string, climbed: string }
    }>
  }
  readonly error?: string
}

interface Written { readonly bytesWritten: number, readonly sameBuffers: boolean }
interface LinkRead { readonly made: string, readonly read: string }
interface Entry { readonly name: string, readonly file: boolean, readonly directory: boolean }

/** The folder of this run, and a path in it. */
let root = ''
const at = (name: string): string => `${root}/${name}`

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
  await fs.promises.mkdir(at('writev'), { recursive: true })
  const fd = await open(at('writev/descriptor.bin'), 'w+')
  const viewsFd = await open(at('writev/views.bin'), 'w+')
  try {
    // A typed array and a DataView are each their own bytes; the views are written in order, as one write.
    const cursor = await writevCall(fd, [encode('ab'), new DataView(encode('cde').buffer)])
    const continued = await writevCall(fd, [encode('f')])
    const positional = await writevCall(fd, [encode('XY'), encode('Z')], 1)
    // A write at a position leaves the cursor where it was, after 'abcdef'.
    const cursorAfterPositional = await writevCall(fd, [encode('g')])
    // A view is its own bytes, not its whole buffer and not its elements: two 16-bit elements are four bytes ('AABB' in either
    // byte order), and a view that starts inside its buffer writes from there and stops where it stops.
    const digits = encode('0123456789')
    const views = await writevCall(viewsFd, [Uint16Array.of(0x4141, 0x4242), digits.subarray(3, 6), new DataView(digits.buffer, digits.byteOffset + 8, 2)])
    return {
      cursor,
      continued,
      positional,
      cursorAfterPositional,
      file: await fs.promises.readFile(at('writev/descriptor.bin'), 'utf8'),
      views,
      viewsFile: await fs.promises.readFile(at('writev/views.bin'), 'utf8')
    }
  } finally {
    await Promise.all([fd, viewsFd].map(async (descriptor) => { await new Promise<void>((resolve) => { fs.close(descriptor, () => { resolve() }) }) }))
  }
}

async function writevOnHandle (): Promise<NonNullable<NonNullable<FsDescriptorsDirsLinksResults['writev']>['handle']>> {
  await fs.promises.mkdir(at('writev'), { recursive: true })
  const handle = await fs.promises.open(at('writev/handle.bin'), 'w+')
  try {
    const first = [encode('12'), encode('345')]
    const cursor = await handle.writev(first)
    const second = [encode('X')]
    const positional = await handle.writev(second, 1)
    // A write at a position leaves the cursor where it was, after '12345'.
    const third = [encode('Z')]
    const cursorAfterPositional = await handle.writev(third)
    return {
      cursor: { bytesWritten: cursor.bytesWritten, sameBuffers: cursor.buffers === first },
      positional: { bytesWritten: positional.bytesWritten, sameBuffers: positional.buffers === second },
      cursorAfterPositional: { bytesWritten: cursorAfterPositional.bytesWritten, sameBuffers: cursorAfterPositional.buffers === third },
      file: await fs.promises.readFile(at('writev/handle.bin'), 'utf8')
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
  await fs.promises.mkdir(at('listed/sub'), { recursive: true })
  await fs.promises.writeFile(at('listed/a.txt'), 'a')
  await fs.promises.writeFile(at('listed/b.txt'), 'bb')
  return {
    promise: await attempt(async () => {
      const dir = await fs.promises.opendir(at('listed'))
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
      const dir = await new Promise<fs.Dir>((resolve, reject) => { fs.opendir(at('listed'), (error, opened) => { if (error === null) resolve(opened); else reject(error) }) })
      return { isDir: dir instanceof fs.Dir, entries: await entriesOf(dir) }
    }),
    missing: await attempt(async () => ({
      promise: await failure(async () => await fs.promises.opendir(at('listed/no-such-folder'))),
      callback: await new Promise<string>((resolve) => { fs.opendir(at('listed/no-such-folder'), (error) => { resolve(error === null ? 'no error' : codeOf(error)) }) })
    }))
  }
}

/**
 * A descriptor from `fs.open`, closed with `closeSync`: it returns at once, a write started before it still lands, the
 * descriptor is gone afterwards, and what was written is on disk.
 */
async function closeSyncCase (): Promise<NonNullable<FsDescriptorsDirsLinksResults['closeSync']>> {
  await fs.promises.mkdir(at('closed'), { recursive: true })
  const text = encode('written before the close')
  const fd = await open(at('closed/lock.txt'), 'w')
  // The write is started and not awaited, so `closeSync` meets a call still in flight: it must close the handle behind that
  // call, not under it.
  const pendingWrite = new Promise<string>((resolve) => { fs.write(fd, text, 0, text.length, null, (error) => { resolve(error === null ? 'no error' : codeOf(error)) }) })
  const returned = fs.closeSync(fd)
  const answered = await pendingWrite
  const writeAfter = await new Promise<string>((resolve) => { fs.write(fd, text, 0, text.length, null, (error) => { resolve(error === null ? 'no error' : codeOf(error)) }) })
  const closeAfter = await failure(() => { fs.closeSync(fd) })
  return { returned: String(returned), pendingWrite: answered, writeAfter, closeAfter, file: await fs.promises.readFile(at('closed/lock.txt'), 'utf8') }
}

const listingOf = async (folder: string): Promise<Record<string, { link: boolean, file: boolean, directory: boolean }>> => {
  const listing: Record<string, { link: boolean, file: boolean, directory: boolean }> = {}
  for (const dirent of await fs.promises.readdir(folder, { withFileTypes: true })) {
    listing[dirent.name] = { link: dirent.isSymbolicLink(), file: dirent.isFile(), directory: dirent.isDirectory() }
  }
  return listing
}

async function linkCases (): Promise<NonNullable<FsDescriptorsDirsLinksResults['links']>> {
  await fs.promises.mkdir(at('links/folder'), { recursive: true })
  await fs.promises.writeFile(at('links/target.txt'), 'the target bytes')
  const absolute = path.join(process.cwd(), at('links/target.txt'))
  const names = { relative: 'target.txt', callback: 'target.txt', absolute, folder: 'folder' }
  const made = await attempt(async () => {
    await fs.promises.symlink(names.relative, at('links/relative.txt'))
    await new Promise<void>((resolve, reject) => { fs.symlink(names.callback, at('links/callback.txt'), (error) => { if (error === null) resolve(); else reject(error) }) })
    await fs.promises.symlink(names.absolute, at('links/absolute.txt'))
    await fs.promises.symlink(names.folder, at('links/folder-link'))
    const targets: Record<string, string> = {}
    targets.relative = await fs.promises.readlink(at('links/relative.txt'))
    targets.callback = await new Promise<string>((resolve, reject) => { fs.readlink(at('links/callback.txt'), (error, target) => { if (error === null) resolve(target); else reject(error) }) })
    targets.absolute = await fs.promises.readlink(at('links/absolute.txt'))
    targets.folder = await fs.promises.readlink(at('links/folder-link'))
    return {
      again: await failure(async () => await fs.promises.symlink('target.txt', at('links/relative.txt'))),
      // A regular file is in the way too, not only a link.
      overFile: await failure(async () => await fs.promises.symlink('target.txt', at('links/target.txt'))),
      targets
    }
  })
  const shapeOf = (stats: fs.Stats): { link: boolean, file: boolean, size: number } => ({ link: stats.isSymbolicLink(), file: stats.isFile(), size: stats.size })
  return {
    made,
    lstat: await attempt(async () => ({
      relative: shapeOf(await fs.promises.lstat(at('links/relative.txt'))),
      target: shapeOf(await fs.promises.lstat(at('links/target.txt')))
    })),
    stat: await attempt(async () => shapeOf(await fs.promises.stat(at('links/relative.txt')))),
    reads: await attempt(async () => ({
      relative: await fs.promises.readFile(at('links/relative.txt'), 'utf8'),
      callback: await fs.promises.readFile(at('links/callback.txt'), 'utf8'),
      absolute: await fs.promises.readFile(at('links/absolute.txt'), 'utf8')
    })),
    folder: await attempt(async () => {
      await fs.promises.writeFile(at('links/folder/inside.txt'), 'in the folder')
      return { listed: await fs.promises.readdir(at('links/folder-link')), writtenThrough: await fs.promises.readFile(at('links/folder-link/inside.txt'), 'utf8') }
    }),
    listing: await attempt(async () => await listingOf(at('links'))),
    outside: await attempt(outsideCases)
  }
}

/**
 * Links that try to leave the app's files. From the folder of the links (`/orivon/app/<run>/links`) four `..` reach `/`, so
 * `../../../../etc/hostname` names the real `/etc/hostname`, which Node reads. A parent-folder link needs a physical `..`: after
 * the link `parent` (which names `/orivon/app/<run>`) a `..` is that folder's parent, `/orivon/app`, and not the link's own folder.
 */
async function outsideCases (): Promise<NonNullable<NonNullable<FsDescriptorsDirsLinksResults['links']>['outside']>> {
  const escape = async (target: string, name: string): Promise<LinkRead> => {
    await fs.promises.symlink(target, at(`links/${name}`))
    return { made: await fs.promises.readlink(at(`links/${name}`)), read: await failure(async () => await fs.promises.readFile(at(`links/${name}`))) }
  }
  const absolute = await escape('/etc/hostname', 'outside.txt')
  const relative = await escape('../../../../etc/hostname', 'up.txt')
  const tooDeep = await escape('../../../../../../../../etc/hostname', 'too-deep.txt')
  await fs.promises.symlink('..', at('links/parent'))
  return {
    absolute,
    relative,
    tooDeep,
    parent: {
      inside: await fs.promises.readFile(at('links/parent/links/target.txt'), 'utf8'),
      climbed: await failure(async () => await fs.promises.readFile(at('links/parent/../../../etc/hostname')))
    }
  }
}

async function run (): Promise<FsDescriptorsDirsLinksResults> {
  root = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  return {
    root,
    writev: { descriptor: await attempt(writevOnDescriptor), handle: await attempt(writevOnHandle) },
    opendir: await opendirCases(),
    closeSync: await attempt(closeSyncCase),
    links: await linkCases()
  }
}

;(globalThis as unknown as { fsDescriptorsDirsLinksE2e: { run: () => Promise<FsDescriptorsDirsLinksResults> } }).fsDescriptorsDirsLinksE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
