// The hosts that run as Workers of a shared page. Each one is an `OpenedHost` like a page host's (`host-process.ts`), so the pool, its strikes,
// deadlines and sleep are unchanged: closing it ends one Worker, and the page goes with its last. Who shares a page is `share-group.ts`; the page
// itself is injected, so everything here runs under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import type { OpenedHost } from './host-process.js'
import { shareGroup } from './share-group.js'
import type { IsCarried, ShareSubject } from './share-group.js'
import { createSharedHostHandler } from './shared-host-handler.js'
import { SHARED_MEMBER_PATH } from './shared-wire.js'
import type { PageSays, SharedStart } from './shared-wire.js'

/** How long a Worker may take to say it is up, after it is given its channel. */
export const WORKER_UP_TIMEOUT_MS = 10_000
/** A second death of one group within this long sets its members apart for the rest of the run. */
export const DEATH_WINDOW_MS = 10 * 60_000
const FAILED_EXIT_CODE = 1

/** One page of Workers, as the Electron half gives it (`shared-page.ts`). */
export interface SharedPageHandle {
  readonly pid: number
  readonly start: (start: SharedStart, port: unknown) => void
  readonly end: (id: number) => void
  readonly close: () => void
  /** The renderer died or the contents were destroyed. */
  readonly onGone: (listener: (code: number) => void) => void
  /** What the page says of a member, from its main frame only. */
  readonly onSays: (listener: (says: PageSays) => void) => void
}

export interface SharedMemberSpec extends ShareSubject {
  readonly principal: Principal
  readonly declarationId: string
  /** The path of the script in the member's bundle, starting with `/`. */
  readonly script: string
  readonly provides: Readonly<Record<string, readonly string[]>>
  /** The member's own pinned files, checked against `bundleHash`. */
  readonly files: () => Promise<AppRequestHandler>
  readonly packageName?: string
  /** Written over every line of the member's console, as a page host's is. */
  readonly hide: (text: string) => string
}

export interface SharedHostsDeps {
  readonly openPage: (group: string, answer: AppRequestHandler) => Promise<SharedPageHandle>
  readonly bootstrap: () => Promise<string>
  readonly carried: IsCarried
  /** A name no member can guess, so no script can ask for another's files. */
  readonly randomKey: () => string
  readonly now: () => number
  readonly write: (level: 'warn' | 'error', line: string) => void
}

export interface SharedHosts {
  /** Throws when the member's files or its page cannot be had. */
  readonly open: (spec: SharedMemberSpec) => Promise<OpenedHost>
}

interface Member {
  readonly says: (says: PageSays) => void
  /** The page is gone: the member ends with its exit code. */
  readonly lost: (code: number) => void
}

interface Page {
  readonly name: string
  readonly handler: ReturnType<typeof createSharedHostHandler>
  readonly opened: Promise<SharedPageHandle>
  readonly members: Map<number, Member>
  /** Members that are opening or open. The page is closed when the last of them has gone. */
  count: number
  over: boolean
}

export function createSharedHosts (deps: SharedHostsDeps): SharedHosts {
  const pages = new Map<string, Page>()
  const deaths = new Map<string, number>()
  const apart = new Set<string>()
  let nextId = 1

  const drop = (page: Page): void => {
    page.over = true
    if (pages.get(page.name) === page) pages.delete(page.name)
  }

  const release = (page: Page): void => {
    page.count--
    if (page.count > 0 || page.over) return
    drop(page)
    void page.opened.then((handle) => { handle.close() }, () => {})
  }

  const died = (name: string): void => {
    const now = deps.now()
    const last = deaths.get(name)
    deaths.set(name, now)
    if (last === undefined || now - last > DEATH_WINDOW_MS || apart.has(name)) return
    apart.add(name)
    deps.write('warn', '[orivon][integration-host] a process of several integrations died twice within ten minutes: until Orivon restarts each of them runs in a process of its own')
  }

  const gone = (page: Page, code: number): void => {
    // A page closed because its last member left is no death.
    if (page.over) return
    drop(page)
    died(page.name)
    // A renderer that died leaves its view behind, which nothing else would close.
    void page.opened.then((handle) => { handle.close() }, () => {})
    for (const member of [...page.members.values()]) member.lost(code)
  }

  const pageNamed = (name: string): Page => {
    const found = pages.get(name)
    if (found !== undefined) return found
    const handler = createSharedHostHandler(deps.bootstrap)
    const opened = deps.openPage(name, handler.answer)
    const page: Page = { name, handler, opened, members: new Map(), count: 0, over: false }
    pages.set(name, page)
    opened.then((handle) => {
      handle.onSays((says) => { page.members.get(says.id)?.says(says) })
      handle.onGone((code) => { gone(page, code) })
    }, () => { drop(page) })
    return page
  }

  const open = async (spec: SharedMemberSpec): Promise<OpenedHost> => {
    const group = shareGroup(spec, deps.carried)
    const page = pageNamed(apart.has(group) ? JSON.stringify(['apart', group, spec.principal]) : group)
    // Counted before anything is awaited, so a sibling that leaves meanwhile does not close the page under this one.
    page.count++
    const id = nextId++
    const key = deps.randomKey()
    let handle: SharedPageHandle
    try {
      page.handler.add(key, spec.origin, await spec.files())
      handle = await page.opened
      if (page.over) throw new Error('the process the integration was to run in ended while it opened')
    } catch (error) {
      page.handler.remove(key)
      release(page)
      throw error
    }

    const listeners: Array<(code: number) => void> = []
    let endedWith: number | undefined
    let started = false
    let upTimer: ReturnType<typeof setTimeout> | undefined
    const label = `[orivon][integration-host ${spec.declarationId}]`
    const leave = (code: number): void => {
      if (endedWith !== undefined) return
      endedWith = code
      clearTimeout(upTimer)
      page.members.delete(id)
      page.handler.remove(key)
      if (started && !page.over) handle.end(id)
      release(page)
      // As a view's `destroyed`: after the call that closed it has returned.
      queueMicrotask(() => { for (const listener of listeners) listener(code) })
    }
    const failed = (reason: string): void => {
      deps.write('error', `${label} ${spec.hide(reason)}`)
      leave(FAILED_EXIT_CODE)
    }
    page.members.set(id, {
      lost: (code) => {
        deps.write('error', `${label} its process ended (exit ${String(code)})`)
        leave(code)
      },
      says: (says) => {
        if (says.kind === 'up') clearTimeout(upTimer)
        else if (says.kind === 'failed') failed(`its Worker failed: ${says.reason}`)
        else deps.write(says.level, `${label} ${spec.hide(says.message)}`)
      }
    })

    return {
      pid: handle.pid,
      deliverPort: (port) => {
        if (endedWith !== undefined || started) return
        started = true
        upTimer = setTimeout(() => { failed('its Worker never came up') }, WORKER_UP_TIMEOUT_MS)
        handle.start({ id, script: `${SHARED_MEMBER_PATH}${key}${spec.script}`, provides: spec.provides, ...(spec.packageName === undefined ? {} : { packageName: spec.packageName }) }, port)
      },
      close: () => { leave(0) },
      onGone: (listener) => {
        if (endedWith === undefined) { listeners.push(listener); return }
        listener(endedWith)
      }
    }
  }

  return { open }
}
