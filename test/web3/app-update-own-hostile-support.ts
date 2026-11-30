// What the specs of an installed app read of a page of the earlier build that does not leave: every page of the origin (in a partition of
// its own: every page that runs in it, found by its session, not by the address it shows; where websites run: every page whose address
// is the origin's, a `blob:` address of it included), whether the earlier build's code runs in it, what its own grants call answered,
// when its document began and when the main process saw it commit, and when the two removals ran. The removals and the commits are noted
// in the main process of the driven browser only, from the moment `watchPartition` is called.
import type { ElectronApplication } from 'playwright'
import { partitionFor } from '../../src/broker/grants/origin-hash.js'

/** One page that runs in the origin's partition, as the main process and the page itself say it is. */
export interface PartitionPage {
  readonly id: number
  readonly type: string
  readonly url: string
  /** Whether `window.__ranA` is set: code of build A runs in the page's document. */
  readonly ranA: boolean
  /** What the page's own script noted its grants call answered (`window.__grantsNote`), or `none`. */
  readonly grants: string
  /** The build that made the shared worker the page reached (`document.body.dataset.shared`), or `-` when it holds none. */
  readonly shared: string
  /** When the page's document began (`performance.timeOrigin`), in milliseconds of the main process's clock. */
  readonly documentAt: number | undefined
  /** How many `did-navigate` events the main process has seen for the page, and when the last one was. */
  readonly commits: number
  readonly lastCommitAt: number | undefined
  /** Whether the page asked to be answered at all: false when the read timed out. */
  readonly read: boolean
}

/** One removal of the partition's workers and Cache Storage: when it began and ended, in milliseconds of the main process's clock. */
export interface Removal { readonly startedAt: number, readonly endedAt: number | undefined }

/** Where the pages of an origin are looked for: `session` the partition the origin has of its own, `address` the pages that show the origin's address in any session (where websites run). */
export type PagesBy = 'session' | 'address'

interface Noted {
  removals: Array<{ at: number, phase: 'start' | 'end' }>
  commits: Array<{ at: number, id: number }>
}

/**
 * From now on notes each removal the origin's session is asked for (when it began and ended: the partition's, or where websites run the
 * shared session's, for the origin only) and each document commit of every page; reads nothing else and changes no answer. Says what it did.
 */
export async function watchPartition (app: ElectronApplication, origin: string, by: PagesBy = 'session'): Promise<string> {
  return await app.evaluate(({ app: main, session, webContents }, { partition, target, where }) => {
    const holder = globalThis as unknown as { __noted?: Noted }
    if (holder.__noted !== undefined) return 'already watching'
    const noted: Noted = { removals: [], commits: [] }
    holder.__noted = noted
    const own = where === 'session' ? session.fromPartition(partition) : session.defaultSession
    const original = own.clearStorageData.bind(own)
    own.clearStorageData = (async (...args: Parameters<typeof original>) => {
      const mine = where === 'session' || args[0]?.origin === target
      if (mine) noted.removals.push({ at: Date.now(), phase: 'start' })
      try {
        return await original(...args)
      } finally {
        if (mine) noted.removals.push({ at: Date.now(), phase: 'end' })
      }
    }) as typeof own.clearStorageData
    const watch = (contents: Electron.WebContents): void => {
      const id = contents.id
      contents.on('did-navigate', () => { noted.commits.push({ at: Date.now(), id }) })
    }
    for (const contents of webContents.getAllWebContents()) watch(contents)
    main.on('web-contents-created', (_event, contents) => { watch(contents) })
    return 'watching'
  }, { partition: partitionFor(origin), target: origin, where: by })
}

/** Every removal noted since `watchPartition`, in order. */
export async function removalsOf (app: ElectronApplication): Promise<Removal[]> {
  const raw = await app.evaluate(() => (globalThis as unknown as { __noted?: Noted }).__noted?.removals ?? [])
  const removals: Removal[] = []
  for (const entry of raw) {
    if (entry.phase === 'start') removals.push({ startedAt: entry.at, endedAt: undefined })
    else {
      const last = removals[removals.length - 1]
      if (last !== undefined) removals[removals.length - 1] = { startedAt: last.startedAt, endedAt: entry.at }
    }
  }
  return removals
}

/** Every page of the origin, read from the page itself (each read bounded): by the session it runs in, whatever address it shows, or by the address it shows. */
export async function partitionPages (app: ElectronApplication, origin: string, ms = 4_000, by: PagesBy = 'session'): Promise<PartitionPage[]> {
  return await app.evaluate(async ({ webContents, session }, { partition, target, where, limit }) => {
    const noted = (globalThis as unknown as { __noted?: Noted }).__noted
    const own = where === 'session' ? session.fromPartition(partition) : undefined
    const pages = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && (where === 'session' ? contents.session === own : contents.getURL().startsWith(`${target}/`) || contents.getURL().startsWith(`blob:${target}/`)))
    return await Promise.all(pages.map(async (contents) => {
      const id = contents.id
      const commits = (noted?.commits ?? []).filter((commit) => commit.id === id)
      const base = { id, type: contents.getType(), url: contents.getURL(), commits: commits.length, lastCommitAt: commits[commits.length - 1]?.at }
      try {
        const answer = await Promise.race([
          contents.executeJavaScript('JSON.stringify({ ranA: window.__ranA === true, grants: window.__grantsNote === undefined ? "none" : String(window.__grantsNote), shared: document.body && document.body.dataset.shared || "-", documentAt: performance.timeOrigin })'),
          new Promise((resolve) => { setTimeout(resolve, limit, undefined) })
        ]) as string | undefined
        if (answer === undefined) return { ...base, ranA: false, grants: 'none', shared: '-', documentAt: undefined, read: false }
        const read = JSON.parse(answer) as { ranA: boolean, grants: string, shared: string, documentAt: number }
        return { ...base, ranA: read.ranA, grants: read.grants, shared: read.shared, documentAt: read.documentAt, read: true }
      } catch {
        return { ...base, ranA: false, grants: 'none', shared: '-', documentAt: undefined, read: false }
      }
    }))
  }, { partition: partitionFor(origin), target: origin, where: by, limit: ms })
}

/** Runs `code` in the newest tab at `url`, with the gesture a click gives it (a page's own function that opens a window needs it), and says what it answered. */
export async function callInPage (app: ElectronApplication, url: string, code: string): Promise<string> {
  return await app.evaluate(async ({ webContents }, [address, source]) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (tab === undefined) return 'no tab'
    try {
      return String(await tab.executeJavaScript(source, true))
    } catch (error) {
      return `threw ${String(error)}`
    }
  }, [url, code] as const)
}

/** `+<n> ms` against `from`, or `-` when the moment is not known. */
const since = (at: number | undefined, from: number | undefined): string => at === undefined || from === undefined ? '-' : `${at >= from ? '+' : ''}${String(Math.round(at - from))} ms`

/** One line for a page: what it shows, whether build A runs in it, what its grants call said, and its document's and last commit's moments against the first removal's start. */
export function describePartitionPage (page: PartitionPage, removals: readonly Removal[]): string {
  const first = removals[0]?.startedAt
  return `wc=${String(page.id)} type=${page.type} url=${page.url} ranA=${String(page.ranA)} grants=${page.read ? page.grants : 'no answer'} shared=${page.shared} document=${since(page.documentAt, first)} commits=${String(page.commits)} lastCommit=${since(page.lastCommitAt, first)}`
}

/** The removals as one line: each one's start against the first, and its length. */
export function describeRemovals (removals: readonly Removal[]): string {
  const first = removals[0]?.startedAt
  return removals.length === 0 ? 'no removal noted' : removals.map((removal, index) => `removal ${String(index + 1)} at ${since(removal.startedAt, first)} for ${removal.endedAt === undefined ? 'never ended' : `${String(Math.round(removal.endedAt - removal.startedAt))} ms`}`).join(', ')
}

/** Whether an address is an `https:` address of `origin`. */
export const showsOrigin = (url: string, origin: string): boolean => url.startsWith(`${origin}/`)
