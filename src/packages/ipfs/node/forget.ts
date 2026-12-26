// What the node's page lets go of for a space the browser retired (`OrivonIntegrationHost.onForget`): the blocks its reader kept for it, and every pin the node holds in it, listed and let go of
// until the node lists none. The spaces are written down in the page's own durable storage (`durable-list.ts`) the moment the handler receives them, and `record` answers only once they are committed,
// and they leave it only when the node let go of everything it held there, so
// a node that cannot be asked (it is not up yet, or answers badly) leaves them pending and they are let go of when it next can be: after the page's node is held, and after the next health
// check that passes (`retry`). A page that was closed first reads them at its next start. A clear retires every space at once and is not that: the node's store is deleted (`clear-store.ts`) and both lists
// are written empty, whatever they held and whether the node answers. The copies of kept folders that sites open (`kept-copies.ts`) are let go of with the space they were made from, and a clear writes their list empty beside the others. Only the handler the page gives the browser throws (`forgetHandler`), when it could not record, so the browser keeps owing it.
import { KEYED_CARRY_VERSION } from '../keyed-principals-file.js'
import type { DurableList } from './durable-list.js'
import type { Keeps } from './keep.js'
import type { KeptCopies } from './kept-copies.js'
import type { KeptSpaces } from './kept-spaces.js'
import type { SequenceStore } from '../library/ipns.js'

/** What the browser makes an id of: 43 characters of base64url. */
const ID = /^[A-Za-z0-9_-]{43}$/u
/** One list holds at most 1000 pins, so this many rounds let go of far more than a store can hold. */
const MAX_ROUNDS = 20
/** The name of the page's own storage item that holds the spaces still pending. */
export const PENDING_FORGETS = 'pending-forgets'
/** The most spaces held pending: a retirement that would pass it is refused and stays owed to the browser, which past its own bound owes the one clear instead; a clear is never counted against it. */
export const MAX_PENDING = 4096

/** The list of spaces still to be let go of, in the page's durable storage: what `write` resolved for is committed. */
export type PendingStore = DurableList

export interface ForgetDeps {
  readonly keeps: Pick<Keeps, 'pins' | 'pin'>
  readonly reader: { readonly forget: (space: string) => void, readonly forgetAll: () => void }
  readonly pending: PendingStore
  /** The spaces this page asked the node to keep something in: written empty at a clear. */
  readonly kept?: KeptSpaces
  /** The newest record seen of each name a site read, dropped at a clear. */
  readonly sequences?: Pick<SequenceStore, 'clear'>
  /** The copies of kept folders made from a space are let go of with it, and at a clear their list is written empty. */
  readonly copies?: Pick<KeptCopies, 'retired' | 'cleared'>
  /** Stops the node, deletes its block and pin store and lets it start again (`clear-store.ts`); rejects when it could not, so the browser keeps owing the clear. */
  readonly emptyStore: () => Promise<void>
  /** Told first of each space the node is to let go of: the announces under it are withdrawn before the pins are let go of. False leaves the space pending. */
  readonly before?: (space: string) => Promise<boolean>
  readonly log?: (line: string) => void
  /** Told how long the list of pending spaces is, each time it is read or written, for the report. */
  readonly counted?: (pending: number) => void
}

export interface Forget {
  /** The function `onForget` is given: the spaces retired, or with `cleared` every one. Records them, then lets go of what the node holds, or at a clear deletes its store. */
  readonly hear: (spaces: readonly string[], cleared?: boolean) => Promise<void>
  /**
   * Writes the spaces down as pending, which is what the browser stops owing once it hears of it: true only when every one is committed, and false, with nothing written and nothing listed forgotten, when the
   * storage could not be read or take them or the list would pass `MAX_PENDING`, so a space is never dropped to make room and the browser keeps owing what was not written. With `cleared`, which names no space:
   * the reader's blocks are dropped, the node's store is deleted, and both lists are written empty, in that order; true only once all of it is done, and false, with the lists as they were, when the store could
   * not be deleted or a list could not be written, so the browser keeps owing the clear. The node need not answer, and the size of the lists never refuses it.
   */
  readonly record: (spaces: readonly string[], cleared?: boolean) => Promise<boolean>
  /** Lets go again of the spaces still pending, when the node may be able to be asked. */
  readonly retry: () => Promise<void>
}

export function createForget (deps: ForgetDeps): Forget {
  let running: Promise<void> | undefined
  /** Set when spaces were written down as pending: a sweep that read its list before them goes round again, since the browser tells the spaces of one Delete one partition at a time. */
  let told = false

  /** The spaces still pending, or none when the storage cannot be read: it is then neither written over nor taken for an empty list. */
  const pending = async (): Promise<string[] | undefined> => {
    try {
      const held = [...new Set(await deps.pending.read())]
      deps.counted?.(held.length)
      return held
    } catch { deps.log?.('[ipfs-node] the retired spaces could not be read'); return undefined }
  }
  /** Whether the spaces were committed: a list longer than `MAX_PENDING` is not, as nothing is let go of unlisted. */
  const write = async (spaces: readonly string[]): Promise<boolean> => {
    if (spaces.length > MAX_PENDING) { deps.log?.('[ipfs-node] too many retired spaces are still waiting for the node'); return false }
    try { await deps.pending.write(spaces); deps.counted?.(spaces.length); return true } catch { deps.log?.('[ipfs-node] the retired spaces could not be written down'); return false }
  }
  /** Each change of the list runs after the one before it, so a read-and-write never crosses another's. */
  let turn: Promise<unknown> = Promise.resolve()
  const serial = <T>(step: () => Promise<T>): Promise<T> => {
    const next = turn.then(step)
    turn = next.then(() => undefined, () => undefined)
    return next
  }

  /** Whether nothing remains of the space in the node: false when the node could not be asked or did not let go of a pin, which leaves it pending. */
  async function letGo (space: string): Promise<boolean> {
    if (await deps.before?.(space) === false) return false
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const listed = await deps.keeps.pins(space)
      // A refused space is one the node would never keep in: nothing is held there.
      if (!listed.ok) { if (listed.failure === 'refused') return true; deps.log?.('[ipfs-node] a retired space could not be listed'); return false }
      if (listed.pins.length === 0) return true
      let released = 0
      for (const { cid } of listed.pins) {
        const reply = await deps.keeps.pin(space, cid, true)
        if (reply.ok) released++
        else if (reply.failure !== 'not-found') { deps.log?.('[ipfs-node] a pin of a retired space could not be let go of'); return false }
      }
      // A list that names pins the node says it does not hold cannot be emptied by asking again.
      if (released === 0) return true
    }
    return false
  }

  async function sweep (): Promise<void> {
    let again: boolean
    do {
      let released = 0
      let left = 0
      for (const space of (await pending()) ?? []) {
        let done = false
        try { done = await letGo(space) } catch { /* the next sweep lists again */ }
        // A space the node let go of is released only when it left the list: one whose write failed is still pending, and asking for it again each round would never end.
        const listed = done && await serial(async () => {
          const held = await pending()
          return held !== undefined && await write(held.filter((each) => each !== space))
        })
        if (listed) released++
        else left++
      }
      // A node that answered for one space after another could not be asked for is asked for that one again; one that answered for none is left until it is next held or healthy.
      again = released > 0 && left > 0
    } while (again)
  }

  /**
   * A clear: every block and pin the node holds for any space is in its store, listed or not, so the store goes and with it what the lists named. Nothing before the store is deleted can fail or wait on the
   * lists, and the lists are written only after it, so a clear that could not finish is the whole of it again.
   */
  async function clear (): Promise<boolean> {
    try { deps.reader.forgetAll() } catch { deps.log?.('[ipfs-node] the reader could not drop what it kept') }
    try { await deps.emptyStore() } catch { deps.log?.('[ipfs-node] the node\'s store could not be deleted'); return false }
    // The IPNS names sites read go too; a storage that keeps them leaves the clear owed.
    try { deps.sequences?.clear?.() } catch { deps.log?.('[ipfs-node] the names read could not be dropped'); return false }
    return await serial(async () => await write([]) && (await deps.kept?.empty() ?? true) && (await deps.copies?.cleared() ?? true))
  }

  async function record (named: readonly string[], cleared?: boolean): Promise<boolean> {
    if (cleared === true) return await clear()
    return await serial(async () => {
      for (const space of named) deps.reader.forget(space)
      const held = await pending()
      if (held === undefined || !await write([...held.filter((each) => !named.includes(each)), ...named])) return false
      told = true
      // The list is released once the spaces are committed as pending, so a quit between the two loses none.
      await deps.kept?.release(named)
      // The copies made from the spaces are let go of beside the pins, not before the browser is answered: their own list holds them until the node has.
      void Promise.resolve(deps.copies?.retired(named)).catch(() => { deps.log?.('[ipfs-node] the copies of a retired space could not be let go of') })
      return true
    })
  }

  const retry = async (): Promise<void> => {
    // A sweep under way asks every pending space it read itself, so a retry made while it runs (the health check it makes passing) adds nothing; spaces written down since it read go in the next round.
    if (running !== undefined) { await running; return }
    running = (async () => {
      do {
        told = false
        await sweep()
      } while (told)
    })().finally(() => { running = undefined })
    await running
  }

  return {
    record,
    hear: async (named, cleared) => {
      await record(named, cleared)
      await retry()
    },
    retry
  }
}

/**
 * What the page gives `onForget`: it answers only once what the browser retired is written down, or at a clear once the store is deleted and both lists are empty (`record`), and throws when it is not, so the browser
 * keeps owing it and tells the page again. What is let go of one by one then runs in the background (`retry`).
 */
export function forgetHandler (forget: Pick<Forget, 'record' | 'retry'>): (spaces: readonly string[], cleared?: boolean) => Promise<void> {
  return async (spaces, cleared) => {
    if (!await forget.record(spaces, cleared)) throw new Error(cleared === true ? 'the clear could not be finished' : 'the retired spaces could not be written down')
    void forget.retry()
  }
}

/** Deletes the node's store with `empty` once `carry`, the copy of an earlier node's files into this storage, has ended, whether it succeeded or failed: the copy writes into the store a clear is to delete, and it is not left running over it. */
export function storeEmptiedAfter (carry: Promise<unknown>, empty: () => Promise<void>): () => Promise<void> {
  return async () => {
    await carry.catch(() => {})
    await empty()
  }
}

/** The sites a Delete ended, written down until what is kept under each id has been let go of: the id leaves the list only when its names and its keys are gone. Each is the id alone, or the id and the space of the Delete that ended it. */
export const PENDING_SITES = 'pending-sites'
/** Between an id and the space of its Delete in a pending entry: neither holds it (both are base64url). */
const SEPARATOR = '|'
const entryOf = (id: string, space: string | undefined): string => space === undefined ? id : `${id}${SEPARATOR}${space}`
const partsOf = (entry: string): { readonly id: string, readonly space: string | undefined } => {
  const at = entry.indexOf(SEPARATOR)
  return at < 0 ? { id: entry, space: undefined } : { id: entry.slice(0, at), space: entry.slice(at + 1) }
}
/** The most ids held pending: more than a Delete tells at once (`IntegrationCallContext`'s 64) piled up while the node could not be asked. */
export const MAX_PENDING_SITES = 4096

export interface SiteForgetDeps {
  readonly pending: PendingStore
  /** Lets go of what is kept under `id`: its names, and the keys the node made for it, asked in `space`, the one of the Delete that ended the id (none for an id told without a stamp). False when the node could not be asked: the id stays pending. */
  readonly letGo: (id: string, space: string | undefined) => Promise<boolean>
  readonly log?: (line: string) => void
  /** Told how long the list of pending ids is, each time it is read or written, for the report. */
  readonly counted?: (pending: number) => void
}

export interface SiteForget {
  /** Writes the ids down as pending, each with the first of the spaces of the Delete that ended it; true only when every one is committed, and nothing written when not. A Clear tells none. */
  readonly record: (ids: readonly string[], spaces: readonly string[]) => Promise<boolean>
  /** Lets go of the ids still pending. Never rejects; two calls at once are one. */
  readonly retry: () => Promise<void>
}

/** The ids a Delete ended, let go of in the node and in the book; each is written down first, so a quit between the two loses none. */
export function createSiteForget (deps: SiteForgetDeps): SiteForget {
  let running: Promise<void> | undefined
  let turn: Promise<unknown> = Promise.resolve()
  const serial = <T>(step: () => Promise<T>): Promise<T> => {
    const next = turn.then(step)
    turn = next.then(() => undefined, () => undefined)
    return next
  }
  const read = async (): Promise<string[] | undefined> => {
    try {
      const held = [...new Set(await deps.pending.read())]
      deps.counted?.(held.length)
      return held
    } catch { deps.log?.('[ipfs-node] the ended sites could not be read'); return undefined }
  }
  const write = async (ids: readonly string[]): Promise<void> => {
    await deps.pending.write(ids)
    deps.counted?.(ids.length)
  }
  async function sweep (): Promise<void> {
    for (const entry of (await read()) ?? []) {
      const { id, space } = partsOf(entry)
      let done = false
      try { done = await deps.letGo(id, space) } catch { /* the next sweep asks again */ }
      if (done) await serial(async () => {
        const held = await read()
        if (held !== undefined) await write(held.filter((each) => each !== entry)).catch(() => { deps.log?.('[ipfs-node] the ended sites could not be written down') })
      })
    }
  }
  return {
    record: async (ids, spaces) => {
      if (ids.length === 0) return true
      return await serial(async () => {
        const held = await read()
        if (held === undefined) return false
        const next = [...new Set([...held, ...ids.map((id) => entryOf(id, spaces[0]))])]
        if (next.length > MAX_PENDING_SITES) { deps.log?.('[ipfs-node] too many ended sites are still waiting for the node'); return false }
        try { await write(next); return true } catch { deps.log?.('[ipfs-node] the ended sites could not be written down'); return false }
      })
    },
    retry: async () => {
      if (running !== undefined) { await running; return }
      running = sweep().finally(() => { running = undefined })
      await running
    }
  }
}

/**
 * Takes the ids of the sites an earlier version's Delete could not let go of, as the browser offers them (`{ v, ended }`), and writes them down as pending with no space of a Delete: `carried` only once every one is committed,
 * `failed` for anything else, which leaves the browser holding the file. What the node holds under them is let go of when it can be asked.
 */
export async function takeEndedIds (text: string, sites: Pick<SiteForget, 'record' | 'retry'>): Promise<'carried' | 'failed'> {
  let said: { v?: unknown, ended?: unknown }
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'failed'
    said = parsed
  } catch {
    return 'failed'
  }
  const { v, ended } = said
  if (v !== KEYED_CARRY_VERSION || !Array.isArray(ended) || !ended.every((id): id is string => typeof id === 'string' && ID.test(id))) return 'failed'
  if (!await sites.record(ended, [])) return 'failed'
  void sites.retry()
  return 'carried'
}

/** What the page gives `onForget`: the spaces first (as `forgetHandler`), then the ids a Delete ended, answered for only once they are written down. */
export function siteForgetHandler (spaces: Pick<Forget, 'record' | 'retry'>, sites: SiteForget): (spaces: readonly string[], cleared: boolean, siteIds: readonly string[]) => Promise<void> {
  const handle = forgetHandler(spaces)
  return async (named, cleared, siteIds) => {
    await handle(named, cleared)
    // A Clear leaves the id where it is: the names and keys it kept stay, and no id is told.
    if (cleared || siteIds.length === 0) return
    if (!await sites.record(siteIds, named)) throw new Error('the ended sites could not be written down')
    void sites.retry()
  }
}
