// What e2e-app-node-fs-on-disk.test.ts asks of `fs` in each place a program runs: the page, a `worker_threads` thread and a
// fork. `form` chooses the promise calls or the synchronous ones; both answer through the same promise.

import * as fs from 'fs'

export type Form = 'async' | 'sync'

const call = async (form: Form, name: string, ...args: unknown[]): Promise<unknown> => {
  if (form === 'async') return await (fs.promises as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name]!(...args)
  return (fs as unknown as Record<string, (...a: unknown[]) => unknown>)[`${name}Sync`]!(...args)
}

const code = async (run: Promise<unknown>): Promise<string> => await run.then(() => 'ok', (error: { code?: string, message: string }) => error.code ?? error.message)

export async function statOf (form: Form, path: string): Promise<{ mtimeMs: number, mode: number }> {
  const stat = await call(form, 'stat', path) as { mtimeMs: number, mode: number }
  return { mtimeMs: stat.mtimeMs, mode: stat.mode & 0o777 }
}

/** `rmdir`'s refusals, then dates and modes set on files of `dir`, each read back by `stat`. */
export async function observe (form: Form, dir: string): Promise<Record<string, unknown>> {
  await call(form, 'mkdir', `${dir}/full`, { recursive: true })
  await call(form, 'mkdir', `${dir}/empty`)
  for (const name of ['full/inner', 'file', 'dated', 'early', 'refused']) await call(form, 'writeFile', `${dir}/${name}`, name)
  const rmdir: string[] = []
  for (const name of ['full', 'file', 'gone', 'empty']) rmdir.push(await code(call(form, 'rmdir', `${dir}/${name}`)))
  await call(form, 'utimes', `${dir}/dated`, 1_000_000_000, 1_100_000_000)
  await call(form, 'chmod', `${dir}/dated`, 0o600)
  // A date the disk is not asked to hold: before 1970.
  await call(form, 'utimes', `${dir}/early`, new Date(-86_400_000), new Date(-86_400_000))
  await call(form, 'chmod', `${dir}/refused`, 0o444)
  return { rmdir, dated: await statOf(form, `${dir}/dated`), early: await statOf(form, `${dir}/early`), refused: await statOf(form, `${dir}/refused`) }
}

/** The root's entries, each with its kind. */
export async function list (form: Form): Promise<Array<[string, string]>> {
  const entries = await call(form, 'readdir', '.', { withFileTypes: true }) as fs.Dirent[]
  return entries.map((entry): [string, string] => [entry.name, entry.isDirectory() ? 'folder' : entry.isFile() ? 'file' : 'other']).sort((a, b) => (a[0] < b[0] ? -1 : 1))
}
