// The page's half of the one-time move of an earlier Swarm node into this one's storage. The browser lends the page the earlier node's wallet files (its keystore, the stamp
// counters of the batches the person bought, the cheque books) and the keystore's password, sealed for this page's principal (`orivonIntegration.secrets` opens it, nothing
// else does), under the paths of `host-offer-wire.ts`. The page copies the files into the store the node runs on, keeps the sealed password where `secret.ts` reads it, opens the
// keystore with that password, and only then tells the browser what it holds; the browser lets go of the earlier files after that word and not before. A copy that does not
// finish leaves nothing behind. Once the browser has been told what is held, everything stays whatever it answers, since it may have let go of some of it; the mark stays with the
// copy until a start is offered no node, so a start that is offered it again copies it afresh. While the browser cannot make its offer yet (it answers "not ready", never "none") the node does not start: it would make a wallet of its own on
// the empty storage, and the earlier one could then never be moved in; the page asks again through `askUntilAnswered`, as every page that carries an earlier node does. A carry that
// failed leaves the node down for the same reason: only an earlier node carried in, or none, lets it start (`nodeMayStart`), and the next start asks the browser again, which still
// lends the earlier files. Two earlier nodes are left `apart`, whole, in the profile, and the node starts: one beside a wallet this page's store already holds, and one whose password no secret store
// will seal, beside which the node runs with a key for this run alone, so a later start with a secret store carries it in. A file another program holds is asked for again for a while. The node the person named is carried beside it but never decides it: when it cannot be kept, the earlier node is carried all the same, only the earlier files are
// said to be held, and the browser keeps the person's setting file and token and offers them again. Plain TypeScript for a Chromium page.

import { OFFER_DONE, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY_STATUS, failedOf, importedOf, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { Imported, Offered, OfferedFile } from '../../../integrations/host-offer-wire.js'
import { askUntilAnswered, carryFailedWords, copyPatiently, nodeMayStart, refusedBy } from '../../../integrations/offer-wait.js'
import type { CarryEnd, CarryFailure } from '../../../integrations/offer-wait.js'
import { FEED_CARRY_PATH, OWN_NODE_FILE, OWN_NODE_TOKEN_SECRET } from '../integration/declaration.js'
import { VAULT_PATH_PREFIX } from '../publisher/page-vault.js'
import type { FeedCarry } from './feed-carry.js'
import type { PageStore } from '../integration/page-store.js'
import { KEYSTORE_PATH, openKey } from './keystore.js'
import { fromBase64, toHex } from './secret.js'
import { KEYS_DIR } from '../node-protocol/key-files.js'
import type { SecretsApi } from './secret.js'

/** The name of the sealed password among the offered texts, which is also the name `secret.ts`'s store reads it under. */
export const KEY_SECRET_NAME = 'key-secret'
/** The door's code for an earlier key this computer has no secret store to seal: the node runs with a key for this run, and the earlier files wait for a start that has one. */
export const NO_SECRET_STORE = 'seal-unavailable'
/** Present in the store while a copy runs, so a copy a quit cut short is redone and a store the node wrote to is never written over. */
export const IMPORTING_MARK = '.importing'
/** The condition the page reports under while it waits for the browser, and the words the person reads. */
export const WAITING_CONDITION = 'earlier-node'
export const WAITING_CONDITION_WORDS = 'Waiting to carry the earlier node'

/** What keeps the node the person named, which the browser lends beside any earlier node: the page's own setting and token, never the node's store (`../integration/own-node.ts`). */
export interface OwnNodeCarry {
  readonly keep: (setting: string, token: string | undefined) => Promise<'carried' | 'already' | 'failed'>
  readonly undo: () => Promise<void>
}

export interface ImportDeps {
  /** Keeps the feeds an earlier version made, which the browser offers as one file beside any earlier node: never needed for the node to start. */
  readonly feeds?: FeedCarry
  /** Keeps the node the person named; without it an offer that holds one is not taken. */
  readonly own?: OwnNodeCarry
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'arrayBuffer'>>
  readonly store: PageStore
  /** `orivonIntegration.secrets`: what opens the sealed password. Without it a key cannot be shown to open, and nothing is moved. */
  readonly secrets: SecretsApi | undefined
  readonly keep: (name: string, value: string) => void
  readonly forget: (name: string) => void
  /** Told why one attempt failed, a closed code, just before it answers `failed`. */
  readonly onFailure?: (why: CarryFailure) => void
  /** Resolves after `ms`: what lets a copy of a file another program holds be tried again. Without it each file is tried once. */
  readonly sleep?: (ms: number) => Promise<void>
  /** Told when the node the person named was offered and could not be kept here: the browser keeps its file and token and offers them again, and the earlier node is carried all the same. */
  readonly onOwnHeld?: () => void
}

/** `none`: nothing was offered. `imported`: the files and the password are here, the keystore opens, and the browser was told. `failed`: nothing was kept and the browser was told, or it refused the carry itself, or it did not take the word, and then what was copied stays. `waiting`: the browser cannot offer yet. */
export type ImportOutcome = 'none' | 'imported' | 'apart' | 'failed' | 'waiting'

type Door = { readonly says: 'none' | 'not-ready' | 'offer' | 'unusable' } | { readonly says: 'refused', readonly why: string }

/**
 * The door's answers to the list. This is the one place its statuses are read: 404 is "nothing is lent", 503 with the door's word is "something is lent that cannot be made yet",
 * 409 with the door's word is "the earlier node is owed and the browser could not carry it" (with the reason's code), and any other answer is no answer the page can use.
 */
async function doorSays (response: Pick<Response, 'ok' | 'status' | 'json'>): Promise<Door> {
  if (response.status === 404) return { says: 'none' }
  if (response.status === OFFER_NOT_READY_STATUS) return { says: notReadyOf(await response.json().catch((): undefined => undefined)) ? 'not-ready' : 'unusable' }
  if (response.status === OFFER_FAILED_STATUS) {
    const why = failedOf(await response.json().catch((): undefined => undefined))
    return why === undefined ? { says: 'unusable' } : { says: 'refused', why }
  }
  return { says: response.ok ? 'offer' : 'unusable' }
}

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

/** The node the person named in an offer, apart from the earlier node's files and texts: its setting file and its sealed token. */
function splitOwn (offered: Offered): { readonly earlier: Offered, readonly file: OfferedFile | undefined, readonly sealed: string | undefined, readonly feeds: OfferedFile | undefined } {
  const file = offered.files.find((each) => each.path === OWN_NODE_FILE)
  const feeds = offered.files.find((each) => each.path === FEED_CARRY_PATH)
  const sealed = offered.values[OWN_NODE_TOKEN_SECRET]
  const values = Object.fromEntries(Object.entries(offered.values).filter(([name]) => name !== OWN_NODE_TOKEN_SECRET))
  return { earlier: { files: offered.files.filter((each) => each.path !== OWN_NODE_FILE && each.path !== FEED_CARRY_PATH), values }, file, sealed, feeds }
}

/**
 * Keeps the node the person named from what was offered. A token that cannot be opened here, or a setting that cannot be read, keeps nothing (`failed`). A token offered with no setting file names no
 * node and could never be sent to one, so there is nothing to keep it for: it is let go with the rest of the move, as `none`.
 */
async function keepOwn (deps: ImportDeps, own: ReturnType<typeof splitOwn>): Promise<'carried' | 'already' | 'failed' | 'none'> {
  if (own.file === undefined) return 'none'
  if (deps.own === undefined) return 'failed'
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(own.file.path)}`)
  if (!response.ok) return 'failed'
  const text = new TextDecoder().decode(new Uint8Array(await response.arrayBuffer()))
  let token: string | undefined
  if (own.sealed !== undefined) {
    if (deps.secrets === undefined || !(await deps.secrets.available())) return 'failed'
    token = new TextDecoder().decode(await deps.secrets.decrypt(fromBase64(own.sealed)))
  }
  return await deps.own.keep(text, token)
}

/** Keeps the feeds of an earlier version from what was offered; `none` when no file of them was, `collided` when a feed the page holds with another key was left in the browser's file. A page that cannot keep them takes nothing of them, and the browser offers them again at the next start. */
async function keepFeeds (deps: ImportDeps, file: OfferedFile | undefined): Promise<'carried' | 'collided' | 'failed' | 'none'> {
  if (file === undefined) return 'none'
  if (deps.feeds === undefined) return 'failed'
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`).catch(() => undefined)
  if (response?.ok !== true) return 'failed'
  return await deps.feeds.keep(new TextDecoder().decode(new Uint8Array(await response.arrayBuffer())))
}

/** Copies one offered file into the store. */
async function copy (deps: ImportDeps, file: OfferedFile): Promise<void> {
  const response = await deps.fetch(`${OFFER_FILE}?path=${encodeURIComponent(file.path)}`)
  if (!response.ok) throw new Error(`the earlier node's file answered ${String(response.status)}`)
  await deps.store.put(file.path, new Uint8Array(await response.arrayBuffer()))
}

/** Whether the keystore the page now holds opens with the password the browser sealed for it. No keystore among the files: nothing to open. */
async function keyOpens (deps: ImportDeps, offered: Offered): Promise<boolean> {
  const keystore = await deps.store.get(KEYSTORE_PATH)
  if (keystore === undefined) return true
  const sealed = offered.values[KEY_SECRET_NAME]
  if (sealed === undefined || deps.secrets === undefined || !(await deps.secrets.available())) return false
  const key = await openKey(new TextDecoder().decode(keystore), toHex(await deps.secrets.decrypt(fromBase64(sealed))))
  key?.fill(0)
  return key !== undefined
}

async function say (deps: ImportDeps, said: Imported): Promise<boolean> {
  try {
    return (await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(said) })).ok
  } catch {
    return false
  }
}

/** Takes away everything one attempt wrote, so a failed attempt leaves the store as it found it. */
async function undo (deps: ImportDeps, offered: Offered): Promise<void> {
  for (const file of offered.files) await deps.store.delete(file.path).catch(() => undefined)
  for (const name of Object.keys(offered.values)) deps.forget(name)
  await deps.store.delete(IMPORTING_MARK).catch(() => undefined)
}

/** The browser lends no node, so a copy whose word it did not answer is the node from now on: without its mark, no later offer takes it for an interrupted copy and writes over it. */
async function settleCopy (deps: ImportDeps): Promise<void> {
  await deps.store.delete(IMPORTING_MARK).catch(() => undefined)
}

/**
 * Reads what the browser offers, if it offers anything, and copies it in. A store that already holds the node's own files and has no mark of an interrupted copy is never
 * written to: the answer is `apart`, the browser keeps the earlier files, and the node runs on its own. An attempt that fails before the browser is told leaves the
 * store as it found it, so the next start asks again.
 */
export async function importOffered (deps: ImportDeps): Promise<ImportOutcome> {
  const failed = (why: CarryFailure): 'failed' => {
    deps.onFailure?.(why)
    return 'failed'
  }
  const response = await deps.fetch(OFFER_INDEX).catch(() => undefined)
  // 404 is the door's only "none": a door that did not answer may be lending an earlier node, so the node is not started over it.
  if (response === undefined) return failed('offer-unreadable')
  const door = await doorSays(response)
  if (door.says === 'none') {
    await settleCopy(deps)
    return 'none'
  }
  if (door.says === 'not-ready') return 'waiting'
  // The browser kept the earlier node and said why: nothing is written and nothing is said back. With no secret store the node still runs, on a key that ends with the run; for any other reason it stays down.
  if (door.says === 'refused') return door.why === NO_SECRET_STORE ? 'apart' : failed(refusedBy(door.why))
  let offered: Offered | undefined
  try {
    offered = door.says === 'offer' ? offeredOf(await response.json()) : undefined
  } catch {
    offered = undefined
  }
  if (offered === undefined) {
    await say(deps, { ok: false })
    return failed('offer-unreadable')
  }
  const own = splitOwn(offered)
  const sealed = own.earlier
  const hasEarlier = sealed.files.length > 0 || Object.keys(sealed.values).length > 0
  let why: CarryFailure = 'copy-failed'
  let wrote = false
  let ownWrote = false
  /** Whether the page kept feeds in this attempt, and whether the browser may let go of the file of them: a file that left a feed in the earlier one is not confirmed. */
  let feedsWrote = false
  let feedsConfirmed = false
  try {
    if (!hasEarlier) await settleCopy(deps)
    if (hasEarlier) {
      // The vault shares the store: what the page keeps in it (a token, the feeds) is no file of a node, and a redone copy never takes it.
      const held = (await deps.store.keys()).filter((path) => !path.startsWith(VAULT_PATH_PREFIX))
      if (!held.includes(IMPORTING_MARK) && held.some((path) => path.startsWith(`${KEYS_DIR}/`))) {
        await say(deps, { ok: false, apart: true })
        return 'apart'
      }
      // What is left is an interrupted copy, or what a node with a key for one run wrote: its settings and the peers it met, never a wallet. The mark is there before the clearing and through it: a
      // quit in the middle of it is one more interrupted copy.
      await deps.store.put(IMPORTING_MARK, new Uint8Array(0))
      for (const path of held) if (path !== IMPORTING_MARK) await deps.store.delete(path)
      wrote = true
      for (const file of sealed.files) await copyPatiently(async () => { await copy(deps, file) }, deps.sleep)
      for (const [name, value] of Object.entries(sealed.values)) deps.keep(name, value)
      why = 'key-does-not-open'
      if (!(await keyOpens(deps, sealed))) throw new Error('the earlier key does not open here')
      why = 'copy-failed'
    }
    // The node the person named is the page's own setting and token, kept apart from the node's store. It is all or nothing for that node alone: when it cannot be kept the earlier node is carried all
    // the same, and only the earlier files are said to be held, so the browser keeps the setting file and the token and offers them again at the next start. An optional setting never keeps the node down.
    const kept = await keepOwn(deps, own).catch((): 'failed' => 'failed')
    const ownHeld = kept === 'failed'
    if (ownHeld) deps.onOwnHeld?.()
    ownWrote = kept === 'carried'
    const fed = await keepFeeds(deps, own.feeds).catch((): 'failed' => 'failed')
    feedsWrote = fed === 'carried' || fed === 'collided'
    feedsConfirmed = fed === 'carried'
    const here: OfferedFile[] = []
    for (const file of sealed.files) here.push({ path: file.path, size: (await deps.store.get(file.path))?.length ?? -1 })
    if (own.file !== undefined && !ownHeld) here.push({ path: own.file.path, size: own.file.size })
    if (own.feeds !== undefined && feedsConfirmed) here.push({ path: own.feeds.path, size: own.feeds.size })
    if ((ownHeld || (own.feeds !== undefined && !feedsConfirmed)) && !hasEarlier && !ownWrote && !feedsConfirmed) {
      // Nothing of the browser's node is owed: the page took nothing and says so, the browser keeps what it lent, and the node starts.
      await say(deps, { ok: false })
      return 'none'
    }
    if (!await say(deps, { ok: true, files: here })) return failed('browser-not-told')
    if (hasEarlier) await deps.store.delete(IMPORTING_MARK).catch(() => undefined)
    return 'imported'
  } catch {
    // Only what this attempt wrote is taken away: before the store was found empty (or wiped of an interrupted copy) nothing here is this attempt's.
    if (wrote) await undo(deps, sealed)
    if (ownWrote) await deps.own?.undo()
    if (feedsWrote) await deps.feeds?.undo()
    await say(deps, { ok: false })
    return failed(why)
  }
}

export interface CarryDeps extends ImportDeps {
  readonly sleep: (ms: number) => Promise<void>
  /** Told while the page waits for the browser, and when it stops: the page's condition and so the report say `WAITING_CONDITION_WORDS`. */
  readonly waiting: (on: boolean) => void
  /** Told once, after the wait is over, when the carry failed: the words the person reads (`carryFailedWords`), which the page's condition and so the report keep until the next start. */
  readonly failed: (words: string) => void
}

export interface Carry {
  /** Resolves with how the move ended, once it has: never while the browser cannot offer yet. */
  readonly settled: Promise<CarryEnd>
  /** Why the carry failed, once `settled` is `failed`. */
  readonly why: () => CarryFailure | undefined
  /** Resolves once the first look at the offer is over, whatever it found. */
  readonly looked: Promise<void>
  /** Whether the page is waiting for the browser's offer now. */
  readonly isWaiting: () => boolean
}

/**
 * Looks at the offer, and again (`askUntilAnswered`) for as long as the browser says it cannot make it yet. The node starts only after `settled`, and only when it did not fail
 * (`beforeNodeStarts`). A look that throws is a failure too: an answer nobody read never lets the node start.
 */
export function carryEarlierNode (deps: CarryDeps): Carry {
  let waiting = false
  let why: CarryFailure | undefined
  let looked = (): void => {}
  const first = new Promise<void>((resolve) => { looked = resolve })
  const settled = askUntilAnswered({
    ask: async () => await importOffered({ ...deps, onFailure: (reason) => { why = reason } }),
    sleep: deps.sleep,
    waiting: (on) => {
      waiting = on
      deps.waiting(on)
      if (on) looked()
    }
  }).catch((): 'failed' => {
    why = 'carry-error'
    return 'failed'
  }).then((end) => {
    if (end === 'failed') deps.failed(carryFailedWords(why ?? 'carry-error'))
    return end
  }).finally(() => { looked() })
  return { settled, looked: first, isWaiting: () => waiting, why: () => why }
}

/**
 * What the node's start waits for: the first look at the offer, and then the move's end. While the browser cannot offer yet, and after a carry that failed, it rejects with what
 * `unavailable` makes of the words, so the node is not started on an empty store beside an earlier node that is still owed: no wallet is made until it is carried or there is none.
 */
export async function beforeNodeStarts (carry: Carry, unavailable: (words: string) => Error): Promise<void> {
  await carry.looked
  if (carry.isWaiting()) throw unavailable(WAITING_CONDITION_WORDS)
  if (!nodeMayStart(await carry.settled)) throw unavailable(carryFailedWords(carry.why() ?? 'carry-error'))
}
