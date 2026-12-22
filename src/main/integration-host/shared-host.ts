// The hosts that run as Workers of a shared page. Each one is an `OpenedHost` like a page host's (`host-process.ts`), so the pool, its strikes,
// deadlines and sleep are unchanged: closing it ends one Worker, and the page goes with its last. Who shares a page is `share-group.ts`; the page
// itself is injected, so everything here runs under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { HOST_CONSOLE_MESSAGE_LIMIT } from './host-console.js'
import type { HostOpened, OpenedHost } from './host-process.js'
import { shareGroup } from './share-group.js'
import type { IsCarried, ShareSubject } from './share-group.js'
import { createSharedHostHandler } from './shared-host-handler.js'
import { SHARED_MEMBER_PATH, SHARED_TEXT_LIMIT } from './shared-wire.js'
import type { PageAnswer, PageSays, SharedStart } from './shared-wire.js'

// Both limits only end what is stuck: main's timer runs on while main itself stands still (8.9 s was measured on a busy computer), and fires before the answer that waited behind it is read.
/** How long the page may take to answer that it started or ended a Worker. It runs no script of anybody's, so one that does not answer is stuck, and its process is ended. */
export const PAGE_ANSWER_TIMEOUT_MS = 30_000
/** How long a Worker may take to say it is up, after the page started it. The first start of a slow computer reads and checks the script's files meanwhile. */
export const WORKER_UP_TIMEOUT_MS = 60_000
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
  /** The page has made the Worker: the time it has to come up counts from now. */
  readonly started: () => void
  readonly says: (says: Exclude<PageSays, { readonly kind: PageAnswer['kind'] }>) => void
  /** The page is gone: the member ends with its exit code. */
  readonly lost: (code: number) => void
}

interface Page {
  readonly name: string
  readonly handler: ReturnType<typeof createSharedHostHandler>
  readonly opened: Promise<SharedPageHandle>
  readonly members: Map<number, Member>
  /** The answers the page owes, by word and id, each with the timer that ends the page when it does not come. */
  readonly owed: Map<string, ReturnType<typeof setTimeout>>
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
    for (const timer of page.owed.values()) clearTimeout(timer)
    page.owed.clear()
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

  /** Waits for the page to answer `kind` for `id`; a page that does not is ended whole, so no integration goes on running that was told to stop. */
  const owe = (page: Page, kind: PageAnswer['kind'], id: number): void => {
    page.owed.set(`${kind} ${String(id)}`, setTimeout(() => {
      if (page.over) return
      deps.write('error', '[orivon][integration-host] a process of several integrations no longer answers, and is ended')
      gone(page, FAILED_EXIT_CODE)
    }, PAGE_ANSWER_TIMEOUT_MS))
  }

  const pageNamed = (name: string): Page => {
    const found = pages.get(name)
    if (found !== undefined) return found
    const handler = createSharedHostHandler(deps.bootstrap)
    const opened = deps.openPage(name, handler.answer)
    const page: Page = { name, handler, opened, members: new Map(), owed: new Map(), count: 0, over: false }
    pages.set(name, page)
    opened.then((handle) => {
      handle.onSays((says) => {
        const member = page.members.get(says.id)
        if (says.kind !== 'started' && says.kind !== 'ended') { member?.says(says); return }
        const answer = `${says.kind} ${String(says.id)}`
        clearTimeout(page.owed.get(answer))
        if (page.owed.delete(answer) && says.kind === 'started') member?.started()
      })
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
    let settleUp: (up: HostOpened) => void = () => {}
    const up = new Promise<HostOpened>((resolve) => { settleUp = resolve })
    let upTimer: ReturnType<typeof setTimeout> | undefined
    const label = `[orivon][integration-host ${spec.declarationId}]`
    const leave = (code: number, reason: string): void => {
      if (endedWith !== undefined) return
      endedWith = code
      clearTimeout(upTimer)
      // Nothing for a member that was up: it settled then.
      settleUp({ ok: false, reason })
      page.members.delete(id)
      page.handler.remove(key)
      if (started && !page.over) {
        owe(page, 'ended', id)
        handle.end(id)
      }
      release(page)
      // As a view's `destroyed`: after the call that closed it has returned.
      queueMicrotask(() => { for (const listener of listeners) listener(code) })
    }
    // Hidden in the whole text and cut after, so an address the cut falls in is not left half-written; of a text that came cut, the last word goes.
    const written = (text: string): string => {
      const hidden = spec.hide(text.length < SHARED_TEXT_LIMIT ? text : text.replace(/\S*$/u, ''))
      return hidden.length > HOST_CONSOLE_MESSAGE_LIMIT ? `${hidden.slice(0, HOST_CONSOLE_MESSAGE_LIMIT)}...` : hidden
    }
    const failed = (reason: string): void => {
      deps.write('error', `${label} ${written(reason)}`)
      leave(FAILED_EXIT_CODE, written(reason))
    }
    page.members.set(id, {
      started: () => { upTimer = setTimeout(() => { failed('its Worker never came up') }, WORKER_UP_TIMEOUT_MS) },
      lost: (code) => {
        const reason = `its process ended (exit ${String(code)})`
        deps.write('error', `${label} ${reason}`)
        leave(code, reason)
      },
      says: (says) => {
        if (says.kind === 'up') {
          clearTimeout(upTimer)
          settleUp({ ok: true })
        } else if (says.kind === 'failed') failed(`its Worker failed: ${says.reason}`)
        else deps.write(says.level, `${label} ${written(says.message)}`)
      }
    })

    return {
      pid: handle.pid,
      deliverPort: (port) => {
        if (endedWith !== undefined || started) return
        started = true
        owe(page, 'started', id)
        handle.start({ id, script: `${SHARED_MEMBER_PATH}${key}${spec.script}`, provides: spec.provides, ...(spec.packageName === undefined ? {} : { packageName: spec.packageName }) }, port)
      },
      close: () => { leave(0, 'it was ended before its script had run') },
      up,
      onGone: (listener) => {
        if (endedWith === undefined) { listeners.push(listener); return }
        listener(endedWith)
      }
    }
  }

  return { open }
}
