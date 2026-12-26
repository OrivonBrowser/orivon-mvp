// What e2e-app-node-fs-picked.test.ts asks of a picked path wherever a program runs: the page, a thread and a fork.

import * as fs from 'fs'

export interface Heard { readonly by: 'watch' | 'recursive', readonly event: string, readonly name: string }

const watchers: fs.FSWatcher[] = []
export const heard: Heard[] = []
export const errors: string[] = []

/** Watches `root`, plainly and with what is under it. */
export function watch (root: string): void {
  for (const by of ['watch', 'recursive'] as const) {
    const watcher = fs.watch(root, { recursive: by === 'recursive' }, (event, name) => { heard.push({ by, event, name: String(name).split('\\').join('/') }) })
    watcher.on('error', (error: Error & { code?: string }) => { errors.push(`${by}:${error.code ?? error.message}`) })
    watchers.push(watcher)
  }
}

export function unwatch (): void {
  for (const watcher of watchers.splice(0)) watcher.close()
  heard.length = 0
  errors.length = 0
}

/** Reads `a.txt`, writes a file of its own, lists the folder and watches it. */
export async function use (root: string, who: string): Promise<{ read: string, names: string[] }> {
  const read = await fs.promises.readFile(`${root}/a.txt`, 'utf8')
  await fs.promises.writeFile(`${root}/written-by-${who}.txt`, `written by the ${who}`)
  const names = (await fs.promises.readdir(root)).sort()
  watch(root)
  return { read, names }
}

const code = async (run: Promise<unknown>): Promise<string> => await run.then(() => 'ok', (error: { code?: string, message: string }) => error.code ?? error.message)

async function at (handle: fs.promises.FileHandle, length: number): Promise<string> {
  const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, 0)
  return buffer.subarray(0, bytesRead).toString()
}

/** Renames a folder that holds an open file, then a file onto an open one, and goes on using the old descriptors. */
export async function renameOpen (dir: string): Promise<Record<string, unknown>> {
  await fs.promises.mkdir(`${dir}/folder`, { recursive: true })
  await fs.promises.writeFile(`${dir}/folder/held.txt`, 'held')
  const held = await fs.promises.open(`${dir}/folder/held.txt`, 'r+')
  const folder: Record<string, string> = { rename: await code(fs.promises.rename(`${dir}/folder`, `${dir}/moved`)) }
  const now = folder['rename'] === 'ok' ? `${dir}/moved` : `${dir}/folder`
  folder['read'] = await at(held, 4)
  folder['write'] = await code(held.write('MORE', 4))
  await held.close()
  folder['after'] = await fs.promises.readFile(`${now}/held.txt`, 'utf8')

  await fs.promises.writeFile(`${dir}/a`, 'aaaa')
  await fs.promises.writeFile(`${dir}/b`, 'bb')
  const open = await fs.promises.open(`${dir}/b`, 'r+')
  const file: Record<string, string> = { rename: await code(fs.promises.rename(`${dir}/a`, `${dir}/b`)) }
  file['read'] = await at(open, 8)
  file['write'] = await code(open.write('zz', 0))
  file['again'] = await at(open, 8)
  await open.close()
  file['final'] = await fs.promises.readFile(`${dir}/b`, 'utf8')
  return { folder, file }
}

/** What an editor does when it saves: append, write beside and rename over, remove an empty folder, and write on a file it opened to read. */
export function editorSave (dir: string): Promise<Record<string, unknown>> {
  return (async () => {
    await fs.promises.mkdir(`${dir}/empty`, { recursive: true })
    await fs.promises.writeFile(`${dir}/log.txt`, 'one\n')
    await fs.promises.appendFile(`${dir}/log.txt`, 'two\n')
    await fs.promises.writeFile(`${dir}/doc.txt`, 'old')
    await fs.promises.writeFile(`${dir}/doc.txt.tmp`, 'saved')
    await fs.promises.rename(`${dir}/doc.txt.tmp`, `${dir}/doc.txt`)
    fs.rmdirSync(`${dir}/empty`)
    const reader = await fs.promises.open(`${dir}/doc.txt`, 'r')
    const refused = await code(reader.write('no'))
    await reader.close()
    return { refused }
  })()
}

/** Copies a file onto itself by the two paths two picks of one folder gave. */
export async function copyBetweenPicks (first: string, second: string): Promise<string> {
  await code(fs.promises.copyFile(`${first}/save/doc.txt`, `${second}/save/doc.txt`))
  return await fs.promises.readFile(`${first}/save/doc.txt`, 'utf8')
}
