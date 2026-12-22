// What the report page knows: the facts main gave it, what the person has chosen on the form, the literal text
// of the report those choices make, and the outcome of the last send. It builds nothing that is sent: main does,
// from the choices, so the preview and the send cannot differ.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { adapterClaim, probeAdapter } from '../shared/webgpu-probe.js'
import type { AdapterProbe } from '../shared/webgpu-probe.js'

export interface CrashRow {
  readonly id: string
  readonly kind: string
  readonly at: string
  readonly process: string
  readonly reason: string
  readonly hasPage: boolean
  /** The size of the native dump that belongs to this crash, or null when there is none to send. */
  readonly dumpBytes: number | null
  readonly reported: boolean
}

/** A failure Orivon showed in this run that is not a crash. */
export interface ProblemRow {
  readonly id: string
  readonly area: string
  readonly summary: string
  readonly at: string
  readonly lastAt: string
  readonly count: number
}

export interface SentRow {
  readonly reportId: string
  readonly at: string
  readonly crashId?: string
  readonly summary: string
}

export interface ReportInfo {
  readonly private: boolean
  readonly limits: { readonly description: number, readonly contact: number }
  readonly crashes: readonly CrashRow[]
  readonly problems: readonly ProblemRow[]
  /** What the form needs to offer the AI agent's last task: whether the agent that comes with the browser kept one, and whether the agent in use is an installed one, whose conversation the browser never reads. */
  readonly agent?: { readonly installed: boolean, readonly task: boolean }
  /** The integrations that offer words the person may add, by the number the form names each by. */
  readonly details?: ReadonlyArray<{ readonly id: string, readonly name: string }>
  readonly sent: readonly SentRow[]
}

export interface Choices {
  crashId: string | null
  problemId: string | null
  description: string
  contact: string
  diagnostics: boolean
  log: boolean
  page: boolean
  dump: boolean
  agentTask: boolean
  details: readonly string[]
}

/** What an address names to start on: a crash or a problem. */
export interface Preselect {
  readonly kind: 'crash' | 'problem'
  readonly id: string
}

/** Where the form keeps what was typed into it: the tab's own session storage, in the internal pages' in-memory partition. */
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const DRAFT_KEY = 'report-draft'

function tabStorage (): DraftStore | undefined {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

/** The words kept in `store`, or none when it holds nothing readable. */
function readDraft (store: DraftStore | undefined): Partial<Pick<Choices, 'description' | 'contact'>> {
  try {
    const kept = JSON.parse(store?.getItem(DRAFT_KEY) ?? '{}') as Record<string, unknown>
    return {
      ...(typeof kept['description'] === 'string' ? { description: kept['description'] } : {}),
      ...(typeof kept['contact'] === 'string' ? { contact: kept['contact'] } : {})
    }
  } catch {
    return {}
  }
}

export type Outcome = { readonly kind: 'sent', readonly reportId: string } | { readonly kind: 'failed', readonly text: string }

export type TestKind = 'renderer' | 'main-error' | 'main-native'

export const PREVIEW_DELAY_MS = 150

/** How long the form waits for the page's own WebGPU adapter before it asks for the facts without one. */
export const ADAPTER_WAIT_MS = 3_000

export class ReportState {
  info: ReportInfo | null = null
  failed = false
  /** `plain`: the sentences packages give of their sections of the report, empty without the technical details. */
  preview: { readonly text: string, readonly sendable: boolean, readonly bytes: number, readonly agentTask?: string | null, readonly details?: ReadonlyArray<{ readonly id: string, readonly text: string }>, readonly plain?: ReadonlyArray<{ readonly title: string, readonly lines: readonly string[] }> } | null = null
  outcome: Outcome | null = null
  sending = false
  readonly choices: Choices = { crashId: null, problemId: null, description: '', contact: '', diagnostics: true, log: true, page: false, dump: false, agentTask: false, details: [] }
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private previewSeq = 0
  /** The newest preview request that has been answered. */
  private shownSeq = 0
  private loaded = false

  /**
   * `drafts` keeps the words typed for as long as the tab lives: a Report link elsewhere in Orivon loads an open report tab
   * again at the failure it is about, and a reload must not lose a half-written report.
   */
  constructor (
    private readonly bridge: OrivonInternal = internalBridge(),
    private readonly drafts: DraftStore | undefined = tabStorage(),
    private readonly probe: () => Promise<AdapterProbe> = async () => await probeAdapter(navigator as unknown as Parameters<typeof probeAdapter>[0], ADAPTER_WAIT_MS)
  ) {
    Object.assign(this.choices, readDraft(drafts))
  }

  private keepDraft (): void {
    const { description, contact } = this.choices
    try {
      if (description === '' && contact === '') this.drafts?.removeItem(DRAFT_KEY)
      else this.drafts?.setItem(DRAFT_KEY, JSON.stringify({ description, contact }))
    } catch {
      // A store that refuses keeps nothing: the form works as it did, and a reload loses the words.
    }
  }

  onChange (listener: () => void): void {
    this.listeners.add(listener)
  }

  private changed (): void {
    for (const listener of this.listeners) listener()
  }

  /** What the address names: `/crash/<id>` or `/problem/<id>`. */
  static chosenOfPath (pathname: string): Preselect | null {
    const [kind, id] = pathname.split('/').filter((part) => part !== '')
    return (kind === 'crash' || kind === 'problem') && id !== undefined ? { kind, id } : null
  }

  get crash (): CrashRow | undefined {
    return this.info?.crashes.find((row) => row.id === this.choices.crashId)
  }

  get problem (): ProblemRow | undefined {
    return this.info?.problems.find((row) => row.id === this.choices.problemId)
  }

  async load (preselect: Preselect | null): Promise<void> {
    try {
      // The report states whether WebGPU works, which only a page can find out: this one asks, and main takes the outcome with the facts.
      const adapter = adapterClaim(await this.probe())
      const reply = await this.bridge.request('report', { type: 'state', ...(adapter === undefined ? {} : { adapter }) }) as ReportInfo | undefined
      if (reply === undefined) throw new Error('no answer')
      this.info = reply
      this.failed = false
      // The log can name a page of this window, which a private session promises not to keep: it is the person's call to include it.
      if (reply.private && !this.loaded) this.choices.log = false
      this.loaded = true
      if (preselect?.kind === 'crash' && reply.crashes.some((row) => row.id === preselect.id)) this.choices.crashId = preselect.id
      if (preselect?.kind === 'problem' && reply.problems.some((row) => row.id === preselect.id)) this.choices.problemId = preselect.id
    } catch {
      this.failed = true
    }
    this.keepChoicesAvailable()
    this.changed()
    await this.refreshPreview()
  }

  /** A box for something that is not there (the chosen crash's page and dump, a task the agent never ran) cannot stay ticked. */
  private keepChoicesAvailable (): void {
    const crash = this.crash
    if (crash === undefined || !crash.hasPage) this.choices.page = false
    if (crash === undefined || crash.dumpBytes === null) this.choices.dump = false
    if (this.info?.agent?.task !== true) this.choices.agentTask = false
    this.choices.details = this.choices.details.filter((id) => this.info?.details?.some((each) => each.id === id) === true)
  }

  /** Records a change to the form and asks for the new preview shortly after, so typing does not ask for one per key. A report is about a crash or a problem: choosing one clears the other. */
  set (change: Partial<Choices>): void {
    Object.assign(this.choices, change)
    if (change.description !== undefined || change.contact !== undefined) this.keepDraft()
    if (typeof change.crashId === 'string') this.choices.problemId = null
    else if (typeof change.problemId === 'string') this.choices.crashId = null
    this.keepChoicesAvailable()
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = undefined; void this.refreshPreview() }, PREVIEW_DELAY_MS)
    this.changed()
  }

  async refreshPreview (): Promise<void> {
    const seq = ++this.previewSeq
    try {
      const reply = await this.bridge.request('report', { type: 'preview', choices: this.choices }) as { text: string, sendable: boolean, bytes: number, agentTask?: string | null, details?: Array<{ id: string, text: string }>, plain?: Array<{ title: string, lines: string[] }> } | undefined
      if (seq !== this.previewSeq) return
      this.preview = reply ?? null
    } catch {
      if (seq !== this.previewSeq) return
      this.preview = null
    }
    this.shownSeq = seq
    this.changed()
  }

  /** A change was made that the preview has not caught up with: a request is waiting out its delay or has not been answered. */
  get previewPending (): boolean {
    return this.timer !== undefined || this.shownSeq !== this.previewSeq
  }

  /** Only what the preview showed can be sent, so Send waits for the preview of the present choices. */
  get canSend (): boolean {
    return !this.sending && !this.previewPending && this.preview?.sendable === true
  }

  async send (): Promise<void> {
    if (!this.canSend) return
    this.sending = true
    this.outcome = null
    this.changed()
    try {
      const reply = await this.bridge.request('report', { type: 'send', choices: this.choices }) as { ok: boolean, reportId?: string, text?: string, sent?: SentRow[] } | undefined
      if (reply?.ok === true && reply.reportId !== undefined) {
        this.outcome = { kind: 'sent', reportId: reply.reportId }
        if (this.info !== null) this.info = { ...this.info, sent: reply.sent ?? this.info.sent, crashes: this.info.crashes.map((row) => row.id === this.choices.crashId ? { ...row, reported: true } : row) }
        this.choices.description = ''
        // Each report is its own consent: the agent's task is offered again, unticked, for the next one.
        this.choices.agentTask = false
        this.choices.details = []
        this.keepDraft()
      } else {
        this.outcome = { kind: 'failed', text: reply?.text ?? 'The report could not be sent.' }
      }
    } catch {
      this.outcome = { kind: 'failed', text: 'The report could not be sent.' }
    }
    this.sending = false
    this.changed()
    await this.refreshPreview()
  }

  /** Whether main put the Markdown on the clipboard. */
  async copy (): Promise<boolean> {
    try {
      return (await this.bridge.request('report', { type: 'copy', choices: this.choices }) as { ok?: boolean } | undefined)?.ok === true
    } catch {
      return false
    }
  }

  async erase (reportId: string): Promise<string | null> {
    try {
      const reply = await this.bridge.request('report', { type: 'erase', reportId }) as { ok: boolean, text?: string, sent?: SentRow[] } | undefined
      if (reply?.ok === true && this.info !== null) {
        this.info = { ...this.info, sent: reply.sent ?? [], crashes: this.info.crashes.map((row) => this.info?.sent.find((sent) => sent.reportId === reportId)?.crashId === row.id ? { ...row, reported: false } : row) }
        this.changed()
        return null
      }
      return reply?.text ?? 'Could not delete it.'
    } catch {
      return 'Could not delete it.'
    }
  }

  async runTest (kind: TestKind): Promise<void> {
    try {
      await this.bridge.request('report', { type: 'test', kind })
    } catch {
      // The browser may already be gone: that is what two of the tests do.
    }
  }

  async openNotice (): Promise<void> {
    try { await this.bridge.request('report', { type: 'notice' }) } catch { /* nothing to do */ }
  }

  /** Whether main put the ID of a report this computer sent on the clipboard. */
  async copyId (reportId: string): Promise<boolean> {
    try {
      return (await this.bridge.request('report', { type: 'copyId', reportId }) as { ok?: boolean } | undefined)?.ok === true
    } catch {
      return false
    }
  }
}
