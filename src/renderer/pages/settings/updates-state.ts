// What the last look found, in words. The look is main's; the page shows the answer: the one its own "Check now"
// got, the release main's background look found (asked for on load), and what another open Settings window's look
// found, which arrives as `updates.changed`, so the windows agree without either asking again.
import type { OrivonInternal } from '../shared/bridge.js'

interface Answer {
  readonly reached: boolean
  readonly current: string
  readonly latest: string | null
  readonly newer: boolean
  readonly url: string | null
  /** The look itself failed, as against a release list with nothing on it. */
  readonly failed?: boolean
}

/** What main says the automatic update is doing; `unavailable` says why this copy cannot replace itself. */
export interface AutoUpdateView {
  readonly state: 'idle' | 'downloading' | 'ready' | 'asking' | 'failed'
  readonly words: string
  readonly unavailable?: string
  /** Ready, but another window of this install is open: no restart is offered. */
  readonly waiting?: true
}

/** What Settings says where the Store delivers updates. */
export const STORE_UPDATES = 'Updates come from the Microsoft Store, which installs them by itself.'

export class UpdatesState {
  private answer: Answer | 'checking' | 'refused' | 'store' | null = null
  private automatic: AutoUpdateView | null = null

  constructor (private readonly bridge: OrivonInternal, private readonly changed: () => void) {}

  /** True once this was for an `updates.changed` or `updates.auto` push: a look made elsewhere, the release main's background look found or dropped (null), or what the automatic update is doing. */
  handle (topic: string, payload: unknown): boolean {
    if (topic === 'updates.auto') {
      this.automatic = payload as AutoUpdateView
      this.changed()
      return true
    }
    if (topic !== 'updates.changed') return false
    this.answer = payload as Answer | null
    this.changed()
    return true
  }

  /** Asks main what is on offer, so a release its background look found shows without pressing Check. The page must not wait for it: main
   * first finds out whether this copy can replace itself, and a `.deb` asks the package manager, for a second and more on a slow disk. */
  load (): void {
    this.bridge.request('updates', { type: 'state' }).then((answered) => {
      const reply = answered as { ok?: boolean, answer?: Answer | null, auto?: AutoUpdateView } | undefined
      if (reply?.ok !== true) return
      let news = false
      // A push that came meanwhile is newer than this answer.
      if (reply.auto !== undefined && this.automatic === null) {
        this.automatic = reply.auto
        news = reply.auto.state !== 'idle' || reply.auto.unavailable !== undefined
      }
      if (reply.answer !== undefined && reply.answer !== null && this.answer === null) {
        this.answer = reply.answer
        news = true
      }
      if (news) this.changed()
    }, (error: unknown) => { console.error('[settings] what the updates are doing could not be read:', error) })
  }

  /** The automatic update's state, or null before it was told or where there is none. */
  auto (): AutoUpdateView | null {
    return this.automatic
  }

  /** Restarts into the update that is ready; main decides whether there is one. */
  async restart (): Promise<void> {
    await this.bridge.request('updates', { type: 'restart' })
  }

  async check (): Promise<void> {
    this.answer = 'checking'
    this.changed()
    const reply = await this.bridge.request('updates', { type: 'check' }) as { ok: boolean, answer?: Answer, reason?: string } | undefined
    this.answer = reply?.ok === true && reply.answer !== undefined ? reply.answer : reply?.reason === 'store' ? 'store' : 'refused'
    this.changed()
  }

  /** The version of a newer release the last check found, without a leading `v`; null when there is none. */
  available (): string | null {
    const answer = this.answer
    if (answer === null || answer === 'checking' || answer === 'refused' || answer === 'store' || !answer.newer || answer.latest === null) return null
    return answer.latest.replace(/^v/i, '')
  }

  /** True while the last look failed, so the words say so and a report about it is on offer. */
  failed (): boolean {
    const answer = this.answer
    return answer !== null && answer !== 'checking' && answer !== 'refused' && answer !== 'store' && answer.failed === true
  }

  /** Opens the report form about the failed look, in a tab of this window. Main knows which problem it is: the page only asks. */
  async report (): Promise<void> {
    await this.bridge.request('updates', { type: 'report' })
  }

  /** Opens the release page in a tab of this window. Main builds the address from the answer it kept. */
  async openRelease (): Promise<void> {
    await this.bridge.request('updates', { type: 'openRelease' })
  }

  /** What was found, or '' before anything was asked. */
  words (): string {
    const answer = this.answer
    if (answer === null) return ''
    if (answer === 'checking') return 'Looking…'
    if (answer === 'store') return STORE_UPDATES
    if (answer === 'refused') return 'A private window looks at nothing.'
    if (!answer.reached) return 'Could not reach the release list. You may be offline, or none is published yet.'
    if (answer.newer) return `${answer.latest ?? ''} is available. You have ${answer.current}.`
    return `You have the latest release (${answer.current}).`
  }
}
