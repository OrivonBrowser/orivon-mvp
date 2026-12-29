// The page's half of the one-time move of an earlier node into this one's storage. The browser lends the page the earlier node's files and its key's secret, sealed
// for this page's principal (`orivonIntegration.secrets` opens it, nothing else does), under the paths of `host-offer-wire.ts`; the page copies the files into the
// storage the node runs on, keeps the sealed secret where `secret.ts` reads it, and says what it holds, and only then does the browser let go of the earlier files.
// A copy that does not finish leaves nothing behind (not even the folders it made), and the earlier files are still where they were. Once the browser has been told what is held,
// the copy stays whatever it answers, since it may have let go of some of it; the mark stays with it until a start is offered no node, so one that is offered it again copies it afresh. An earlier node the browser cannot lend
// yet is `waiting`, never `none`: `import-when-ready.ts` asks again, so the node is never started on empty storage beside an earlier node that is coming. Storage that already holds
// a node's files is that node's: it runs on them, and the earlier one stays in the profile (`apart`). A file another program holds is asked for again for a while. A carry that
// `failed` leaves the node down in the same way, so that the next start asks again over empty storage and the identity and the pins are never orphaned by a fresh node.

import type { WasiFs } from 'orivon-shim/wasi/context.js'
import { OFFER_DONE, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY_STATUS, failedOf, importedOf, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { Imported, Offered, OfferedFile } from '../../../integrations/host-offer-wire.js'
import { copyPatiently, refusedBy } from '../../../integrations/offer-wait.js'
import type { CarryFailure } from '../../../integrations/offer-wait.js'
import { EARLIER_NODE_FOLDER, EARLIER_NODE_KEY } from '../earlier-node.js'
import { EARLIER_SETTING_KEYS, NODE_SETTINGS_CARRY } from '../node-settings-file.js'
import { KEPT_NAMES_CARRY_PATH } from '../kept-names-file.js'
import { KEYED_CARRY_PATH } from '../keyed-principals-file.js'
import { PUBLISHING_CARRY_PATH } from '../publishing-file.js'

/** The name of the sealed key secret among the offered texts, which is also the name `secret.ts` reads it under. */
export const KEY_SECRET_NAME = 'key-secret'
/** Where an offered file goes in the node's storage: the offer lists the repository's files under the folder the profile kept them in, and the storage holds them at its own root. */
const storagePath = (path: string): string => path.startsWith(`${EARLIER_NODE_FOLDER}/`) ? path.slice(EARLIER_NODE_FOLDER.length + 1) : path
/** Where an offered text is kept: the key's secret is the one the page reads as `KEY_SECRET_NAME`. */
const keptName = (name: string): string => name === EARLIER_NODE_KEY ? KEY_SECRET_NAME : name
/** The names the browser lends the settings an earlier version kept in its own file under: texts of the offer that are no sealed secret. */
const EARLIER_SETTING_NAMES: ReadonlySet<string> = new Set(Object.values(EARLIER_SETTING_KEYS))
/** Present in the storage while a copy runs, so a copy a quit cut short is redone and storage the node wrote is never written over. */
export const IMPORTING_MARK = '.importing'

export interface ImportDeps {
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'body'>>
  readonly fs: WasiFs
  readonly keep: (name: string, value: string) => void
  readonly forget: (name: string) => void
  /** Keeps the text of the node's settings file as the page's own settings; false when it could not. Without it a page takes no settings. */
  readonly settings?: (text: string) => boolean
  /** Keeps the settings an earlier version kept in the browser's own file, as the browser lends them (the JSON text of each value by its key), where the page holds none of its own; false when it could not. Without it a page takes none. */
  readonly earlier?: (offered: Readonly<Record<string, string>>) => boolean
  /** Keeps the names sites kept put again, as the browser offers them; `failed` leaves the browser holding them. Without it a page takes none. */
  readonly keptNames?: (text: string) => Promise<'carried' | 'failed'>
  /** Keeps the word of whether the node held something it announces or names, as the browser offers it; false leaves the browser holding it. Without it a page takes none. */
  readonly publishing?: (text: string) => boolean
  /** Writes down the ids of the sites a Delete ended that an earlier version could not let go of, as the browser offers them, to be let go of when the node can be asked; `failed` leaves the browser holding them. Without it a page takes none. */
  readonly keyed?: (text: string) => Promise<'carried' | 'failed'>
  /** Told why one attempt failed, a closed code, just before it answers `failed`. */
  readonly onFailure?: (why: CarryFailure) => void
  /** Resolves after `ms`: what lets a copy of a file another program holds be tried again. Without it each file is tried once. */
  readonly sleep?: (ms: number) => Promise<void>
}

/**
 * `none`: nothing was offered. `imported`: the files and the secret are here and the browser has them. `failed`: nothing was kept and the browser was told, or the browser refused the carry itself, or
 * it did not take the word, and then what was copied stays.
 * `waiting`: the browser holds an earlier node it cannot lend yet; nothing was written and nothing was said, and the page asks again. `apart`: the storage holds a node's own files, which it runs on;
 * nothing was written, and the browser, told so, keeps the earlier files.
 */
export type ImportOutcome = 'none' | 'imported' | 'apart' | 'failed' | 'waiting'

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
  const target = storagePath(file.path)
  const parent = parentOf(target)
  if (parent !== '') await deps.fs.mkdir(parent, { recursive: true })
  const handle = await deps.fs.open(target, 'w')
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
  return (await deps.fs.stat(target)).size
}

/** Takes the offered settings file into the page's settings, and returns the size it was offered at. A file that cannot be read or kept fails the carry. */
async function keepSettings (deps: ImportDeps, file: OfferedFile): Promise<OfferedFile> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`)
  if (!response.ok || response.body === null) throw new Error(`the earlier settings' ${String(response.status)}`)
  const bytes = new Uint8Array(await new Response(response.body).arrayBuffer())
  if (deps.settings?.(new TextDecoder().decode(bytes)) !== true) throw new Error('the page could not keep the earlier settings')
  return { path: file.path, size: bytes.length }
}

/** Takes the offered names into the page's book, and returns the size they were offered at; `failed` when the page could not read or keep them all, which leaves the browser holding them. */
async function keepNames (deps: ImportDeps, file: OfferedFile): Promise<OfferedFile | 'failed'> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`).catch(() => undefined)
  if (response?.ok !== true || response.body === null) return 'failed'
  const bytes = new Uint8Array(await new Response(response.body).arrayBuffer())
  return await deps.keptNames?.(new TextDecoder().decode(bytes)) === 'carried' ? { path: file.path, size: bytes.length } : 'failed'
}

/** Takes the offered word of whether the node held something into the page's storage, and returns the size it was offered at; `failed` when the page could not read or keep it, which leaves the browser holding it. */
async function keepPublishing (deps: ImportDeps, file: OfferedFile): Promise<OfferedFile | 'failed'> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`).catch(() => undefined)
  if (response?.ok !== true || response.body === null) return 'failed'
  const bytes = new Uint8Array(await new Response(response.body).arrayBuffer())
  return deps.publishing?.(new TextDecoder().decode(bytes)) === true ? { path: file.path, size: bytes.length } : 'failed'
}

/** Takes the offered ids into the page's list of ended sites, and returns the size they were offered at; `failed` when the page could not read or write them down, which leaves the browser holding them. */
async function keepEnded (deps: ImportDeps, file: OfferedFile): Promise<OfferedFile | 'failed'> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`).catch(() => undefined)
  if (response?.ok !== true || response.body === null) return 'failed'
  const bytes = new Uint8Array(await new Response(response.body).arrayBuffer())
  return await deps.keyed?.(new TextDecoder().decode(bytes)) === 'carried' ? { path: file.path, size: bytes.length } : 'failed'
}

async function say (deps: ImportDeps, said: Imported): Promise<boolean> {
  try {
    const response = await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(said) })
    return response.ok
  } catch {
    return false
  }
}

const topOf = (path: string): string => path.includes('/') ? path.slice(0, path.indexOf('/')) : path

/**
 * Takes away everything one attempt wrote, so a failed attempt leaves the storage as it found it (empty). The attempt began on empty storage, so each offered path's top folder is
 * the attempt's own: its files and the folders the copy made for them both go, or the next start would find the storage holding something and refuse to carry into it.
 */
async function undo (deps: ImportDeps, offered: Offered): Promise<void> {
  for (const file of offered.files) await remove(deps.fs, topOf(storagePath(file.path))).catch(() => undefined)
  for (const name of Object.keys(offered.values)) deps.forget(keptName(name))
  await remove(deps.fs, IMPORTING_MARK).catch(() => undefined)
}

/** The browser lends no node, so a copy whose word it did not answer is the node from now on: without its mark, no later offer takes it for an interrupted copy and writes over it. */
async function settleCopy (deps: ImportDeps): Promise<void> {
  await remove(deps.fs, IMPORTING_MARK).catch(() => undefined)
}

/**
 * Reads what the browser offers, if it offers anything, and copies it in. Storage that already holds the node's own files and has no mark of an interrupted copy is
 * never written to: the answer is `apart`, the browser keeps the earlier files, and the node runs on its own. An attempt that fails before the browser is told leaves
 * the storage as it found it (empty), so the next start asks again.
 */
export async function importOffered (deps: ImportDeps): Promise<ImportOutcome> {
  const failed = (why: CarryFailure): 'failed' => {
    deps.onFailure?.(why)
    return 'failed'
  }
  const response = await deps.fetch(OFFER_INDEX).catch(() => undefined)
  // 404 is the door's only "none": a door that did not answer may be lending an earlier node, so the node is not started over it.
  if (response === undefined) return failed('offer-unreadable')
  if (response.status === 404) {
    await settleCopy(deps)
    return 'none'
  }
  if (response.status === OFFER_NOT_READY_STATUS && notReadyOf(await response.json().catch((): undefined => undefined))) return 'waiting'
  // The browser kept the earlier node and said why: nothing is written, nothing is said back, and the node stays down.
  if (response.status === OFFER_FAILED_STATUS) {
    const why = failedOf(await response.json().catch((): undefined => undefined))
    if (why !== undefined) return failed(refusedBy(why))
  }
  let offered: Offered | undefined
  try {
    offered = response.ok ? offeredOf(await response.json()) : undefined
  } catch {
    offered = undefined
  }
  if (offered === undefined) {
    await say(deps, { ok: false })
    return failed('offer-unreadable')
  }
  // The node's settings are the page's own and go to its settings; the rest is the earlier node, which goes to the node's storage.
  const settings = offered.files.filter((file) => file.path === NODE_SETTINGS_CARRY)
  const names = offered.files.filter((file) => file.path === KEPT_NAMES_CARRY_PATH)
  const publishing = offered.files.filter((file) => file.path === PUBLISHING_CARRY_PATH)
  const ended = offered.files.filter((file) => file.path === KEYED_CARRY_PATH)
  const apart = new Set([NODE_SETTINGS_CARRY, KEPT_NAMES_CARRY_PATH, PUBLISHING_CARRY_PATH, KEYED_CARRY_PATH])
  const earlier = Object.fromEntries(Object.entries(offered.values).filter(([name]) => EARLIER_SETTING_NAMES.has(name)))
  const sealed: Offered = { files: offered.files.filter((file) => !apart.has(file.path)), values: Object.fromEntries(Object.entries(offered.values).filter(([name]) => !EARLIER_SETTING_NAMES.has(name))) }
  const owesStorage = sealed.files.length > 0 || Object.keys(sealed.values).length > 0
  let wrote = false
  try {
    if (!owesStorage) await settleCopy(deps)
    const held: OfferedFile[] = []
    if (owesStorage) {
      const interrupted = await deps.fs.stat(IMPORTING_MARK).then(() => true, (error: unknown) => { if (missing(error)) return false; throw error })
      if (interrupted) {
        // The mark stays through the clearing: a quit in the middle of it is one more interrupted copy.
        for (const name of await deps.fs.readdir('.')) if (name !== IMPORTING_MARK) await remove(deps.fs, name)
      } else if ((await deps.fs.readdir('.')).length > 0) {
        await say(deps, { ok: false, apart: true })
        return 'apart'
      }
      wrote = true
      await (await deps.fs.open(IMPORTING_MARK, 'w')).close()
      for (const file of sealed.files) await copyPatiently(async () => { held.push({ path: file.path, size: await copy(deps, file) }) }, deps.sleep)
      for (const [name, value] of Object.entries(sealed.values)) deps.keep(keptName(name), value)
    }
    // The settings take the values the person has not set here, so keeping them again after a failed word changes nothing.
    for (const file of settings) held.push(await keepSettings(deps, file))
    // The settings an earlier version kept in the browser's own file come after the profile's file, so the package's file wins over them. A page that cannot keep them fails the carry: the browser puts them back to their defaults only once it has the page's word.
    if (Object.keys(earlier).length > 0 && deps.earlier?.(earlier) !== true) throw new Error('the page could not keep the earlier settings')
    // The names sites kept put again are the page's own book, apart from the node's storage and from the move of the node: they are said as held only once the page's durable list has them all, and a page that cannot
    // keep them leaves them with the browser, which offers them again at the next start, while the node starts.
    for (const file of names) {
      const kept = await keepNames(deps, file).catch((): 'failed' => 'failed')
      if (kept !== 'failed') held.push(kept)
    }
    // The word of whether the node held something is the page's own too, and is said held only once its storage has it, in the same way.
    for (const file of publishing) {
      const kept = await keepPublishing(deps, file).catch((): 'failed' => 'failed')
      if (kept !== 'failed') held.push(kept)
    }
    // The ids a Delete ended are written down in the page's list the same way, and let go of when the node can be asked.
    for (const file of ended) {
      const kept = await keepEnded(deps, file).catch((): 'failed' => 'failed')
      if (kept !== 'failed') held.push(kept)
    }
    // Nothing of the browser's was taken: the page says so, the browser keeps what it lent, and the node starts.
    if (held.length === 0 && !owesStorage && names.length + publishing.length + ended.length > 0) {
      await say(deps, { ok: false })
      return 'none'
    }
    if (!await say(deps, { ok: true, files: held })) return failed('browser-not-told')
    if (wrote) await remove(deps.fs, IMPORTING_MARK).catch(() => undefined)
    return 'imported'
  } catch {
    // Only what this attempt wrote is taken away: before the storage was found empty (or wiped of an interrupted copy) nothing here is this attempt's.
    if (wrote) await undo(deps, sealed)
    await say(deps, { ok: false })
    return failed('copy-failed')
  }
}
