// The fakes the website workers subsystem's unit tests share: a page, and the record of what the mocked modules were asked.

export interface FakePage { id: number, process: number, url: string, ownDocument: boolean, committedAt: number | undefined, session: unknown, destroyed: boolean, crashed: boolean, loading: boolean, ending: boolean, gone: boolean, isDestroyed: () => boolean, isCrashed: () => boolean, isLoading: () => boolean, getURL: () => string, forcefullyCrashRenderer: () => void, debugger?: { isAttached: () => boolean, attach: (version: string) => void, sendCommand: (method: string, params: object) => Promise<object>, detach: () => void }, close: () => void, on: (event: string, listener: () => void) => void, removeListener: (event: string, listener: () => void) => void, emit: (event: string) => void, opener?: object, once: (event: string, listener: () => void) => void }

export function newSeen () {
  return {
    preparer: undefined as undefined | ((appSession: unknown, origin: string, from: 'pin' | 'verifier', build?: string) => Promise<void>),
    afterServes: undefined as undefined | ((origin: string, from: 'pin' | 'verifier') => void),
    retired: undefined as undefined | ((origin: string) => void),
    events: [] as string[],
    settle: undefined as undefined | ((origin: string) => void),
    capable: true,
    failClear: false,
    pages: [] as unknown[],
    /** Every page there is, of any origin or session: the pages that share the renderer process of an ended page are found among them. */
    everyPage: [] as FakePage[],
    tabs: [] as unknown[],
    carry: new Set<string>(),
    entering: new Set<object>(),
    reloads: [] as string[],
    stuck: new Set<object>(),
    tick: (): number => 0,
    /** What a page's load does to it before its new document commits: a page that turns to another address while it loads. */
    onReload: undefined as undefined | ((page: FakePage) => void),
    problems: [] as Array<{ area: string, code?: string, summary: string }>,
    onClear: undefined as undefined | ((origin: string) => void),
    /** The renderers ended, with the turn each was ended in (`turn` counts the microtask checkpoints a ticker has passed) and whether it was marked as ended on purpose first. */
    ends: [] as Array<{ url: string, turn: number, marked: boolean }>,
    turn: 0,
    marks: [] as number[],
    failEnd: new Set<object>(),
    /** Pages whose renderer is asked to end and never goes. */
    never: new Set<object>(),
    /** Pages whose renderer goes a while after it is asked to. */
    late: new Set<object>(),
    /** The pages a load was asked for while the renderer of an ended page was still going: a load the end takes with it, or one the earlier build's page could reach. */
    lost: [] as string[],
    onEnd: undefined as undefined | ((page: FakePage) => void),
    /** Whether a page made now has a debugger to stop its scripts with, and what happened to each page's, in order, with the moment of it. */
    freezable: false,
    order: [] as Array<{ what: string, at: number }>,
    /** Lets a test hold the verifier host's answer, so a settling stays under way. */
    hostGate: undefined as undefined | Promise<void>,
    /** Pages whose debugger another client holds, and pages whose debugger refuses the command. */
    held: new Set<object>(),
    refuses: new Set<object>(),
    /** The screens a window holds for a tab: undefined for a page no window holds as a tab. Each covers and each watch for the tab's next document is noted in `events`. */
    screens: undefined as undefined | ((page: FakePage) => { cover: (state: unknown) => void, endWhenReady: () => void } | undefined)
  }
}

export type Seen = ReturnType<typeof newSeen>

/** What the tests start from again after each one, apart from what the modules under test hold themselves. */
export function resetSeen (seen: Seen): void {
  seen.pages = []
  seen.everyPage = []
  seen.tabs = []
  seen.carry.clear()
  seen.entering.clear()
  seen.reloads = []
  seen.stuck.clear()
  seen.onReload = undefined
  seen.ends = []
  seen.marks = []
  seen.turn = 0
  seen.failEnd.clear()
  seen.never.clear()
  seen.late.clear()
  seen.lost = []
  seen.onEnd = undefined
  seen.freezable = false
  seen.order = []
  seen.held.clear()
  seen.refuses.clear()
  seen.screens = undefined
  seen.hostGate = undefined
  seen.events.length = 0
  seen.problems.length = 0
  seen.capable = true
  seen.failClear = false
  seen.onClear = undefined
}

/** The way to make a page that shows `url`: `session` is the session it runs in, which a partition's own pages share with the one its preparer was given. */
export function pageMaker (seen: Seen): (url: string, ownDocument?: boolean, committedAt?: number | undefined, session?: unknown) => FakePage {
  let nextId = 100

  function pageAt (url: string, ownDocument = false, committedAt: number | undefined = undefined, session: unknown = undefined): FakePage {
    const listeners = new Map<string, Set<() => void>>()
    let attached = false
    const id = nextId++
    const page: FakePage = {
      id,
      /** The renderer process the page's main frame runs in: its own, until a test puts it in another's. */
      process: id,
      url,
      ownDocument,
      committedAt,
      session,
      destroyed: false,
      crashed: false,
      loading: false,
      ending: false,
      gone: false,
      isDestroyed: () => page.destroyed,
      isCrashed: () => page.crashed,
      isLoading: () => page.loading,
      getURL: () => page.url,
      forcefullyCrashRenderer: () => {
        if (seen.failEnd.has(page)) throw new Error('no renderer to end')
        seen.ends.push({ url: page.url, turn: seen.turn, marked: seen.marks.includes(page.id) })
        seen.order.push({ what: `end:${page.url}`, at: Date.now() })
        seen.onEnd?.(page)
        // A process takes every page it hosts with it, whether or not each was asked to end.
        for (const hosted of [page, ...[...(seen.pages as FakePage[]), ...seen.everyPage].filter((other) => other !== page && other.process === page.process)]) {
          if (hosted !== page && hosted.ending) continue
          hosted.ending = true
          // The renderer goes a moment after it is asked to, and the event follows.
          if (!seen.never.has(hosted)) setTimeout(() => { hosted.gone = true; hosted.emit('render-process-gone') }, seen.late.has(hosted) ? 40 : 0)
        }
      },
      ...(seen.freezable
        ? {
            debugger: {
              isAttached: () => attached || seen.held.has(page),
              attach: () => { attached = true },
              sendCommand: async () => {
                if (seen.refuses.has(page)) throw new Error('refused')
                seen.order.push({ what: `freeze:${page.url}`, at: Date.now() })
                return {}
              },
              detach: () => { attached = false; seen.order.push({ what: `detach:${page.url}`, at: Date.now() }) }
            }
          }
        : {}),
      close: () => { seen.events.push(`close:${page.url}`); page.destroyed = true; page.emit('destroyed') },
      on: (event, listener) => { listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)) },
      removeListener: (event, listener) => { listeners.get(event)?.delete(listener) },
      once: (event, listener) => {
        const only = (): void => { page.removeListener(event, only); listener() }
        page.on(event, only)
      },
      emit: (event) => { for (const listener of [...(listeners.get(event) ?? [])]) listener() }
    }
    return page
  }

  return pageAt
}

/** Screens that note, in `seen.events`, the cover put over each of the `tabs` and the moment its end is watched; any other page has none. */
export function tabsHeld (seen: Seen, tabs: readonly FakePage[]): void {
  seen.screens = (page) => tabs.includes(page)
    ? { cover: (state) => { seen.events.push(`cover:${page.url}:${(state as { kind: string }).kind}`) }, endWhenReady: () => { seen.events.push(`ready:${page.url}`) } }
    : undefined
}
