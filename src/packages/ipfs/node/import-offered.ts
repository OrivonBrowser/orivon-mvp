// The page's half of the one-time move of an earlier node into this one's storage. The browser lends the page the earlier node's files and its key's secret, sealed
// for this page's principal (`orivonIntegration.secrets` opens it, nothing else does), under the paths of `host-offer-wire.ts`; the page copies the files into the
// storage the node runs on, keeps the sealed secret where `secret.ts` reads it, and says what it holds, and only then does the browser let go of the earlier files.
// A copy that does not finish leaves nothing behind, so the node starts empty and the earlier files are still where they were. An earlier node the browser cannot lend
// yet is `waiting`, never `none`: `import-when-ready.ts` asks again, so the node is never started on empty storage beside an earlier node that is coming.

import type { WasiFs } from '@orivon/shim/wasi/context.js'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY_STATUS, importedOf, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { Imported, Offered, OfferedFile } from '../../../integrations/host-offer-wire.js'

/** The name of the sealed key secret among the offered texts, which is also the name `secret.ts` reads it under. */
export const KEY_SECRET_NAME = 'key-secret'
/** Present in the storage while a copy runs, so a copy a quit cut short is redone and storage the node wrote is never written over. */
export const IMPORTING_MARK = '.importing'

export interface ImportDeps {
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'body'>>
  readonly fs: WasiFs
  readonly keep: (name: string, value: string) => void
  readonly forget: (name: string) => void
}

/**
 * `none`: nothing was offered. `imported`: the files and the secret are here and the browser has them. `failed`: nothing was kept, and the browser was told.
 * `waiting`: the browser holds an earlier node it cannot lend yet; nothing was written and nothing was said, and the page asks again.
 */
export type ImportOutcome = 'none' | 'imported' | 'failed' | 'waiting'

const missing = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'notFound'

function offeredOf (body: unknown): Offered | undefined {
  const { files, values } = (body ?? {}) as { files?: unknown, values?: unknown }
  const listed = importedOf({ ok: true, files })
  if (listed?.ok !== true || typeof values !== 'object' || values === null || Array.isArray(values)) return undefined
  const texts: Record<string, string> = {}
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'string') return undefined
    texts[name] = value
  }
  return { files: listed.files, values: texts }
}

const parentOf = (path: string): string => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''

async function remove (fs: WasiFs, path: string): Promise<void> {
  await fs.rm(path, { recursive: true }).catch((error: unknown) => { if (!missing(error)) throw error })
}

/** Copies one offered file into storage, and returns the size it holds. */
async function copy (deps: ImportDeps, file: OfferedFile): Promise<number> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`)
  if (!response.ok || response.body === null) throw new Error(`the earlier node's ${String(response.status)}`)
  const parent = parentOf(file.path)
  if (parent !== '') await deps.fs.mkdir(parent, { recursive: true })
  const handle = await deps.fs.open(file.path, 'w')
  let position = 0
  try {
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      await handle.write({ position, data: value })
      position += value.length
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
  return (await deps.fs.stat(file.path)).size
}

async function say (deps: ImportDeps, said: Imported): Promise<boolean> {
  try {
    const response = await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(said) })
    return response.ok
  } catch {
    return false
  }
}

/** Takes away everything one attempt wrote, so a failed attempt leaves the storage as it found it (empty). */
async function undo (deps: ImportDeps, offered: Offered): Promise<void> {
  for (const file of offered.files) await remove(deps.fs, file.path).catch(() => undefined)
  for (const name of Object.keys(offered.values)) deps.forget(name)
  await remove(deps.fs, IMPORTING_MARK).catch(() => undefined)
}

/**
 * Reads what the browser offers, if it offers anything, and copies it in. Storage that already holds the node's own files and has no mark of an interrupted copy is
 * never written to: the answer is `failed`, so the browser keeps the earlier files and goes on without moving them.
 */
export async function importOffered (deps: ImportDeps): Promise<ImportOutcome> {
  const response = await deps.fetch(OFFER_INDEX).catch(() => undefined)
  if (response === undefined || response.status === 404) return 'none'
  if (response.status === OFFER_NOT_READY_STATUS && notReadyOf(await response.json().catch((): undefined => undefined))) return 'waiting'
  let offered: Offered | undefined
  try {
    offered = response.ok ? offeredOf(await response.json()) : undefined
  } catch {
    offered = undefined
  }
  if (offered === undefined) {
    await say(deps, { ok: false })
    return 'failed'
  }
  const sealed = offered
  try {
    const interrupted = await deps.fs.stat(IMPORTING_MARK).then(() => true, (error: unknown) => { if (missing(error)) return false; throw error })
    if (interrupted) {
      for (const name of await deps.fs.readdir('.')) await remove(deps.fs, name)
    } else if ((await deps.fs.readdir('.')).length > 0) {
      await say(deps, { ok: false })
      return 'failed'
    }
    await (await deps.fs.open(IMPORTING_MARK, 'w')).close()
    const held: OfferedFile[] = []
    for (const file of sealed.files) held.push({ path: file.path, size: await copy(deps, file) })
    for (const [name, value] of Object.entries(sealed.values)) deps.keep(name, value)
    await remove(deps.fs, IMPORTING_MARK)
    if (await say(deps, { ok: true, files: held })) return 'imported'
    await undo(deps, sealed)
    return 'failed'
  } catch {
    await undo(deps, sealed)
    await say(deps, { ok: false })
    return 'failed'
  }
}
