// What the page of a tab has asked for since its navigation began, as the browser's own network events tell it, for the loading
// screen to say. It holds for a page however it is served (through the verifier, from an app's saved copy, checked file by file), where the
// verifier host counts only what a page asks of it directly. Kept only for a page a loading screen may cover. No `electron` import.

/** How far the page's own document is: not asked for yet, asked for, or here. */
export type DocumentState = 'unasked' | 'asked' | 'in'

/** How an app's files reach its page: from the copy saved on this computer, or from its network, each checked against what the person allowed. */
export type AppServing = 'saved' | 'checked'

export interface PageFilesNow {
  /** Files, not requests: a file asked for again is one. */
  readonly asked: number
  /** Answered, a file the site does not have (4xx) included: it holds nothing up. */
  readonly in: number
  readonly failed: number
  readonly bytes: number
  /** The file asked for longest ago that is still to come: a path of the page's own site, else the host it comes from. */
  readonly waitingFor?: string
  /** The last file that did not come, and why. */
  readonly lastFailed?: { readonly file: string, readonly why: string }
  /** Epoch milliseconds of the last answer or failure. */
  readonly lastEndedAt?: number
}

export interface PageNow {
  readonly document: DocumentState
  /** Epoch milliseconds the document came. */
  readonly documentAt?: number
  readonly app?: AppServing
  readonly files?: PageFilesNow
  /** What a call of the page through a standard waits on, as the words that complete "Asking ...". */
  readonly asking?: string
}

/** One request, by the fields every event of it carries. */
export interface PageRequest {
  /** A network request's number, or the id an app's handler gives one. */
  readonly id: number | string
  readonly url: string
  readonly resourceType: string
}

/** The kinds of request that are a file of the page. A stream (`media`, `webSocket`) ends when it likes, and a `ping` is nothing the page waits for. */
const FILE_TYPES: ReadonlySet<string> = new Set(['stylesheet', 'script', 'image', 'font', 'xhr', 'object', 'subFrame', 'other'])
/** The most files followed for one page: past it a file is not counted. */
export const MAX_FILES = 2_000

/** A request nobody needs any more: the page dropped it, or an extension or a setting refused it. */
const DROPPED: ReadonlySet<string> = new Set(['net::ERR_ABORTED', 'net::ERR_BLOCKED_BY_CLIENT'])

/** Why a file did not come, in a few plain words. */
function whyOf (error: string): string {
  if (/TIMED_OUT/.test(error)) return 'no answer in time'
  if (/NAME_NOT_RESOLVED|NAME_RESOLUTION/.test(error)) return 'its address was not found'
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|ADDRESS_UNREACHABLE/.test(error)) return 'the network went away'
  if (/CONNECTION|EMPTY_RESPONSE|SOCKET/.test(error)) return 'the connection failed'
  return 'it could not be read'
}

type File = { readonly name: string, state: 'waiting' | 'in' } | { readonly name: string, state: 'failed', readonly why: string }

/** How a request ended: with an answer, its length where the answer says one, or with the error Chromium names. */
export type RequestEnd = { readonly status: number, readonly bytes: number } | { readonly error: string }

class Page {
  document: DocumentState = 'unasked'
  documentAt: number | undefined
  asking: string | undefined
  private host: string
  /** By address, in the order first asked for; a file asked for again goes last. */
  private readonly files = new Map<string, File>()
  private readonly requests = new Map<number | string, string>()
  /** What has come so far of each request still going, where that is told. */
  private readonly parts = new Map<number | string, number>()
  private bytes = 0
  private lastEndedAt: number | undefined
  private lastFailed: string | undefined

  constructor (url: string, readonly app: AppServing | undefined) {
    this.host = hostOf(url)
  }

  /** Each of these says whether anything changed. */
  asked ({ id, url, resourceType }: PageRequest): boolean {
    if (resourceType === 'mainFrame') {
      this.host = hostOf(url)
      if (this.document !== 'unasked') return false
      this.document = 'asked'
      return true
    }
    // What the page being left asks for while the new one is on its way is not the new one's.
    if (this.document !== 'in' || !FILE_TYPES.has(resourceType)) return false
    if (!this.files.has(url) && this.files.size >= MAX_FILES) return false
    this.requests.set(id, url)
    this.files.delete(url)
    this.files.set(url, { name: this.nameOf(url), state: 'waiting' })
    return true
  }

  arrived (now: number): boolean {
    if (this.document === 'in') return false
    this.document = 'in'
    this.documentAt = now
    return true
  }

  /** `total` bytes of the answer to `id` have come. */
  received (id: number | string, total: number): boolean {
    const before = this.parts.get(id) ?? 0
    if (!this.requests.has(id) || total <= before) return false
    this.parts.set(id, total)
    this.bytes += total - before
    return true
  }

  ended (id: number | string, how: RequestEnd, now: number): boolean {
    const url = this.requests.get(id)
    const file = url === undefined ? undefined : this.files.get(url)
    this.requests.delete(id)
    const counted = this.parts.delete(id)
    if (url === undefined || file === undefined) return false
    if ('error' in how && DROPPED.has(how.error)) {
      // Another request for the same file may still be going.
      if (![...this.requests.values()].includes(url)) this.files.delete(url)
      return true
    }
    this.lastEndedAt = now
    const why = 'error' in how ? whyOf(how.error) : how.status >= 500 ? `answered ${String(how.status)}` : undefined
    if (why === undefined) {
      this.files.set(url, { name: file.name, state: 'in' })
      if (!('error' in how) && !counted) this.bytes += how.bytes
      if (this.lastFailed === url) this.lastFailed = undefined
    } else {
      this.files.set(url, { name: file.name, state: 'failed', why })
      this.lastFailed = url
    }
    return true
  }

  now (): PageNow {
    return {
      document: this.document,
      ...(this.documentAt !== undefined && { documentAt: this.documentAt }),
      ...(this.app !== undefined && { app: this.app }),
      ...(this.asking !== undefined && { asking: this.asking }),
      ...(this.files.size > 0 && { files: this.filesNow() })
    }
  }

  private filesNow (): PageFilesNow {
    let arrived = 0
    let failed = 0
    let waitingFor: string | undefined
    for (const file of this.files.values()) {
      if (file.state === 'in') arrived++
      else if (file.state === 'failed') failed++
      else waitingFor ??= file.name
    }
    const last = this.lastFailed === undefined ? undefined : this.files.get(this.lastFailed)
    return {
      asked: this.files.size,
      in: arrived,
      failed,
      bytes: this.bytes,
      ...(waitingFor !== undefined && { waitingFor }),
      ...(last?.state === 'failed' && { lastFailed: { file: last.name, why: last.why } }),
      ...(this.lastEndedAt !== undefined && { lastEndedAt: this.lastEndedAt })
    }
  }

  private nameOf (url: string): string {
    const host = hostOf(url)
    return host === this.host ? new URL(url).pathname : host
  }
}

function hostOf (url: string): string {
  try { return new URL(url).host } catch { return '' }
}

/** The pages being loaded, each by the id of its web contents. */
export class PageActivities {
  private readonly pages = new Map<number, Page>()
  private readonly listeners = new Map<number, Set<() => void>>()

  constructor (private readonly clock: () => number = Date.now) {}

  /** A navigation of `page` to `url` began: whatever was known of the page before it is over. */
  begin (page: number, url: string, app?: AppServing): void {
    this.pages.set(page, new Page(url, app))
    this.changed(page)
  }

  /** The page is shown, or its tab is gone. */
  forget (page: number): void {
    this.pages.delete(page)
  }

  asked (page: number, request: PageRequest): void { this.tell(page, (known) => known.asked(request)) }
  /** The document came: its first request may be on its way before the tab says the navigation committed, so either says it. */
  arrived (page: number): void { this.tell(page, (known) => known.arrived(this.clock())) }
  received (page: number, id: number | string, total: number): void { this.tell(page, (known) => known.received(id, total)) }
  ended (page: number, id: number | string, how: RequestEnd): void { this.tell(page, (known) => known.ended(id, how, this.clock())) }

  asking (page: number, words: string | undefined): void {
    this.tell(page, (known) => {
      if (known.asking === words) return false
      known.asking = words
      return true
    })
  }

  now (page: number): PageNow | undefined {
    return this.pages.get(page)?.now()
  }

  /** Calls `listener` after each change of what is known of `page`; returns the way to stop. */
  onChange (page: number, listener: () => void): () => void {
    const set = this.listeners.get(page) ?? new Set()
    this.listeners.set(page, set)
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0 && this.listeners.get(page) === set) this.listeners.delete(page)
    }
  }

  private tell (page: number, change: (known: Page) => boolean): void {
    const known = this.pages.get(page)
    if (known !== undefined && change(known)) this.changed(page)
  }

  private changed (page: number): void {
    for (const listener of [...this.listeners.get(page) ?? []]) listener()
  }
}

export const pageActivities = new PageActivities()
