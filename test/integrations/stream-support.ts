// What the specs of streamed results share: a launch of the shell over the site of test/apps/integrations/stream-site/ with its standards and
// its pages installed as integrations (two copies of the one that answers STREAM_0_1, a router-ordered pair), the record each of those pages
// keeps of what happened to it, and a page of a bare site that starts a stream, reads it as a page does and reports what it saw.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { PIPE_CODE, STREAM_CODE, STREAM_SITE, streamSiteBundle } from '../apps/integrations/stream-site/site.mjs'
import { openSite } from './code-support.js'
import { seam } from './install-seam-support.js'

export { PIPE_CODE, STREAM_CODE }
export { seam }

export const ORIGIN = `https://${STREAM_SITE}`
export type NodeId = 'a' | 'b' | 'pipe'
export const principalOf = (id: NodeId): string => integrationPrincipal(ORIGIN, id) ?? ''

/** What a page of the site recorded: the functions it started, those the browser withdrew, and those whose stream it was given back. */
export interface NodeState { readonly started: string[], readonly cancelled: string[], readonly left: string[] }

export interface StreamRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** What the page of copy `a` or `b`, or of `pipe`, recorded. */
  state: (id: NodeId) => Promise<NodeState>
  reset: () => Promise<void>
  /** Makes `count` of copy `id` fail before its first item (`refuse`), after it (`drop`), or serve again. */
  setMode: (id: 'a' | 'b', mode: 'refuse' | 'drop' | 'serve') => Promise<void>
  /** A site of its own, open in the active tab and granted `watch` of the codes asked. */
  consumer: (id: string, codes?: readonly string[]) => Promise<{ site: AppServer, view: Page }>
  close: () => Promise<void>
}

/** Launches the shell, installs the site's standards and pages, orders copy `a` before copy `b`, and starts the hosts. */
export async function launchStreams (): Promise<StreamRun> {
  const rig = await startRig({ v1: await withDeclaredTree(streamSiteBundle()) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [STREAM_SITE]: 'v1' }, owners: ownedByPublisher(STREAM_SITE) })
    // A network node may use only a code whose definition the browser holds, so the standards go in before the pages that answer them.
    const standards = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['stream-standard', 'pipe-standard'])
    const nodes = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['a', 'b', 'pipe'])
    if (standards.outcome !== 'installed' || nodes.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standards, nodes])}`)
    const first = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${ORIGIN}#a`)
    const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `${ORIGIN}#a`, first?.key ?? '', 0)
    if (!placed.ok) throw new Error(`copy a was not placed first: ${JSON.stringify(placed)}`)
    for (const id of ['a', 'b', 'pipe'] as const) {
      const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principalOf(id))
      if (!started.ok) throw new Error(`the host of ${id} did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  return running(app, rig)
}

function running (app: ElectronApplication, rig: Rig): StreamRun {
  const servers: AppServer[] = []
  return {
    app,
    chrome: findChrome(app),
    state: async (id) => await seam<NodeState>(app, 'call', principalOf(id), id === 'pipe' ? 'pipeState' : 'nodeState'),
    reset: async () => {
      await seam(app, 'call', principalOf('a'), 'resetNodeState')
      await seam(app, 'call', principalOf('b'), 'resetNodeState')
      await seam(app, 'call', principalOf('pipe'), 'resetPipeState')
    },
    setMode: async (id, mode) => { await seam(app, 'call', principalOf(id), 'setMode', mode) },
    consumer: async (id, codes = [STREAM_CODE]) => {
      const opened = await openSite(app, findChrome(app), id, codes.map((code) => ({ code, groups: ['watch'] })))
      servers.push(opened.site)
      watchUnhandled(opened.view)
      return opened
    },
    close: async () => {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await rig.close()
    }
  }
}

/** What a page saw of one stream. */
export interface PageRun {
  /** The items the loop read, in order. */
  readonly items: unknown[]
  /** `running` while the loop reads, `done` when it ended, `left` when the page broke out, `error:<code>` when a read threw. */
  readonly loop: string
  /** What `result` came to, when the page watched it: `pending`, `ok` with the value, or `closed`/the failure's code. */
  readonly result: string | { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string }
  /** What the handle's function returned: whether it is a promise, whether it can be iterated, and whether it is frozen with no prototype. */
  readonly shape: { readonly promise: boolean, readonly iterable: boolean, readonly sealed: boolean }
}

export interface RunOptions {
  /** Leaves the loop after this many items, as a `break` does. */
  readonly leaveAfter?: number
  /** Reads `result`; a run that does not never touches it. */
  readonly watchResult?: boolean
}

/** What each page raised since it was last watched: an uncaught error or a promise that rejected with nobody to take it. */
const raised = new WeakMap<Page, string[]>()

/**
 * Starts keeping what `view` raises, from now: the browser reports to Playwright every unhandled rejection of the page, whichever world
 * of it raised it, so a stream or a result nobody reads cannot hide one. Watching a page again starts the count over.
 */
export function watchUnhandled (view: Page): void {
  const heard = raised.get(view)
  if (heard !== undefined) {
    heard.length = 0
    return
  }
  const fresh: string[] = []
  raised.set(view, fresh)
  view.on('pageerror', (error) => { fresh.push(error.message) })
}

/** What `view` raised since it was watched. A page nobody watches is an error, not an empty list, so a check on it cannot pass for nothing. */
export function unhandled (view: Page): string[] {
  const heard = raised.get(view)
  if (heard === undefined) throw new Error('this page is not being watched for unhandled rejections')
  return [...heard]
}

/**
 * Starts `fn` of the handle the page holds for `code`, keeps the stream it returned under `key`, and reads it in a loop the page runs on
 * its own: `read` says how it went. Resolves once the stream is started, not once it ends.
 */
export async function startRun (site: AppServer, view: Page, key: string, code: string, fn: string, args: readonly unknown[], options: RunOptions = {}): Promise<PageRun['shape']> {
  return await pageCall(site, view, async (name: string, asked: string, called: string, given: unknown[], how: { leaveAfter?: number, watchResult?: boolean }) => {
    type Stream = AsyncIterable<unknown> & { result: Promise<unknown>, cancel: () => void }
    const page = window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Stream> | null> }, __runs?: Record<string, unknown>, __streams?: Record<string, Stream> }
    const handle = await page.orivon.use(asked)
    if (handle === null) throw new Error(`no handle for ${asked}`)
    const stream = handle[called]!(...given)
    const shape = { promise: stream instanceof Promise, iterable: typeof stream[Symbol.asyncIterator] === 'function', sealed: Object.isFrozen(stream) && Object.getPrototypeOf(stream) === null }
    const run: { items: unknown[], loop: string, result: unknown, shape: typeof shape } = { items: [], loop: 'running', result: 'pending', shape }
    page.__runs = { ...page.__runs, [name]: run }
    page.__streams = { ...page.__streams, [name]: stream }
    if (how.watchResult === true) stream.result.then((value) => { run.result = { ok: true, value } }, (error: { code?: string }) => { run.result = { ok: false, code: error.code ?? String(error) } })
    void (async () => {
      try {
        for await (const item of stream) {
          run.items.push(item)
          if (how.leaveAfter !== undefined && run.items.length >= how.leaveAfter) {
            run.loop = 'left'
            break
          }
        }
        if (run.loop === 'running') run.loop = 'done'
      } catch (error) {
        run.loop = `error:${(error as { code?: string }).code ?? String(error)}`
      }
    })()
    return shape
  }, key, code, fn, [...args], { ...options })
}

export async function readRun (site: AppServer, view: Page, key: string): Promise<PageRun> {
  return await pageCall(site, view, (name: string) => JSON.parse(JSON.stringify((window as unknown as { __runs: Record<string, unknown> }).__runs[name])) as PageRun, key)
}

/** The run once its loop is no longer `running` and `ready` holds of it, or the last thing it looked like. */
export async function runWhen (site: AppServer, view: Page, key: string, ready: (run: PageRun) => boolean, timeoutMs = 30_000): Promise<PageRun> {
  let seen = await readRun(site, view, key)
  await waitFor(async () => { seen = await readRun(site, view, key); return ready(seen) }, timeoutMs)
  return seen
}

export const ended = (run: PageRun): boolean => run.loop !== 'running'

/** Ends the stream the page holds under `key`, with `cancel()`. */
export async function cancelRun (site: AppServer, view: Page, key: string): Promise<void> {
  await pageCall(site, view, (name: string) => { (window as unknown as { __streams: Record<string, { cancel: () => void }> }).__streams[name]!.cancel() }, key)
}

/** Waits until `read` holds of what the page of `id` recorded. */
export async function nodeWhen (run: StreamRun, id: NodeId, ready: (state: NodeState) => boolean, timeoutMs = 20_000): Promise<NodeState> {
  let seen = await run.state(id)
  await waitFor(async () => { seen = await run.state(id); return ready(seen) }, timeoutMs)
  return seen
}
